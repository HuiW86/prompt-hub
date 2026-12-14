# 确定技能登记契约并输出两库差异清单

```yaml
id: I-01
github: 86
milestone: M-02
type: spike
risk: R2
supports: [S1, S3]
requires: []
creates:
  - docs/adr/044-skill-registry.md
  - docs/skill-index/reconciliation.md
modifies:
  - docs/skill-index/README.md
verify: git diff --check && pnpm test src/org/catalog.test.ts
```

## 目标

Skills 和旧索引缺稳定跨库映射，先确定迁移与分级规则。 本单负责确定技能登记契约并输出两库差异清单。

## 范围

只改契约列出的文件。保留旧索引、数据和历史。

不做：不直接迁移或启用资产。禁止自动执行、按频次分级或绕过人工启用。生产操作另行签字。

## 上下文

HuiW86/prompt-hub @ c53908c，遵循 AGENTS.md、docs/design/02-constitution.md v2、ADR-036、041/042（提案）及 M-02 D1。关联 #63、#54，旧 #28/#40 仅追溯。
验收契约见计划分支 codex/m02-skill-discovery 的 specs/milestones/M-02/milestone.md。真实对账只在已获授权的私有环境开展，不在公开仓库提交数据或访问链接。

## 接口

提供 SkillMeta v1，沿用页面 ID。层级、来源、正本、别名、调用句、依赖、验证版本、证据链接、旧 ID 均为可选字段，定义类型、缺省和来源。

## 完成定义

- [ ] 出具逐 ID 差异表到获准的私有位置，仓库仅放汇总与规则。旧索引逐项标记关联、新登记候选、退役或需核对，Skills 逐项检查缺失。
- [ ] 同名异源不合并，EDL 保留历史指向 benchmark-reuse，需求编译关联 ai-ads-planning，核对学习闭环与 learning-loop。
- [ ] 列出字段增量、人工审核及回退步骤，ADR 获人审后才放行下游。只读，不改真实库。
- [ ] 在原单附提交、变更说明、验证日志及未覆盖项。通过 lint、类型检查、相关回归与审查。附 CI、回退演练和人审结论。

## 验证方式

在仓库根运行 `git diff --check && pnpm test src/org/catalog.test.ts`，退出码 0 且上列人工证据齐备才可验收。

## 调度

M-02 · P0 · 唯一负责角色为需求架构师，领取时绑定一个 Agent。前置为无。仅限唯一 owner 标签指定的执行方领取。依赖未满足禁止开工。请开草稿 PR 并回写原单，禁止自行合并。文件冲突先回原单。
