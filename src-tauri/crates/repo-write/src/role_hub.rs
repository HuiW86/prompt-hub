//! Read-only catalog replaced by a single, validated local file (ADR-035).
use crate::skills::{apply_entries, validate_entries, SkillIndexEntry};
use chrono::Utc;
use regex::Regex;
use repo_core::{
    skills::{list_skills, Skill},
    RepoError, RepoResult,
};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, sync::OnceLock};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Index {
    kind: String,
    version: u32,
    roles: Vec<Role>,
    skills: Vec<SkillIndexEntry>,
    resources: Vec<Resource>,
    capabilities: Vec<Capability>,
    org_commons: Vec<CommonGroup>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleHubCatalog {
    pub imported_at: Option<String>,
    pub imported: bool,
    pub roles: Vec<Role>,
    pub skills: Vec<Skill>,
    pub resources: Vec<Resource>,
    pub capabilities: Vec<Capability>,
    pub org_commons: Vec<CommonGroup>,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Role {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub links: Vec<Link>,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Link {
    pub kind: String,
    pub target_id: String,
    #[serde(default)]
    pub name: String,
    pub local_kind: Option<String>,
    pub local_id: Option<String>,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Resource {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub value: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub group_name: String,
    #[serde(default)]
    pub permission_boundary: String,
    pub local_website_id: Option<String>,
    #[serde(skip_deserializing)]
    pub usage_count: i64,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Capability {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CommonGroup {
    pub id: String,
    pub name: String,
    pub items: Vec<CommonItem>,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommonItem {
    pub id: String,
    pub name: String,
    pub content: String,
    pub local_kind: Option<String>,
    pub local_id: Option<String>,
}

fn bad(s: impl Into<String>) -> RepoError {
    RepoError::Other(s.into())
}
pub(crate) fn is_imported(c: &Connection) -> RepoResult<bool> {
    Ok(
        c.query_row("SELECT EXISTS(SELECT 1 FROM role_hub_state)", [], |r| {
            r.get(0)
        })?,
    )
}
fn scan(v: &serde_json::Value, path: &str) -> RepoResult<()> {
    static PAT: OnceLock<Regex> = OnceLock::new();
    let secret=PAT.get_or_init(||Regex::new(r"sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.|(?i:[?&](?:token|sig|api[_-]?key|access_token)=)[^&#\s]+").unwrap());
    static ASSIGNMENT: OnceLock<Regex> = OnceLock::new();
    let assigned = ASSIGNMENT.get_or_init(|| Regex::new(r#"(?i)\b(?:password|passwd|api[_-]?key|client[_-]?secret|access[_-]?token|secret[_-]?key|token)\s*[:=]\s*["']?[^\s"'&#;]+|\bAuthorization\s*:\s*(?:Basic|Bearer)\s+[^\s,;]+"#).unwrap());
    match v {
        serde_json::Value::String(s) => {
            let opaque = s
                .split(|ch: char| !(ch.is_ascii_alphanumeric() || "+/_-".contains(ch)))
                .any(|word| {
                    word.len() >= 32
                        && word.bytes().any(|b| b.is_ascii_digit())
                        && word.bytes().any(|b| b.is_ascii_lowercase())
                        && word.bytes().any(|b| b.is_ascii_uppercase())
                });
            if secret.is_match(s) || assigned.is_match(s) || opaque {
                return Err(bad(format!("{path} 含疑似明文凭证")));
            }
            if s.chars().count() > 4000 {
                return Err(bad(format!("{path} 超过 4000 字")));
            }
        }
        serde_json::Value::Array(a) => {
            if a.len() > 5000 {
                return Err(bad(format!("{path} 条目过多")));
            }
            for (i, x) in a.iter().enumerate() {
                scan(x, &format!("{path}[{}]", i + 1))?;
            }
        }
        serde_json::Value::Object(o) => {
            for (k, x) in o {
                let key = if k.len() < 32 && k.bytes().all(|b| b.is_ascii_alphabetic()) {
                    k.as_str()
                } else {
                    "字段"
                };
                scan(x, &format!("{path}.{key}"))?;
            }
        }
        _ => {}
    }
    Ok(())
}
fn page(id: &str) -> RepoResult<()> {
    if ![32, 36].contains(&id.len())
        || id != id.to_ascii_lowercase()
        || Uuid::parse_str(id).is_err()
    {
        return Err(bad("目录 ID 必须是 Notion 页面 ID"));
    }
    Ok(())
}
fn key(id: &str) -> String {
    id.replace('-', "")
}
fn entity(seen: &mut HashSet<String>, id: &str, name: &str) -> RepoResult<()> {
    page(id)?;
    if !seen.insert(key(id)) {
        return Err(bad(format!("目录 ID 重复：{id}")));
    }
    if name.trim().is_empty() || name.chars().count() > 120 {
        return Err(bad(format!("{id} 名称须为 1–120 个字")));
    }
    Ok(())
}
fn read(json: &str) -> RepoResult<Index> {
    if json.len() > 8 * 1024 * 1024 {
        return Err(bad("目录文件超过 8 MiB"));
    }
    let raw: serde_json::Value =
        serde_json::from_str(json).map_err(|_| bad("目录文件不是有效 JSON"))?;
    scan(&raw, "目录")?;
    let f: Index = serde_json::from_str(json)
        .map_err(|e| bad(format!("目录字段或类型无效，第 {} 行", e.line())))?;
    if f.kind != "prompt-hub-role-hub-index" || f.version != 1 {
        return Err(bad("需要角色目录 v1 文件"));
    }
    if f.roles.is_empty()
        && f.skills.is_empty()
        && f.resources.is_empty()
        && f.capabilities.is_empty()
        && f.org_commons.is_empty()
    {
        return Err(bad("空目录不能替换本地数据"));
    }
    validate_entries(&f.skills)?;
    let mut seen = HashSet::new();
    let mut legacy = HashSet::new();
    for s in &f.skills {
        entity(&mut seen, &s.id, "技能")?;
        if let Some(old) = &s.legacy_id {
            if old.trim() != old || old.is_empty() || old.len() > 64 || !legacy.insert(old) {
                return Err(bad("旧技能 ID 无效或重复"));
            }
        }
    }
    if f.skills.iter().any(|s| legacy.contains(&s.id)) {
        return Err(bad("新旧技能 ID 冲突"));
    }
    for r in &f.resources {
        entity(&mut seen, &r.id, &r.name)?;
        if !matches!(r.kind.as_str(), "link" | "command" | "text" | "credential")
            || r.value.trim().is_empty()
        {
            return Err(bad(format!("资源 {} 类型或内容无效", r.id)));
        }
        if r.kind == "credential" {
            static REFERENCE: OnceLock<Regex> = OnceLock::new();
            let reference = REFERENCE.get_or_init(|| {
                Regex::new(
                    r"^(?:(?:env|keychain|vault|op|pass)://)?[\p{L}_][\p{L}\p{N}_. /-]{0,159}$",
                )
                .unwrap()
            });
            if !reference.is_match(&r.value) || r.value.trim() != r.value {
                return Err(bad(format!("资源 {} 仅接受凭证引用名称", r.id)));
            }
        }
        if r.kind == "link" {
            repo_core::websites::normalize_url(&r.value)?;
        }
    }
    for c in &f.capabilities {
        entity(&mut seen, &c.id, &c.name)?;
    }
    for g in &f.org_commons {
        entity(&mut seen, &g.id, &g.name)?;
        for i in &g.items {
            entity(&mut seen, &i.id, &i.name)?;
            if let Some(kind) = i.local_kind.as_deref() {
                if repo_core::panorama::PanoramaAssetKind::parse(kind).is_none() {
                    return Err(bad("公共条目引用的本地资产类型无效"));
                }
            } else if i.local_id.is_some() {
                return Err(bad("公共条目缺少本地资产类型"));
            }
            if i.local_kind.is_none() && i.content.trim().is_empty() {
                return Err(bad("公共条目内容为空"));
            }
        }
    }
    for r in &f.roles {
        entity(&mut seen, &r.id, &r.name)?;
        let mut links = HashSet::new();
        for l in &r.links {
            page(&l.target_id)?;
            if !links.insert((&l.kind, &l.target_id)) {
                return Err(bad("角色关联重复"));
            }
            let ok = match l.kind.as_str() {
                "prompt" => {
                    matches!(
                        l.local_kind.as_deref(),
                        Some("macro" | "modifier" | "composition" | "phrase" | "alignment_phrase")
                    ) && !l.name.trim().is_empty()
                }
                "skill" => f.skills.iter().any(|x| x.id == l.target_id),
                "resource" => f.resources.iter().any(|x| x.id == l.target_id),
                "capability" => f.capabilities.iter().any(|x| x.id == l.target_id),
                _ => false,
            };
            if !ok || (l.kind != "prompt" && (l.local_kind.is_some() || l.local_id.is_some())) {
                return Err(bad(format!("角色 {} 的关联类型或目标无效", r.id)));
            }
        }
    }
    Ok(f)
}

fn rows<T, P: rusqlite::Params>(
    c: &Connection,
    sql: &str,
    p: P,
    mut map: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> RepoResult<Vec<T>> {
    let mut st = c.prepare(sql)?;
    let res = st
        .query_map(p, |r| map(r))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(res)
}
pub fn list_role_hub(c: &Connection) -> RepoResult<RoleHubCatalog> {
    let tx = c.unchecked_transaction()?;
    let cat = catalog(&tx)?;
    tx.commit()?;
    Ok(cat)
}
fn catalog(c: &Connection) -> RepoResult<RoleHubCatalog> {
    let mut roles = rows(
        c,
        "SELECT id,name,description FROM roles ORDER BY order_index",
        [],
        |r| {
            Ok(Role {
                id: r.get(0)?,
                name: r.get(1)?,
                description: r.get(2)?,
                links: vec![],
            })
        },
    )?;
    for role in &mut roles {
        role.links=rows(c,"SELECT kind,target_id,name,local_kind,local_id FROM role_links WHERE role_id=? ORDER BY order_index",[&role.id],|r|Ok(Link{kind:r.get(0)?,target_id:r.get(1)?,name:r.get(2)?,local_kind:r.get(3)?,local_id:r.get(4)?}))?;
    }
    let resources=rows(c,"SELECT id,name,kind,value,description,group_name,permission_boundary,local_website_id,(SELECT COUNT(*) FROM resource_usage u WHERE u.resource_id=r.id) FROM resources r WHERE active=1 ORDER BY order_index",[],|r|Ok(Resource{id:r.get(0)?,name:r.get(1)?,kind:r.get(2)?,value:r.get(3)?,description:r.get(4)?,group_name:r.get(5)?,permission_boundary:r.get(6)?,local_website_id:r.get(7)?,usage_count:r.get(8)?}))?;
    let capabilities = rows(
        c,
        "SELECT id,name,description FROM capabilities ORDER BY order_index",
        [],
        |r| {
            Ok(Capability {
                id: r.get(0)?,
                name: r.get(1)?,
                description: r.get(2)?,
            })
        },
    )?;
    let mut org_commons = rows(
        c,
        "SELECT id,name FROM org_common_groups ORDER BY order_index",
        [],
        |r| {
            Ok(CommonGroup {
                id: r.get(0)?,
                name: r.get(1)?,
                items: vec![],
            })
        },
    )?;
    for g in &mut org_commons {
        g.items = rows(
            c,
            "SELECT id,name,content,local_kind,local_id FROM org_common_items WHERE group_id=? ORDER BY order_index",
            [&g.id],
            |r| {
                Ok(CommonItem {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    content: r.get(2)?,
                    local_kind: r.get(3)?,
                    local_id: r.get(4)?,
                })
            },
        )?;
    }
    let imported_at: Option<String> = c
        .query_row(
            "SELECT imported FROM role_hub_state WHERE singleton=1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(RoleHubCatalog {
        imported: imported_at.is_some(),
        imported_at,
        roles,
        skills: list_skills(c)?,
        resources,
        capabilities,
        org_commons,
    })
}
pub fn record_resource_use(c: &Connection, id: &str) -> RepoResult<()> {
    let n=c.execute("INSERT INTO resource_usage(resource_id,used_at) SELECT id,?2 FROM resources WHERE id=?1 AND active=1",params![id,Utc::now().to_rfc3339()])?;
    if n == 0 {
        return Err(bad("资源已移除，请刷新"));
    }
    Ok(())
}

pub fn import_role_hub_index(c: &Connection, json: &str) -> RepoResult<RoleHubCatalog> {
    let f = read(json.trim_start_matches('\u{feff}'))?;
    let tx = c.unchecked_transaction()?;
    // Capture a legacy slot before the skill import retires the old row. A
    // mapping is immutable, so retrying a file never transfers somebody else's history.
    for s in &f.skills {
        let retired_id: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM skill_legacy_mappings WHERE legacy_id=?)",
            [&s.id],
            |r| r.get(0),
        )?;
        if retired_id {
            return Err(bad("已迁移的旧技能不能作为新技能导入"));
        }
        if let Some(old) = &s.legacy_id {
            let changed:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM skill_legacy_mappings WHERE (legacy_id=?1 AND skill_id<>?2) OR (skill_id=?2 AND legacy_id<>?1) OR skill_id=?1)",params![old,s.id],|r|r.get(0))?;
            if changed {
                return Err(bad("旧技能映射与历史记录冲突"));
            }
            tx.execute("INSERT INTO skill_legacy_mappings(legacy_id,skill_id,pending_slot) VALUES (?1,?2,(SELECT pin_slot FROM skills WHERE id=?1)) ON CONFLICT(legacy_id) DO NOTHING",params![old,s.id])?;
        }
    }
    apply_entries(&tx, &f.skills)?;
    tx.execute("UPDATE skill_usage SET skill_id=(SELECT skill_id FROM skill_legacy_mappings m WHERE m.legacy_id=skill_usage.skill_id) WHERE skill_id IN (SELECT legacy_id FROM skill_legacy_mappings)",[])?;
    for s in &f.skills {
        let pending:Option<i64>=tx.query_row("SELECT pending_slot FROM skill_legacy_mappings WHERE skill_id=? AND pending_slot IS NOT NULL",[&s.id],|r|r.get(0)).optional()?;
        if let Some(slot) = pending {
            tx.execute("UPDATE skills SET pin_slot=?2 WHERE id=?1 AND status='installed' AND pin_slot IS NULL AND NOT EXISTS(SELECT 1 FROM skills WHERE pin_slot=?2)",params![s.id,slot])?;
            tx.execute("UPDATE skill_legacy_mappings SET pending_slot=NULL WHERE skill_id=?1 AND EXISTS(SELECT 1 FROM skills WHERE id=?1 AND status='installed')",[&s.id])?;
        }
    }
    tx.execute_batch("DELETE FROM role_links;DELETE FROM roles;DELETE FROM org_common_items;DELETE FROM org_common_groups;DELETE FROM capabilities;UPDATE resources SET active=0;")?;
    for (n, r) in f.resources.iter().enumerate() {
        tx.execute("INSERT INTO resources(id,name,kind,description,value,group_name,permission_boundary,local_website_id,order_index,active) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,1) ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,description=excluded.description,value=excluded.value,group_name=excluded.group_name,permission_boundary=excluded.permission_boundary,local_website_id=excluded.local_website_id,order_index=excluded.order_index,active=1",params![r.id,r.name,r.kind,r.description,r.value,r.group_name,r.permission_boundary,r.local_website_id,n])?;
    }
    for (n, v) in f.capabilities.iter().enumerate() {
        tx.execute(
            "INSERT INTO capabilities(id,name,description,order_index) VALUES(?1,?2,?3,?4)",
            params![v.id, v.name, v.description, n],
        )?;
    }
    for (n, g) in f.org_commons.iter().enumerate() {
        tx.execute(
            "INSERT INTO org_common_groups(id,name,order_index) VALUES(?1,?2,?3)",
            params![g.id, g.name, n],
        )?;
        for (k, i) in g.items.iter().enumerate() {
            tx.execute("INSERT INTO org_common_items(id,group_id,name,content,order_index,local_kind,local_id) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![i.id,g.id,i.name,i.content,k,i.local_kind,i.local_id])?;
        }
    }
    for (n, r) in f.roles.iter().enumerate() {
        tx.execute(
            "INSERT INTO roles(id,name,description,order_index) VALUES(?1,?2,?3,?4)",
            params![r.id, r.name, r.description, n],
        )?;
        for (k, l) in r.links.iter().enumerate() {
            tx.execute("INSERT INTO role_links(role_id,kind,target_id,name,local_kind,local_id,order_index) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![r.id,l.kind,l.target_id,l.name,l.local_kind,l.local_id,k])?;
        }
    }
    tx.execute("INSERT INTO role_hub_state(singleton,imported) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET imported=excluded.imported",[Utc::now().to_rfc3339()])?;
    let result = catalog(&tx)?;
    tx.commit()?;
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::skills::{import_skill_index, record_skill_use, set_skill_pin};
    use serde_json::{json, Value};
    const ROLE: &str = "11111111111111111111111111111111";
    const SKILL: &str = "22222222222222222222222222222222";
    const RES: &str = "33333333333333333333333333333333";
    fn sample() -> Value {
        json!({"kind":"prompt-hub-role-hub-index","version":1,"roles":[{"id":ROLE,"name":"设计","links":[{"kind":"resource","targetId":RES}]}],"skills":[{"id":SKILL,"name":"工具","legacyId":"old","status":"candidate"}],"resources":[{"id":RES,"kind":"command","name":"命令","value":"查看帮助"}],"capabilities":[],"orgCommons":[]})
    }
    fn db() -> (tempfile::TempDir, Connection) {
        let d = tempfile::tempdir().unwrap();
        let c = repo_core::db::open_and_migrate(&d.path().join("db")).unwrap();
        (d, c)
    }
    #[test]
    fn legacy_history_and_pins_survive_and_old_import_is_locked() {
        let (_d, c) = db();
        let old=json!({"kind":"prompt-hub-skill-index","version":1,"skills":[{"id":"old","name":"旧技能"}]}).to_string();
        import_skill_index(&c, &old).unwrap();
        set_skill_pin(&c, "old", Some(4)).unwrap();
        record_skill_use(&c, "old").unwrap();
        let mut f = sample();
        let first = import_role_hub_index(&c, &f.to_string()).unwrap();
        assert!(first.imported);
        let new = first.skills.iter().find(|x| x.id == SKILL).unwrap();
        assert_eq!((new.usage_count, new.pin_slot), (1, None));
        record_resource_use(&c, RES).unwrap();
        assert!(import_skill_index(&c, &old).is_err());
        f["skills"][0]["status"] = json!("installed");
        import_role_hub_index(&c, &f.to_string()).unwrap();
        let again = import_role_hub_index(&c, &f.to_string()).unwrap();
        let new = again.skills.iter().find(|x| x.id == SKILL).unwrap();
        assert_eq!((new.usage_count, new.pin_slot), (1, Some(4)));
        assert_eq!(again.resources[0].usage_count, 1);
        assert_eq!(again.roles[0].links[0].target_id, RES);
    }
    #[test]
    fn common_items_keep_mapped_and_unmapped_local_identity() {
        let (_d, c) = db();
        let mut file = sample();
        file["orgCommons"] = json!([{"id":"44444444444444444444444444444444","name":"公共","items":[
          {"id":"55555555555555555555555555555555","name":"映射","content":"","localKind":"alignment_phrase","localId":"cue-1"},
          {"id":"66666666666666666666666666666666","name":"缺本地 ID","content":"","localKind":"macro"},
          {"id":"77777777777777777777777777777777","name":"独立文本","content":"说明"}]}]);
        import_role_hub_index(&c, &file.to_string()).unwrap();
        let result = list_role_hub(&c).unwrap();
        let items = &result.org_commons[0].items;
        assert_eq!(items[0].local_id.as_deref(), Some("cue-1"));
        assert_eq!(items[1].local_kind.as_deref(), Some("macro"));
        assert_eq!(items[1].local_id, None);
        assert_eq!(items[2].local_kind, None);
        file["orgCommons"][0]["items"][2]["localId"] = json!("dangling");
        assert!(import_role_hub_index(&c, &file.to_string()).is_err());
    }
    #[test]
    fn rejected_batches_leave_catalog_untouched() {
        let (_d, c) = db();
        let base = sample();
        let first =
            serde_json::to_value(import_role_hub_index(&c, &base.to_string()).unwrap()).unwrap();
        let mut duplicate = base.clone();
        duplicate["resources"][0]["id"] = json!(ROLE);
        let mut dangling = base.clone();
        dangling["roles"][0]["links"][0]["targetId"] = json!(ROLE);
        let mut secret = base.clone();
        secret["roles"][0]["description"] = json!("-----BEGIN RSA PRIVATE KEY-----");
        let mut unknown = base.clone();
        unknown["skills"][0]["typo"] = json!(true);
        let mut password = base.clone();
        password["capabilities"] = json!([{"id":"88888888888888888888888888888888","name":"能力","description":"password=example-password"}]);
        let mut bearer = base.clone();
        bearer["resources"][0]["description"] = json!("Authorization: Bearer example-token");
        let mut inline = base.clone();
        inline["resources"][0]["kind"] = json!("credential");
        inline["resources"][0]["value"] = json!("not-an-identifier!");
        let mut userinfo = base.clone();
        userinfo["resources"][0]["kind"] = json!("link");
        userinfo["resources"][0]["value"] = json!("https://user:sample@example.org");
        for bad in [
            duplicate, dangling, secret, unknown, password, bearer, inline, userinfo,
        ] {
            assert!(import_role_hub_index(&c, &bad.to_string()).is_err());
            assert_eq!(
                serde_json::to_value(list_role_hub(&c).unwrap()).unwrap(),
                first
            );
        }
    }
}
