//! End-to-end backup verification (PRD §6.9 / §7.5). The inline unit tests in
//! `export.rs` / `import.rs` cover row counts, wholesale replace and rollback.
//! This file fills the gaps the real-machine checklist still cared about:
//!   1. the serialized JSON *shape* — `schema_version` value + the deliberate
//!      absence of `usage_records` / `sops` keys (D2),
//!   2. the `usage_records` lifecycle — present in the DB, never exported, wiped
//!      on restore,
//!   3. field-level fidelity across a round-trip with non-seed data — content,
//!      `modifier_ids` JSON and `order_index` survive verbatim, not just counts.

use repo_core::db;
use repo_core::export::export_json;
use repo_write::import_json;
use rusqlite::Connection;
use tempfile::TempDir;

fn migrated_conn() -> (TempDir, Connection) {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("prompt-hub.db");
    let conn = db::open_and_migrate(&path).expect("migrate");
    (dir, conn)
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .expect("count")
}

/// Checklist A: the exported JSON declares its schema_version and omits the
/// non-portable tables entirely (keys absent, not empty arrays).
#[test]
fn exported_json_shape_matches_data_contract() {
    let (_dir, conn) = migrated_conn();
    let json: serde_json::Value =
        serde_json::from_str(&export_json(&conn).expect("export")).expect("parse");
    let obj = json.as_object().expect("object");

    // 1.1 → 1.2 with ADR-028: every asset row now carries `deleted_at`, because
    // export stays full fidelity (sub-decision 6) and a backup that dropped the
    // trash would turn export-then-import into a silent permanent delete. Minor
    // bump on purpose — `check_schema_version` gates on MAJOR, so 1.1 files
    // written before this still import.
    //
    // 1.2 → 1.3 with ADR-029: a new top-level `alignment_axis_values` key plus
    // six new fields on every alignment phrase. Still a minor bump, still
    // gated on MAJOR, so 1.1 and 1.2 files continue to import.
    //
    // 1.4 → 1.5 with I-02: a new top-level `panorama_placements` key (view
    // layout, not an asset). Minor bump; 1.4 files import and keep local layout.
    assert_eq!(obj["schema_version"], "1.6");

    // D2 + SOP-not-shipped: these keys must be ABSENT from the envelope.
    assert!(
        !obj.contains_key("usage_records"),
        "usage_records must not export"
    );
    assert!(!obj.contains_key("sops"), "sops must not export");
    assert!(!obj.contains_key("sop_steps"), "sop_steps must not export");

    // The 8 asset tables that DO round-trip, plus the axis values — user
    // content that is not an asset, and the first row of this file where "not
    // an asset" and "not exported" come apart (06-prd §6.6-bis).
    for key in [
        "modifiers",
        "macros",
        "scenes",
        "sub_stages",
        "phrases",
        "phases",
        "alignment_phrases",
        "compositions",
        "alignment_axis_values",
        "panorama_placements",
    ] {
        assert!(obj[key].is_array(), "missing asset array: {key}");
    }

    // Exported axis values carry exactly the five stored columns. refCount /
    // trashedRefCount are computed per query and belong to the list command
    // only — writing them here would freeze one machine's counts into the
    // import contract, where they are wrong everywhere else.
    let first = obj["alignment_axis_values"][0]
        .as_object()
        .expect("an axis value");
    let mut keys: Vec<&str> = first.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, vec!["axis", "hint", "id", "name", "orderIndex"]);
}

/// Checklist A + C / D2: a usage_record present before backup is never written
/// to the JSON and is wiped by the restore (its phase_id FK would dangle).
#[test]
fn usage_records_are_excluded_then_wiped() {
    let (_dir, conn) = migrated_conn();
    let phase_id: String = conn
        .query_row("SELECT id FROM phases LIMIT 1", [], |r| r.get(0))
        .expect("a seeded phase");
    conn.execute(
        "INSERT INTO usage_records (id, timestamp, target_type, target_id, source, phase_id)
         VALUES ('u1', '2026-06-01T00:00:00Z', 'macro', 'm1', 'macro_area', ?1)",
        [&phase_id],
    )
    .expect("seed usage record");
    assert_eq!(count(&conn, "usage_records"), 1);

    let json = export_json(&conn).expect("export");
    assert!(
        !json.contains("usage_records"),
        "export string must not mention usage_records"
    );

    import_json(&conn, &json).expect("restore");
    assert_eq!(
        count(&conn, "usage_records"),
        0,
        "restore wipes usage_records and does not bring it back"
    );
}

