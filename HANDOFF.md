# Handoff — 重构 M0 收口（2026-12-02）

> 本文件只留「本轮做了什么 + 仍开着的账」。重构入口是 `docs/plans/2026-12-02-refactor-master-plan.md`，进度在 issue #63；重构前的明细在 `docs/design/CHANGELOG.md` 与 git 历史。

## Objective

按重构总方案推进 M0–M5：Prompt Hub 重构为 AI 组织的能力地图与取用台，保留基础设施、重写产品功能（ADR-036、037、038）。

## Completed（2026-12-02）

- PR #61：ADR-036 Accepted
- PR #62：宪法 v2.0 ratified、01-spec v1.0 active、ADR-037 Accepted；顺带修复 doc-governance 版本指针误报（此前 main 的 frontend CI 一直是红的）
- PR #64：重构总方案 v1.0 active、ADR-038 Accepted；跟踪 issue #63
- M1（Notion）：门三件套、自主度等级与把关人；流程模板五条；RACI 每阶段恰一个 A；交付物验收依据；改名系统提示词、流程经理；提示词库新增字段与 4 条新提示词（明细见 CHANGELOG 2026-12-02 M1 条）
- M0：关闭 PR #34、#48、#51（可用部分并入总方案）；ADR 005、011、013、015、016、018–026、028–035 标 Superseded；设计文档 03–08、10、11 冻结（doc-governance 新增 `frozen` 状态）；CLAUDE.md、MANIFEST（v1.25）、本文件改为指向重构入口

## In Progress

- M1 收尾：体系设计方法初稿 `docs/standards/system-design-method.md` 待 HuiW86 审

## Next Actions

### 重构（以 issue #63 为准）

1. HuiW86 审：体系设计方法初稿；Notion 中 5 条待过滤提示词与 2 条新流程模板；列出「标准变更」的预先授权清单
2. M2 做深产品经理、架构师、工程师，按 Stage-Gate 中等版走一次真实交接

### 基础设施旧账（重构后仍有效，编号沿用旧账）

20. **Developer ID 证书 2027-02-01 到期**，M4 发版前必须续期，加日历提醒
10. `.github/workflows/ci.yml` 的 bench-c1 仍是 `continue-on-error: true`——C1 在 CI 上不设防；M4 新界面上线前改为阻断
56. swizzle 降级加 CI 闸门：`bench/hotkey-wake.bench.mjs` 只转发 stderr，不判 `isa-swizzle skipped`
57. 升 tao 须复核 `src-tauri/src/macos.rs` 的 ivar 镜像
5. 发布收尾：`latest.json` 最低版本字段；`release-signing` 环境 secret 作用域
45. （低优先）G6 未验：1 MiB 日志滚动是否真保留一份；每小时后台线程跨休眠的每日排期
29. 测试套件不在 StrictMode 下跑，而 `pnpm tauri dev` 是——新产品层建测试时一并处理

## Dropped

- 重构前产品层的全部旧账随 ADR-038 关闭：全景（67、69）、技能 Tab（73–75）、待裁决（8、11、12、21、26、28、34、54）、审查与验证欠账（6、40、46、55、61、71、76、77）、文档（3、14、15、17、22）、代码小账（9、18、38、39、44、49、50、52）、暂缓（1、16、19）。明细见 git 历史中的旧 HANDOFF。

## Risks & Decisions

- **重构边界**：旧产品层冻结，不新增功能、只修阻断级；新产品层不 import 旧产品层（CLAUDE.md §4.4）
- **更新链**：应用标识 `dev.prompt-hub` 与更新公钥不得变更，否则本机已装版本的自动更新会断（ADR-038 §5.1）
- **数据**：迁移前的真实库 `user_version` 不能交给更低 schema 的二进制；M4 迁移须在真实库快照上验证使用记录条数

**工具与环境**

- **钉死的 runner 版本会被 GitHub 退役，且退役后任务是「取消」不是「失败」**（第 68 项）：不会出红叉，CI 看上去只是没结果。看 PR 时「cancelled」要当成没跑，不能当成没问题；云端 Linux 编不过主 crate 里 macOS 专有的 `RunEvent::Reopen`，测试时需临时替换该行、测完还原
- **Rust workspace 已整体 `cargo fmt` 一次**（2026-11-13，PR #14）：此前 `repo-core` / `repo-write` 积了约 59 处格式差异，CI 在 macos-14 退役前后都没真正检查到；macos-15 首跑即在 `cargo fmt --check` 上失败。现在全量干净，之后 CI 会照常拦
- **本机 shell 跑在 Rosetta 下**：前端命令一律包 `arch -arm64 /bin/zsh -lc '…'`，别为 `@rollup/rollup-darwin-x64` 报错重装 `node_modules`
- **云端会话推不了 tag**（代理 403），发版打 tag 须在本地做
- **本地 `AGENTS.md` 是 7 月 v1.1 旧规则**（已 gitignore），用 Codex 前先同步或改指向 `CLAUDE.md`
- **降级路径会让 CI 失明**：凡有 fallback，要有 CI 看得到的信号区分主路径与 fallback（第 56 项）；isa-swizzle 的「布局相等」要比 ivar 集合与偏移，且看运行时实际类（KVO 会插入 `NSKVONotifying_*`）

**真机取证与装机**

- 唤起后先点一下窗口并核 `frontmost`（`onscreen=true` 不等于键盘能打进 webview）；原生保存 / 打开面板不认 `HOME` 覆盖，须 ⌘⇧G 输全路径；导入后 `usage_records` 归零是 prd §6.9 D2 的设计
- 裸 release 用 `pnpm tauri build --no-bundle`（`cargo build --release` 的产物 webview 全白）；`tell application "prompt-hub"` 唤起的是 `/Applications` 正式版
- 装机口径：`--bundles app` + 关 updater 产物；chunk 名与 `dist/assets/` 一致即算核过；`spctl` 报 `Unnotarized Developer ID` 属正常

## Verify

- `pnpm test` → 54 文件 / 700 条（2026-12-02 云端 Linux）
- `pnpm exec vitest run scripts/doc-governance` → 0 error
- CI（rust / frontend）在 PR #62、#64 上全绿
