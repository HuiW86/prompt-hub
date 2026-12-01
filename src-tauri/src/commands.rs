use std::path::PathBuf;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

// Window stays visible briefly after a copy so the user sees the flash
// confirmation before it hides. Matches the 200ms allowance in
// docs/plans/prompt-hub-mvp.md 第一阶段交付标准.
const COPY_HIDE_DELAY_MS: u64 = 200;

// D-0 hide gate: whether a copy should schedule the 复制即隐藏 timer. `None`
// (legacy callers) and `Some(false)` (调用态) hide; `Some(true)` (整理态)
// keeps the window so the user can keep organizing. Extracted as a pure fn so
// the mode gate is unit-testable without a live Tauri window.
fn hide_after_copy(suppress_hide: Option<bool>) -> bool {
    !suppress_hide.unwrap_or(false)
}

// Defense against a renderer sending an unbounded LIMIT (or LIMIT -1, which
// SQLite treats as "all rows"). list_recent_usage dedupes by asset before its
// LIMIT, so the renderer asks for exactly what the wake displays (RECENT_LIMIT,
// 5). Lowering this below that ask silently truncates — the clamp does not
// error — and shortens the wake.
const RECENT_USAGE_LIMIT_MAX: i64 = 100;

use crate::error::{AppError, AppResult};
use repo_core::models::{
    AlignmentAxisValue, AlignmentAxisValueWithRefs, AlignmentPhrase, AlignmentPhraseCoordinates,
    AxisKind, Composition, Draft, DraftPayload, DraftStatus, DraftSummary, DraftTargetType,
    DriftLedger, Macro, Modifier, Phase, Phrase, RecentUsageEntry, RecordUsageInput, Scene,
    SceneWithChildren, SubStage, UsageRecord,
};
use repo_core::trash::{AssetKind, TrashEntry};
use repo_core::{repo, DraftRepo, RepoError};
use repo_write::promote::PromoteOptions;

// Draft-inbox list bounds. The Scene 草稿 tab shows pending drafts created by the
// MCP pipeline; the count is bounded in practice, but clamp at the boundary so a
// bogus renderer payload (or LIMIT -1 = all rows) can't stall the single DB mutex.
const DRAFT_LIST_DEFAULT_LIMIT: i64 = 50;
const DRAFT_LIST_LIMIT_MAX: i64 = 200;

pub struct AppState {
    pub conn: Mutex<Connection>,
    // Absolute path to the on-disk DB file (…/prompt-hub.db). Held so write
    // paths that must snapshot the live database (import wipe-and-restore, exit
    // checkpoint) can locate the file and its sibling `backups/` dir. Never
    // absent: a DB that failed to open never reaches AppState — fail_startup
    // exits first — so there is no state in which a command runs without a
    // file to back up.
    pub db_path: PathBuf,
    // Monotonic copy/show/hide token. Each record_usage / show_window /
    // hide_window bumps it; the 200ms delayed hide checks it on wake and
    // bails if a newer event has happened (rapid second copy, user
    // re-summoned the window, manual hide, etc.). Prevents stale timers
    // from hiding a freshly-shown window.
    pub copy_seq: AtomicU64,
    // Whether the wake chord registered at setup. Defaults to true; setup flips
    // it false if register() failed (typically the chord is already claimed by
    // another app), so the frontend can query and warn the user that wake won't
    // work. Read at App mount and after every rebind — never on the wake hot
    // path, so it costs the C1 budget nothing.
    pub hotkey_registered: AtomicBool,
    // The accelerator currently registered with the OS (ADR-027). Mirrors
    // `settings.global_hotkey` in SQLite; held in memory because unregistering
    // on rebind needs the *live* chord, and because the settings UI reads it on
    // every open. Kept equal to the stored value by set_global_hotkey, which
    // rolls the registration back if the write fails.
    pub current_hotkey: Mutex<String>,
}

fn with_conn<F, T>(state: &State<'_, AppState>, f: F) -> AppResult<T>
where
    F: FnOnce(&Connection) -> repo_core::RepoResult<T>,
{
    let guard = state.conn.lock().map_err(|_| AppError::LockPoisoned)?;
    Ok(f(&guard)?)
}

// Like `with_conn`, but re-checks the on-disk schema version before running a
// WRITE. The AppState connection is opened & migrated once at startup; if a newer
// app build (or a future hot-swap) migrated the file underneath this long-lived
// handle, writing against the stale in-memory schema picture could corrupt rows.
// Reads tolerate a drifted schema, so only the draft write/promote path pays this
// one pragma per call. Mirrors the startup guard in `db::open_write_checked`.
fn with_write_conn<F, T>(state: &State<'_, AppState>, f: F) -> AppResult<T>
where
    F: FnOnce(&Connection) -> repo_core::RepoResult<T>,
{
    let guard = state.conn.lock().map_err(|_| AppError::LockPoisoned)?;
    Ok(guard_schema_then(&guard, f)?)
}

fn guard_schema_then<F, T>(conn: &Connection, f: F) -> repo_core::RepoResult<T>
where
    F: FnOnce(&Connection) -> repo_core::RepoResult<T>,
{
    let found: u32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let expected = repo_core::db::latest_version();
    if found != expected {
        return Err(RepoError::SchemaVersionMismatch { found, expected });
    }
    f(conn)
}

#[tauri::command]
pub fn list_phases(state: State<'_, AppState>) -> AppResult<Vec<Phase>> {
    with_conn(&state, repo::list_phases)
}

#[tauri::command]
pub fn list_alignment_phrases(state: State<'_, AppState>) -> AppResult<Vec<AlignmentPhrase>> {
    with_conn(&state, repo::list_alignment_phrases)
}

#[tauri::command]
pub fn list_macros(state: State<'_, AppState>) -> AppResult<Vec<Macro>> {
    with_conn(&state, repo::list_macros)
}

#[tauri::command]
pub fn list_modifiers(state: State<'_, AppState>) -> AppResult<Vec<Modifier>> {
    with_conn(&state, repo::list_modifiers)
}

#[tauri::command]
pub fn list_compositions(state: State<'_, AppState>) -> AppResult<Vec<Composition>> {
    with_conn(&state, repo::list_compositions)
}

#[tauri::command]
pub fn list_scenes_with_children(state: State<'_, AppState>) -> AppResult<Vec<SceneWithChildren>> {
    with_conn(&state, repo::list_scenes_with_children)
}

#[tauri::command]
pub fn list_recent_usage(
    state: State<'_, AppState>,
    limit: i64,
) -> AppResult<Vec<RecentUsageEntry>> {
    // Clamp at the command boundary so neither a bogus payload nor SQLite's
    // "LIMIT -1 = all rows" can stall the single DB mutex as history grows.
    let clamped = limit.clamp(1, RECENT_USAGE_LIMIT_MAX);
    with_conn(&state, |c| repo::list_recent_usage(c, clamped))
}

#[tauri::command]
pub fn count_today_usage(state: State<'_, AppState>) -> AppResult<i64> {
    with_conn(&state, repo::count_today_usage)
}

// The window side of a copy, shared by every command that records one
// (prompt assets via `record_usage`, skills via `record_skill_use`).
fn schedule_hide_after_copy(
    state: &State<'_, AppState>,
    app: &AppHandle,
    suppress_hide: Option<bool>,
) {
    // Always bump the token so any pending 200ms hide timer from an earlier
    // copy is invalidated (a fresh copy — even a non-hiding one — must not be
    // hidden by a stale timer).
    let my_seq = state.copy_seq.fetch_add(1, Ordering::SeqCst) + 1;
    // 复制即隐藏 (03-product-spec §4.4) — but only in 调用态. In 整理态 the copy
    // is a side action during organizing, so the window must stay. The delay
    // gives the React side a window to flash the card and show a toast; failure
    // to hide is a UX glitch, not a reason to roll back the usage record.
    if hide_after_copy(suppress_hide) {
        if let Some(window) = app.get_webview_window("main") {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(COPY_HIDE_DELAY_MS)).await;
                // Only hide if no newer copy/show/hide event has happened during
                // the delay. Without this guard, a rapid second copy or a manual
                // re-summon between t=0 and t=200ms would be silently hidden by
                // a stale timer.
                let state = app_clone.state::<AppState>();
                if state.copy_seq.load(Ordering::SeqCst) == my_seq {
                    let _ = window.hide();
                }
            });
        }
    }
}

