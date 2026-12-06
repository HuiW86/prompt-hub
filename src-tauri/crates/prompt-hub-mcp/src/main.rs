mod server;

use std::path::PathBuf;
use std::process::ExitCode;

use rmcp::{transport::stdio, ServiceExt};

#[tokio::main]
async fn main() -> ExitCode {
    let root = std::env::args_os()
        .nth(1)
        .or_else(|| std::env::var_os("PROMPT_HUB_ORG"));
    let Some(root) = root.map(PathBuf::from) else {
        eprintln!("Pass the organization checkout path or set PROMPT_HUB_ORG");
        return ExitCode::FAILURE;
    };
    if !root.is_dir() {
        eprintln!("Organization checkout directory is unavailable");
        return ExitCode::FAILURE;
    }
    let service = match server::Hub::new(root).serve(stdio()).await {
        Ok(service) => service,
        Err(error) => {
            eprintln!("MCP initialization failed: {error}");
            return ExitCode::FAILURE;
        }
    };
    match service.waiting().await {
        Ok(_) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("MCP transport failed: {error}");
            ExitCode::FAILURE
        }
    }
}
