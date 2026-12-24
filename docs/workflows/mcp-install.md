# 独立安装 prompt-hub-mcp

`prompt-hub-mcp` 让 Claude Code 等客户端只读访问本机的组织目录。它只有一个工具 `list_catalog`，不写入任何内容，也不读取应用的数据库。

> 0.4.0 之前的旧版接收数据库路径，并提供 `echo` 和写草稿的工具，这些已随旧产品层删除（PR #76）。旧登记里的 `prompt-hub.db` 路径要换成组织目录路径。包版本号仍是 0.2.2，没有随之变化，不能只凭版本号分辨新旧。

## 取得可执行文件

- **macOS**：从 `main` 最近一次成功的 GitHub Actions「MCP packages」下载 `prompt-hub-mcp-macos` 并解压，运行 `shasum -a 256 -c SHA256SUMS`。Apple Silicon 选 `aarch64-apple-darwin`，Intel 选 `x86_64-apple-darwin`，解开对应的 tar.gz。
- **Linux 或从源码安装**：切换到经核对的提交，运行 `cargo install --locked --path src-tauri/crates/prompt-hub-mcp`，默认装到 Cargo 的 bin 目录。

## 登记到 Claude Code

1. 准备好组织仓库的本地副本。应用使用的那份在 `~/Library/Application Support/dev.prompt-hub/org`，同步方式见[目录同步说明](../../scripts/org-catalog/README.md)。
2. 若已登记过旧版，先运行 `claude mcp get prompt-hub` 查看配置，再用 `claude mcp remove prompt-hub` 移除。
3. 运行 `claude mcp add --transport stdio prompt-hub -- /absolute/path/to/prompt-hub-mcp /absolute/path/to/org`。也可以不传参数，改设环境变量 `PROMPT_HUB_ORG`。
4. 重新启动 Claude Code，打开 `/mcp` 确认已连接，再调用 `list_catalog`，应返回目录内容。

路径缺失或不是目录时，程序会直接退出并说明原因。