#[tauri::command]
pub fn record_usage(
    state: State<'_, AppState>,
    app: AppHandle,
    input: RecordUsageInput,
    // Organize-mode gate (D-0). The frontend is the single source of truth for
    // the interaction mode; when it copies in 整理态 it passes suppressHide=true
    // (Tauri maps the JS camelCase arg to this snake_case param) so the window
    // stays put for continuous organizing. The usage record is written either
    // way — hiding and statistics are decoupled. Absent (legacy callers)
    // defaults to false = 复制即隐藏.
    suppress_hide: Option<bool>,
) -> AppResult<UsageRecord> {
    let record = with_conn(&state, |c| repo::record_usage(c, input))?;
    schedule_hide_after_copy(&state, &app, suppress_hide);
    Ok(record)
}

#[tauri::command]
pub fn hide_window(state: State<'_, AppState>, window: WebviewWindow) -> AppResult<()> {
    // Invalidate any pending 200ms hide timer so a subsequent show isn't
    // immediately hidden by a stale wake from an earlier copy.
    state.copy_seq.fetch_add(1, Ordering::SeqCst);
    window.hide()?;
    Ok(())
}

#[tauri::command]
pub fn show_window(state: State<'_, AppState>, window: WebviewWindow) -> AppResult<()> {
    state.copy_seq.fetch_add(1, Ordering::SeqCst);
    window.show()?;
    // Skip set_focus on macOS: tao's implementation calls
    // activateIgnoringOtherApps: which fights the NSPanel non-activating
    // model set up in macos::apply_nonactivating_panel at setup. The IPC
    // command is invoked from the frontend (which runs on the main
    // thread), so order_front is safe to call directly.
    #[cfg(not(target_os = "macos"))]
    window.set_focus()?;
    #[cfg(target_os = "macos")]
    {
        crate::macos::wake(&window);
    }
    Ok(())
}

// True when the wake chord registered successfully (at setup, or at the last
// rebind). The frontend polls this once at mount and, on false, shows a
// dismissible banner telling the user the wake hotkey is unavailable (usually
// another app already owns the chord). A plain atomic read — no lock, no IO.
#[tauri::command]
pub fn hotkey_registered(state: State<'_, AppState>) -> bool {
    state.hotkey_registered.load(Ordering::Relaxed)
}

// ── Global wake chord (ADR-027) ──────────────────────────────────────────────

// Parse an accelerator and enforce the one rule we add on top of the plugin's
// grammar: at least one modifier. A bare-key global shortcut swallows that key
// in *every* application system-wide, and the only way to undo it is to get
// back into this window — which is exactly what the swallowed key was for.
// Rejecting is therefore the recoverable choice; warning is not.
//
// No reserved-chord blocklist: macOS decides what it will hand out, and a
// hand-maintained list would drift from the OS with every release. The single
// source of truth for "is this chord available" is register() itself.
pub(crate) fn parse_accelerator(accelerator: &str) -> AppResult<Shortcut> {
    let shortcut = Shortcut::from_str(accelerator)
        .map_err(|_| AppError::InvalidAccelerator(accelerator.to_string()))?;
    if shortcut.mods.is_empty() {
        return Err(AppError::ModifierRequired);
    }
    Ok(shortcut)
}

// The accelerator currently registered with the OS. Cheap in-memory read; the
// settings UI hydrates from this rather than from localStorage, because this
// value (not the renderer's copy) is what wakes the window.
#[tauri::command]
pub fn get_global_hotkey(state: State<'_, AppState>) -> AppResult<String> {
    let guard = state
        .current_hotkey
        .lock()
        .map_err(|_| AppError::LockPoisoned)?;
    Ok(guard.clone())
}

