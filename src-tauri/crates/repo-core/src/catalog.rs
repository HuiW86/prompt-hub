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
    let mut generations: Vec<(&str, String)> = Vec::new();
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
                    || name == "standards"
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
                generations.push((name, catalog.generation));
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
    // Generated libraries must all come from one generation, and a generated
    // catalog always includes roles and prompts.
    if let Some((_, first)) = generations.first() {
        let has = |library: &str| generations.iter().any(|(name, _)| *name == library);
        if !has("roles") || !has("prompts") || generations.iter().any(|(_, g)| g != first) {
            return Err("Catalog requires every generated library from the same generation".into());
        }
    }
    if revision.is_some() && checkout_revision(root)? != revision {
        return Err("Catalog changed while loading; retry".into());
    }
    Ok(Some(Catalog {
        revision,
        rows: apply_skill_policy(rows),
    }))
}

// ADR-044 skill policy, mirroring src/org/skill-policy.ts so the MCP server
// and the app read the same catalog: withdrawn rows and skills that reach one
// through 来源提示词 or 依赖资源 are not output; a skill that is not enabled
// shows only its approved summary; 调用句 leaves only with a distributable skill.

/** 启用状态 or 状态 values that withdraw a row. */
const WITHDRAWN: [&str; 4] = ["已撤回", "暂不启用", "已停用", "已退役"];
/** Libraries whose rows can be taken and so can be withdrawn. */
const WITHDRAWABLE: [&str; 3] = ["prompts", "skills", "resources"];
/** Properties a not-enabled skill may still show; 用途 is kept but emptied. */
const SUMMARY_PROPERTIES: [&str; 9] = [
    "名称",
    "用途",
    "版本",
    "状态",
    "启用状态",
    "层级",
    "来源",
    "别名",
    "角色",
];
/** Fields a legacy flat skill row may still show; its body is emptied. */
const SUMMARY_LEGACY: [&str; 8] = [
    "id", "kind", "title", "body", "summary", "roleId", "roleIds", "url",
];

fn text<'a>(properties: &'a serde_json::Value, name: &str) -> &'a str {
    properties[name].as_str().map(str::trim).unwrap_or("")
}

fn has_line(properties: &serde_json::Value, name: &str) -> bool {
    text(properties, name)
        .lines()
        .any(|line| !line.trim().is_empty())
}

fn ids(value: &serde_json::Value) -> Vec<String> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn withdrawn(row: &serde_json::Value) -> bool {
    let kind = row["kind"].as_str().unwrap_or("");
    let properties = &row["properties"];
    WITHDRAWABLE.contains(&kind)
        && properties.is_object()
        && (WITHDRAWN.contains(&text(properties, "状态"))
            || WITHDRAWN.contains(&text(properties, "启用状态")))
}

fn references(row: &serde_json::Value) -> Vec<String> {
    let properties = &row["properties"];
    if properties.is_object() {
        let mut refs = ids(&properties["来源提示词"]);
        refs.extend(ids(&properties["依赖资源"]));
        refs
    } else {
        ids(&row["sourcePromptIds"])
    }
}

/** Same as evaluateSkill(meta, null).distributable. */
fn distributable(properties: &serde_json::Value) -> bool {
    let version = text(properties, "版本");
    let canonical = text(properties, "正本");
    let generated = ["plugins", ".claude-plugin"].iter().any(|dir| {
        let path = canonical.strip_prefix("./").unwrap_or(canonical);
        path == *dir || path.starts_with(&format!("{dir}/"))
    });
    text(properties, "启用状态") == "已启用"
        && text(properties, "状态") == "可用"
        && !version.is_empty()
        && text(properties, "验证版本") == version
        && has_line(properties, "证据链接")
        && !canonical.is_empty()
        && !generated
        && (!ids(&properties["依赖资源"]).is_empty() || has_line(properties, "依赖"))
}

fn visible_skill(mut row: serde_json::Value) -> serde_json::Value {
    if let Some(object) = row.as_object_mut() {
        strip_skill(object);
    }
    row
}

fn strip_skill(object: &mut serde_json::Map<String, serde_json::Value>) {
    let Some(properties) = object
        .get("properties")
        .and_then(serde_json::Value::as_object)
        .cloned()
    else {
        object.retain(|name, _| SUMMARY_LEGACY.contains(&name.as_str()));
        object.insert("body".into(), "".into());
        return;
    };
    let snapshot = serde_json::Value::Object(properties.clone());
    let mut visible = properties;
    if text(&snapshot, "启用状态") != "已启用" {
        visible.retain(|name, _| SUMMARY_PROPERTIES.contains(&name.as_str()));
        visible.insert("用途".into(), "".into());
    } else if !distributable(&snapshot) {
        visible.remove("调用句");
    }
    object.insert("properties".into(), serde_json::Value::Object(visible));
}

