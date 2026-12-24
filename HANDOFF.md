# Handoff — M-02 代码已合并，生产未启用（2026-12-24）

> 本文件只留「当前状态 + 仍开着的账」。重构入口是 `docs/plans/2026-12-02-refactor-master-plan.md`（v1.1），进度在 issue #63；变更明细在 `docs/design/CHANGELOG.md`、`docs/release-notes/` 与 git 历史。

## Objective

按重构总方案 v1.1 推进 M0–M5：Prompt Hub 重构为 AI 组织的能力地图与取用台，保留基础设施、重写产品功能（ADR-036～040）。当前聚焦两件事：M-02 技能取用的生产接入与验收（#91），以及 M4 内容做深。

## Completed

- **M0、M1（12/02–12/03）**：重构文档签字，旧设计文档冻结，Notion 按 ADR-037 调整完成
- **M3（12/03–12/09）**：新界面、目录生成器、使用记录迁移、切换与删旧（PR #72、#74–#78）；`v0.4.0`、`v0.4.1` 已发布
- **M4 起步**：角色插件生成器 `scripts/org-plugins/`（`pnpm org:plugins`）已合并；产品经理、架构师、工程师三个试点插件已写入 `HuiW86/prompt-hub-org`（12/07）
- **对话沉淀（12/12，PR #84）**：`pnpm org:harvest`，ADR-043
- **M-02 代码（12/14）**：PR #112 一次集成 #92–#97、#99、#100、#102、#105、#107、#110、#111；PR #115 补提示词角色反向关联，PR #117 保护公开 Actions 日志。这些都在 `main`，**不在 `v0.4.1` 里**
- **开源入口（12/21，PR #119）**：贡献指南、公开样例、反馈模板，MIT 许可证

## In Progress

- **M-02 生产接入与验收（#91，R3）**：代码与隔离验证完成，生产同步、真实数据验收、发版都未做。技能库已有 ADR-044 的九个新列，条目回填未完成
- **PR #68** M2 信息架构交付包：等树测试
- **PR #82** 目录 JSON 缓冲读取：合并前要在 Mac 上跑 `pnpm bench:hotkey-wake`
- **PR #118、#120** verifier 按宪法 v2.0 判卷；#120 是草稿，排在 #118 之后
- **PR #85** README 作者节：草稿

## Next Actions

### 有期限

1. **Developer ID 证书 2027-02-01 到期**，发版签名依赖它，须在此之前续期（#43 第 20 项）

### M-02 与目录同步（以 #91 为准）

2. **恢复 `Sync organization catalog`**（人工操作，执行方不补密钥、不触发同步）：工作流已于 2026-12-14 手动停用，之前 14 次定时运行全部失败。按 `scripts/org-catalog/README.md`「管理员启用、暂停与回退」依次做：
   - 配好 11 个 Secrets：`ORG_REPO_TOKEN`、`NOTION_TOKEN`、`ORG_CATALOG_SIGNING_KEY` 和 8 个 `NOTION_<库>_DATA_SOURCE_ID`；撤回开关 `ORG_CATALOG_WITHDRAWAL_PLAN` 是普通变量，默认关闭
   - **先发布并安装 0.4.1 之后的新版本**：八库契约（PR #80）在 `v0.4.1` 发布之后才合并，0.4.1 及更早版本读到新格式会拒绝整份目录
   - 启用工作流，手动触发首次运行，核对签名与代次
3. 技能条目的批次 diff 经人整批确认，并另获写入授权后才写 Notion；启用技能只由人工操作（ADR-044 §2、§5.5）
4. 按 `bench/org-ui/skill-acceptance.md` 做生产验收

### 待签字

5. ADR-041、ADR-042 仍是 Proposed，对应代码已合并（PR #80、#83）

### M4（内容与角色插件）

