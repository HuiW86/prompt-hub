# CLAUDE.md — prompt-hub 项目级 AI 上下文

> 本文件为 prompt-hub **项目级**约束。全局规则见 `~/.claude/CLAUDE.md`（中文沟通 / Conventional Commits / [P0] 设计原则等），本文件**只承载项目特有的**约束。
>
> 双向链接：[[02-constitution]] 是项目铁律，本文件是 AI 在 prompt-hub 工作的行为规范。

---

## §1 一句话定位

prompt-hub 是 **AI 组织的能力地图与取用台**（[[036-ai-org-system]]）：组织结构与内容在 Notion 编辑，生成角色插件交给 agent、生成目录交给应用；应用只读，负责跨工具取用、一眼看全、数据。它是 AI OrgOS 的「专业能力与资源中心」，不运行任务。

**项目正在重构**（[[038-keep-infrastructure-rewrite-product]]）：保留基础设施，产品功能从零重写，切换后一次删旧；M3 已于 2026-12-06（UTC）切换并删除旧产品层（PR #76）。重构唯一入口是 [[2026-12-02-refactor-master-plan]]，进度在 issue #63。旧代码与旧设计文档描述的是重构前的应用，只作历史参考。

---

## §2 关键命令

> 全栈技术决议完毕（[[09-tech-stack#§3]]）：Tauri 2.x + React 19.2 + pnpm 10.x + Vite 7.x + Vitest 4 + cargo test。M0 已建仓，所有命令可直接跑；`bench:*` 脚本已落地（2026-05-25，cold-start 走 subprocess + Swift CGWindow probe / hotkey-wake 走 `--features bench` Rust auto-cycle）。

```bash
# 包管理
pnpm install                                              # 安装依赖（lockfile 提交）
pnpm install --frozen-lockfile                            # CI 环境

# 开发与构建
pnpm tauri dev                                            # Dev server + Tauri shell（Vite HMR）
pnpm tauri build                                          # 生产构建（输出 .dmg / .msi / .app.tar.gz）

# 质量
pnpm test                                                 # Vitest 全量（前端单元 + 集成 + jsdom，单次）
pnpm test:watch                                           # Vitest watch mode
pnpm lint                                                 # ESLint 10 flat config
pnpm format                                               # Prettier 3.x
pnpm exec prettier --check .                              # Prettier 检查（不写盘）
cargo test --workspace --manifest-path src-tauri/Cargo.toml           # Rust 测试（含 tempfile SQLite fixture）—— --workspace 必须，否则只测 bin pkg（0 测试），真实用例在 repo-core/repo-write/prompt-hub-mcp
cargo fmt --manifest-path src-tauri/Cargo.toml                        # Rust 格式化（fmt 默认覆盖整个 workspace）
cargo clippy --workspace --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings  # Rust lint（--all-targets 覆盖 trybuild 等 test target）

# 性能 benchmark（[[02-constitution#C1]] 200ms 唤起自检）
pnpm bench:cold-start                                     # spawn → 首次 CGWindow entry P95（debug build baseline ~258ms / p50 ~175ms，2026-06-12 M0-4 签名后回归；C1 不约束此项）
pnpm bench:hotkey-wake                                    # show()+set_focus() Rust 调用 P95（baseline ~13-15ms，2026-06-05 auto-cycle 主线程修复后口径，2026-06-12 签名后复测 12.9-13.5ms 无回归；旧 ~0.02ms 为跑不通的失效数字；不含 OS shortcut dispatch ~10ms）。P95 超 200ms 时退出码 1（2026-07-01 P0-6），可作自动化 C1 gate
# BENCH_ROUNDS=N pnpm bench:cold-start                    # 自定义轮数（默认 20）
# ⚠️ 两个 bench 自 2026-09-04 起在一次性 HOME（mkdtemp）里跑空库，不再触碰真实资产库（此前 bench 会把真实库迁到工作树 schema，2026-09-04 就发生过一次）；cold-start 旧 baseline 取自真实库、之后取自空库，跨此日期的数字不可直接比较
```

**lockfile 政策**（[[004-choose-package-manager#6]]）：禁用 `npm install` / `yarn install` / `bun install` —— 它们会产生 lockfile 冲突。

---

## §3 项目三温区映射

### 热区（始终注入）
- `CLAUDE.md`（本文件）
- `docs/design/02-constitution.md`（v2.0）— 10 条铁律
- `docs/design/01-spec.md`（v1.0）— 定位与八条设计原则
- `docs/plans/2026-12-02-refactor-master-plan.md` — 重构唯一入口（里程碑 M0–M5）
- `HANDOFF.md` — 跨会话断点

### 温区（按需取用）
- `docs/adr/036-ai-org-system.md`、`037-gates-flows-terminology.md`、`038-keep-infrastructure-rewrite-product.md`、`039-org-repo-on-github.md`、`040-m4-interface.md` — 组织模型、门与术语、重构方式、Notion 到应用的通路、新应用界面技术选型
- `docs/design/09-tech-stack.md`（v1.5）— 基础设施技术栈，继续有效
- 其余 `docs/adr/*` — 决策追溯；状态为 Superseded 的只作历史

### 冷区（仅显式查询时取）
- 已冻结的旧设计文档（ADR-038）：`03-product-spec`（v0.35）、`04-user-flows`、`05-design-spec`（v0.29）、`06-prd`（v0.19）、`07-features`（v1.37）、`08-sitemap`、`10-ops-spec`、`11-test-spec`
- `docs/MANIFEST.md`（v1.26）— 全文件清单
- `docs/design/CHANGELOG.md`、git history — 变更追溯
- `~/Vault/知识库/方案模板/产品文档体系方法论.md` v1.3 — 文档体系治理与重写模板

---

## §4 代码规范（项目特有）

> 通用规范（命名 / 注释英文 / Conventional Commits）见全局。本节只列 **prompt-hub 特有**的。

### 4.1 CSS 必须用 token
**任何组件 CSS / 内联样式禁止裸 px / 裸 hex / 裸 ms 值**——必须引用 `--fs-*` / `--space-*` / `--color-*` / `--duration-*` token。见 [[prompt-hub-mvp#§0-T1]]。

**失败案例**：旧 `#1D9E75` 字面量混入代码导致颜色不一致，2026-05-18 全量替换为 `var(--color-task-border)`。

### 4.2 结构与术语不自创
新增分类维度、层级或枚举值前，先找到公认框架出处并写进 ADR（[[02-constitution#B2]]）；一个字段只表达一个维度（[[02-constitution#B3]]）。名称同样沿用出处：起名前先问「这个词在哪里有定义」，答不上来就用白话直述或删掉这个概念，不造新词（对照表见 [[037-gates-flows-terminology#5.8]]）。提方案时每条自带出处标签：有出处 / 经裁剪 / 自创。

### 4.3 应用只读，不运行任务
应用不提供组织结构与内容正文的编辑入口（[[02-constitution#B1]]），不建任务单、状态、派发或执行日志（[[02-constitution#D2]]）。

### 4.4 重构期间的代码边界
- 旧产品层（三层资产、场景、SOP、对齐坐标与漂移账、全景、草稿收件箱、网站、技能与角色目录、编辑、废纸篓、导入导出、MCP 写入）重构期间曾冻结，已在 M3 切换时整体删除（2026-12-06 UTC，PR #76），只在 git 历史中保留，不恢复。
- 新产品层在新目录从零写，不 import 旧产品层代码；基础设施（桌面壳、快捷键、签名、更新、SQLite 底座、守门）按 ADR-038 §5.1 复用。
- 界面基础件、`tokens.css`、通用 hooks 不预先继承，新界面定稿后逐个判断。

### 4.5 性能预算
任何主形态相关代码必须保持唤起 ≤ 200ms P95（[[02-constitution#C1]]）。涉及主形态启动路径的改动需附 benchmark。

---

## §5 文档工作流（项目特有）

### 5.1 变更必须走方法论 §7 八步
任何 spec / prd / product-spec / design-spec 改动走 [[~/Vault/知识库/方案模板/产品文档体系方法论#§7]] 流程：锁定 diff → 影响半径 → 上游一致性 → bump → 涟漪更新 → features 回写 → ADR → AI 层同步。

#### 5.1.1 减法快车道（2026-08-18 omar 拍板）

**纯删除类 UI 改动不走八步**，只在 `docs/design/CHANGELOG.md` 记一行即可提交。

适用范围（**四类，封闭清单**）：

| 类别 | 例 |
|---|---|
| 删解释性文案 | 层标记 pill、区域副标题、无决策价值的计数 |
| 删装饰 | 重复图标、冗余色块、纯修饰性描边 |
| 删未实现占位 | 尚无实装的区域 stub |
| 删动效 | 触发 layout 的 transition、无信息量的位移动画 |

**边界（越界即回落八步）**：

- ❌ 删的东西**承载语义或状态**（区分层级 / 表达选中 / 传递计数含义）→ 不是减法，是契约变更
- ❌ 删 `tokens.css` 条目 → 属 [[05-design-spec]] §3c token 契约，走八步
- ❌ 删区域、删功能、删数据字段 → 走 ADR
- ❌ 一次删三处以上 → 已构成设计 pass，走八步

**为什么开这条**：八步对"新增"与"删除"施加同等仪式成本，使得修一个 UI 缺陷比新增一个 UI 区域更贵，理性选择就是继续新增——这正是前端"什么都有道理但主角不明"的成本结构成因（2026-08-17 前端评价复盘）。快车道只降**减法**的成本，不降加法的。

**留痕要求**：CHANGELOG 那一行必须写明删了什么 + 依据哪一类，否则半年后无法与"手滑删掉"区分。

#### 5.1.2 日志不签字（2026-09-03 omar 拍板）

**人审只签「图纸类」改动**——[[01-spec]] / [[02-constitution]] / [[03-product-spec]] / [[05-design-spec]] / [[06-prd]] 里回答「应该长什么样」的契约条款。

**「记录类」内容不进人审队列**——[[11-test-spec]] §2 计数与 §4.x 走查记录、[[07-features]] §7 留证、`docs/design/CHANGELOG.md`、[[HANDOFF]]。这类内容由 AI 逐句反查代码后**直接归档**（`status` 可直接写 `ratified`），omar 想抽查随时翻。

**一份文档两类并存时按章节分**：test-spec §1 / §3 / §5 是图纸（改测试分层、改 gate 契约、改性能预算走人审），§2 / §4.x 是日志。

**反查怎么做**：起**只读**子代理，对增量逐句出三列——一致 / 不一致（附 `file:line`）/ 无法核（真机观测、截图、退出码这类代码里没有对应物的）。不一致的**先改再归档**；无法核的条目保留原文并在归档说明里标明条数。

**送审图纸时只给「一句话的决定 + 推荐选项」**，不把 diff 落点逐条列成裁点——裁点数量应该等于决策数量，不等于改动数量。

**为什么开这条**：八步对「改图纸」和「记日志」收一样的签字费，于是每段工作都攒出一批待人审，人审成了瓶颈而不是防线。而记录类内容的真实风险根本不是「omar 没看」，是**AI 凭印象写错**——G4 的 D1 / D2 / D3 三个根因走查当天全写错，纠错靠的是回头读代码不是人签；本规则首跑就在 [[11-test-spec]] 的增量里抓出 8 处不一致。**签字签不出正确性，反查才行。**比喻：房主签图纸，不签施工日志。

冻结文档（ADR-038）不走八步：不再修改，需要时按方法论模板整篇重写，重写版另起版本并签字。

### 5.2 文档主笔人分工
- 🧑 人主笔：`docs/design/01-spec.md` / `docs/design/02-constitution.md`
- 🤝 共创：`CLAUDE.md` / `docs/adr/*` / `docs/plans/*`，以及重写后的 product-spec、design-spec、user-flows
- 🤖 AI 主笔（人审）：重写后的 prd、test-spec、ops-spec、features、sitemap；`docs/design/09-tech-stack.md`

AI 不得擅自起草人主笔文档（spec / constitution），可起草共创 / AI 主笔文档但必须等人审。

### 5.3 决策走 ADR
- 任何「二选一 / 多选一」的不可逆决策 → 开 ADR（模板：`docs/adr/000-template.md`）
- constitution 变更 → 必须先开 ADR（[[02-constitution#E1]]）
- 技术栈 bump major version → 必须开 ADR（[[09-tech-stack#§5]]）
- ADR 签字前先过「出处审计」：方案里每项结构、名称、规则标有出处 / 经裁剪 / 自创

### 5.4 Anchor 命名约定

项目采用**复合 anchor** 指代表格行 / 子任务项 / 列表项。标准 Markdown 解析器（GitHub / Obsidian 部分场景）不一定能跳转，但人/AI 阅读时可定位：

- `[[prompt-hub-mvp#§0-T1]]` — prompt-hub-mvp.md §0 章节下的 T1 子任务（实际标题 `### T1 ...`，单独 anchor 也能解析为 `[[prompt-hub-mvp#T1]]`）
- `[[09-tech-stack#§3-D1]]` — 09-tech-stack.md §3 决策表的 D1 行（**不可解析**：D1 是表格行不是标题，纯人/AI 视觉定位）
- `[[CLAUDE#§6]] 第 N 项` — 列表项用"§N + 文字补语"，不写 `#§6-#N` 复合形式

**新增引用时**：优先用真实标题 anchor；表格行 / 列表项的复合形式仅在"指向粒度小于子标题"时使用，且默认接受其不可机器跳转。

---

## §6 忌讳清单（不要做的事）

每条都来自真实约束或方法论铁律，**违反请立即停手**：

1. **不要内嵌 LLM SDK 用于内容生成**——违反 [[02-constitution#D1]]
2. **不要写自动发送内容给 AI 的逻辑**——违反 [[01-spec]] §5.4，复制只到剪贴板
3. **不要在应用里加编辑或任务运行功能**——违反 [[02-constitution#B1]] / [[02-constitution#D2]]
4. **不要自创分类、名词或混用维度**——违反 [[02-constitution#B2]] / [[02-constitution#B3]]；每层结构与名称以 ADR-036、ADR-037 的参考框架为准
5. **不要把数据上传到任何外部服务**——违反 [[02-constitution#A2]]；唯一例外是生成器把 Notion 内容的生成物推到私有仓库 HuiW86/prompt-hub-org（ADR-039）；使用记录等本机状态一律不上传
6. **不要给设计文档就地补丁**——走方法论 §7 八步（例外：§5.1.1 减法快车道、§5.1.2 记录类反查归档、冻结文档不改只重写）
7. **任何 dependency major version bump 必须开 ADR**——技术栈锁定见 [[09-tech-stack#§3]]，bump 流程见 [[09-tech-stack#§8]]
8. **不要在旧产品层上加功能，也不要让新产品层 import 旧产品层**——违反 ADR-038
9. **不要让 AI 起草 spec / constitution**——人主笔文档（§5.2）；HuiW86 明确授权时例外（2026-12-02 授权起草宪法与 01-spec 的重写版），仍须其签字
10. **不要写根 README.md 重复本文件**——CLAUDE.md 是单一入口；`docs/design/README.md` 是文档索引表

---

## §7 当前状态指针

> 只留指针，不留编年史。进度以 issue #63 为准，决策以 ADR 为准，变更明细以 `docs/design/CHANGELOG.md` 为准。

- **重构**：总方案 [[2026-12-02-refactor-master-plan]] v1.1 active（2026-12-03 HuiW86 签字，先做工具再填内容）；ADR-036、037、038、039、040 Accepted；宪法 v2.0 ratified、01-spec v1.0 active（2026-12-02 HuiW86 签字）。当前里程碑见 issue #63。
- **Notion**：组织结构骨架已建（业务域、生命周期阶段与门、交付物、角色分工 RACI、流程模板），M1 按 ADR-037 调整。
- **发版与本机安装版**：M3 已切换，最新发布为 `v0.4.1`（2026-12-09）；本机安装版 2026-12-14 核实为 0.4.1（`Info.plist`）。`v0.4.1` 不含 M-02。重构前的版本与安装记录见 CHANGELOG 与 `docs/website-tab/evidence/local-install-2026-09-24.md`。
- **M-02 技能取用**：代码已于 2026-12-14 合并到 `main`（PR #112、#115、#117），尚未发版，也未在生产验收；目录同步工作流已手动停用；0.4.1 读不了新目录格式，恢复同步前要先发新版。剩余工作在 #91，验收契约在 `specs/milestones/M-02/milestone.md`。
- **下一动作**：见 [[HANDOFF#Next-Actions]]
