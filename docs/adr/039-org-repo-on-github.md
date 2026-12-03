---
type: adr
project: prompt-hub
status: Accepted
author: ai
created: 2026-12-02
description: 组织内容的生成物托管在私有 GitHub 仓库 HuiW86/prompt-hub-org：生成器在 GitHub Actions 定时读 Notion、校验后提交；该仓库同时是 Claude 插件市场与应用目录；本机定时拉取，应用只读本地副本、不联网
related:
  - 02-constitution
  - 036-ai-org-system
  - 038-keep-infrastructure-rewrite-product
  - 2026-12-02-refactor-master-plan
  - 2026-12-02-requirements-inputs
---

# ADR-039：组织仓库托管在私有 GitHub，生成器在 GitHub Actions 运行

## 1. 标题与日期

- **标题**：Notion → 私有 GitHub 仓库（一份产物）→ Claude Code 与应用两个读者
- **日期**：2026-12-02
- **决策者**：HuiW86（提出「走网络、同步到 GitHub、拉到本地」，并交由 Claude 设计）
- **影响范围**：重构总方案 §4、M3；CLAUDE.md §6 第 5 条；新仓库 HuiW86/prompt-hub-org；prompt-hub 仓库新增生成器与工作流

## 2. Status

`Accepted`（2026-12-03，HuiW86 签字）

## 3. Context

- 应用与插件都需要从 Notion 拿结构与内容；宪法 A2 要求应用本体不联网，Notion 读取在应用之外完成。
- 2026-12-02 讨论中先提出「本地 git 仓库作唯一产物」，HuiW86 指出本地容易丢，提议仓库同步到 GitHub、再拉到本地。
- 已关闭的 ADR-033 草案留下的数据：手动导出导入 12 天零执行，靠人触发一定会断。
- 生成物可以随时从 Notion 重建；真正只在本机的是使用记录与界面偏好。

## 4. Options Considered

### Option A：本地仓库 + 本机 launchd 运行生成器
- 优点：不引入新的外部服务。
- 缺点：Notion 令牌放在本机；Mac 关机或丢失时不生成、无异地历史；插件市场只能本机用。

### Option B：私有 GitHub 仓库 + GitHub Actions 运行生成器 + 本机定时拉取 ✅
- 优点：Mac 关机照常生成；GitHub 保存完整历史；本地副本可随时重拉；Claude Code 官方支持私有 GitHub 仓库作插件市场并可后台自动更新；本机不存 Notion 令牌。
- 缺点：内容多了一份在 GitHub 的副本；要管两个令牌；刷新时效依赖 GitHub 定时任务。

### Option C：应用直接从 GitHub 拉取
- 否决：应用进程出现网络请求，违反宪法 A2 证伪条件。

### Option D：应用读 Claude Code 克隆下来的插件市场目录
- 否决：依赖 Claude Code 的内部路径，它一改我们就断；只用 Codex、网页版时也拿不到更新。

## 5. Decision

选 **Option B**。

1. **仓库**：HuiW86/prompt-hub-org，私有。内容只有生成物：`.claude-plugin/marketplace.json`、`plugins/`、`catalog/<库名>.json`、README（注明生成物，勿手改）。不放应用代码，不放使用记录。
2. **生成器**：代码与工作流放在 prompt-hub 仓库；用 Notion 官方 SDK；输出确定（排序稳定，同一份 Notion 生成两次结果一致）；有变化才提交，提交信息列出增删改的条目。
3. **触发**：GitHub Actions 定时每 30 分钟一次，另可手动触发；同一时间只运行一个。
4. **保险**：结构校验不符、或一次要删除的条目超过阈值 → 运行失败、不提交，GitHub 发通知。回滚用 `git revert`。
5. **令牌**：`NOTION_TOKEN` 为只读集成，只授权组织相关的库；`ORG_REPO_TOKEN` 为细粒度令牌，只对 prompt-hub-org 有写权限。两者都存为 GitHub Actions 密钥，不进日志。
6. **本机**：
   - Claude Code：`/plugin marketplace add HuiW86/prompt-hub-org`，在 `/plugin` 的 Marketplaces 中打开自动更新；凭据用 `gh auth login` 与 `gh auth setup-git`。
   - 拉取：一个 launchd 任务每 5 分钟与登录时执行 `git pull --ff-only`，失败时保留现有副本。
   - 应用：唤起时比较本地副本的提交号，变了才重新载入 `catalog/`；应用进程不联网。
7. **不上传的**：使用记录、常用位、界面偏好。计数回写 Notion 留待 M5 另行决定。
8. **规则同步**：CLAUDE.md §6 第 5 条注明本 ADR 为唯一例外。宪法 A2 字面不变：Notion 读取与生成在应用之外，应用只读本地文件。

## 6. Consequences

### 正向后果
- Mac 丢失或重装：内容在 Notion，生成物在 GitHub，重新拉取即可；只损失本机使用记录（另有本地每日备份）。
- 一份产物同时服务 agent 与应用，M4 的角色插件直接写进同一仓库。
- 差异报告、版本、回滚由 git 提供，不再自建。

### 负向后果
- 内容在 GitHub 多一份私有副本。
- 刷新有延迟：最长约 30 分钟加拉取间隔；急用时可手动触发工作流。
- 多一个仓库、两个令牌、一个本机拉取任务。

### 未来反悔成本
- 低。生成器输出改指本地目录、拉取任务撤掉即可回到 Option A；应用读的始终是本地文件，不受影响。

## 7. 出处审计

| 项 | 归类 | 出处 |
|---|---|---|
| 私有 GitHub 仓库作插件市场、后台自动更新、凭据走本机 git | 有出处 | Claude Code 文档「Host and maintain a marketplace」 |
| 本地目录作插件市场、改动下次会话生效 | 有出处 | Claude Code 文档「Create a marketplace」 |
| 生成器作为外部数据的提供者、整批写入 | 有出处 | Backstage「Entity providers」 |
| 运行时不调 Notion、读生成产物 | 有出处 | Notion 无头 CMS 静态站做法 |
| 不用 Notion webhooks | 有出处 | 需要公网 HTTPS 端点；宪法 A2、A3 |
| 结构校验、删除阈值 | 经裁剪 | ADR-033 草案 |
| 30 分钟、5 分钟两个间隔 | 自创 | 运营取舍，可随使用调整 |
