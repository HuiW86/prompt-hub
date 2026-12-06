use repo_core::db;
use repo_write::org_usage::{migrate_and_read, record, UsageInput, UsageSurface};
use rusqlite::{params, Connection};

const LOCAL_ID: &str = "59f57f8b-9ec2-4c2b-8522-fe022835827f";
const NOTION_ID: &str = "c18dde0846e149479d8ae42ac3512774";

fn snapshot(path: &std::path::Path) -> Connection {
    let conn = db::open_and_migrate(path).unwrap();
    conn.execute_batch(
        "INSERT INTO skills (id, name, trigger_mode, source, status, order_index, created_at)
         VALUES ('review-skill', '评审规范', 'manual', 'self', 'active', 0, '2026-10-05T03:00:00Z');
         INSERT INTO resources (id, name, kind) VALUES ('review-guide', '评审指南', 'link');
         INSERT INTO skill_usage (skill_id, used_at)
         VALUES ('review-skill', '2026-10-07T08:01:00Z');
         INSERT INTO resource_usage (resource_id, used_at)
         VALUES ('review-guide', '2026-10-07T08:02:00Z');
         INSERT INTO usage_records (id, timestamp, target_type, target_id, source, modifier_ids)
         VALUES ('assembled', '2026-10-07T09:00:00Z', 'composition', NULL, 'composition', '[\"m1\"]'),
                ('orphan', '2026-10-08T14:00:00+08:00', 'phrase', 'removed-phrase', 'recent', NULL),
                ('bad-date', 'unknown', 'modifier', 'm1', 'phase_bar', NULL),
                ('bad-payload', '2026-10-08T14:00:00Z', 'modifier', 'm1', 'phase_bar', X'FF00'),
                (NULL, '2026-10-08T14:00:00Z', 'alignment', 'cue', 'live_cue', NULL);",
    )
    .unwrap();
    for index in 0..73 {
        conn.execute(
            "INSERT INTO usage_records
             (id, timestamp, target_type, target_id, source, session_started_at)
             VALUES (?1, ?2, 'macro', ?3, 'role_hub', '2026-10-08T14:00:00Z')",
            params![
                format!("copy-{index}"),
                if index == 0 {
                    "2026-10-08T22:00:05+08:00"
                } else {
                    "2026-10-08T14:00:01Z"
                },
                LOCAL_ID,
            ],
        )
        .unwrap();
    }
    conn
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |row| row.get(0)).unwrap()
}

#[test]
fn migrates_every_snapshot_row_and_keeps_old_schema_available() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("prompt-hub.db");
    let mut conn = snapshot(&path);
    let old_count = count(
        &conn,
        "SELECT (SELECT COUNT(*) FROM usage_records)
              + (SELECT COUNT(*) FROM skill_usage)
              + (SELECT COUNT(*) FROM resource_usage)",
    );
    assert_eq!(old_count, 80);
    let first = migrate_and_read(&mut conn).unwrap();
    assert_eq!(first.migrated, 80);
    assert_eq!(first.malformed, 3);
    assert_eq!(first.without_target, 1);
    assert_eq!(
        first.groups.iter().map(|group| group.count).sum::<u64>(),
        76
    );
    let macro_history = first
        .groups
        .iter()
        .find(|group| group.target_id == LOCAL_ID)
        .unwrap();
    assert_eq!(macro_history.count, 73);
    assert_eq!(
        macro_history.last_used_at.to_rfc3339(),
        "2026-10-08T14:00:05+00:00"
    );
    assert_eq!(
        count(
            &conn,
            "SELECT COUNT(*)
             FROM org_usage_events dest JOIN usage_records src
               ON dest.legacy_table = 'usage_records' AND dest.legacy_id IS src.id
             WHERE dest.used_at IS src.timestamp AND dest.target_kind IS src.target_type
               AND dest.target_id IS src.target_id AND dest.source IS src.source
               AND dest.modifier_ids IS src.modifier_ids AND dest.sop_id IS src.sop_id
               AND dest.sop_step_order IS src.sop_step_order AND dest.phase_id IS src.phase_id
               AND dest.session_started_at IS src.session_started_at",
        ),
        78,
        "copy preserves every raw field, including damaged values",
    );
    assert_eq!(
        count(&conn, "SELECT COUNT(*) FROM org_usage_events"),
        old_count
    );
    assert_eq!(count(&conn, "PRAGMA user_version"), 19);
    assert_eq!(
        serde_json::to_value(migrate_and_read(&mut conn).unwrap()).unwrap(),
        serde_json::to_value(first).unwrap(),
    );

    drop(conn);
    let mut conn = db::open_and_migrate(&path).unwrap();
    conn.execute(
        "INSERT INTO usage_records (id, timestamp, target_type, target_id, source)
         VALUES ('while-on-old-ui', '2026-10-09T14:00:00Z', 'macro', ?1, 'recent')",
        [LOCAL_ID],
    )
    .unwrap();
    for surface in [UsageSurface::Hud, UsageSurface::Library] {
        record(
            &mut conn,
            surface,
            UsageInput::Copy {
                target_kind: "prompts".into(),
                target_id: NOTION_ID.into(),
            },
        )
        .unwrap();
    }
    record(
        &mut conn,
        UsageSurface::Hud,
        UsageInput::SearchMiss {
            query: "交付回滚计划".into(),
        },
    )
    .unwrap();
    let latest = migrate_and_read(&mut conn).unwrap();
    assert_eq!(latest.migrated, 81);
    assert_eq!(latest.search_misses, 1);
    assert_eq!(
        latest
            .groups
            .iter()
            .find(|group| !group.legacy)
            .unwrap()
            .count,
        2
    );
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM org_usage_events"), 84);
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM usage_records"), 79);
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM skill_usage"), 1);
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM resource_usage"), 1);
}

#[test]
fn missing_source_rolls_back_the_entire_import() {
    let directory = tempfile::tempdir().unwrap();
    let mut conn = snapshot(&directory.path().join("prompt-hub.db"));
    conn.execute_batch("ALTER TABLE resource_usage RENAME TO unavailable")
        .unwrap();
    let error = migrate_and_read(&mut conn).err().unwrap().to_string();
    assert!(error.contains("resource_usage"), "{error}");
    assert_eq!(
        count(
            &conn,
            "SELECT COUNT(*) FROM sqlite_schema WHERE name = 'org_usage_events'"
        ),
        0
    );
    assert_eq!(count(&conn, "SELECT COUNT(*) FROM usage_records"), 78);
    conn.execute_batch("ALTER TABLE unavailable RENAME TO resource_usage")
        .unwrap();
    assert_eq!(migrate_and_read(&mut conn).unwrap().migrated, 80);
}
