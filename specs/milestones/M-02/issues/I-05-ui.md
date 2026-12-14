# 在技能视图和 HUD 找到核心技能并复制核验过的指令

```yaml
id: I-05
github: 90
milestone: M-02
type: feature
risk: R1
supports: [S1, S2]
requires: [I-04]
creates:
  - src/org/skill-discovery.test.tsx
modifies:
  - src/org/Hud.tsx
  - src/org/Library.tsx
  - src/org/Entry.tsx
  - src/org/RoleWorkbench.tsx
  - src/org/catalog.ts
  - src/org/kinds.ts
  - src/org/layout.css
  - src/org/catalog-integration.test.tsx
verify: pnpm test src/org && pnpm lint && pnpm exec tsc --noEmit
```

## 目标

当前搜索只匹配字段子串，HUD 回车复制用途。 本单负责在技能视图和 HUD 找到核心技能并复制核验过的指令。

## 范围

只改契约列出的文件。保留旧索引、数据和历史。

不做：不恢复旧 Tab、不引入在线模型。禁止自动执行、按频次分级或绕过人工启用。生产操作另行签字。

## 上下文

HuiW86/prompt-hub @ c53908c，遵循 AGENTS.md、docs/design/02-constitution.md v2、ADR-036、041/042（提案）及 M-02 D1。关联 #63、#54，旧 #28/#40 仅追溯。
验收契约见计划分支 codex/m02-skill-discovery 的 specs/milestones/M-02/milestone.md。真实对账只在已获授权的私有环境开展，不在公开仓库提交数据或访问链接。

## 接口

使用 Entry.skill 与 evaluateSkill(meta: SkillMeta, proof: LocalProof | null): SkillDecision。复用 searchCatalog、现有剪贴板和成功计数。

## 完成定义

- [ ] 技能页一键核心，支持层级、来源、用途、状态交叉查询和清空。需求编译、把需求拆成任务、Requirement Compilation 首条同 ID，频次反转仍成立。
- [ ] 详情显示用途、依赖、版本、审核、安装、证据及登记与正本入口。待过滤仅展示准许摘要。键盘、按钮和角色视图都禁止绕过。
- [ ] 已核验样本逐字复制调用句，失败可重试且不计数。输入法、Esc、空态、非技能复制回归通过，附截图。
- [ ] 在原单附提交、变更说明、验证日志及未覆盖项。通过 lint、类型检查、相关回归与审查。

## 验证方式

在仓库根运行 `pnpm test src/org && pnpm lint && pnpm exec tsc --noEmit`，退出码 0 且上列人工证据齐备才可验收。

## 调度

M-02 · P0 · 唯一负责角色为交互工程师，领取时绑定一个 Agent。前置为I-04。仅限唯一 owner 标签指定的执行方领取。依赖未满足禁止开工。请开草稿 PR 并回写原单，禁止自行合并。文件冲突先回原单。
