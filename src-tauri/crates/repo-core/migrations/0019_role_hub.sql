-- ADR-035: this catalog is local, read-only imported data outside asset backups.
CREATE TABLE roles (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    order_index INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE role_links (
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('prompt','skill','resource','capability')),
    target_id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', local_kind TEXT, local_id TEXT,
    order_index INTEGER NOT NULL, PRIMARY KEY (role_id, order_index)
);
CREATE INDEX idx_role_links_target ON role_links(kind, target_id);
CREATE TABLE resources (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('link','command','credential','text')),
    description TEXT NOT NULL DEFAULT '', value TEXT NOT NULL DEFAULT '', group_name TEXT NOT NULL DEFAULT '',
    permission_boundary TEXT NOT NULL DEFAULT '', local_website_id TEXT,
    order_index INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE resource_usage (
    id INTEGER PRIMARY KEY, resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
    used_at TEXT NOT NULL
);
CREATE INDEX idx_resource_usage_item ON resource_usage(resource_id, used_at DESC);
CREATE TABLE capabilities (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    order_index INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE org_common_groups (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, order_index INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE org_common_items (
    id TEXT PRIMARY KEY NOT NULL, group_id TEXT NOT NULL REFERENCES org_common_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL, content TEXT NOT NULL, local_kind TEXT, local_id TEXT,
    order_index INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_org_common_items_group ON org_common_items(group_id, order_index);
CREATE TABLE role_hub_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1), imported TEXT NOT NULL
);
CREATE TABLE skill_legacy_mappings (
    legacy_id TEXT PRIMARY KEY NOT NULL, skill_id TEXT UNIQUE NOT NULL REFERENCES skills(id) DEFERRABLE INITIALLY DEFERRED,
    pending_slot INTEGER CHECK(pending_slot BETWEEN 1 AND 9)
);

-- SQLite requires a table rebuild to extend the source CHECK. Keep all columns,
-- both foreign keys and every original index, including the v14 wake stamp.
CREATE TABLE usage_records_new (
    id TEXT PRIMARY KEY, timestamp TEXT NOT NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('modifier','macro','phrase','composition','alignment')),
    target_id TEXT,
    source TEXT NOT NULL CHECK (source IN ('macro_area','scene','recent','sop','composition','phase_bar','live_cue','role_hub')),
    modifier_ids TEXT, sop_id TEXT REFERENCES sops(id), sop_step_order INTEGER,
    phase_id TEXT REFERENCES phases(id), session_started_at TEXT
);
INSERT INTO usage_records_new
    (id, timestamp, target_type, target_id, source, modifier_ids, sop_id, sop_step_order, phase_id, session_started_at)
SELECT id, timestamp, target_type, target_id, source, modifier_ids, sop_id, sop_step_order, phase_id, session_started_at
FROM usage_records;
DROP TABLE usage_records;
ALTER TABLE usage_records_new RENAME TO usage_records;
CREATE INDEX idx_usage_records_timestamp ON usage_records (timestamp DESC);
CREATE INDEX idx_usage_records_target ON usage_records (target_type, target_id);
CREATE INDEX idx_usage_records_phase ON usage_records (phase_id);
