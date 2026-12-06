use chrono::{DateTime, Utc};
use repo_core::usage_migration::{archive_legacy, ensure_table};
use repo_core::{RepoError, RepoResult};
use rusqlite::{params, types::ValueRef, Connection, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UsageSurface {
    Hud,
    Library,
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum UsageInput {
    Copy {
        target_kind: String,
        target_id: String,
    },
    SearchMiss {
        query: String,
    },
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    pub migrated: u64,
    pub malformed: u64,
    pub without_target: u64,
    pub search_misses: u64,
    pub groups: Vec<UsageGroup>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageGroup {
    pub legacy: bool,
    pub target_kind: String,
    pub target_id: String,
    pub count: u64,
    pub last_used_at: DateTime<Utc>,
}

fn timestamp(value: ValueRef<'_>) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value.as_str().ok()?)
        .ok()
        .map(|date| date.to_utc())
}

fn text(value: ValueRef<'_>) -> Option<&str> {
    value.as_str().ok().filter(|text| !text.trim().is_empty())
}

fn malformed_prompt(row: &Row<'_>, kind: Option<&str>) -> rusqlite::Result<bool> {
    let is_text_or_null = |value: ValueRef<'_>| value == ValueRef::Null || value.as_str().is_ok();
    let source_valid = matches!(
        text(row.get_ref("source")?),
        Some(
            "macro_area"
                | "scene"
                | "recent"
                | "sop"
                | "composition"
                | "phase_bar"
                | "live_cue"
                | "role_hub"
        )
    );
    let modifiers = row.get_ref("modifier_ids")?;
    let modifiers_valid = modifiers == ValueRef::Null
        || modifiers
            .as_str()
            .ok()
            .is_some_and(|value| serde_json::from_str::<Vec<String>>(value).is_ok());
    let session = row.get_ref("session_started_at")?;
    Ok(text(row.get_ref("legacy_id")?).is_none()
        || !matches!(
            kind,
            Some("modifier" | "macro" | "phrase" | "composition" | "alignment")
        )
        || !source_valid
        || !modifiers_valid
        || !is_text_or_null(row.get_ref("sop_id")?)
        || !is_text_or_null(row.get_ref("phase_id")?)
        || !matches!(
            row.get_ref("sop_step_order")?,
            ValueRef::Null | ValueRef::Integer(_)
        )
        || (session != ValueRef::Null && timestamp(session).is_none()))
}

pub fn migrate_and_read(conn: &mut Connection) -> RepoResult<UsageReport> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    archive_legacy(&tx)?;
    let mut report = UsageReport::default();
    let mut groups = BTreeMap::new();
    {
        let mut select = tx.prepare("SELECT * FROM org_usage_events")?;
        let mut rows = select.query([])?;
        while let Some(row) = rows.next()? {
            let legacy_table: Option<String> = row.get("legacy_table")?;
            report.migrated += u64::from(legacy_table.is_some());
            if row.get_ref("missed_query")? != ValueRef::Null {
                report.search_misses += 1;
                continue;
            }
            let target_kind = text(row.get_ref("target_kind")?);
            let target = row.get_ref("target_id")?;
            let used_at = timestamp(row.get_ref("used_at")?);
            if used_at.is_none()
                || target_kind.is_none()
                || (target != ValueRef::Null && text(target).is_none())
                || (legacy_table.as_deref() == Some("usage_records")
                    && malformed_prompt(row, target_kind)?)
            {
                report.malformed += 1;
                continue;
            }
            let Some(target_id) = text(target) else {
                if target_kind == Some("composition") {
                    report.without_target += 1;
                } else {
                    report.malformed += 1;
                }
                continue;
            };
            if let (Some(target_kind), Some(used_at)) = (target_kind, used_at) {
                let key = (
                    legacy_table.is_some(),
                    target_kind.to_owned(),
                    target_id.to_owned(),
                );
                let stats = groups.entry(key).or_insert((0, used_at));
                stats.0 += 1;
                stats.1 = stats.1.max(used_at);
            }
        }
    }
    report.groups = groups
        .into_iter()
        .map(
            |((legacy, target_kind, target_id), (count, last_used_at))| UsageGroup {
                legacy,
                target_kind,
                target_id,
                count,
                last_used_at,
            },
        )
        .collect();
    tx.commit()?;
    Ok(report)
}

pub fn record(conn: &mut Connection, surface: UsageSurface, input: UsageInput) -> RepoResult<()> {
    let source = match surface {
        UsageSurface::Hud => "hud",
        UsageSurface::Library => "library",
    };
    let (kind, id, query) = match &input {
        UsageInput::Copy {
            target_kind,
            target_id,
        } if matches!(
            target_kind.as_str(),
            "roles"
                | "prompts"
                | "skills"
                | "resources"
                | "standards"
                | "stages"
                | "gates"
                | "deliverables"
                | "flows"
        ) && !target_id.trim().is_empty()
            && target_id.len() <= 256 =>
        {
            (Some(target_kind.as_str()), Some(target_id.as_str()), None)
        }
        UsageInput::SearchMiss { query } if !query.trim().is_empty() => {
            (None, None, Some(query.trim()))
        }
        _ => return Err(RepoError::Other("invalid organization usage event".into())),
    };
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure_table(&tx)?;
    tx.execute(
        "INSERT INTO org_usage_events (target_kind, target_id, used_at, source, missed_query)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![kind, id, Utc::now().to_rfc3339(), source, query],
    )?;
    tx.commit()?;
    Ok(())
}
