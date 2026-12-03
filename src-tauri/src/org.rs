// Read the local checkout. The webview cannot supply a filesystem path.
use std::fs::File;
use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;
use tauri::{AppHandle, Emitter, Manager};

#[derive(serde::Serialize)]
pub struct Catalog {
    revision: Option<String>,
    rows: Vec<serde_json::Value>,
}

fn checkout_revision(root: &Path) -> Result<Option<String>, String> {
    if !root.join(".git").exists() {
        return Ok(None);
    }
    let result = Command::new("git")
        .args(["rev-parse", "--verify", "HEAD"])
        .current_dir(root)
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err("Cannot read the local catalog revision".into());
    }
    Ok(Some(
        String::from_utf8(result.stdout)
            .map_err(|e| e.to_string())?
            .trim()
            .to_owned(),
    ))
}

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

fn read_catalog(root: &Path, known_revision: Option<&str>) -> Result<Option<Catalog>, String> {
    let revision = checkout_revision(root)?;
    if revision.is_some() && revision.as_deref() == known_revision {
        return Ok(None);
    }
    let mut rows = Vec::new();
    for name in [
        "prompts",
        "roles",
        "stages",
        "skills",
        "resources",
        "standards",
        "gates",
        "deliverables",
        "flows",
    ] {
        let file = match File::open(root.join("catalog").join(format!("{name}.json"))) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("{name}: {e}")),
        };
        let items: Vec<serde_json::Value> =
            serde_json::from_reader(file).map_err(|e| format!("{name}: {e}"))?;
        for mut item in items {
            item.as_object_mut()
                .ok_or_else(|| format!("{name}: expected object"))?
                .insert("kind".into(), name.into());
            rows.push(item);
        }
    }
    if revision.is_some() && checkout_revision(root)? != revision {
        return Err("Catalog changed while loading; retry".into());
    }
    Ok(Some(Catalog { revision, rows }))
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
