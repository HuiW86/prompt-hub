// Read the local checkout. The webview cannot supply a filesystem path.
use crate::commands::AppState;
use repo_write::org_usage::{self, UsageInput, UsageReport, UsageSurface};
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

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionedCatalog {
    schema_version: u32,
    library: String,
    generation: String,
    rows: Vec<serde_json::Value>,
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum CatalogFile {
    Legacy(Vec<serde_json::Value>),
    Versioned(VersionedCatalog),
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

fn read_catalog(root: &Path, known_revision: Option<&str>) -> Result<Option<Catalog>, String> {
    let revision = checkout_revision(root)?;
    if revision.is_some() && revision.as_deref() == known_revision {
        return Ok(None);
    }
    let mut rows = Vec::new();
    let mut generations = Vec::new();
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
        let catalog_file = serde_json::from_reader(file).map_err(|e| format!("{name}: {e}"))?;
        let items = match catalog_file {
            CatalogFile::Legacy(items) => items,
            CatalogFile::Versioned(catalog) => {
                if catalog.schema_version != 1
                    || catalog.library != name
                    || !matches!(name, "roles" | "prompts")
                    || catalog.generation.len() != 64
                    || !catalog
                        .generation
                        .bytes()
                        .all(|byte| byte.is_ascii_hexdigit())
                {
                    return Err(format!("{name}: invalid catalog envelope"));
                }
                if catalog
                    .rows
                    .iter()
                    .any(|row| !row["properties"].is_object())
                {
                    return Err(format!("{name}: missing catalog properties"));
                }
                generations.push(catalog.generation);
                catalog.rows
            }
        };
        for mut item in items {
            item.as_object_mut()
                .ok_or_else(|| format!("{name}: expected object"))?
                .insert("kind".into(), name.into());
            rows.push(item);
        }
    }
    if !generations.is_empty() && (generations.len() != 2 || generations[0] != generations[1]) {
        return Err("Catalog requires roles and prompts from the same generation".into());
    }
    if revision.is_some() && checkout_revision(root)? != revision {
        return Err("Catalog changed while loading; retry".into());
    }
    Ok(Some(Catalog { revision, rows }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn write_versioned(root: &Path, library: &str, generation: &str, version: u32) {
        fs::write(
            root.join("catalog").join(format!("{library}.json")),
            json!({
                "schemaVersion": version,
                "library": library,
                "generation": generation.repeat(64),
                "rows": [{ "id": library, "properties": { "名称": "测试" } }],
            })
            .to_string(),
        )
        .unwrap();
    }

    #[test]
    fn reads_only_complete_matching_catalog_generations() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("catalog")).unwrap();
        write_versioned(root.path(), "prompts", "a", 1);
        assert!(read_catalog(root.path(), None).is_err());
        write_versioned(root.path(), "roles", "b", 1);
        assert!(read_catalog(root.path(), None).is_err());
        write_versioned(root.path(), "roles", "a", 2);
        assert!(read_catalog(root.path(), None).is_err());
        write_versioned(root.path(), "roles", "a", 1);
        let result = read_catalog(root.path(), None).unwrap().unwrap();
        assert_eq!(result.rows.len(), 2);
        assert_eq!(result.rows[0]["kind"], "prompts");
        assert_eq!(result.rows[1]["kind"], "roles");
        assert_eq!(result.rows[0]["properties"]["名称"], "测试");
    }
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
