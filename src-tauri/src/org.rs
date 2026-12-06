// Read the local checkout. The webview cannot supply a filesystem path.
use crate::AppState;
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
    window.hide().map_err(|error| error.to_string())
}
