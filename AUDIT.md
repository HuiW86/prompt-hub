# AUDIT.md · prompt-hub 健康审计

- 审计日期：2026-12-08
- 范围：重构后的新产品层 `src/org/`、生成器 `scripts/org-catalog/`、`scripts/org-plugins/`、Rust 壳 `src-tauri/src/`、`src-tauri/crates/{repo-core,repo-write,prompt-hub-mcp}`；旧产品层已于 M3 ⑤ 删除，`bench/` 与 `docs/mockups/` 只做扫描不改
- 方法：风险模式扫描（吞错、`unwrap`、监听器/定时器清理、IPC 输入校验、文件写入路径）+ 热点人工阅读 + 未引用导出/依赖扫描；基线 `vitest run`、`pnpm lint`、`cargo test --workspace`
- 总体结论：代码质量高。IPC 边界（`open_notion_url` 白名单、窗口标签校验）、目录读取（版本信封与代际一致性校验、加载期间 HEAD 变化检测）、生成器（暂存目录 + 原子替换）都有防护与测试；React 侧所有 `listen`/定时器均在 effect 清理中释放，异步回调有代际/`current` 守卫防止过期写入。

## 高危

无。

## 中危

无。

## 低危

| ID | 位置 | 问题 | 触发条件 | 状态 |
| --- | --- | --- | --- | --- |
| L1 | `src-tauri/crates/repo-core/src/catalog.rs:74` | `serde_json::from_reader` 直接读未缓冲的 `File`，serde_json 逐字节发起 `read` 系统调用；HUD 每次唤起都会调用 `org_catalog` 读取最多 9 个目录文件 | 目录文件较大时唤起变慢（C1 预算 200ms） | ✅ 已修复：包一层 `BufReader`。行为不变，由既有用例 `reads_only_complete_matching_catalog_generations` 覆盖 |
| L2 | `src/org/main.tsx:8-9`、`Hud.tsx:282`、`Library.tsx:284` | `applyAccent()` / `hideWindow()` 失败被 `.catch(() => {})` 吞掉 | 系统强调色读取或隐藏窗口失败 | 记录：均为装饰性/尽力而为的操作，失败无后果 |
| L3 | `scripts/org-plugins/generate.ts:333` `uniqueSlug` | 回退 slug 用 `id.slice(-8)` 拼进输出路径，未再校验字符集；当前 id 均为 Notion UUID，所以安全 | 目录中出现非 UUID 的 id（如含 `/`） | 记录：建议对回退 slug 也过一遍 `toKebabAscii` |
| L4 | `src/org/useCatalog.ts` | 读取失败只显示通用文案，错误详情未写日志 | 目录文件损坏 | 记录 |

## 阶段 3：代码减负

- 未引用导出扫描（`src/`、`scripts/`）：0 项。
- 未使用依赖扫描（`package.json`、`src-tauri/Cargo.toml`）：0 项（`rfd` 仍用于启动失败对话框，`open` 用于 `open_notion_url`）。
- 旧产品层已在 M3 ⑤（PR #76）整体删除，本次无额外可删内容。

### 待人工确认

- 无。

## 阶段 4：文档对齐

- `CLAUDE.md` §2 中的命令（`pnpm test`、`test:watch`、`lint`、`format`、`bench:*`、`cargo test --workspace`、`cargo clippy --workspace --all-targets`）与 `package.json` 脚本、Cargo workspace 逐条核对一致，未修改。
- 按 §5.1.2，本文件属「记录类」，不进人审队列。

## 验证

```bash
pnpm test && pnpm lint
cargo test --workspace --manifest-path src-tauri/Cargo.toml
```
