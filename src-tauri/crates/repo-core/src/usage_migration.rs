use crate::RepoResult;
use rusqlite::{Connection, Transaction};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS org_usage_events (
    id INTEGER PRIMARY KEY,
    legacy_table TEXT,
    legacy_key TEXT,
    legacy_id,
    target_kind,
    target_id,
    used_at,
    source,
    modifier_ids,
    sop_id,
    sop_step_order,
    phase_id,
    session_started_at,
    missed_query TEXT,
    UNIQUE (legacy_table, legacy_key)
);";

const PROMPTS: &str = "
INSERT INTO org_usage_events (
    legacy_table, legacy_key, legacy_id, target_kind, target_id, used_at,
    source, modifier_ids, sop_id, sop_step_order, phase_id, session_started_at
)
SELECT 'usage_records',
    CASE WHEN typeof(id) = 'text' AND length(trim(id)) > 0
         THEN 'id:' || hex(CAST(id AS BLOB)) ELSE 'row:' || rowid END,
    id, target_type, target_id, timestamp, source, modifier_ids,
    sop_id, sop_step_order, phase_id, {session}
FROM usage_records WHERE true
ON CONFLICT(legacy_table, legacy_key) DO NOTHING;";

const SKILLS: &str = "
INSERT INTO org_usage_events (
    legacy_table, legacy_key, legacy_id, target_kind, target_id, used_at
)
SELECT 'skill_usage', 'id:' || id, id, 'skills', skill_id, used_at
FROM skill_usage WHERE true
ON CONFLICT(legacy_table, legacy_key) DO NOTHING;";

const RESOURCES: &str = "
INSERT INTO org_usage_events (
    legacy_table, legacy_key, legacy_id, target_kind, target_id, used_at
)
SELECT 'resource_usage', 'id:' || id, id, 'resources', resource_id, used_at
FROM resource_usage WHERE true
ON CONFLICT(legacy_table, legacy_key) DO NOTHING;";

pub fn ensure_table(conn: &Connection) -> RepoResult<()> {
    conn.execute_batch(SCHEMA)?;
    Ok(())
}

fn table_exists(conn: &Connection, name: &str) -> RepoResult<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?1)",
        [name],
        |row| row.get(0),
    )?)
}

pub fn archive_legacy(tx: &Transaction<'_>) -> RepoResult<()> {
    ensure_table(tx)?;
    if table_exists(tx, "usage_records")? {
        let has_session: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('usage_records') WHERE name = 'session_started_at')",
            [],
            |row| row.get(0),
        )?;
        let session = if has_session {
            "session_started_at"
        } else {
            "NULL"
        };
        tx.execute_batch(&PROMPTS.replace("{session}", session))?;
    }
    for (table, sql) in [("skill_usage", SKILLS), ("resource_usage", RESOURCES)] {
        if table_exists(tx, table)? {
            tx.execute_batch(sql)?;
        }
    }
    Ok(())
}
