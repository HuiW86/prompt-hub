# 从对话记录沉淀提示词

找出你在 Claude Code 和 claude.ai 里跨多天反复发过的提示词，逐条确认后以「待过滤」写进 Notion 提示词库（[ADR-043](../../docs/adr/043-harvest-prompts-from-own-chats.md)）。

两部分：

- `pnpm org:harvest`：本机脚本，不联网。抽取你发出的内容，过滤、脱敏、去重分组，写出候选清单。
- `skill/SKILL.md`：技能「从对话记录找重复提示词」，让 Claude 读候选清单、对照已有目录、逐条问你、把收下的写进 Notion。复制到 `~/.claude/skills/harvest-repeated-prompts/` 后用 `/harvest-repeated-prompts` 调用。

## 来源

| 来源 | 读取 | 说明 |
| --- | --- | --- |
| Claude Code | `~/.claude/history.jsonl` 的 `display` | 只含你输入的提示词，不随 `cleanupPeriodDays` 清理；按时间戳增量读取 |
| claude.ai | 官方导出 `conversations.json` 中 `sender = human` 的 `text` 块 | 设置 → 隐私 → 导出数据；邮件链接 24 小时过期，解压后用 `--claude-export` 传入 |

不读会话全文 `~/.claude/projects/*.jsonl`：它含工具输出与读到的文件内容，且默认 30 天删除。云端 Claude Code 会话不在本机 `history.jsonl`。

## 运行

```sh
pnpm org:harvest                                   # 只读 Claude Code
pnpm org:harvest --claude-export ~/Downloads/claude-export   # 同时导入 claude.ai 导出
```

| 参数 | 默认 | 作用 |
| --- | --- | --- |
| `--workdir` | `~/.prompt-hub/harvest` | 工作目录；落在任何 git 仓库内时拒绝运行 |
| `--history` | `~/.claude/history.jsonl` | Claude Code 提示词历史 |
| `--no-history` | | 本次不读 Claude Code |
| `--claude-export` | | `conversations.json` 或其所在目录 |
| `--min-days` | `2` | 一组至少出现在几个不同日期 |
| `--threshold` | `0.4` | 字符三元组 Jaccard 相似度阈值 |
| `--no-gitleaks` | | 不调用 gitleaks |

工作目录内容（权限 600，不进仓库、不上传）：

- `prompts.jsonl`：过滤脱敏后的语料，按 id 去重累积
- `state.json`：上次读到的 Claude Code 时间戳
- `candidates.md` / `candidates.json`：候选清单
- `decisions.md`：技能写入的逐条判定记录

## 过滤与脱敏

1. 丢弃斜杠命令、`!` 命令、少于 10 个字、超过 2000 字、含大段粘贴占位的条目。
2. 命中密钥规则的整条丢弃。内置规则覆盖常见 API key、令牌、私钥与「密码：xxx」写法；本机装有 [gitleaks](https://github.com/gitleaks/gitleaks)（`brew install gitleaks`）时再用它扫一遍。输出第一行写明 gitleaks 是否生效。
3. 身份证号、手机号、邮箱替换为占位词。人名、客户名由确认环节人工把关。

## 分组

完全相同或相近的提示词按字符三元组（中文不需分词）与每组首条比较，相似度不低于阈值即并入。只输出出现在至少 `--min-days` 个不同日期的组，按天数、次数排序，每组给 3 条最近的不同样例。

## 测试

```sh
pnpm exec vitest run scripts/prompt-harvest
```
