# 仅撤回签发与拉取（#106）

混合异常的处理办法：一批变更里既有明确撤回、又有超出 20% 的意外缺行时，正常目录整批拒绝；
只把有明确证据的撤回单独签发一次。这次签发**不延长**旧授权。本文只覆盖签发（`publish.ts`）
和拉取（`pull.ts`），生成端由 #103 / #105 负责。

## 契约

**计划文件**由生成 CLI 的 `--withdrawal-plan <路径>` 写出，必须放在组织仓库之外，只有两种形状：

```json
{"schemaVersion":1,"mode":"normal","generation":"<64 hex>"}
{"schemaVersion":1,"mode":"withdrawal-only","previousGeneration":"<64 hex>","generation":"<64 hex>"}
```

多字段、少字段、未知 `mode`、两个 generation 相同、文件位于仓库内，一律拒绝。

**签发**：`node scripts/org-catalog/publish.ts --org-repo <dir> [--withdrawal-plan <file>]`

- 不带 `--withdrawal-plan`：行为与之前完全一致。
- `mode: "normal"`：照常签发，另外要求产出目录的 generation 等于计划里的值。
- `mode: "withdrawal-only"`，必须同时满足以下条件，否则什么都不提交：
  1. 当前 HEAD 是可信的签发提交：由签发身份提交、只有一个父提交；标记（常规或仅撤回）用同一把密钥验签通过；
     标记绑定的父提交和提交时间都对得上；目录摘要与签名一致；8 个文件齐全且属于同一代；
     generation 等于计划里的 `previousGeneration`。
  2. 新目录是旧目录的**严格子集**：每个库的头部不变；每一行都能在旧目录里找到同 ID、
     内容完全相同（忽略键顺序）的行；没有重复 ID；至少删掉一行。新增、修改、什么都没删，都会被拒绝。
  3. 写入仅撤回标记，提交时间取**原标记时间**，不用本次运行的时钟。

**仅撤回标记**（`catalog-published.json`）有 9 个字段：

```json
{"schemaVersion":1,"mode":"withdrawal-only","generation":"…","previousGeneration":"…",
 "parent":"<40 hex>","previousMarkerSha256":"<父提交标记文件字节的 SHA-256>",
 "publishedAtMs":<原标记时间>,"contentSha256":"…","signature":"<base64>"}
```

签名用 Ed25519，前缀标签是 `prompt-hub org catalog withdrawal-only v1`，和常规标记的
`… publish v1` 不同，所以两种签名不能互相冒用。签名绑定的内容：父提交、父标记的精确字节、
新旧两代 generation、原时间和新内容摘要。

**拉取**：只有标记能被解析为仅撤回形状，并且验签通过时，才走下面这条路径。

- 候选提交本身的检查和常规路径一样：提交者、单个父提交、只改目录和标记、`parent`、
  提交时间等于 `publishedAtMs`、摘要、完整且同代、generation。
- 再从 Git 对象重新核验父提交：它必须是可信签发（同上第 1 条）；它的标记字节哈希要等于
  `previousMarkerSha256`；它的 generation 要等于 `previousGeneration`；它的时间要等于
  本标记的 `publishedAtMs`；新目录必须是它的严格子集。
- 时间检查：常规标记仍然要求严格晚于上次回执；仅撤回标记允许**等于**上次回执时间，
  但不允许早于。60 分钟的过期判断照旧以 `publishedAtMs` 为准。
- 回执的形状不变，`syncedAtMs` 是原标记时间，所以截止时间保持不变。应用端
  （`skill_proof.rs`）不需要改。

## 能挡住的情况

| 情况 | 结果 |
|---|---|
| 把撤回标记的时间往后改，借此续期 | 拉取拒绝：不是原签发时间 |
| 夹带新增或修改的行 | 签发和拉取都拒绝：不是纯删除 |
| 换掉父标记，或改成别的父提交 | 拉取拒绝：父标记不同，或属于另一个提交 |
| 把旧的撤回提交重放到更新的发布之后 | 拉取拒绝：属于另一个提交，或上游倒退 |
| 用常规签名冒充撤回签名，或用别的密钥签 | 拉取拒绝：签名无效 |
| 回执时间往回走 | 拉取拒绝：不比上次回执新 |
| 旧版客户端收到仅撤回标记 | 当作格式错误拒绝，并删掉回执（失败即关闭） |

测试在 `withdrawal.test.ts`，共 30 例。对关键防护逐条做过变异检查，每条都有测试能捕获。

## 接线（本 PR 不做）

已部署的工作流和生产环境都**没有改动**。以后要启用时：

1. 生成步骤加上 `--withdrawal-plan "$RUNNER_TEMP/plan.json"`（这个参数等 #105 合入后才有）。
2. 签发步骤加上同一个参数，指向同一个文件。
3. 正常运行时，计划写出 `mode: "normal"`，签发会核对 generation。

生成端确保只把有明确证据的撤回放进仅撤回目录。签发端和拉取端只核验「这是对上一代可信目录的纯删除」，
不再核对 Notion 里的证据。

## 未测

- 和 #105 生成端的真实联调：本 PR 的测试用手工改写的目录代替生成端的产出
- 真机 HUD、资料库、MCP、插件端到端；离线；真实 Notion；GitHub CI
- 剩余行里是否还引用已撤回的 ID（这是生成端级联的责任，签发端不检查）
- 撤回发布时原授权已经过期的情况：签发照常进行，客户端按过期拒绝，不会续期
