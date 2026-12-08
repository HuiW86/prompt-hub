use std::fs::File;
use std::io::{BufReader, ErrorKind};
use std::path::Path;
use std::process::Command;

#[derive(serde::Serialize)]
pub struct Catalog {
    pub revision: Option<String>,
    pub rows: Vec<serde_json::Value>,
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

pub fn read_catalog(root: &Path, known_revision: Option<&str>) -> Result<Option<Catalog>, String> {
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
        // serde_json::from_reader on an unbuffered File issues a read syscall per
        // byte; buffer it (catalog files are read on every HUD wake).
        let catalog_file =
            serde_json::from_reader(BufReader::new(file)).map_err(|e| format!("{name}: {e}"))?;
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