6. 在 Claude Code 中安装验证试点插件：`/plugin marketplace add HuiW86/prompt-hub-org`；再决定是否从 3 个角色铺开，并接入 `org-catalog.yml`
7. 确认「标准变更」候选授权清单（Notion 流程模板「标准变更」的适用任务）
8. 做深三个角色，按 Stage-Gate 中等版走一次真实交接

### 基础设施旧账（编号沿用旧账，见 #43、#42）

- 第 57 项：升 tao 须复核 `src-tauri/src/macos.rs` 的 ivar 镜像
- 第 5 项：`latest.json` 最低版本字段；`release-signing` 环境 secret 作用域
- 第 45 项（低优先）：1 MiB 日志滚动是否真保留一份；每小时后台线程跨休眠的每日排期

## Risks & Decisions

- **更新链**：应用标识 `dev.prompt-hub` 与更新公钥不得变更，否则本机已装版本的自动更新会断（ADR-038 §5.1）
- **数据**：迁移前的真实库 `user_version` 不能交给更低 schema 的二进制；M3 迁移须在真实库快照上验证使用记录条数

**工具与环境**

- **钉死的 runner 版本会被 GitHub 退役，且退役后任务是「取消」不是「失败」**（第 68 项）：看 PR 时「cancelled」要当成没跑；云端 Linux 编不过主 crate 里 macOS 专有的 `RunEvent::Reopen`，测试时需临时替换该行、测完还原
- **本机 shell 跑在 Rosetta 下**：前端命令一律包 `arch -arm64 /bin/zsh -lc '…'`，别为 `@rollup/rollup-darwin-x64` 报错重装 `node_modules`；拉取 PR #72 之后若本机 `vitest` 报找不到 `react-aria-components`，在 arm64 shell 下跑一次 `pnpm install --frozen-lockfile` 即可；另外本机若存在未跟踪目录 `.context/`，直接跑 `pnpm test` 会扫进其中旧测试，需排除或清理
- **云端会话推不了 tag**（代理 403），发版打 tag 须在本地做
- **本地 `AGENTS.md` 是 7 月 v1.1 旧规则**（已 gitignore），用 Codex 前先同步或改指向 `CLAUDE.md`
- **降级路径会让 CI 失明**：凡有 fallback，要有 CI 看得到的信号区分主路径与 fallback（第 56 项）；isa-swizzle 的「布局相等」要比 ivar 集合与偏移，且看运行时实际类（KVO 会插入 `NSKVONotifying_*`）

**真机取证与装机**

- 唤起后先点一下窗口并核 `frontmost`（`onscreen=true` 不等于键盘能打进 webview）；原生保存 / 打开面板不认 `HOME` 覆盖，须 ⌘⇧G 输全路径
- 裸 release 用 `pnpm tauri build --no-bundle`（`cargo build --release` 的产物 webview 全白）；`tell application "prompt-hub"` 唤起的是 `/Applications` 正式版
- 装机口径：`--bundles app` + 关 updater 产物；chunk 名与 `dist/assets/` 一致即算核过；`spctl` 报 `Unnotarized Developer ID` 属正常

## Verify

2026-12-24 核对，只读：

- `git merge-base --is-ancestor`：M-02 的 13 个 PR 头提交都在 `main`
- `gh api`：最新发布 `v0.4.1`；`org-catalog.yml` 状态 `disabled_manually`，14 次运行全部失败；`main` 在 53c2746 的 CI 通过
- Notion 技能库结构含 ADR-044 的九个新列；`prompt-hub-org` 的 `plugins/` 有三个试点角色

较早的真机证据（2026-12-07）：`pnpm bench:hotkey-wake` n=50，P95 `69.750 ms`（≤ 200ms），`NSPanel isa-swizzle` 正常；真实库迁移前后使用记录均为 121 条。M-02 合并后的 Mac 复测记录在 [#91](https://github.com/HuiW86/prompt-hub/issues/91#issuecomment-7696915631)。
