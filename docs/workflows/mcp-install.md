# 独立安装 prompt-hub-mcp

MCP 0.2.2 支持数据库 v18、v19。桌面应用负责创建和迁移数据库。

从已合并提交的 GitHub Actions「MCP packages」下载 `prompt-hub-mcp-macos` 并解压。在解压目录运行 `shasum -a 256 -c SHA256SUMS`。Apple Silicon 选择 `aarch64-apple-darwin`，Intel Mac 选择 `x86_64-apple-darwin`。解开对应的 tar.gz 即得到可执行文件。

在 Linux 或需要从源码安装时，切换到经核对的源码提交，然后运行 `cargo install --locked --path src-tauri/crates/prompt-hub-mcp`。默认目的地为 Cargo 的 bin 目录。

1. 在日常使用的项目目录运行 `claude mcp get prompt-hub`，记下可执行文件和数据库的路径。若登记时使用了其他服务名，请替换这里的名字。
2. 关闭使用旧 MCP 的 Claude Code 会话，保留旧可执行文件的副本，把新文件安装到配置所指的原路径。
3. 回到同一项目重新启动 Claude Code，打开 `/mcp` 确认已连接，然后调用 `echo`。回应应含 `db_reachable=true`。退出并再启动一次，重复验证。
4. 首次安装时，先用桌面应用初始化数据库，再运行 `claude mcp add --transport stdio prompt-hub -- /absolute/path/to/prompt-hub-mcp /absolute/path/to/prompt-hub.db`。

确认现有 v18 库重连后，再发布或安装引入 v19 的桌面版本。
