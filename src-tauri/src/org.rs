// Read the local checkout. The webview cannot supply a filesystem path.
use crate::{skill_proof, AppState};
use repo_core::catalog::{read_catalog, Catalog};
use repo_write::org_usage::{self, UsageInput, UsageReport, UsageSurface};
use tauri::{AppHandle, Emitter, Manager};

#[tauri::command]
pub async fn org_catalog(
    app: AppHandle,
    known_revision: Option<String>,
) -> Result<Option<Catalog>, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("org");
    tauri::async_runtime::spawn_blocking(move || read_catalog(&root, known_revision.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Names and versions of the skills installed under the configured skill
/// roots, plus when the organization checkout last synced (M-02 I-04). Read
/// off the main thread; nothing is executed, written or sent anywhere.
#[tauri::command]
pub async fn org_skill_inventory(app: AppHandle) -> Result<skill_proof::Inventory, String> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let roots = skill_proof::configured_roots(&data)?;
        Ok(skill_proof::scan(&roots, &data, &data.join("org")))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn org_usage_report(app: AppHandle) -> Result<UsageReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut conn = state.conn.lock().map_err(|error| error.to_string())?;
        org_usage::migrate_and_read(&mut conn).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn org_record_usage(
    app: AppHandle,
    window: tauri::WebviewWindow,
    input: UsageInput,
) -> Result<(), String> {
    let surface = match window.label() {
        "main" => UsageSurface::Hud,
        "library" => UsageSurface::Library,
        _ => return Err("Unknown organization usage surface".into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut conn = state.conn.lock().map_err(|error| error.to_string())?;
        org_usage::record(&mut conn, surface, input).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn open_org_library(app: AppHandle, id: Option<String>) -> Result<(), String> {
    let library = app
        .get_webview_window("library")
        .ok_or("library unavailable")?;
    library
        .show()
        .and_then(|_| library.set_focus())
        .map_err(|e| e.to_string())?;
    library.emit("org-open", id).map_err(|e| e.to_string())?;
    if let Some(hud) = app.get_webview_window("main") {
        hud.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[tauri::command]
pub(crate) fn system_accent() -> Option<[u8; 3]> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSColor, NSColorSpace};
        let color =
            NSColor::controlAccentColor().colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())?;
        Some(
            [
                color.redComponent(),
                color.greenComponent(),
                color.blueComponent(),
            ]
            .map(|component| (component * 255.0).round() as u8),
        )
    }
    #[cfg(not(target_os = "macos"))]
    None
}

#[tauri::command]
pub fn hide_window(window: tauri::WebviewWindow) -> Result<(), String> {
    hide(&window)
}

/// Hides a window and gives focus back to the previous app. The HUD is a
/// non-activating panel, so hiding it is enough. The library is an ordinary
/// window that activated this app, so on macOS the app is hidden too.
pub(crate) fn hide(window: &tauri::WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    if window.label() == "library" {
        window
            .app_handle()
            .run_on_main_thread(crate::macos::hide_app)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum HotkeyAction {
    HideLibrary,
    HideHud,
    WakeHud,
}

/// What the global hotkey does: a library in front is put away first, a
/// visible HUD is dismissed, otherwise the HUD wakes. A library left open
/// behind other apps does not block waking the HUD.
pub(crate) fn hotkey_action(hud_visible: bool, library_in_front: bool) -> HotkeyAction {
    if library_in_front {
        HotkeyAction::HideLibrary
    } else if hud_visible {
        HotkeyAction::HideHud
    } else {
        HotkeyAction::WakeHud
    }
}

/// Page links the catalog generator writes for Notion pages. Only these two
/// origins may be handed to the OS opener (ADR requirements D3: the app links
/// out to Notion, it never edits).
const NOTION_ORIGINS: [&str; 2] = ["https://www.notion.so/", "https://app.notion.com/"];

/// Whether `url` is a Notion page link that is safe to pass to the OS opener.
/// The trailing slash in each origin pins the host, so `www.notion.so.evil.com`
/// or `www.notion.so@evil.com` cannot pass; whitespace and control characters
/// are refused so the launcher never sees a second argument or a line break.
pub(crate) fn is_notion_url(url: &str) -> bool {
    NOTION_ORIGINS
        .iter()
        .any(|origin| url.len() > origin.len() && url.starts_with(origin))
        && !url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
}

#[tauri::command]
pub async fn open_notion_url(url: String) -> Result<(), String> {
    if !is_notion_url(&url) {
        return Err("Only Notion page links can be opened".into());
    }
    tauri::async_runtime::spawn_blocking(move || open::that(&url))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{hotkey_action, is_notion_url, HotkeyAction};

    #[test]
    fn hotkey_puts_the_front_library_away_before_touching_the_hud() {
        assert_eq!(hotkey_action(false, true), HotkeyAction::HideLibrary);
        assert_eq!(hotkey_action(true, true), HotkeyAction::HideLibrary);
        assert_eq!(hotkey_action(true, false), HotkeyAction::HideHud);
        // A library left behind other apps does not block waking the HUD.
        assert_eq!(hotkey_action(false, false), HotkeyAction::WakeHud);
    }

    #[test]
    fn accepts_notion_page_links() {
        assert!(is_notion_url(
            "https://www.notion.so/workspace/Page-c18dde0846e149479d8ae42ac3512774"
        ));
        assert!(is_notion_url(
            "https://app.notion.com/p/c18dde0846e149479d8ae42ac3512774"
        ));
    }

    #[test]
    fn rejects_other_schemes_hosts_and_injection() {
        for url in [
            "",
            "https://www.notion.so/",
            "https://app.notion.com/",
            "http://www.notion.so/page",
            "https://notion.so/page",
            "https://www.notion.so.evil.com/page",
            "https://www.notion.so@evil.com/page",
            "https://evil.com/https://www.notion.so/page",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "HTTPS://WWW.NOTION.SO/page",
            "https://www.notion.so/page --args",
            "https://www.notion.so/page\nrm",
            "https://www.notion.so/page\0",
            "https://www.notion.so/\\evil.com",
        ] {
            assert!(!is_notion_url(url), "accepted {url:?}");
        }
    }
}
