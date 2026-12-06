CREATE TABLE modifiers (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    content      TEXT NOT NULL,
    group_kind   TEXT NOT NULL CHECK (group_kind IN ('cognition','action','delivery','constraint')),
    usage_count  INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    last_used_at TEXT,
    created_at   TEXT NOT NULL,
    notes        TEXT,
    deprecated   INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0,1))
, order_index INTEGER NOT NULL DEFAULT 0 CHECK (order_index >= 0), deleted_at TEXT);
CREATE TABLE phases (
    id                            TEXT PRIMARY KEY,
    name                          TEXT NOT NULL,
    order_index                   INTEGER NOT NULL CHECK (order_index >= 0),
    color                         TEXT,
    description                   TEXT,
    visible                       INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1)),
    -- FK back-pointer; we let it reference alignment_phrases(id) but allow NULL.
    -- Cycle between phases.default_alignment_phrase_id and alignment_phrases.phase_id
    -- is resolved by seeding phases with NULL first, inserting phrases, then UPDATE.
    default_alignment_phrase_id   TEXT REFERENCES alignment_phrases(id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE alignment_phrases (
    id           TEXT PRIMARY KEY,
    phase_id     TEXT NOT NULL REFERENCES phases(id),
    name         TEXT NOT NULL,
    content      TEXT NOT NULL,
    is_default   INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)),
    usage_count  INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    last_used_at TEXT,
    created_at   TEXT NOT NULL,
    notes        TEXT,
    deprecated   INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0,1))
, order_index INTEGER NOT NULL DEFAULT 0 CHECK (order_index >= 0), deleted_at TEXT, kind TEXT NOT NULL DEFAULT 'opening'
    CHECK (kind IN ('opening','cue')), layer_id TEXT
    REFERENCES alignment_axis_values(id) ON DELETE SET NULL, domain_id TEXT
    REFERENCES alignment_axis_values(id) ON DELETE SET NULL, mode_id TEXT
    REFERENCES alignment_axis_values(id) ON DELETE SET NULL, cue_axis TEXT
    CHECK (cue_axis IN ('form','layer','domain','mode')), content_revised_at TEXT);
CREATE TABLE scenes (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    icon          TEXT,
    order_index   INTEGER NOT NULL CHECK (order_index >= 0),
    visible       INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1)),
    role_presets  TEXT NOT NULL DEFAULT '[]',  -- JSON array of strings
    color         TEXT
, deleted_at TEXT);
CREATE TABLE sub_stages (
    id          TEXT PRIMARY KEY,
    scene_id    TEXT NOT NULL REFERENCES scenes(id),
    name        TEXT NOT NULL,
    order_index INTEGER NOT NULL CHECK (order_index >= 0)
, deleted_at TEXT);
CREATE TABLE phrases (
    id            TEXT PRIMARY KEY,
    scene_id      TEXT NOT NULL REFERENCES scenes(id),
    name          TEXT NOT NULL,
    content       TEXT NOT NULL,
    usage_count   INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    last_used_at  TEXT,
    created_at    TEXT NOT NULL,
    notes         TEXT,
    deprecated    INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0,1)),
    sub_stage_id  TEXT REFERENCES sub_stages(id)