pub fn apply_skill_policy(rows: Vec<serde_json::Value>) -> Vec<serde_json::Value> {
    let mut rows: Vec<_> = rows.into_iter().filter(|row| !withdrawn(row)).collect();
    // A skill citing a dropped skill is dropped too, so repeat to a fixpoint.
    loop {
        let available: std::collections::HashSet<String> = rows
            .iter()
            .filter_map(|row| row["id"].as_str().map(str::to_owned))
            .collect();
        let before = rows.len();
        rows.retain(|row| {
            row["kind"] != "skills" || references(row).iter().all(|id| available.contains(id))
        });
        if rows.len() == before {
            break;
        }
    }
    rows.into_iter()
        .map(|row| {
            if row["kind"] == "skills" {
                visible_skill(row)
            } else {
                row
            }
        })
        .collect()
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

    fn skill(id: &str, extra: serde_json::Value) -> serde_json::Value {
        let mut properties = json!({
            "名称": "评审方案",
            "用途": "按约束逐条评审",
            "版本": "V1",
            "状态": "可用",
            "角色": ["role"],
            "启用状态": "已启用",
            "正本": "github.com/HuiW86/skills/review",
            "调用句": "/review",
            "依赖": "无",
            "验证版本": "V1",
            "证据链接": "https://example.invalid/evidence",
            "来源提示词": ["prompt"],
        });
        for (key, value) in extra.as_object().unwrap() {
            properties[key] = value.clone();
        }
        json!({ "id": id, "kind": "skills", "properties": properties })
    }

    fn prompt(enablement: serde_json::Value) -> serde_json::Value {
        json!({
            "id": "prompt",
            "kind": "prompts",
            "properties": { "名称": "提示词", "正文": "未授权正文", "启用状态": enablement },
        })
    }

    fn by_id<'a>(rows: &'a [serde_json::Value], id: &str) -> Option<&'a serde_json::Value> {
        rows.iter().find(|row| row["id"] == id)
    }

    #[test]
    fn keeps_a_verified_skill_with_its_invocation() {
        let rows = apply_skill_policy(vec![prompt(json!(null)), skill("ok", json!({}))]);
        assert_eq!(rows.len(), 2);
        assert_eq!(
            by_id(&rows, "ok").unwrap()["properties"]["调用句"],
            "/review"
        );
        assert_eq!(
            by_id(&rows, "ok").unwrap()["properties"]["用途"],
            "按约束逐条评审"
        );
    }

    #[test]
    fn drops_withdrawn_rows_and_skills_that_reach_them() {
        let rows = apply_skill_policy(vec![
            prompt(json!("暂不启用")),
            skill("via-prompt", json!({})),
            skill(
                "withdrawn",
                json!({ "来源提示词": [], "启用状态": "已撤回" }),
            ),
            skill(
                "via-dependency",
                json!({ "来源提示词": [], "依赖资源": ["gone"] }),
            ),
            skill(
                "via-skill",
                json!({ "来源提示词": [], "依赖资源": ["via-prompt"] }),
            ),
            json!({ "id": "legacy", "kind": "skills", "title": "旧", "sourcePromptIds": ["prompt"] }),
        ]);
        assert!(rows.is_empty(), "{rows:?}");
    }

    #[test]
    fn shows_only_the_summary_of_a_skill_that_is_not_enabled() {
        let rows = apply_skill_policy(vec![
            prompt(json!(null)),
            skill("pending", json!({ "启用状态": "待过滤" })),
            skill("missing", json!({ "启用状态": null })),
            json!({ "id": "legacy", "kind": "skills", "title": "旧", "body": "/old", "summary": "V1 · 可用", "invocation": "/old" }),
        ]);
        for id in ["pending", "missing"] {
            let properties = &by_id(&rows, id).unwrap()["properties"];
            assert_eq!(properties["用途"], "");
            for hidden in ["调用句", "正本", "来源提示词", "证据链接", "验证版本"]
            {
                assert!(properties.get(hidden).is_none(), "{id} leaks {hidden}");
            }
            assert_eq!(properties["名称"], "评审方案");
        }
        let legacy = by_id(&rows, "legacy").unwrap();
        assert_eq!(legacy["body"], "");
        assert_eq!(legacy["summary"], "V1 · 可用");
        assert!(legacy.get("invocation").is_none());
    }

    #[test]
    fn withholds_the_invocation_of_an_enabled_skill_that_is_not_verified() {
        for (id, extra) in [
            ("drift", json!({ "版本": "V2" })),
            ("no-evidence", json!({ "证据链接": "" })),
            ("no-canonical", json!({ "正本": "" })),
            ("generated", json!({ "正本": "plugins/role/skills/review" })),
            ("no-dependencies", json!({ "依赖": "" })),
            ("pending-status", json!({ "状态": "待开发" })),
        ] {
            let rows = apply_skill_policy(vec![prompt(json!(null)), skill(id, extra)]);
            let properties = &by_id(&rows, id).unwrap()["properties"];
            assert!(properties.get("调用句").is_none(), "{id} leaks 调用句");
            assert_eq!(properties["用途"], "按约束逐条评审");
        }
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

    #[test]
    fn reads_every_generated_library_and_rejects_mixed_generations() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("catalog")).unwrap();
        for library in ["prompts", "roles", "stages", "gates"] {
            write_versioned(root.path(), library, "a", 1);
        }
        let result = read_catalog(root.path(), None).unwrap().unwrap();
        assert_eq!(result.rows.len(), 4);
        assert_eq!(result.rows[3]["kind"], "gates");
        write_versioned(root.path(), "gates", "b", 1);
        assert!(read_catalog(root.path(), None).is_err());
        // A generated library without roles and prompts is incomplete.
        fs::remove_file(root.path().join("catalog/roles.json")).unwrap();
        write_versioned(root.path(), "gates", "a", 1);
        assert!(read_catalog(root.path(), None).is_err());
    }
}
