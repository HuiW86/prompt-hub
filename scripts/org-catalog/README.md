# 组织目录 M3②

生成器读取 Notion 的 8 个数据源（角色、提示词、生命周期阶段、交付物、流程模板、
技能、资源中心、角色分工 RACI），写入组织仓库 `catalog/` 下 8 个文件：`roles`、
`prompts`、`stages`、`gates`、`deliverables`、`flows`、`skills`、`resources`
（[ADR-041](../../docs/adr/041-catalog-contract-all-libraries.md)）。每个文件包含
`schemaVersion: 1`、`library`、全部文件共用的内容 SHA-256 `generation` 和 `rows`。
每行包含 Notion 页面 `id`（小写、无连字符）、`url` 和沿用 Notion 字段名的
`properties`。

字段清单只有一份：`src/org/catalog-contract.ts` 的 `catalogFields`，生成器、
应用和插件生成器共用。派生规则：

- **门**：Notion 没有门库。阶段库上的自主度等级、放行条件、必须满足、应该满足、
  把关人移到 `gates.json`，每个阶段一道门，`id` 为 `gate-<阶段 ID>`。
- **RACI**：每行恰一个角色、一个阶段、一个关系，写入 `roles[].raci`
  （`{阶段 ID: R/A/C/I}`），冲突即中止。
- **排序**：行按页面 ID 排序；流程模板的入口与经过阶段、RACI 键按阶段「顺序」
  排序；其他关系按 ID 排序。

提示词库有「本地 ID」（rich_text）时，生成器保留该字段，用于关联 0.3.1 的
使用记录。正文按 Notion 富文本片段原样拼接，保留空格和换行。生成器校验字段类型、
枚举值、重复 ID、关系目标库和关系页面。每库单次删除超过上次条目的 20% 会中止
生成。首次运行可覆盖建仓时的扁平数组文件。

## 提示词角色反向关联

提示词库「角色」是关系时照原样读取。只有该字段为 rich_text（旧文本）时，生成器改从
角色库「提示词」关系按页面 ID 反向建立每条提示词的角色，作为同一个 v1「角色」关系交给
后续校验。旧文本留在 Notion，生成器不读取、不改写、不输出；角色库「提示词」和提示词库
「组织过程资产」也不写进目录。在线读取时，只有此模式才分页读取角色库「提示词」。

此模式下任一项即中止生成：

- 角色库「提示词」缺失、不是关系或不指向提示词库；提示词库「组织过程资产」缺失或不是 select
- 某个角色页缺「提示词」、关系未读全（`has_more` 不是 `false`）、同一角色重复列同一提示词、
  列出提示词库里没有的页面
- 「组织过程资产」选了名称为空的选项（未选为 `null`，表示不共享）
- 共享（选了「组织过程资产」）的提示词又被角色列出
- 已启用、不共享的提示词没有被任何已启用角色列出

一条提示词可属于多个角色。未启用的提示词可以不属于任何角色。不按名称或旧文本推定归属。
旧文本与反向结果的逐条对账不在生成器内做。

## 使用快照验证

使用 Node.js 22.18+ 和仓库锁定的 pnpm 版本。fixture 是虚构的 Notion API
数据，包含多角色关联、组织公共提示词和多段正文。

```sh
pnpm install --frozen-lockfile
pnpm org:catalog --snapshot scripts/org-catalog/fixtures/snapshot.json --org-repo /tmp/prompt-hub-org-fixture
```

真实快照使用同样的 JSON 输入契约。根对象的 `schemaVersion` 为 1，`libraries`
下 8 个库（`roles`、`prompts`、`stages`、`deliverables`、`flows`、`skills`、
`resources`、`raci`）各包括 Notion data source 的 `id`、`properties` 和完整的
`pages`。属性与页面对象采用 Notion API 返回结构。使用已读取完整且
`has_more: false` 的关系属性。把真实快照存放在本项目工作树以外。

## 接入 Notion 与定时发布

设置只读集成的 `NOTION_TOKEN`，授权集成访问 8 个库，再为每个库设置
`NOTION_<库>_DATA_SOURCE_ID`：`ROLES`、`PROMPTS`、`STAGES`、`DELIVERABLES`、
`FLOWS`、`SKILLS`、`RESOURCES`、`RACI`。ID 采用 Notion data source ID，缺任何
一个都会报错退出。运行 `pnpm org:catalog --org-repo <本地组织仓库路径>`
即可直接读取 Notion。生产接入前可先在临时目录运行并校对字段名、类型和关系。

GitHub Actions 用同名 Secrets 存放 8 个 data source ID、`NOTION_TOKEN`、
`ORG_REPO_TOKEN` 和 `ORG_CATALOG_SIGNING_KEY`，合计 11 个 Secrets；只有撤回开关
`ORG_CATALOG_WITHDRAWAL_PLAN` 是普通变量。`ORG_REPO_TOKEN` 需要私有组织仓库的
Contents 读写权限。
私有仓库需有初始提交和默认分支。工作流每半小时运行一次，也可从本项目
默认分支手动触发。每次校验通过都在私库提交签名标记 `catalog-published.json`，即使目录内容没有变化。未成功推送的标记不能成为本机回执。

