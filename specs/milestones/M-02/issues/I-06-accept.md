# 完成受控登记、同步对账和原生验收

```yaml
id: I-06
github: 91
milestone: M-02
type: test-docs
risk: R3
supports: [S1, S2, S3]
requires: [I-02, I-05]
creates:
  - bench/org-ui/skill-acceptance.md
modifies:
  - scripts/org-catalog/README.md
verify: pnpm test && pnpm lint && cargo test --workspace --manifest-path src-tauri/Cargo.toml && cargo clippy --workspace --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings
```

## 目标

隔离通过仍不能证明真实目录、本机安装或部署。 本单负责完成受控登记、同步对账和原生验收。

## 范围

只改契约列出的文件。保留旧索引、数据和历史。

不做：不代替最终用户签收或发布应用。禁止自动执行、按频次分级或绕过人工启用。生产操作另行签字。

## 上下文

HuiW86/prompt-hub @ c53908c，遵循 AGENTS.md、docs/design/02-constitution.md v2、ADR-036、041/042（提案）及 M-02 D1。关联 #63、#54，旧 #28/#40 仅追溯。
验收契约见计划分支 codex/m02-skill-discovery 的 specs/milestones/M-02/milestone.md。真实对账只在已获授权的私有环境开展，不在公开仓库提交数据或访问链接。

## 接口

输入已批准 ADR、映射表、管理员配置、独立复核与变更签字。输出脱敏证据索引，含目录 generation、提交、设备、时间、结果。

## 完成定义

- [ ] 签字前只跑隔离演练。获单独生产授权并备份后按对账表增量登记，需求编译标高阶核心，保留真实审核与验证状态，不改旧索引。
- [ ] 复测新增、改名、升级、撤回和回退，逐 ID 核对历史与八库同代，实际同步失败时停止且不恢复撤回内容。
- [ ] macOS 逐项重放 S1–S3，录屏、剪贴板、日志、独立复核和热唤起 P95 ≤ 200ms 齐全。回写原单，交人验收，不自行发版。
- [ ] 在原单附提交、变更说明、验证日志及未覆盖项。通过 lint、类型检查、相关回归与审查。附 CI、回退演练和人审结论。

## 验证方式

在仓库根运行 `pnpm test && pnpm lint && cargo test --workspace --manifest-path src-tauri/Cargo.toml && cargo clippy --workspace --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings`，退出码 0 且上列人工证据齐备才可验收。

## 调度

M-02 · P1 · 唯一负责角色为验收负责人，领取时绑定一个 Agent。前置为I-02, I-05。仅限唯一 owner 标签指定的执行方领取。依赖未满足禁止开工。请开草稿 PR 并回写原单，禁止自行合并。文件冲突先回原单。
