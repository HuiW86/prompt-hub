# Handoff — v0.4.1 已发布，M-02 技能取用进行中（2026-12-14）

> 本文件只留「本轮做了什么 + 仍开着的账」。重构入口是 `docs/plans/2026-12-02-refactor-master-plan.md`（v1.1），进度在 issue #63；变更明细在 `docs/design/CHANGELOG.md` 与 git 历史。

## Objective

按重构总方案 v1.1 推进 M0–M5：Prompt Hub 重构为 AI 组织的能力地图与取用台，保留基础设施、重写产品功能（ADR-036～040）。M3 已切换并发布 `v0.4.1`；当前聚焦 **M-02 核心技能检索与可用性**（#86–#91），M4 内容做深与角色插件生成并行待定。

## Completed（2026-12-02 – 2026-12-09）

- **M0 & M1（12/02–12/03）**：ADR-036～040 Accepted；宪法 v2.0 ratified、01-spec v1.0 active、总方案 v1.1 active；旧设计文档 03–08/10/11 冻结；Notion 按 ADR-037 调整完成（PR #61、#62、#64、#67、#71）
- **M3 ③ 初版与原生验证（12/03，PR #72）**：按 ADR-040 在 `src/org/` 实现 Mac 搜索弹窗（HUD）与组织资料库，附 `bench/org-ui/` 原生验证（热唤起首帧 P95 `124.39ms` ≤ 200ms；macOS 自带拼音组字保护、四向网格键盘与逐层 Esc 均通过，见 `bench/org-ui/results.json`）
- **M3 ② 目录同步（12/06，PR #74）**：版本化目录契约、`scripts/org-catalog/` 生成器、`org-catalog.yml` 定时同步工作流与本机 launchd 拉取配置，HUD / 资料库接入真实目录读取
- **M3 ④ 使用记录迁移（12/06，PR #75）**：`repo-write/src/org_usage.rs` 幂等归档旧库使用记录，新版 HUD / 资料库接入本机使用记录
- **M3 ⑤ 切换与删旧（12/06，PR #76）**：默认入口切换至组织资料库 + Mac HUD，旧产品层代码整体删除，更新 `docs/MANIFEST.md` 与 smoke 脚本
- **M3 界面打磨与角色工作台（12/07，PR #77、#78）**：Library / HUD / Preferences 布局重构与减法收口；以角色为核心的分栏工作台（紧凑列表 + 90ms 悬停/焦点阅读器、Notion `分类` 分组、核心环节缺口显性化）；新增 `open_notion_url` IPC（IPC 契约 8 → 9）；资料库复制/Esc/全局快捷键隐窗
- **M3 发版前工程加固与真机核验（12/07）**：
  - 关闭旧账 #10 与 #56：`.github/workflows/ci.yml` 的 `bench-c1` 移除 `continue-on-error` 成为阻断级门禁；`bench/hotkey-wake.bench.mjs` 拆出 `bench/hotkey-wake-gate.mjs` 并新增 `isa-swizzle skipped` 降级拦截（附 4 条单元测试 `bench/hotkey-wake.test.ts`）
  - 本地隔离加固：`vite.config.ts` 与 `eslint.config.js` 排除 `.context/` 缓存目录，避免本地 `pnpm test` / `pnpm lint` 误扫
  - 真实库迁移核验：`backups/pre-migrate-1796580018.db`（v19：`usage_records` 119 + `skill_usage` 2 + `resource_usage` 0 = 121 条）与现库 `prompt-hub.db`（v20：`org_usage_events` 中 `legacy_table IS NOT NULL` = 121 条）完全一致，零丢失
  - 真机热唤起实测：`pnpm bench:hotkey-wake` 通过（n=50，P50 `17.254 ms` / P95 `69.750 ms` ≤ 200ms，`NSPanel isa-swizzle` 正常激活无降级）
- **M3 `v0.4.0` 发版触发（12/07）**：三处版本号 + `Cargo.lock` 升至 `0.4.0`，新增 `docs/release-notes/v0.4.0.md`，已打 `v0.4.0` tag 触发 `release.yml`（run `47861044223`）
- **`v0.4.0`、`v0.4.1` 发布**：`v0.4.0` 于 12/07 发布；`v0.4.1`（体验打磨，PR #81，说明见 `docs/release-notes/v0.4.1.md`）于 12/09 发布，为当前 Latest
- **M4 角色插件生成器 MVP（12/07）**：新增 `scripts/org-plugins/`（`generate.ts`、`cli.ts`、`generate.test.ts`、`README.md`）与 `pnpm org:plugins`——按 ADR-039 与总方案 §4 从 `catalog/` 确定性生成 `.claude-plugin/marketplace.json` 与 `plugins/<role-slug>/`（子 agent 含自动拼接的「我在流程中的位置」RACI / 交付物 / 出口门，技能按 `SKILL.md` 输出，提示词按 `disable-model-invocation: true` 输出，自动跳过人类角色与占位角色）；已在真实本机目录试跑通过（全量 14 个角色插件 / 102 文件；首批 3 个核心角色 29 文件）

## In Progress