## 同步前提检查

`scripts/org-catalog/preflight.ts` 在工作流里分四步把关，任一项不过即退出码 1，
后续步骤不会运行，私有仓库不会写入：

| 参数 | 检查 | 位置 |
| --- | --- | --- |
| `--env` | `ORG_REPO_TOKEN`、`NOTION_TOKEN`、`ORG_CATALOG_SIGNING_KEY` 和 8 个 `NOTION_<库>_DATA_SOURCE_ID` 都已设置且非空 | 安装依赖前，不联网 |
| `--visibility <值>` | 目标仓库可见性为 `private` | 目标校验步骤，原 `select(.visibility == "private")` 保留 |
| `--org-repo <路径>` | 现有 `catalog/` 的 8 个文件缺失、为建仓时的扁平数组或为当前契约格式（逐行校验）；其他格式中止 | 检出组织仓库后、生成前 |
| `--output <路径>` | 生成结果 8 个文件齐全、全为当前契约格式、逐行合规、`generation` 为相同的 64 位十六进制；缺档、旧数组、混代都中止 | 生成后、发布前 |

本地运行时输出只含缺项名，不输出任何值。GitHub 对未设置的 secret 和变量传空串，空串按缺项算。
生成前遇到旧扁平数组和混代目录只提示，允许生成器修复；生成后仍有则不发布。本地可用假值
模拟：`pnpm test scripts/org-catalog/preflight.test.ts`。

## 公开 Actions 日志

本项目仓库公开，Actions 日志任何人可读。工作流里的预检（`preflight.ts`）、生成
（`pnpm org:catalog`）和签发（`publish.ts`）命令的标准输出与错误输出都不写入日志，
因为其中的异常可能带页面 ID、标题、正文或关联值。命令失败时该步骤仍以原退出码中止，
后续步骤不运行、私库不写入；日志只留一行固定的 `::error::`，说明是哪一步、输出已隐去。
要看详情，在本机对隔离的组织仓库副本运行同一条命令（参数见上表与上文），本地命令的
诊断输出不受影响。`workflow.test.ts` 用合成哨兵值检查这些命令的输出不进日志，并检查
每条这类命令都带丢弃输出的重定向。

## 管理员启用、暂停与回退

生产同步需仓库管理员按以下步骤人工启用，不使用任何个人账号凭据。工作流在
第 4 步之前一直保持停用：

1. **暂停定时写入**：在 Actions 页面停用「Sync organization catalog」，或运行
   `gh workflow disable org-catalog.yml`。停用后不再有新的定时或手动运行，但不会
   取消已开始的运行：用
   `gh run list --all --workflow org-catalog.yml --json databaseId,status --jq '.[] | select(.status != "completed") | .databaseId'`
   列出未结束的运行，逐个 `gh run cancel <运行 ID>`，再查一次确认列表为空。
   配置未就绪时前提检查失败的运行也不写入，但每半小时会留下一次失败记录，
   因此未就绪期间同样保持停用。
2. **最小授权**：`ORG_REPO_TOKEN` 用专用机器账号签发的 fine-grained token，
   只授予 `HuiW86/prompt-hub-org` 一个仓库的 Contents 读写和 Metadata 只读，
   设置到期日。不使用日常个人账号的令牌。
   `NOTION_TOKEN` 用只读内部集成（仅「读取内容」能力），只分享给 8 个库。
   8 个 data source ID 和令牌都存为仓库 Secrets（ID 原存为 Variables 的，改存后删除
   同名 Variables）；撤回开关仍是 Variables。
   单独保管 Ed25519 签名密钥，私钥 PEM 仅通过 Actions Secret `ORG_CATALOG_SIGNING_KEY` 注入。经独立渠道核对公钥指纹，将公钥 PEM 固定在本机组织仓库外。不得从候选目录引入信任。轮换时先暂停取用和发布，更新两端并验签后再恢复。
3. **客户端与校对**：按 [ADR-041](../../docs/adr/041-catalog-contract-all-libraries.md)
   §5.4 确认读取该目录的每台机器已升级到读取八库契约的应用版本（0.4.1 及更早
   版本读到新格式会拒绝整份目录）。再在临时目录用真实快照或本地 Notion 读取
   运行一次并校对。
4. **启用**：以上全部完成后 `gh workflow enable org-catalog.yml`，从默认分支
   手动触发一次，确认前提检查通过、私有仓库只出现一条目录提交且 8 个文件
   `generation` 相同。
5. **回退**时先按第 1 步暂停，停止本地定时器并使本机回执失效。核对备份和撤回记录，经授权恢复源数据，重放后续撤回，校验后用新签名提交向前发布。裸 revert、重置分支或复制旧回执均不能证明恢复成功。签名密钥失信时暂停同步并轮换，独立核对已发布内容。