// Rebind the wake chord: validate → unregister old → register new → persist,
// rolling back to the previous chord at either failure point (ADR-027
// sub-decision 2). The invariant being defended is `live == stored`: a user who
// sees a chord in settings must be able to press it, and a restart must not
// resurrect a chord they replaced.
//
// MUST stay `async`. The plugin's register/unregister dispatch onto the main
// thread and block on the reply (`run_main_thread!`), while *synchronous* Tauri
// commands already run on the main thread (see the note in show_window) — a
// sync version of this command deadlocks the app on first use. `async` puts it
// on the async runtime, where blocking on the main thread's reply is safe.
#[tauri::command]
pub async fn set_global_hotkey(app: AppHandle, accelerator: String) -> AppResult<String> {
    let next = parse_accelerator(&accelerator)?;
    let state = app.state::<AppState>();

    let previous_accel = {
        let guard = state
            .current_hotkey
            .lock()
            .map_err(|_| AppError::LockPoisoned)?;
        guard.clone()
    };
    // A previous chord that no longer parses (hand-edited DB row) simply has
    // nothing to unregister or roll back to — not an error worth blocking a
    // rebind that is most likely trying to fix exactly that.
    let previous = parse_accelerator(&previous_accel).ok();
    let shortcuts = app.global_shortcut();

    // Release the old chord first. Skipped when it is the same chord being
    // re-submitted, since unregister+register of one chord would be a no-op
    // round trip that can only fail.
    if previous_accel != accelerator {
        if let Some(prev) = previous {
            let _ = shortcuts.unregister(prev);
        }
        if shortcuts.register(next).is_err() {
            // Someone else owns the requested chord. Put the old one back so the
            // user is not left with no way to wake the window at all.
            let restored = previous.is_some_and(|prev| shortcuts.register(prev).is_ok());
            state.hotkey_registered.store(restored, Ordering::Relaxed);
            return Err(AppError::HotkeyUnavailable(accelerator));
        }
    }

    // Registered and live — now make it durable. If the write fails the live
    // binding no longer matches what a restart would restore, so undo the
    // registration rather than leave the two out of step.
    if let Err(e) = with_write_conn(&state, |c| {
        repo_core::settings::set_global_hotkey(c, &accelerator)
    }) {
        if previous_accel != accelerator {
            let _ = shortcuts.unregister(next);
            let restored = previous.is_some_and(|prev| shortcuts.register(prev).is_ok());
            state.hotkey_registered.store(restored, Ordering::Relaxed);
        }
        return Err(e);
    }

    {
        let mut guard = state
            .current_hotkey
            .lock()
            .map_err(|_| AppError::LockPoisoned)?;
        *guard = accelerator.clone();
    }
    state.hotkey_registered.store(true, Ordering::Relaxed);
    Ok(accelerator)
}

// ── Draft inbox (PRD §10.3) — Tauri-only, never exposed via MCP ──────────────
// promote / edit / discard are omar-driven actions; the MCP server has no path
// to them (and no `repo-write` dependency). list / count are reads.

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromoteResult {
    inserted_asset_id: String,
    inserted_asset_type: DraftTargetType,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAck {
    ok: bool,
    updated_at: String,
}

#[derive(Serialize)]
pub struct OkAck {
    ok: bool,
}

#[tauri::command]
pub fn list_drafts(
    state: State<'_, AppState>,
    status: Option<DraftStatus>,
    target_type: Option<DraftTargetType>,
    limit: Option<i64>,
) -> AppResult<Vec<DraftSummary>> {
    let limit = limit
        .unwrap_or(DRAFT_LIST_DEFAULT_LIMIT)
        .clamp(1, DRAFT_LIST_LIMIT_MAX);
    with_conn(&state, |c| c.list_drafts(status, target_type, limit))
}

#[tauri::command]
pub fn count_pending_drafts(state: State<'_, AppState>) -> AppResult<u32> {
    with_conn(&state, repo_core::count_pending_drafts)
}

// Full-payload read backing the inbox edit flow (PRD §10.3 update_draft "UI
// 编辑保存"). list_drafts deliberately ships only a lossy preview, while
// update_draft is a full-replacement write — so the editor must hydrate the
// stored payload first or it would truncate content / drop phase_id & scene_id.
#[tauri::command]
pub fn get_draft(state: State<'_, AppState>, id: String) -> AppResult<Draft> {
    with_conn(&state, |c| {
        c.get_draft(&id)?
            .ok_or_else(|| RepoError::DraftNotFound(id.clone()))
    })
}

#[tauri::command]
pub fn promote_draft(
    state: State<'_, AppState>,
    id: String,
    override_payload: Option<DraftPayload>,
    group_kind: Option<String>,
) -> AppResult<PromoteResult> {
    let outcome = with_write_conn(&state, |c| {
        repo_write::promote::promote_draft(
            c,
            &id,
            PromoteOptions {
                override_payload,
                group_kind,
            },
        )
    })?;
    Ok(PromoteResult {
        inserted_asset_id: outcome.asset_id,
        inserted_asset_type: outcome.target_type,
    })
}

#[tauri::command]
pub fn update_draft(
    state: State<'_, AppState>,
    id: String,
    payload: DraftPayload,
) -> AppResult<UpdateAck> {
    let updated_at = with_write_conn(&state, |c| {
        c.update_draft(&id, &payload)?;
        // Re-read inside the same lock so the ack carries the row's authoritative
        // updated_at rather than a clock value the renderer can't trust.
        let draft = c
            .get_draft(&id)?
            .ok_or_else(|| RepoError::DraftNotFound(id.clone()))?;
        Ok(draft.updated_at.to_rfc3339())
    })?;
    Ok(UpdateAck {
        ok: true,
        updated_at,
    })
}

#[tauri::command]
pub fn discard_draft(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| c.mark_discarded(&id))?;
    Ok(OkAck { ok: true })
}

// Reverse a discard (A1-04 / D-5 撤销). Flips a discarded draft back to pending;
// rejects if the dedup slot was re-staged (RepoError::DuplicateDraft) or the row
// is missing / already pending — the renderer surfaces the message.
#[tauri::command]
pub fn restore_draft(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| c.mark_restored(&id))?;
    Ok(OkAck { ok: true })
}