- PR #68：`docs: M2 信息架构交付包 v0.1`（open，`docs/m2-ia-package`）
- **M-02 核心技能检索与可用性**：验收契约在 PR #92（草稿，分支 `codex/m02-skill-discovery` 的 `specs/milestones/M-02/`，未合并）；工作单 #86–#90 对应草稿 PR #93–#97，#98 同步回执对应 #99，#91 仅有 #100 清单及隔离复测、R3 尚未签收；#101、#103、#106 分别对应 #102、#105、#107；#108、#109 分别对应 #110、#111（均为草稿、未启用）；以上**都未合并**
  - I-01（#86）：ADR-044 技能登记契约与两库对账规则，PR #93。2026-12-14 02:17 UTC（北京时间 10:17） HuiW86 批准契约（[#86 批准回执](https://github.com/HuiW86/prompt-hub/issues/86#issuecomment-7685395307)），同意检查通过后继续 #88；批准**不含**合并、生产 Notion 写入、启用技能与最终验收
  - 私有逐 ID 对账只完成初筛，未经人工确认（汇总见 `docs/skill-index/reconciliation.md`）

## Next Actions

### M-02（以 #86–#91 为准）

- 按 #91（I-06 受控登记、同步对账与原生验收）、#103（小库撤回后旧回执仍可复制）、#106（仅撤回的签发与拉取）、#109（仅撤回计划接入与停用回退）核对各草稿 PR 的集成顺序与组合结果。#91 为 R3、生产前阻塞：涉及生产写入、启用、密钥或真实同步的步骤一律不自动执行，等人逐项授权
- ADR-044 的批次 diff 需人整批确认，写入生产 Notion 另需专门写入授权，启用技能只由人工操作（ADR-044 §2、§5.5）

### M3 收口（以 issue #63 为准）

1. 本机安装版已是 `0.4.1`（2026-12-14 协调端读 `/Applications/prompt-hub.app` 的 `Info.plist`，`CFBundleShortVersionString` = `0.4.1`）；是经自动更新还是手动安装未核，也不代表 M-02 的新能力已启用
2. **`Sync organization catalog` 工作流凭据与变量**（人工操作，执行方不补密钥、不触发同步）：2026-12-14 协调端复核最近 5 次定时运行都失败，run `49220902467` 的 `GH_TOKEN` 为空（对应 `secrets.ORG_REPO_TOKEN` 取值为空）。配置分两份，不要混用：
   - **当前 `main`**：Secrets `ORG_REPO_TOKEN`、`NOTION_TOKEN`；Variables 为八库数据源 `NOTION_{ROLES,PROMPTS,STAGES,DELIVERABLES,FLOWS,SKILLS,RESOURCES,RACI}_DATA_SOURCE_ID`（见 `.github/workflows/org-catalog.yml`、`scripts/org-catalog/README.md`）
   - **M-02 目标**（#99 未合并，#109 对应草稿 #111，未启用）：Secrets 增加签发用的 `ORG_CATALOG_SIGNING_KEY`，共 3 个；同样 8 个数据源变量；另加 #109 的仓库变量开关 `ORG_CATALOG_WITHDRAWAL_PLAN`（草稿 #111 中的名称，以合并版为准），默认关闭、保持原路径
   - 配置完成后是否手动 `workflow_dispatch`，由人决定
3. 审核/处理 open PR #68（M2 信息架构交付包）并补齐 issue #63 上已达成的 M3 进度勾选

### M4（内容与角色插件）

4. 决定将角色插件写入 `HuiW86/prompt-hub-org` 的范围（首批 3 个核心角色 vs 全量 14 个非占位角色）并接入 `org-catalog.yml`，随后在 Claude Code 中安装验证 `/plugin marketplace add HuiW86/prompt-hub-org`
5. HuiW86 确认「标准变更」候选授权清单（Notion 流程模板「标准变更」的适用任务）
6. 做深产品经理、架构师、工程师三个角色，按 Stage-Gate 中等版走一次真实交接

### 基础设施旧账（重构后仍有效，编号沿用旧账）

20. **Developer ID 证书 2027-02-01 到期**，发版后须安排续期并加日历提醒
57. 升 tao 须复核 `src-tauri/src/macos.rs` 的 ivar 镜像
5. 发布收尾：`latest.json` 最低版本字段；`release-signing` 环境 secret 作用域
45. （低优先）G6 未验：1 MiB 日志滚动是否真保留一份；每小时后台线程跨休眠的每日排期
29. 测试套件不在 StrictMode 下跑，而 `pnpm tauri dev` 是——新产品层建测试时一并处理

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

- 交接指针核对（2026-12-14，#108）：`gh release view` 确认 `v0.4.0`、`v0.4.1` 均已发布（非草稿）；`gh run list --workflow org-catalog.yml` 最近 5 次定时运行均失败，run `49220902467` 日志中 `GH_TOKEN` 为空；M-02 相关草稿 PR #93–#97、#99、#100、#102、#105、#107、#110、#111（分别对应 #108、#109，均为草稿、未启用）及计划 PR #92 均未合并
- 本地全量质量与真机门禁（2026-12-07）：
  - `pnpm lint` + `pnpm exec prettier --check .` → 0 error
  - `pnpm test` → **12 文件 / 93 条** passed（含 `bench/hotkey-wake.test.ts` 4 条、`scripts/org-plugins/generate.test.ts` 3 条、`scripts/doc-governance` 2 条）
  - `pnpm build` → `tsc` + `vite build` passed
  - `cargo fmt --check` + `cargo clippy --workspace --all-targets -- -D warnings` + `cargo test --workspace` → **22 条** passed
  - `pnpm bench:hotkey-wake` → n=50，P50 `17.254 ms` / P95 `69.750 ms`（≤ 200ms），`NSPanel isa-swizzle` active
  - 真实库迁移核验 → `pre-migrate-1796580018.db` 121 条 === 现库 `org_usage_events` 已归档 121 条
- `Sync organization catalog`（run `47775786011`）→ 失败（缺 `ORG_REPO_TOKEN` 等 Actions 凭据与变量，见 Next Actions #2）