## macOS 本地副本

生产安装须先获授权。使用独立的只读 Git 凭据和已审核的本项目脚本。首次接入先在隔离位置准备本地仓库，核验签名与目录后才对应用开放。不要让应用直接消费未经核验的初次克隆。默认分支为 main，origin URL 必须与独立配置的可信地址一致。

- 用 Node.js 22.18+。在 `dev.prompt-hub.org-pull.plist` 的安装副本中替换 `__NODE__`、`__PROMPT_HUB__` 和 `__PUBLIC_KEY__` 为本机绝对路径，核对 shell 和 XML 转义。通过 `plutil -lint` 并手工验证一次后才按授权加载。不要同时运行旧的直接拉取任务。
- 模板登录时启动，每五分钟执行 `pull.ts`。候选提交验证父提交、上游时间、八库内容摘要、同代与签名后才允许快进。工作区必须干净。成功后在应用数据目录原子替换 `org-sync.json`，四个字段为 `schemaVersion`（1）、`revision`（40 位提交）、`generation`（64 位摘要）和 `syncedAtMs`（上游发布毫秒时间）。原标记重复拉取不能延长 60 分钟有效期。
- 拉取或验签失败时检查退出码、回执是否失效、远端分支、时间、公钥与工作区，禁止硬重置以跳过检查。上游失败无法立即通知离线端，最后一次成功仅在有效期内成立。本机定时器或 Node 无法启动时也要核对回执过期情况。
- 在同一数据目录的 `skill-roots.json` 配置 `roots` 绝对路径数组。应用只读指定目录的下一层技能文件。无审核、版本、依赖、安装或同步证据时不允许复制调用句。

## 0.3.1 使用记录迁移

启动时在同一份 `prompt-hub.db` 中创建 `org_usage_events`。旧库先写入完整的
`backups/pre-migrate-*.db`，再在单个事务中归档以下事件、删除旧产品表并切换
到 v20。升级后的活动表为 `settings` 和 `org_usage_events`，自定义唤起快捷键保留。
新安装直接创建这两张表。

| 0.3.1 表 | 归档与匹配 |
| --- | --- |
| `usage_records` | 每条复制事件及附带字段原样保留。通过 `target_id` 精确匹配提示词的「本地 ID」。无目标 ID 的即时组合保留为一条旧事件 |
| `skill_usage`、`resource_usage` | 保留每条事件与原技能或资源 ID。正式目录目前覆盖角色与提示词，技能与资源历史显示为「旧结构」，有同类型本地 ID 时可关联 |

每条历史以旧表名和记录 ID 去重。缺少有效文本 ID 的提示词事件用 SQLite
原行号归档。旧源表存在时读取器可幂等归档，源表缺失时跳过。资料库显示
已归档总数、旧结构数和异常数。坏字段保留原始 SQLite 值，异常记录计入归档
统计。无法匹配或匹配不唯一的记录保留为「旧结构」。匹配使用当前本机目录，
因此之后补齐唯一的本地 ID 即可关联历史。

新版在剪贴板写入成功后记一次使用，并按新版目录 ID 计数。空结果搜索在按
回车时记一条本机事件。旧版资源、技能和提示词的累计字段属于派生计数，
迁移以三张事件表为准。使用数据仅存于本机数据库。

可选的只读 MCP 以组织 Git 副本路径或 `PROMPT_HUB_ORG` 启动，提供
`list_catalog`。桌面的 SQLite 路径由桌面应用使用。

## 技能登记与维护（M-02 隔离验收稿）

按 ADR-044 以 Skills 页面 ID 登记，旧 Skill Index 只读。用旧 ID 确认关联，遇到同名、多个候选或历史断链请保留原记录并交人复核。执行文件、脚本及资源在 GitHub 正本维护。目录、插件和 Prompt Hub 都不能反向编辑登记。

1. 新增时先核对维护者、来源、用途、别名、版本、正本和依赖。按系统影响、覆盖面和复用性定层级。需求编译属于高阶核心。没有验证证据时保留实际开发与审核状态。
2. 改名保留页面 ID，并把旧称加入别名。升级后重新检查对应提交、指令、安装版本、依赖及证据。验证版本不随登记版本自动递增。摘要中不可见的字段不可据此判断为空。
3. 先在隔离目录运行八库预检。检查同代、引用、数量变化和旧 ID 唯一性。失败即停止分发。撤回量超过删除保护阈值时先暂停取用并人工核对，不能沿用旧凭据表示同步成功。
4. 生产变更单独签字并保存私有备份、差异、generation 和提交。回退前暂停取用，回退后重放后续撤回，再核验全部消费者。禁止直接把历史快照作为新的可用目录。

见[隔离与原生验收清单](../../bench/org-ui/skill-acceptance.md)。
