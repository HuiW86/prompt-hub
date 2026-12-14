use std::path::PathBuf;

use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::model::{CallToolResult, Content, ServerCapabilities, ServerInfo};
use rmcp::{tool, tool_handler, tool_router, ServerHandler};

#[derive(Clone)]
pub struct Hub {
    root: PathBuf,
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl Hub {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            tool_router: Self::tool_router(),
        }
    }

    /// Rows pass repo-core's ADR-044 skill policy first: withdrawn rows and
    /// what reaches them are absent, and a skill's 调用句 is present only when
    /// it is enabled, available, verified at its version and has a 正本.
    #[tool(
        description = "Read the organization catalog from the local checkout. Withdrawn content is absent; a skill that is not enabled shows only its summary, and 调用句 appears only on verified skills."
    )]
    async fn list_catalog(&self) -> CallToolResult {
        let root = self.root.clone();
        let result = tokio::task::spawn_blocking(move || {
            repo_core::catalog::read_catalog(&root, None).and_then(|catalog| {
                serde_json::to_string(&catalog).map_err(|error| error.to_string())
            })
        })
        .await;
        match result {
            Ok(Ok(json)) => CallToolResult::success(vec![Content::text(json)]),
            Ok(Err(error)) => CallToolResult::error(vec![Content::text(error)]),
            Err(error) => CallToolResult::error(vec![Content::text(error.to_string())]),
        }
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for Hub {
    fn get_info(&self) -> ServerInfo {
        let mut info = ServerInfo::default();
        info.capabilities = ServerCapabilities::builder().enable_tools().build();
        info.instructions = Some(
            "Prompt Hub reads a local organization catalog. Use a skill's 调用句 only when it is present."
                .into(),
        );
        info
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn write(root: &std::path::Path, library: &str, rows: Value) {
        std::fs::write(
            root.join("catalog").join(format!("{library}.json")),
            json!({
                "schemaVersion": 1,
                "library": library,
                "generation": "a".repeat(64),
                "rows": rows,
            })
            .to_string(),
        )
        .unwrap();
    }

    fn skill(id: &str, extra: Value) -> Value {
        let mut properties = json!({
            "名称": id,
            "用途": "评审方案",
            "版本": "V1",
            "状态": "可用",
            "角色": ["role"],
            "启用状态": "已启用",
            "正本": "github.com/HuiW86/skills/review",
            "调用句": format!("/{id}"),
            "依赖": "无",
            "验证版本": "V1",
            "证据链接": "https://example.invalid/evidence",
        });
        for (key, value) in extra.as_object().unwrap() {
            properties[key] = value.clone();
        }
        json!({ "id": id, "url": "https://example.invalid", "properties": properties })
    }

    #[tokio::test]
    async fn list_catalog_applies_the_skill_policy() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("catalog")).unwrap();
        write(
            dir.path(),
            "roles",
            json!([{ "id": "role", "url": "https://example.invalid", "properties": { "名称": "角色", "系统提示词": "" } }]),
        );
        write(
            dir.path(),
            "prompts",
            json!([{ "id": "stopped", "url": "https://example.invalid", "properties": {
                "名称": "旧停用提示词", "正文": "未授权正文", "什么时候用": "", "环节": "规划",
                "角色": ["role"], "启用状态": "暂不启用" } }]),
        );
        write(
            dir.path(),
            "skills",
            json!([
                skill("verified", json!({})),
                skill("cites-stopped", json!({ "来源提示词": ["stopped"] })),
                skill("pending", json!({ "启用状态": "待过滤" })),
                skill("drift", json!({ "版本": "V2" })),
            ]),
        );
        let result = Hub::new(dir.path().to_path_buf()).list_catalog().await;
        let envelope = serde_json::to_value(result).unwrap();
        let text = envelope["content"][0]["text"].as_str().unwrap();
        assert!(!text.contains("未授权正文"));
        assert!(!text.contains("cites-stopped"));
        assert!(!text.contains("/pending"));
        assert!(!text.contains("/drift"));
        assert!(text.contains("/verified"));
    }
}
