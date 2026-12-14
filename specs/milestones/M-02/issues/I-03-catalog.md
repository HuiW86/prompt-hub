# 让目录与插件遵守同一审核和撤回规则

```yaml
id: I-03
github: 88
milestone: M-02
type: feature
risk: R2
supports: [S1, S2, S3]
requires: [I-01]
creates:
  - src/org/skill-policy.ts
  - src/org/skill-policy.test.ts
modifies:
  - src/org/catalog-contract.ts
  - src/org/catalog.ts
  - src/org/role-workbench.test.tsx
  - scripts/org-catalog/generate.ts
  - scripts/org-catalog/notion.ts
  - scripts/org-catalog/generate.test.ts
  - scripts/org-plugins/generate.ts
  - scripts/org-plugins/generate.test.ts
  - src-tauri/crates/repo-core/src/catalog.rs
  - src-tauri/crates/prompt-hub-mcp/src/server.rs
verify: pnpm test scripts/org-catalog scripts/org-plugins src/org/skill-policy.test.ts && cargo test --workspace --manifest-path src-tauri/Cargo.toml
```

## 目标

现有契约将用途投影成正文，插件可能间接带入已撤回来源。 本单负责让目录与插件遵守同一审核和撤回规则。

## 范围

只改契约列出的文件。保留旧索引、数据和历史。

不做：不安装技能、不更改源库。禁止自动执行、按频次分级或绕过人工启用。生产操作另行签字。

## 上下文

HuiW86/prompt-hub @ c53908c，遵循 AGENTS.md、docs/design/02-constitution.md v2、ADR-036、041/042（提案）及 M-02 D1。关联 #63、#54，旧 #28/#40 仅追溯。
验收契约见计划分支 codex/m02-skill-discovery 的 specs/milestones/M-02/milestone.md。真实对账只在已获授权的私有环境开展，不在公开仓库提交数据或访问链接。

## 接口

消费 ADR-044。Entry.skill?: SkillMeta，导出 evaluateSkill(meta: SkillMeta, proof: LocalProof | null): SkillDecision，区分可展示、可分发与可复制。

## 完成定义

- [ ] 旧数组、缺字段可读，未知不放行。待过滤只保留允许展示的摘要，已撤回不输出，旧 ID 不覆盖历史。
- [ ] 插件只分发获批且验证与版本一致的内容，引用链含撤回提示词时禁止输出，MCP 同规则。正例不误删，执行正本不得派生成第二份可编辑源。
- [ ] 覆盖混代拒绝、版本变化失效、重复生成幂等、缺角色及来源提示词反例。
- [ ] 角色工作台回归覆盖旧技能标题和摘要可见、未审核正文隐藏、已获准技能可见，保留现有键盘与悬停行为。
- [ ] 在原单附提交、变更说明、验证日志及未覆盖项。通过 lint、类型检查、相关回归与审查。附 CI、回退演练和人审结论。

## 验证方式

在仓库根运行 `pnpm test scripts/org-catalog scripts/org-plugins src/org/skill-policy.test.ts && cargo test --workspace --manifest-path src-tauri/Cargo.toml`，退出码 0 且上列人工证据齐备才可验收。

## 调度

M-02 · P0 · 唯一负责角色为目录工程师，领取时绑定一个 Agent。前置为I-01。仅限唯一 owner 标签指定的执行方领取。依赖未满足禁止开工。请开草稿 PR 并回写原单，禁止自行合并。文件冲突先回原单。
