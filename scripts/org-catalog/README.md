# 组织目录 M3②

第一版覆盖角色库与提示词库。生成器写入组织仓库的 `catalog/roles.json` 与
`catalog/prompts.json`。每库包含 `schemaVersion: 1`、`library`、两库共用的内容
SHA-256 `generation` 和 `rows`。每行包含 Notion 页面 `id`（小写、无连字符）、
`url` 和沿用 Notion 字段名的 `properties`。Mac 同时读取同一代的两库，仍支持
M3③ 的原型数组。

| 库 | Notion 字段及类型 | 内容规则 |
| --- | --- | --- |
| 角色 | 名称（title）、系统提示词（rich_text） | 名称必填，系统提示词可留空 |
| 提示词 | 名称（title）、正文和什么时候用（rich_text）、环节（select）、角色（relation） | 名称、正文必填，环节采用规划、执行、检查、改进或标准，可留空。角色可留空表示组织公共，也可关联多个角色 |

正文按 Notion 富文本片段原样拼接，保留空格和换行。两个库按页面 ID 排序，
角色关联也按 ID 排序。生成器校验字段类型、非空值、重复 ID、关联目标库和
关联页面。每库单次删除超过上次条目的 20% 会中止生成。

## 使用快照验证

使用 Node.js 22.18+ 和仓库锁定的 pnpm 版本。fixture 是虚构的 Notion API
数据，包含多角色关联、组织公共提示词和多段正文。

```sh
pnpm install --frozen-lockfile
pnpm org:catalog --snapshot scripts/org-catalog/fixtures/snapshot.json --org-repo /tmp/prompt-hub-org-fixture
```

真实快照使用同样的 JSON 输入契约。根对象的 `schemaVersion` 为 1，`libraries.roles`
和 `libraries.prompts` 各包括 Notion data source 的 `id`、`properties` 和完整的
`pages`。属性与页面对象采用 Notion API 返回结构。使用已读取完整且
`has_more: false` 的关系属性。把真实快照存放在本项目工作树以外。

## 接入 Notion 与定时发布

设置只读集成的 `NOTION_TOKEN`，授权集成访问两个库，再设置
`NOTION_ROLES_DATA_SOURCE_ID` 与 `NOTION_PROMPTS_DATA_SOURCE_ID`。两个 ID
采用 Notion data source ID。运行 `pnpm org:catalog --org-repo <本地组织仓库路径>`
即可直接读取 Notion。生产接入前可先在临时目录运行并校对字段名、类型和关系。

GitHub Actions 使用同名变量存放两个 data source ID，用 Secrets 存放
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
pnpm org:dev
```

LaunchAgent 在登录时和每五分钟执行一次快进拉取。组织资料库打开和 HUD 唤起
时根据本地提交读取目录。使用角色名搜索，或使用空格组合角色名与提示词
关键词。在 HUD 选中提示词后按回车复制正文，在资料库打开提示词后点击「复制」。
测试 fixture 时，可把生成的 `catalog` 放入一个空的 `ORG_CHECKOUT` 目录。
