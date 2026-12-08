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

GitHub Actions 使用同名变量存放 8 个 data source ID，用 Secrets 存放
`NOTION_TOKEN` 和 `ORG_REPO_TOKEN`。后者需要私有组织仓库的 Contents 读写权限。
私有仓库需有初始提交和默认分支。工作流每半小时运行一次，也可从本项目
默认分支手动触发。校验通过且生成内容有变动时，工作流提交目录并在提交中
列出增删改。可在私有仓库用 `git revert` 回滚。

## macOS 本地副本

使用 HTTPS 和 GitHub CLI 凭据时，先运行 `gh auth login` 和 `gh auth setup-git`。
把私有仓库克隆到应用的本地数据目录。

```sh
ORG_CHECKOUT="$HOME/Library/Application Support/dev.prompt-hub/org"
mkdir -p "$(dirname "$ORG_CHECKOUT")"
git clone https://github.com/HuiW86/prompt-hub-org.git "$ORG_CHECKOUT"
mkdir -p "$HOME/Library/LaunchAgents"
cp scripts/org-catalog/dev.prompt-hub.org-pull.plist "$HOME/Library/LaunchAgents/"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/dev.prompt-hub.org-pull.plist"
pnpm tauri dev
```

LaunchAgent 在登录时和每五分钟执行一次快进拉取。组织资料库打开和 HUD 唤起
时根据本地提交读取目录。使用角色名搜索，或使用空格组合角色名与提示词
关键词。在 HUD 选中提示词后按回车复制正文，在资料库打开提示词后点击「复制」。
测试 fixture 时，可把生成的 `catalog` 放入一个空的 `ORG_CHECKOUT` 目录。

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
