# 从 Notion 导入角色目录

从 Notion 读出数据后，使用 Python 3.9 或更新版本在仓库根目录运行离线转换器。桌面端在角色工作台选择生成的 JSON 导入。每次导入会整份替换目录。

```sh
python3 scripts/role-hub/convert.py /path/to/source.json /path/to/role-hub-index.json --legacy docs/skill-index/skill-index.json
```

首次试用可在空白测试库中直接导入 [example-index.json](example-index.json)。仓库提供了生成它的合成源文件 [example-source.json](example-source.json)。使用自己的数据时，输出目录须已存在。

## 源数据形状

源文件是一个 UTF-8 JSON 对象。下列数据库行均包含系统列 `url`。关系字段使用有序的页面 URL 数组，或者连接器 SQL 返回的数组 JSON 字符串。导出时读取所有页，并显式传入空关系。

| JSON 键 | 数据源 | 导出字段 |
| --- | --- | --- |
| roles | 角色库 | 名称、定位、职责、提示词、技能、关联资源、核心能力 |
| prompts | Prompt Hub 提示词库 | 名称、类型、本地 ID、已弃用、正文 |
| skills | 技能库 | 名称、用途、启用状态，以及存在时的旧索引 ID |
| resources | 资源中心 | 名称、类型、内容与引用、用途、权限与安全说明 |
| capabilities | 能力库 | 名称、定义、验收标准 |
| commonsPages | 组织级公共协同协议与通用方法规范 | 每页提供 url、name、sections。每节提供 name、items，items 按原序列出提示词页面 ID 或 URL |

角色到提示词的链接使用原始 Notion 页面 ID。本地资产按「本地 ID」查找，缺值时保留展示且禁用复制。已弃用的提示词从角色关联中过滤。组织公共按规范页的真实 ID 分组，标题保留小节名，正文取自被引用提示词的完整字段。每个公共条目同时保留原库的 localKind、localId，客户端由此找到本机的最新正文，并将中途口令记入正确的使用记录。缺少本地 ID 时不会按同名提示词猜配。

技能启用状态「已启用」「待过滤」「暂不启用」映射为 `installed`、`candidate`、`retired`。传入旧索引后，未明确迁移的行保留原 ID 和字段；「旧索引 ID」只接受事实源中的明确映射。应当使用完整旧索引，遗漏的技能在桌面端导入时会退役。

转换器只处理本机文件。源数据和生成的个人目录应保存在私人目录中，输出文件权限为 0600。仓库里的示例数据均为虚构。

运行转换器回归测试：

```sh
python3 -B -m unittest discover -s scripts/role-hub
```
