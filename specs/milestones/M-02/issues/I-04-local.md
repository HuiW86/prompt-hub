# 提供可追溯的本机安装与版本证据

```yaml
id: I-04
github: 89
milestone: M-02
type: feature
risk: R2
supports: [S2, S3]
requires: [I-03]
creates:
  - src-tauri/src/skill_proof.rs
  - src/org/skill-proof.test.ts
modifies:
  - src-tauri/src/lib.rs
  - src-tauri/src/org.rs
  - src/org/ipc.ts
  - src/org/useCatalog.ts
  - src/org/skill-policy.ts
  - src/org/ipc-contract.test.ts
verify: cargo test --workspace --manifest-path src-tauri/Cargo.toml && pnpm test src/org/skill-proof.test.ts src/org/ipc-contract.test.ts
```

## 目标

已启用和已验证是独立维度，登记无法证明本机安装。 本单负责提供可追溯的本机安装与版本证据。

## 范围

只改契约列出的文件。保留旧索引、数据和历史。

不做：不扫描未配置目录、不写用户文件。禁止自动执行、按频次分级或绕过人工启用。生产操作另行签字。

## 上下文

HuiW86/prompt-hub @ c53908c，遵循 AGENTS.md、docs/design/02-constitution.md v2、ADR-036、041/042（提案）及 M-02 D1。关联 #63、#54，旧 #28/#40 仅追溯。
验收契约见计划分支 codex/m02-skill-discovery 的 specs/milestones/M-02/milestone.md。真实对账只在已获授权的私有环境开展，不在公开仓库提交数据或访问链接。

## 接口

沿用 evaluateSkill(meta: SkillMeta, proof: LocalProof | null): SkillDecision。LocalProof 记录设备范围、安装、版本、依赖、校验时间、目录新鲜度。

## 完成定义

- [ ] 仅异步只读已配置的本机技能根，限制路径和符号链接，不执行脚本、不联网、不上传路径。
- [ ] 已装但未验证、无权限、依赖缺失、版本漂移、过期目录分别返回原因，全部满足才可复制。
- [ ] 目录换代和卸载后清旧结果，失败保留上次完整展示并禁用调用，原生热唤起 P95 ≤ 200ms。
- [ ] 在原单附提交、变更说明、验证日志及未覆盖项。通过 lint、类型检查、相关回归与审查。附 CI、回退演练和人审结论。

## 验证方式

在仓库根运行 `cargo test --workspace --manifest-path src-tauri/Cargo.toml && pnpm test src/org/skill-proof.test.ts src/org/ipc-contract.test.ts`，退出码 0 且上列人工证据齐备才可验收。

## 调度

M-02 · P0 · 唯一负责角色为桌面工程师，领取时绑定一个 Agent。前置为I-03。仅限唯一 owner 标签指定的执行方领取。依赖未满足禁止开工。请开草稿 PR 并回写原单，禁止自行合并。文件冲突先回原单。
