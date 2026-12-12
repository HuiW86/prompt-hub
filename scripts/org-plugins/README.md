# 组织角色插件生成器（M4）

按 ADR-039 与重构总方案 §4，将 `catalog/` 目录 snapshots 确定性地生成为 Claude Code 插件市场产物：

- `.claude-plugin/marketplace.json`：组织自建插件市场索引
- `plugins/<role-slug>/.claude-plugin/plugin.json`：角色插件清单
- `plugins/<role-slug>/agents/<role-slug>.md`：子 agent（系统提示词 + 自动拼接的「我在流程中的位置」：RACI 阶段分工、负责交付物、需通过的出口门必须满足清单）
- `plugins/<role-slug>/skills/<skill-slug>/SKILL.md`：关联技能（Agent Skills 开放标准）。`description` 取「用途」；正文为用途加「来源提示词」的正文；技能出现在「角色」关系里每个角色的插件中
- `plugins/<role-slug>/skills/<prompt-slug>/SKILL.md`：关联提示词（带 `disable-model-invocation: true`，作为只能由人触发的 `/命令`）；已作为某技能来源提示词的，不再重复输出

技能与命令名取 Notion 的「英文名」（小写字母、数字、单个连字符）；缺失或不合规时用兜底名，并在输出末尾列出，便于回 Notion 补填（ADR-042）。

## 用法

```bash
# 试跑（不写盘，只打印覆盖度与缺口报告）
pnpm org:plugins --org-repo "$HOME/Library/Application Support/dev.prompt-hub/org" --dry-run

# 仅生成 M4 首批三个深度角色到临时目录预览
pnpm org:plugins \
  --catalog "$HOME/Library/Application Support/dev.prompt-hub/org/catalog" \
  --out /tmp/prompt-hub-org-plugins-preview \
  --roles 产品经理,架构师,工程师

# 全量写入组织仓库（默认跳过人类角色与 ADR-036 占位角色）
pnpm org:plugins --org-repo /path/to/prompt-hub-org
```

同一份 `catalog/` 连续运行两次输出字节级完全一致（`generation` SHA-256 稳定）。