// ── Macro direct editing (plan asset-editing-and-adaptive-layout §0 Q2/Q6) ────
// omar-driven create / update / delete / reorder of macro assets. Tauri-only:
// the MCP server has no repo-write dependency and can only stage drafts.

#[tauri::command]
pub fn create_macro(
    state: State<'_, AppState>,
    name: String,
    content: String,
    scene_id: Option<String>,
) -> AppResult<Macro> {
    with_write_conn(&state, |c| {
        repo_write::create_macro(c, &name, &content, scene_id.as_deref())
    })
}

#[tauri::command]
pub fn update_macro(
    state: State<'_, AppState>,
    id: String,
    name: String,
    content: String,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_macro(c, &id, &name, &content)
    })?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn delete_macro(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_macro(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_macros(state: State<'_, AppState>, ordered_ids: Vec<String>) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::reorder_macros(c, &ordered_ids))?;
    Ok(OkAck { ok: true })
}

// ── Modifier direct editing (plan asset-editing-and-adaptive-layout §0 Q2/Q6,
// decision D-a) ───────────────────────────────────────────────────────────────
// omar-driven create / update / delete / reorder of modifier assets. Tauri-only:
// the MCP server has no repo-write dependency and can only stage drafts. Reorder
// is scoped to a single group_kind quadrant.

#[tauri::command]
pub fn create_modifier(
    state: State<'_, AppState>,
    name: String,
    content: String,
    group_kind: String,
) -> AppResult<Modifier> {
    with_write_conn(&state, |c| {
        repo_write::create_modifier(c, &name, &content, &group_kind)
    })
}

// `group_kind` is the P3-6 quadrant-move remedy (ADR-015 decision iii picks the
// quadrant at promote time; this lets omar fix a wrong pick). Omitted = the
// legacy name/content-only edit.
#[tauri::command]
pub fn update_modifier(
    state: State<'_, AppState>,
    id: String,
    name: String,
    content: String,
    group_kind: Option<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_modifier(c, &id, &name, &content, group_kind.as_deref())
    })?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn delete_modifier(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_modifier(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_modifiers(
    state: State<'_, AppState>,
    group_kind: String,
    ordered_ids: Vec<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::reorder_modifiers(c, &group_kind, &ordered_ids)
    })?;
    Ok(OkAck { ok: true })
}

// ── AlignmentPhrase direct editing (plan asset-editing-and-adaptive-layout §0
// Q2/Q6, decision D-c) ──────────────────────────────────────────────────────
// omar-driven create / update / delete / reorder of alignment-phrase assets.
// Tauri-only: the MCP server has no repo-write dependency and can only stage
// drafts. Reorder is scoped to a single phase; delete refuses the phase default
// (B2: alignment phrases are the protocol layer, every phase keeps one default).

// `coordinates` is optional on the wire so a caller that only knows about
// name/content (every call site before ADR-029) keeps working unchanged: absent
// means an opening phrase with no coordinates, which is what those callers were
// creating implicitly all along.
#[tauri::command]
pub fn create_alignment_phrase(
    state: State<'_, AppState>,
    phase_id: String,
    name: String,
    content: String,
    coordinates: Option<AlignmentPhraseCoordinates>,
) -> AppResult<AlignmentPhrase> {
    let coords = coordinates.unwrap_or_default();
    with_write_conn(&state, |c| {
        repo_write::create_alignment_phrase(c, &phase_id, &name, &content, &coords)
    })
}

// Both optional args mean "the caller said nothing", which is NOT the same as
// "the caller said empty". `notes` absent leaves the existing note alone (it is
// the companion of a content revision, not a field every edit rewrites — 06-prd
// §6.6); `coordinates` absent leaves `kind` and all four coordinate columns
// alone, which is what keeps the plain name/content editor from demoting a live
// cue to an opening phrase without anyone asking it to.
#[tauri::command]
pub fn update_alignment_phrase(
    state: State<'_, AppState>,
    id: String,
    name: String,
    content: String,
    notes: Option<String>,
    coordinates: Option<AlignmentPhraseCoordinates>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_alignment_phrase(
            c,
            &id,
            &name,
            &content,
            notes.as_deref(),
            coordinates.as_ref(),
        )
    })?;
    Ok(OkAck { ok: true })
}

// ── Alignment coordinate axes (ADR-029) ──────────────────────────────────────
// The value lists behind the three coordinate axes. Not assets: no trash, no
// deprecation, hard delete. The list read carries the two reference counts the
// delete confirmation needs, so no separate count command exists — the moment
// you need the counts is always the moment you already needed the list
// (06-prd §6.6-bis).

#[tauri::command]
pub fn list_alignment_axis_values(
    state: State<'_, AppState>,
) -> AppResult<Vec<AlignmentAxisValueWithRefs>> {
    with_conn(&state, repo::list_alignment_axis_values)
}

#[tauri::command]
pub fn create_alignment_axis_value(
    state: State<'_, AppState>,
    axis: String,
    name: String,
    hint: Option<String>,
) -> AppResult<AlignmentAxisValue> {
    let axis = parse_axis(&axis)?;
    with_write_conn(&state, |c| {
        repo_write::create_alignment_axis_value(c, axis, &name, hint.as_deref())
    })
}

#[tauri::command]
pub fn update_alignment_axis_value(
    state: State<'_, AppState>,
    id: String,
    name: String,
    hint: Option<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_alignment_axis_value(c, &id, &name, hint.as_deref())
    })?;
    Ok(OkAck { ok: true })
}

