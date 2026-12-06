use rmcp::model::CallToolRequestParams;
use rmcp::transport::TokioChildProcess;
use rmcp::ServiceExt;
use serde_json::{json, Value};
use tokio::process::Command;

#[tokio::test]
async fn only_catalog_reads_are_available_over_stdio() {
    let dir = tempfile::tempdir().unwrap();
    let catalog = dir.path().join("catalog");
    std::fs::create_dir(&catalog).unwrap();
    std::fs::write(
        catalog.join("prompts.json"),
        r#"[{"id":"prompt","title":"评审","body":"检查验收依据。"}]"#,
    )
    .unwrap();
    let mut command = Command::new(env!("CARGO_BIN_EXE_prompt-hub-mcp"));
    command.arg(dir.path());
    let service = ().serve(TokioChildProcess::new(command).unwrap()).await.unwrap();
    let tools = service.list_tools(Default::default()).await.unwrap();
    assert_eq!(tools.tools.len(), 1);
    assert_eq!(tools.tools[0].name, "list_catalog");
    let response = service
        .call_tool(CallToolRequestParams::new("list_catalog"))
        .await
        .unwrap();
    assert!(!response.is_error.unwrap_or(false));
    let envelope = serde_json::to_value(response).unwrap();
    let catalog: Value =
        serde_json::from_str(envelope["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(
        catalog["rows"],
        json!([{"id":"prompt","title":"评审","kind":"prompts","body":"检查验收依据。"}])
    );
    assert!(!dir.path().join("prompt-hub.db").exists());
    service.cancel().await.unwrap();
}
