# 仅撤回签发与拉取（#106）

混合异常的处理办法：一批变更里既有明确撤回、又有超出 20% 的意外缺行时，正常目录整批拒绝；
只把有明确证据的撤回单独签发一次。这次签发**不延长**旧授权。本文覆盖签发（`publish.ts`）、
拉取（`pull.ts`）和工作流接线（#109），生成端由 #103 / #105 负责。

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

## 接线（#109）

工作流 `.github/workflows/org-catalog.yml` 已接好，但**默认关闭**。开关是仓库变量
`ORG_CATALOG_WITHDRAWAL_PLAN`（Settings → Secrets and variables → Actions → Variables）：

| 变量值 | 行为 |
|---|---|
| 不设、空、`disabled` | 原路径：生成和签发的命令与接线前逐字相同 |
| `enabled` | 新路径：生成和签发都带 `--withdrawal-plan` |
| 其他任何值（`true`、`Enabled`、带空格……） | 在第一个联网步骤之前失败，不回显变量值 |

打开后：

- 「Choose the withdrawal plan」步骤给出 `$RUNNER_TEMP/org-catalog-plan-<run_id>-<attempt>.json`。
  这个路径在组织仓库之外，每次运行（含重跑）都不同；已经存在（文件或链接）就失败，不复用。
- 生成和签发从同一个步骤输出拿路径，不各自拼。
- 失败即关闭，**绝不退回原路径**：开关为 `enabled` 但步骤输出为空、开关关闭却拿到了路径、
  生成器没写出计划文件、计划文件是符号链接，生成或签发都直接失败，不签名、不推送。
- 不变的部分：签名密钥仍只给前置检查（只查是否存在）和签发两步；目标仓库私有检查、只在 `main` 跑、
  `permissions: contents: read`、触发方式、并发组都不变。没有新增密钥或权限。

### 启用顺序

1. #105 合入 main（生成 CLI 才认识 `--withdrawal-plan`）。在此之前打开开关，旧生成器会因未知参数失败，
   本次不发布；生成器若静默忽略参数，签发会因「没写出计划」失败。两种都不会发布。
2. #107 合入 main，**并且所有拉取端都升级到含 #107 的版本**。旧拉取端收到仅撤回标记会当作格式错误拒绝、
   删掉回执，目录在下一次常规发布前不可信（失败即关闭，但用户可见）。
3. 本接线合入 main。此时开关仍是关的，行为与之前相同。
4. 由仓库负责人设置变量为 `enabled`。下一次定时或手动运行生效。

### 可观察证据

- 运行日志「Choose the withdrawal plan」打印 `Withdrawal-only path: on` 或 `off`。
- 正常同步：签发日志 `Committed <sha> for generation …`，提交时间等于本次运行时间。
- 仅撤回：组织仓库的提交说明含 `! normal sync refused: …` 和每条撤回行；签发日志 `Committed withdrawal-only <sha> …`；
  组织仓库里 `catalog-published.json` 有 `"mode":"withdrawal-only"`，`publishedAtMs` 和提交时间
  都等于上一次常规发布，不是本次运行时间。
- 拉取端：回执的 `syncedAtMs` 不变，60 分钟期限照旧从原发布算起。

### 仅撤回不续期

仅撤回发布只做减法，标记带的是上一代的原时间，所以它只能让目录**变少**，不能让旧授权**变长**。
如果整批同步一直被拒、只靠撤回发布，客户端会在原发布 60 分钟后按过期拒绝，这是预期行为：
需要人去处理 Notion 里的意外缺行，让常规同步恢复。

### 故障暂停

任何一步失败，后面的步骤都不跑，组织仓库保持上一次的提交。出现以下情况时，先把变量改成 `disabled`
暂停新路径，再排查：签发报「Output generation does not match the plan」「HEAD is not the plan's previous
generation」「adds a row」「edits a row」「Previous publish …」之类的拒绝；拉取端报仅撤回相关的拒绝；或者连续出现仅撤回发布。

### 回退

- 回退就是把变量改成 `disabled` 或删掉。下一次运行走原路径，在仅撤回提交之上照常签发常规标记；
  新旧拉取端都能接上（已用隔离样本验证）。
- 需要回退代码时，revert 本接线的提交即可，效果同上。
- **绝不重放旧撤回**：不要把保存下来的仅撤回提交重新推到组织仓库，不要 force-push 回某个撤回提交，
  不要手工拿旧计划文件调用 `publish.ts`。拉取端会以「Upstream moved backwards」拒绝这种重放（已验证），
  但那会让所有客户端失去回执。计划文件只存在于当次运行的 `RUNNER_TEMP`，运行结束即丢弃，不上传为构件。

接线测试在 `workflow.test.ts`：从工作流文件里取出各步骤的脚本，用记录参数的替身代替
`pnpm` / `node` / `git` 在临时目录里跑，覆盖开关取值、缺计划、空路径、旧路径逐字不变、
密钥和权限不扩大；不实际运行工作流。

## 未测

- 和 #105 生成端的真实联调：本 PR 的测试用手工改写的目录代替生成端的产出
- 工作流在 GitHub Actions 上的真实运行（按要求未运行）；`${{ }}` 表达式求值与步骤跳过语义靠 Actions 本身，测试里是模拟
- 真机 HUD、资料库、MCP、插件端到端；离线；真实 Notion；GitHub CI
- 剩余行里是否还引用已撤回的 ID（这是生成端级联的责任，签发端不检查）
- 撤回发布时原授权已经过期的情况：签发照常进行，客户端按过期拒绝，不会续期
