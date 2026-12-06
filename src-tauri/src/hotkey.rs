use std::str::FromStr;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::AppState;

pub(crate) fn parse_accelerator(value: &str) -> Result<Shortcut, String> {
    let shortcut = Shortcut::from_str(value).map_err(|_| "快捷键格式无效".to_string())?;
    if shortcut.mods.is_empty() {
        return Err("快捷键需要至少一个修饰键".into());
    }
    Ok(shortcut)
}

#[derive(serde::Serialize)]
pub struct Hotkey {
    accelerator: String,
    registered: bool,
}

#[tauri::command]
pub fn get_global_hotkey(state: State<'_, AppState>) -> Result<Hotkey, String> {
    let accelerator = state
        .current_hotkey
        .lock()
        .map_err(|error| error.to_string())?;
    Ok(Hotkey {
        accelerator: accelerator.clone(),
        registered: state.hotkey_registered.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub async fn set_global_hotkey(app: AppHandle, accelerator: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let next = parse_accelerator(&accelerator)?;
        let state = app.state::<AppState>();
        let mut current = state
            .current_hotkey
            .lock()
            .map_err(|error| error.to_string())?;
        let registered = state.hotkey_registered.load(Ordering::Relaxed);
        let previous = registered
            .then(|| parse_accelerator(&current).ok())
            .flatten();
        if previous == Some(next) {
            return Ok(());
        }
        let shortcuts = app.global_shortcut();
        if let Some(previous) = previous {
            shortcuts
                .unregister(previous)
                .map_err(|error| error.to_string())?;
        }
        let restore = || {
            let restored = previous.is_some_and(|shortcut| shortcuts.register(shortcut).is_ok());
            state.hotkey_registered.store(restored, Ordering::Relaxed);
        };
        if shortcuts.register(next).is_err() {
            restore();
            return Err("快捷键不可用，请选择其他组合".into());
        }
        let saved = state
            .conn
            .lock()
            .map_err(|error| error.to_string())
            .and_then(|conn| {
                repo_core::settings::set_global_hotkey(&conn, &accelerator)
                    .map_err(|error| error.to_string())
            });
        if let Err(error) = saved {
            let _ = shortcuts.unregister(next);
            restore();
            return Err(error);
        }
        *current = accelerator;
        state.hotkey_registered.store(true, Ordering::Relaxed);
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}
