# 验证八库同步前提并阻止不完整发布

```yaml
id: I-02
github: 87
milestone: M-02
type: feature
risk: R2
supports: [S3]
requires: []
creates:
  - scripts/org-catalog/preflight.test.ts
  - scripts/org-catalog/preflight.ts
modifies:
  - .github/workflows/org-catalog.yml
  - scripts/org-catalog/README.md
verify: pnpm test scripts/org-catalog/preflight.test.ts
```

## 目标

同步需要在目标校验前检查必要配置，并兼容旧数组。 本单负责验证八库同步前提并阻止不完整发布。

## 范围

只改契约列出的文件。保留旧索引、数据和历史。

不做：不写密钥、不恢复线上发布。禁止自动执行、按频次分级或绕过人工启用。生产操作另行签字。

## 上下文

HuiW86/prompt-hub @ c53908c，遵循 AGENTS.md、docs/design/02-constitution.md v2、ADR-036、041/042（提案）及 M-02 D1。关联 #63、#54，旧 #28/#40 仅追溯。
验收契约见计划分支 codex/m02-skill-discovery 的 specs/milestones/M-02/milestone.md。真实对账只在已获授权的私有环境开展，不在公开仓库提交数据或访问链接。

## 接口

读取既有 ORG_REPO_TOKEN、NOTION_TOKEN 和八个 NOTION_*_DATA_SOURCE_ID，只报告缺项名，保留私有目标校验。

## 完成定义

- [ ] 模拟缺令牌、缺一库、公开目标均退出非零且不写入，模拟完整配置通过，不输出凭据。
- [ ] 记录管理员最小授权、暂停定时写入和回退步骤。不得借用个人凭据，不触发线上同步。
- [ ] 用生成器 fixture 验证八文件同代与二次无差异。配置未就绪时明确阻塞生产。
- [ ] 在原单附提交、变更说明、验证日志及未覆盖项。通过 lint、类型检查、相关回归与审查。附 CI、回退演练和人审结论。

## 验证方式

在仓库根运行 `pnpm test scripts/org-catalog/preflight.test.ts`，退出码 0 且上列人工证据齐备才可验收。

## 调度

M-02 · P0 · 唯一负责角色为集成工程师，领取时绑定一个 Agent。前置为无。仅限唯一 owner 标签指定的执行方领取。依赖未满足禁止开工。请开草稿 PR 并回写原单，禁止自行合并。文件冲突先回原单。