, order_index INTEGER NOT NULL DEFAULT 0 CHECK (order_index >= 0), deleted_at TEXT);
CREATE TABLE macros (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    content       TEXT NOT NULL,
    expand_from   TEXT,  -- JSON array of modifier ids; NULL when native=1
    native        INTEGER NOT NULL DEFAULT 0 CHECK (native IN (0,1)),
    role          TEXT,
    task          TEXT,
    usage_count   INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    last_used_at  TEXT,
    created_at    TEXT NOT NULL,
    notes         TEXT,
    scene_id      TEXT REFERENCES scenes(id),
    deprecated    INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0,1)), order_index INTEGER NOT NULL DEFAULT 0 CHECK (order_index >= 0), deleted_at TEXT,
    CHECK ((native = 1 AND expand_from IS NULL) OR native = 0)
);
CREATE TABLE sops (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    description       TEXT,
    created_at        TEXT NOT NULL,
    last_executed_at  TEXT,
    execution_count   INTEGER NOT NULL DEFAULT 0 CHECK (execution_count >= 0),
    source            TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','recorded')),
    status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','archived'))
);
CREATE TABLE sop_steps (
    id                TEXT PRIMARY KEY,
    sop_id            TEXT NOT NULL REFERENCES sops(id),
    order_index       INTEGER NOT NULL CHECK (order_index >= 0),
    target_type       TEXT NOT NULL CHECK (target_type IN ('phrase','macro')),
    target_id         TEXT NOT NULL,
    optional          INTEGER NOT NULL DEFAULT 0 CHECK (optional IN (0,1)),
    branch_condition  TEXT,
    note              TEXT,
    UNIQUE (sop_id, order_index)
);
CREATE TABLE drafts (
    id              TEXT PRIMARY KEY,
    target_type     TEXT NOT NULL CHECK (target_type IN
                    ('modifier','composition','macro','alignment_phrase')),
    schema_version  INTEGER NOT NULL,
    payload_json    TEXT NOT NULL,
    payload_hash    TEXT NOT NULL,           -- SHA-256(payload_json); dedups pending bulk imports
    provenance      TEXT NOT NULL,           -- JSON (source_app / conversation_ref / tool_name / ...)
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','discarded')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);
CREATE TABLE compositions (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    modifier_ids  TEXT NOT NULL,                 -- JSON array of modifier ids
    phase_id      TEXT NOT NULL REFERENCES phases(id),
    scene_id      TEXT REFERENCES scenes(id),
    usage_count   INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    last_used_at  TEXT,
    created_at    TEXT NOT NULL,
    notes         TEXT,
    deprecated    INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0,1))
, order_index INTEGER NOT NULL DEFAULT 0 CHECK (order_index >= 0), deleted_at TEXT);
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE alignment_axis_values (
    id           TEXT PRIMARY KEY,
    axis         TEXT NOT NULL CHECK (axis IN ('layer','domain','mode')),
    name         TEXT NOT NULL,
    hint         TEXT,
    order_index  INTEGER NOT NULL CHECK (order_index >= 0)
);
CREATE TABLE website_groups (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  order_index INTEGER NOT NULL CHECK(order_index >= 0),
  UNIQUE(name)
);
CREATE TABLE websites (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  group_id TEXT REFERENCES website_groups(id) ON DELETE SET NULL,
  order_index INTEGER NOT NULL CHECK(order_index >= 0),
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE "panorama_placements" (
  asset_kind TEXT NOT NULL CHECK (asset_kind IN ('macro','phrase','alignment_phrase','modifier','composition')),
  asset_id   TEXT NOT NULL,
  group_id   TEXT CHECK (group_id IN ('understand','diverge','converge','plan','generate','execute','iterate','distill','cue','tool')),
  pin_slot   INTEGER CHECK (pin_slot BETWEEN 1 AND 9),
  PRIMARY KEY (asset_kind, asset_id)
);
CREATE TABLE skills (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) > 0),
  purpose TEXT NOT NULL DEFAULT '',
  when_to_use TEXT NOT NULL DEFAULT '',
  not_for TEXT NOT NULL DEFAULT '',
  invocation TEXT NOT NULL DEFAULT '',
  stage TEXT,
  trigger_mode TEXT NOT NULL,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  pin_slot INTEGER CHECK(pin_slot BETWEEN 1 AND 9),
  order_index INTEGER NOT NULL CHECK(order_index >= 0),
  created_at TEXT NOT NULL
);
CREATE TABLE skill_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  used_at TEXT NOT NULL
);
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
CREATE TABLE role_hub_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1), imported TEXT NOT NULL
);
CREATE TABLE skill_legacy_mappings (
    legacy_id TEXT PRIMARY KEY NOT NULL, skill_id TEXT UNIQUE NOT NULL REFERENCES skills(id) DEFERRABLE INITIALLY DEFERRED,
    pending_slot INTEGER CHECK(pending_slot BETWEEN 1 AND 9)
);
CREATE TABLE "usage_records" (
    id TEXT PRIMARY KEY, timestamp TEXT NOT NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('modifier','macro','phrase','composition','alignment')),
    target_id TEXT,
    source TEXT NOT NULL CHECK (source IN ('macro_area','scene','recent','sop','composition','phase_bar','live_cue','role_hub')),
    modifier_ids TEXT, sop_id TEXT REFERENCES sops(id), sop_step_order INTEGER,
    phase_id TEXT REFERENCES phases(id), session_started_at TEXT
);
PRAGMA user_version = 19;
