// Disposable #70 prototype. The host selects the input file, never the webview.
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Listener, Manager};

#[derive(Deserialize, Serialize)]
pub(crate) struct Entry {
    id: String,
    #[serde(rename(deserialize = "名称"))]
    title: String,
    #[serde(rename(deserialize = "正文"))]
    body: String,
}

#[tauri::command]
pub(crate) fn catalog() -> Result<Option<Vec<Entry>>, String> {
    let Some(path) = std::env::var_os("PROMPT_HUB_SPIKE_CATALOG") else {
        return Ok(None);
    };
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    serde_json::from_reader(file)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn show_library(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("library").ok_or("missing library")?;
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|e| e.to_string())?;
    if let Some(hud) = app.get_webview_window("main") {
        hud.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Launch a single surface in a reproducible appearance without changing the user's system settings.
pub(crate) fn preview(app: &AppHandle) -> tauri::Result<()> {
    if std::env::var_os("PROMPT_HUB_SPIKE_OBSERVE").is_some() {
        app.listen("m4-observation", |event| {
            println!("M4_OBSERVATION {}", event.payload());
        });
    }
    let Ok(label) = std::env::var("PROMPT_HUB_SPIKE_PREVIEW") else {
        return Ok(());
    };
    if let Some(window) = app.get_webview_window(&label) {
        let theme = match std::env::var("PROMPT_HUB_SPIKE_THEME").as_deref() {
            Ok("dark") => Some(tauri::Theme::Dark),
            Ok("light") => Some(tauri::Theme::Light),
            _ => None,
        };
        app.set_theme(theme);
        window.show()?;
        window.set_focus()?;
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
        return Some(
            [
                color.redComponent(),
                color.greenComponent(),
                color.blueComponent(),
            ]
            .map(|component| (component * 255.0).round() as u8),
        );
    }
    #[cfg(not(target_os = "macos"))]
    None
}