/// Irreversible: there is no trash for axis values. Phrases pointing at the
/// deleted value fall back to "unconstrained on that axis", trashed ones
/// included. The UI must confirm first, reporting both counts.
#[tauri::command]
pub fn delete_alignment_axis_value(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_alignment_axis_value(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_alignment_axis_values(
    state: State<'_, AppState>,
    axis: String,
    ordered_ids: Vec<String>,
) -> AppResult<OkAck> {
    let axis = parse_axis(&axis)?;
    with_write_conn(&state, |c| {
        repo_write::reorder_alignment_axis_values(c, axis, &ordered_ids)
    })?;
    Ok(OkAck { ok: true })
}

fn parse_axis(axis: &str) -> AppResult<AxisKind> {
    AxisKind::parse(axis)
        .ok_or_else(|| AppError::Repo(RepoError::Other(format!("unknown axis `{axis}`"))))
}

/// The drift ledger (ADR-029 子决策 4): how many live cues followed each opening
/// phrase, per axis, split by that phrase's last content revision. A read, and
/// only ever counts — the status dashboard must not render it as a verdict
/// (01-spec §8.1).
#[tauri::command]
pub fn summarize_drift_ledger(state: State<'_, AppState>) -> AppResult<DriftLedger> {
    with_conn(&state, repo::summarize_drift_ledger)
}

#[tauri::command]
pub fn delete_alignment_phrase(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_alignment_phrase(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_alignment_phrases(
    state: State<'_, AppState>,
    phase_id: String,
    ordered_ids: Vec<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::reorder_alignment_phrases(c, &phase_id, &ordered_ids)
    })?;
    Ok(OkAck { ok: true })
}

// P3-6: swap the phase's protocol default (delete refuses the default and create
// is always non-default, so this is the only way the default can ever change).
#[tauri::command]
pub fn set_default_alignment_phrase(
    state: State<'_, AppState>,
    phase_id: String,
    id: String,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::set_default_alignment_phrase(c, &phase_id, &id)
    })?;
    Ok(OkAck { ok: true })
}

// ── Composition direct editing (plan asset-editing-and-adaptive-layout §0 Q2/Q6,
// decision A + per-phase) ───────────────────────────────────────────────────
// omar-driven create / update / delete / reorder of composition assets. Tauri-only:
// the MCP server has no repo-write dependency and can only stage drafts. A
// composition's body is a modifier_ids array (decision D-b); reorder is scoped to a
// single phase since order_index restarts per phase.

#[tauri::command]
pub fn create_composition(
    state: State<'_, AppState>,
    phase_id: String,
    name: String,
    modifier_ids: Vec<String>,
    scene_id: Option<String>,
) -> AppResult<Composition> {
    with_write_conn(&state, |c| {
        repo_write::create_composition(c, &phase_id, &name, &modifier_ids, scene_id.as_deref())
    })
}

#[tauri::command]
pub fn update_composition(
    state: State<'_, AppState>,
    id: String,
    name: String,
    modifier_ids: Vec<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_composition(c, &id, &name, &modifier_ids)
    })?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn delete_composition(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_composition(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_compositions(
    state: State<'_, AppState>,
    phase_id: String,
    ordered_ids: Vec<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::reorder_compositions(c, &phase_id, &ordered_ids)
    })?;
    Ok(OkAck { ok: true })
}

// ── Scene phrase direct editing (plan scene-phrase-editing) ───────────────────
// omar-driven create / update / delete / reorder of scene-phrase assets. Tauri-only:
// the MCP server has no repo-write dependency and can only stage drafts. A phrase is
// bound to a scene and an OPTIONAL sub-stage; order_index restarts per
// (scene_id, sub_stage_id) partition, so reorder is scoped to one such group.

#[tauri::command]
pub fn create_phrase(
    state: State<'_, AppState>,
    scene_id: String,
    name: String,
    content: String,
    sub_stage_id: Option<String>,
) -> AppResult<Phrase> {
    with_write_conn(&state, |c| {
        repo_write::create_phrase(c, &scene_id, &name, &content, sub_stage_id.as_deref())
    })
}

#[tauri::command]
pub fn update_phrase(
    state: State<'_, AppState>,
    id: String,
    name: String,
    content: String,
    sub_stage_id: Option<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_phrase(c, &id, &name, &content, sub_stage_id.as_deref())
    })?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn delete_phrase(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_phrase(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_phrases(
    state: State<'_, AppState>,
    scene_id: String,
    sub_stage_id: Option<String>,
    ordered_ids: Vec<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::reorder_phrases(c, &scene_id, sub_stage_id.as_deref(), &ordered_ids)
    })?;
    Ok(OkAck { ok: true })
}

// Cross-scene / cross-sub-stage phrase move (ADR-022). Distinct from
// update_phrase: a pure relocation that never touches name/content and returns a
// MoveReceipt (pre-move scene/sub-stage/order_index) so the renderer can offer a
// short-lived 撤销 by re-invoking with the receipt's from_* values as target_*
// (target_order_index refills the exact vacated slot). Tauri-only — no MCP write
// face. MoveReceipt serializes camelCase via its own serde derive.
#[tauri::command]
pub fn move_phrase(
    state: State<'_, AppState>,
    id: String,
    target_scene_id: String,
    target_sub_stage_id: Option<String>,
    target_order_index: Option<i64>,
) -> AppResult<repo_write::MoveReceipt> {
    with_write_conn(&state, |c| {
        repo_write::move_phrase(
            c,
            &id,
            &target_scene_id,
            target_sub_stage_id.as_deref(),
            target_order_index,
        )
    })
}

// ── Scene / SubStage structural editing (plan scene-substage-editing) ─────────
// omar-driven create / update / delete / reorder of Scene containers and their
// SubStage groups. Tauri-only (no MCP write face). Scenes order globally; sub-
// stages order per-scene. delete_scene refuses a non-empty scene (D4); delete of
// a sub-stage unbinds its child phrases to NULL rather than cascade-deleting them.

#[tauri::command]
pub fn create_scene(
    state: State<'_, AppState>,
    name: String,
    icon: Option<String>,
    role_presets: Vec<String>,
    color: Option<String>,
) -> AppResult<Scene> {
    with_write_conn(&state, |c| {
        repo_write::create_scene(c, &name, icon.as_deref(), &role_presets, color.as_deref())
    })
}

