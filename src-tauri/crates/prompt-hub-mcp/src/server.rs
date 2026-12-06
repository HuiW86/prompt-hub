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

    #[tool(description = "Read the organization catalog from the local checkout.")]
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
        info.instructions = Some("Prompt Hub reads a local organization catalog.".into());
        info
    }
}