/// Checklist A "各表行数 + 内容一致": exact field values — not just counts —
/// survive a wipe-and-restore round-trip for realistic, non-seed assets.
#[test]
fn round_trip_preserves_field_level_content() {
    let (_dir, conn) = migrated_conn();

    // A modifier with specific content/notes/order, then a composition that
    // references it by id via the modifier_ids JSON array.
    conn.execute(
        "INSERT INTO modifiers (id, name, content, group_kind, usage_count, created_at, notes, deprecated, order_index)
         VALUES ('mod-x', 'Tone: terse', 'Answer in <=3 sentences.', 'cognition', 7, '2026-02-02T00:00:00Z', 'house style', 0, 3)",
        [],
    )
    .expect("insert modifier");
    let phase_id: String = conn
        .query_row("SELECT id FROM phases LIMIT 1", [], |r| r.get(0))
        .expect("a seeded phase");
    conn.execute(
        "INSERT INTO compositions (id, name, modifier_ids, phase_id, usage_count, created_at, deprecated, order_index)
         VALUES ('comp-x', 'Terse review', '[\"mod-x\"]', ?1, 0, '2026-02-03T00:00:00Z', 0, 5)",
        [&phase_id],
    )
    .expect("insert composition");

    let backup = export_json(&conn).expect("export");

    // Mutate after the snapshot, then restore — the backup values must win.
    conn.execute(
        "UPDATE modifiers SET content = 'TAMPERED', order_index = 99 WHERE id = 'mod-x'",
        [],
    )
    .expect("tamper");

    import_json(&conn, &backup).expect("restore");

    let (content, notes, usage, order, deprecated): (String, Option<String>, i64, i64, i64) = conn
        .query_row(
            "SELECT content, notes, usage_count, order_index, deprecated FROM modifiers WHERE id = 'mod-x'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .expect("modifier restored");
    assert_eq!(
        content, "Answer in <=3 sentences.",
        "content restored verbatim"
    );
    assert_eq!(notes.as_deref(), Some("house style"));
    assert_eq!(usage, 7, "usage_count round-trips");
    assert_eq!(order, 3, "order_index restored, not the tampered 99");
    assert_eq!(deprecated, 0);

    let modifier_ids: String = conn
        .query_row(
            "SELECT modifier_ids FROM compositions WHERE id = 'comp-x'",
            [],
            |r| r.get(0),
        )
        .expect("composition restored");
    assert_eq!(
        modifier_ids, "[\"mod-x\"]",
        "composition->modifier link survives verbatim"
    );
}

#[test]
fn importing_an_older_asset_backup_keeps_the_local_catalog_and_its_history() {
    let (_dir, conn) = migrated_conn();
    let mut old: serde_json::Value = serde_json::from_str(&export_json(&conn).unwrap()).unwrap();
    let envelope = old.as_object_mut().unwrap();
    envelope.insert("schema_version".into(), "1.4".into());
    envelope.remove("panorama_placements");
    envelope.remove("website_library");
    conn.execute_batch("INSERT INTO roles(id,name) VALUES ('role','Designer');
        INSERT INTO resources(id,name,kind) VALUES ('rs','Docs','link');
        INSERT INTO resource_usage(resource_id,used_at) VALUES ('rs','2026-12-01T00:00:00Z');
        INSERT INTO role_links(role_id,kind,target_id,order_index) VALUES ('role','resource','rs',0);
        INSERT INTO role_hub_state(singleton,imported) VALUES (1,'2026-12-01T00:00:00Z');").unwrap();
    import_json(&conn, &old.to_string()).unwrap();
    for t in [
        "roles",
        "role_links",
        "resources",
        "resource_usage",
        "role_hub_state",
    ] {
        assert_eq!(count(&conn, t), 1, "{t} survived restore");
        assert!(
            serde_json::from_str::<serde_json::Value>(&export_json(&conn).unwrap())
                .unwrap()
                .get(t)
                .is_none()
        );
    }
}