#[tauri::command]
pub fn update_scene(
    state: State<'_, AppState>,
    id: String,
    name: String,
    icon: Option<String>,
    role_presets: Vec<String>,
    color: Option<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::update_scene(
            c,
            &id,
            &name,
            icon.as_deref(),
            &role_presets,
            color.as_deref(),
        )
    })?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn delete_scene(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_scene(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_scenes(state: State<'_, AppState>, ordered_ids: Vec<String>) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::reorder_scenes(c, &ordered_ids))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn create_sub_stage(
    state: State<'_, AppState>,
    scene_id: String,
    name: String,
) -> AppResult<SubStage> {
    with_write_conn(&state, |c| {
        repo_write::create_sub_stage(c, &scene_id, &name)
    })
}

#[tauri::command]
pub fn update_sub_stage(state: State<'_, AppState>, id: String, name: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::update_sub_stage(c, &id, &name))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn delete_sub_stage(state: State<'_, AppState>, id: String) -> AppResult<OkAck> {
    with_write_conn(&state, |c| repo_write::delete_sub_stage(c, &id))?;
    Ok(OkAck { ok: true })
}

#[tauri::command]
pub fn reorder_sub_stages(
    state: State<'_, AppState>,
    scene_id: String,
    ordered_ids: Vec<String>,
) -> AppResult<OkAck> {
    with_write_conn(&state, |c| {
        repo_write::reorder_sub_stages(c, &scene_id, &ordered_ids)
    })?;
    Ok(OkAck { ok: true })
}

// ── Trash (ADR-028 P0) ────────────────────────────────────────────────────────
// Every `delete_*` above is now an in-place `deleted_at` stamp, so these three
// commands are the rest of that story: put one row back, look at what is in the
// trash, and destroy it all. Restore and purge are writes and pay the schema
// guard; the listing is a plain read that only the settings page performs, so it
// costs the C1 wake budget nothing.

/// Clear an asset's `deleted_at`. Restoring an already-live asset is a no-op.
#[tauri::command]
pub fn restore_asset(state: State<'_, AppState>, kind: String, id: String) -> AppResult<OkAck> {
    let kind = AssetKind::from_str(&kind)
        .ok_or_else(|| AppError::Repo(RepoError::Other(format!("unknown asset kind `{kind}`"))))?;
    with_write_conn(&state, |c| repo_write::restore_asset(c, kind, &id))?;
    Ok(OkAck { ok: true })
}

/// Everything currently in the trash, newest deletion first.
#[tauri::command]
pub fn list_trash(state: State<'_, AppState>) -> AppResult<Vec<TrashEntry>> {
    with_conn(&state, repo_core::list_trash)
}

/// Destroy the trash for real, and with it the usage records that lost their
/// target. Irreversible — the UI must confirm before calling this.
#[tauri::command]
pub fn purge_trash(state: State<'_, AppState>) -> AppResult<repo_write::PurgeSummary> {
    with_write_conn(&state, repo_write::purge_trash)
}

// ── Data import / export (PRD §6.9 / §7.5) ────────────────────────────────────
// Full-fidelity local JSON backup + restore. The frontend uses the dialog plugin
// to pick a path; the file read/write itself happens here in Rust (std::fs) so we
// need no fs-plugin scope grant. export is a read; import is a wipe-and-restore
// write (strategy D1=A) and pays the schema-drift guard like every write path.
// Both stay entirely on-disk — no network (A2).

// Both are `async` for one reason and it is not concurrency: a *synchronous*
// Tauri command runs on the main thread (see the note in show_window), so a
// multi-megabyte export or a wipe-and-restore import froze the whole window for
// its duration — no repaint, no spinner, the OS beachball. `async` moves the
// body onto the async runtime's thread pool, leaving the main thread free to
// draw. There is no `.await` inside either body and the connection mutex is
// therefore never held across a suspension point; the guard lives and dies
// inside one uninterrupted stretch of work.
#[tauri::command]
pub async fn export_data(state: State<'_, AppState>, path: String) -> AppResult<()> {
    let json = with_conn(&state, repo_core::export_json)?;
    std::fs::write(&path, json).map_err(repo_core::RepoError::from)?;
    Ok(())
}

#[tauri::command]
pub async fn import_data(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<repo_write::ImportSummary> {
    let json = std::fs::read_to_string(&path).map_err(repo_core::RepoError::from)?;
    let guard = state.conn.lock().map_err(|_| AppError::LockPoisoned)?;
    import_with_backup(&guard, &state.db_path, &json)
}

// Snapshot-then-restore under a caller-held lock. Split out from the command so
// it's unit-testable without a live `State`. Fail-safe: the pre-import snapshot
// runs before the wipe-and-restore (import_json truncates every asset table,
// strategy D1=A), and any snapshot failure aborts the import — the caller keeps
// its intact DB rather than losing data to a half-restore.
fn import_with_backup(
    conn: &Connection,
    db_path: &std::path::Path,
    json: &str,
) -> AppResult<repo_write::ImportSummary> {
    let backups_dir = repo_core::backups_dir_for(db_path);
    // RepoError -> AppError via `?`; surfaces to the renderer as "backup
    // failed" so the user knows the import did NOT run. `Unchanged` is as good
    // as `Written`: it means the identical bytes are already on disk under this
    // prefix, so the restore path the user needs exists either way.
    repo_core::snapshot(conn, &backups_dir, repo_core::PREFIX_PRE_IMPORT)?;
    Ok(guard_schema_then(conn, |c| {
        repo_write::import_json(c, json)
    })?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use repo_core::db;

    fn migrated_conn() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("prompt-hub.db");
        let conn = db::open_and_migrate(&path).expect("migrate");
        (dir, conn)
    }

    // ── Accelerator validation (ADR-027 sub-decision 2) ──────────────────────
    // The register/rollback path itself needs a live Tauri app and an OS that
    // can hand out chords, so it belongs to the G3 manual gate. What IS
    // testable here is the gate in front of it — and the modifier rule is the
    // one whose failure mode is unrecoverable.

    #[test]
    fn parse_accelerator_accepts_the_shipped_default() {
        let parsed = parse_accelerator(repo_core::settings::DEFAULT_GLOBAL_HOTKEY)
            .expect("the shipped default must parse");
        assert!(!parsed.mods.is_empty());
    }

    #[test]
    fn parse_accelerator_rejects_a_bare_key() {
        // A modifier-less global chord swallows that key in every app, and the
        // only escape is the window this key was supposed to open.
        let err = parse_accelerator("Space").expect_err("bare key must be rejected");
        assert!(
            matches!(err, AppError::ModifierRequired),
            "expected ModifierRequired, got {err:?}"
        );
    }

    #[test]
    fn parse_accelerator_rejects_gibberish() {
        let err = parse_accelerator("Ctrl+NotAKey").expect_err("unknown key must be rejected");
        assert!(
            matches!(err, AppError::InvalidAccelerator(_)),
            "expected InvalidAccelerator, got {err:?}"
        );
    }

    #[test]
    fn parse_accelerator_accepts_multi_modifier_chords() {
        for accel in ["Ctrl+Shift+P", "CommandOrControl+Alt+K", "Alt+Backquote"] {
            assert!(
                parse_accelerator(accel).is_ok(),
                "{accel} should be a valid binding"
            );
        }
    }

    #[test]
    fn stored_default_hotkey_is_registerable() {
        // Guards the seam between the SQL seed and the code fallback: if the
        // migration ever seeds a value the parser rejects, the app boots with
        // no wake key at all and the failure looks like an OS conflict.
        let (_dir, conn) = migrated_conn();
        let stored = repo_core::settings::global_hotkey(&conn).expect("read seeded hotkey");
        assert_eq!(stored, repo_core::settings::DEFAULT_GLOBAL_HOTKEY);
        assert!(parse_accelerator(&stored).is_ok());
    }

    fn pre_import_backup_count(db_path: &std::path::Path) -> usize {
        let dir = repo_core::backups_dir_for(db_path);
        std::fs::read_dir(&dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .filter(|p| {
                        p.extension().is_some_and(|x| x == "db")
                            && p.file_name()
                                .and_then(|n| n.to_str())
                                .is_some_and(|n| n.starts_with("pre-import-"))
                    })
                    .count()
            })
            .unwrap_or(0)
    }

    #[test]
    fn import_writes_a_pre_import_backup_then_restores() {
        let (dir, conn) = migrated_conn();
        let db_path = dir.path().join("prompt-hub.db");
        // A minimal valid export bundle round-trips through import_json.
        let json = repo_core::export_json(&conn).expect("export current db");

        assert_eq!(pre_import_backup_count(&db_path), 0, "clean start");
        let summary =
            import_with_backup(&conn, &db_path, &json).expect("import with backup succeeds");
        // The import ran (summary is produced) AND a snapshot was written first.
        let _ = summary;
        assert_eq!(
            pre_import_backup_count(&db_path),
            1,
            "import must leave exactly one pre-import snapshot"
        );
    }

    #[test]
    fn import_aborts_when_backup_fails() {
        let (_dir, conn) = migrated_conn();
        let json = repo_core::export_json(&conn).expect("export");

        // Point db_path at a *fresh* dir whose backups/ slot we pre-occupy with a
        // regular file, so snapshot()'s create_dir_all fails — the import must NOT
        // proceed. (Using the migrated dir would find backups/ already a real dir.)
        let blocked = tempfile::tempdir().expect("tempdir");
        let db_path = blocked.path().join("prompt-hub.db");
        let backups = repo_core::backups_dir_for(&db_path);
        std::fs::write(&backups, b"blocker").expect("occupy backups path with a file");

        let err = import_with_backup(&conn, &db_path, &json)
            .expect_err("backup failure must abort import");
        // Surfaces as a repo/io error, not a silent success.
        assert!(
            matches!(err, AppError::Repo(_)),
            "expected a Repo error from the failed snapshot, got {err:?}"
        );
    }

    #[test]
    fn hide_gate_hides_in_invoke_mode_and_stays_in_organize_mode() {
        // 调用态 (None legacy / Some(false)) hides; 整理态 (Some(true)) stays.
        assert!(hide_after_copy(None), "legacy callers keep 复制即隐藏");
        assert!(hide_after_copy(Some(false)), "invoke mode hides");
        assert!(
            !hide_after_copy(Some(true)),
            "organize mode keeps the window"
        );
    }

    #[test]
    fn schema_guard_runs_closure_on_current_schema() {
        let (_dir, conn) = migrated_conn();
        let out = guard_schema_then(&conn, |_| Ok(42)).expect("guard passes");
        assert_eq!(out, 42);
    }

    #[test]
    fn schema_guard_rejects_drifted_schema_before_running_closure() {
        let (_dir, conn) = migrated_conn();
        // Simulate the DB being migrated to a newer version under our long-lived
        // connection. Use latest+1 so the test holds regardless of current latest.
        let stale = db::latest_version() + 1;
        conn.pragma_update(None, "user_version", stale)
            .expect("set drifted version");

        let mut ran = false;
        let err = guard_schema_then(&conn, |_| {
            ran = true;
            Ok::<(), RepoError>(())
        })
        .expect_err("drifted schema must be rejected");

        assert!(!ran, "closure must not run when the schema has drifted");
        assert!(
            matches!(err, RepoError::SchemaVersionMismatch { found, .. } if found == stale),
            "got {err:?}"
        );
    }
}

fn with_website_write<F>(state: &State<'_, AppState>, action: F) -> AppResult<()>
where
    F: FnOnce(&Connection) -> repo_core::RepoResult<()>,
{
    with_write_conn(state, |c| {
        repo_write::websites::ensure_websites_editable(c)?;
        action(c)
    })
}

#[tauri::command]
pub fn list_websites(
    state: State<'_, AppState>,
) -> AppResult<repo_write::websites::WebsiteWorkspace> {
    with_conn(&state, repo_write::websites::website_workspace)
}
#[tauri::command]
pub fn save_website(
    state: State<'_, AppState>,
    input: repo_core::websites::WebsiteInput,
) -> AppResult<()> {
    with_website_write(&state, |c| repo_write::websites::save_website(c, input))
}
#[tauri::command]
pub fn delete_website(state: State<'_, AppState>, id: String) -> AppResult<()> {
    with_website_write(&state, |c| repo_write::websites::delete_website(c, &id))
}
#[tauri::command]
pub fn restore_website(state: State<'_, AppState>, id: String) -> AppResult<()> {
    with_website_write(&state, |c| repo_write::websites::restore_website(c, &id))
}
#[tauri::command]
pub fn save_website_group(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
) -> AppResult<()> {
    with_website_write(&state, |c| {
        repo_write::websites::save_website_group(c, id, &name)
    })
}
#[tauri::command]
pub fn delete_website_group(state: State<'_, AppState>, id: String) -> AppResult<()> {
    with_website_write(&state, |c| {
        repo_write::websites::delete_website_group(c, &id)
    })
}
#[tauri::command]
pub fn reorder_websites(
    state: State<'_, AppState>,
    group_id: Option<String>,
    ordered_ids: Vec<String>,
) -> AppResult<()> {
    with_website_write(&state, |c| {
        repo_write::websites::reorder_websites(c, group_id, &ordered_ids)
    })
}
#[tauri::command]
pub fn reorder_website_groups(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> AppResult<()> {
    with_website_write(&state, |c| {
        repo_write::websites::reorder_website_groups(c, &ordered_ids)
    })
}
#[tauri::command]
pub async fn open_website(state: State<'_, AppState>, id: String) -> AppResult<()> {
    // Resolve by ID, then release the database lock before handing off to the OS.
    let url = with_conn(&state, |c| repo_core::websites::website_url(c, &id))?;
    tauri::async_runtime::spawn_blocking(move || tauri_plugin_opener::open_url(url, None::<&str>))
        .await
        .map_err(|e| RepoError::Other(format!("打开浏览器失败：{e}")))?
        .map_err(|e| RepoError::Other(format!("打开浏览器失败：{e}")))?;
    Ok(())
}
#[tauri::command]
pub fn role_hub_imported(state: State<'_, AppState>) -> AppResult<bool> {
    with_conn(&state, |c| {
        Ok(
            c.query_row("SELECT EXISTS(SELECT 1 FROM role_hub_state)", [], |r| {
                r.get(0)
            })?,
        )
    })
}

#[tauri::command]
pub fn list_role_hub(
    state: State<'_, AppState>,
) -> AppResult<repo_write::role_hub::RoleHubCatalog> {
    with_conn(&state, repo_write::role_hub::list_role_hub)
}

#[tauri::command]
pub async fn import_role_hub_index(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<repo_write::role_hub::RoleHubCatalog> {
    // Stop an oversized file while reading, including a file changed after selection.
    let json = tauri::async_runtime::spawn_blocking(move || -> repo_core::RepoResult<String> {
        use std::io::Read;
        const MAX_BYTES: usize = 8 * 1024 * 1024;
        let file = std::fs::File::open(path)?;
        if !file.metadata()?.is_file() {
            return Err(RepoError::Other("请选择本机的 JSON 文件".into()));
        }
        let mut buffer = Vec::new();
        file.take(MAX_BYTES as u64 + 1).read_to_end(&mut buffer)?;
        if buffer.len() > MAX_BYTES {
            return Err(RepoError::Other("目录文件超过 8 MiB".into()));
        }
        String::from_utf8(buffer).map_err(|_| RepoError::Other("目录文件须为 UTF-8 编码".into()))
    })
    .await
    .map_err(|_| RepoError::Other("读取角色目录失败".into()))??;
    with_write_conn(&state, |conn| {
        repo_write::role_hub::import_role_hub_index(conn, &json)
    })
}

#[tauri::command]
pub fn record_resource_use(state: State<'_, AppState>, id: String) -> AppResult<()> {
    with_write_conn(&state, |conn| {
        repo_write::role_hub::record_resource_use(conn, &id)
    })
}

#[tauri::command]
pub async fn open_resource(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let url = with_conn(&state, |conn| {
        use rusqlite::OptionalExtension;
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM resources WHERE id=?1 AND kind='link' AND active=1",
                [&id],
                |row| row.get(0),
            )
            .optional()?;
        repo_core::websites::normalize_url(
            &value.ok_or_else(|| RepoError::Other("找不到这个网址".into()))?,
        )
    })?;
    tauri::async_runtime::spawn_blocking(move || tauri_plugin_opener::open_url(url, None::<&str>))
        .await
        .map_err(|e| RepoError::Other(format!("打开浏览器失败：{e}")))?
        .map_err(|e| RepoError::Other(format!("打开浏览器失败：{e}")))?;
    with_write_conn(&state, |conn| {
        repo_write::role_hub::record_resource_use(conn, &id)
    })
}

// ADR-033: the skill index. Read, import the index file, log a use, pin.
#[tauri::command]
pub fn list_skills(state: State<'_, AppState>) -> AppResult<Vec<repo_core::skills::Skill>> {
    with_conn(&state, repo_core::skills::list_skills)
}
#[tauri::command]
pub fn import_skill_index(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<repo_write::skills::SkillImportSummary> {
    let json = std::fs::read_to_string(&path).map_err(repo_core::RepoError::from)?;
    with_write_conn(&state, |c| repo_write::skills::import_skill_index(c, &json))
}
// Same contract as `record_usage`: the use is logged either way, and the
// window hides after the flash unless the copy came from organize mode.
#[tauri::command]
pub fn record_skill_use(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
    suppress_hide: Option<bool>,
) -> AppResult<()> {
    with_conn(&state, |c| repo_write::skills::record_skill_use(c, &id))?;
    schedule_hide_after_copy(&state, &app, suppress_hide);
    Ok(())
}
#[tauri::command]
pub fn set_skill_pin(
    state: State<'_, AppState>,
    id: String,
    pin_slot: Option<i64>,
) -> AppResult<Vec<repo_core::skills::Skill>> {
    with_write_conn(&state, |c| {
        repo_write::skills::set_skill_pin(c, &id, pin_slot)
    })
}
// I-02 (M-01): panorama layout. The list hides rows of trashed assets; the
// write returns the full list so the caller can show who lost a pin slot.
#[tauri::command]
pub fn list_panorama_placements(
    state: State<'_, AppState>,
) -> AppResult<Vec<repo_core::panorama::PanoramaPlacement>> {
    with_conn(&state, repo_core::panorama::list_panorama_placements)
}
#[tauri::command]
pub fn set_panorama_placement(
    state: State<'_, AppState>,
    input: repo_core::panorama::PanoramaPlacement,
) -> AppResult<Vec<repo_core::panorama::PanoramaPlacement>> {
    with_write_conn(&state, |c| {
        repo_write::panorama::set_panorama_placement(c, input)
    })
}
