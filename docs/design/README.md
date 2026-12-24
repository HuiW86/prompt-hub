---
type: index
project: prompt-hub
description: docs/design 文档索引——11 篇核心设计文档（契约/状态/知识）+ L5 派生上下文（与外部 AI 工具的协作契约）的编号、主笔人与内容速查
---

# prompt-hub 设计文档

## 体系概述

prompt-hub 的项目文档体系——主文档分三类：契约层（spec / constitution / product-spec / user-flows / design-spec / prd）、状态层（features / sitemap / tech-stack）、知识层（ops-spec / test-spec + `plans/` + `adr/`）。本目录 `docs/design/` 收录 11 篇编号核心设计文档；实施方案见 `../plans/`，架构决策见 `../adr/`。

> 项目正在重构（ADR-038）：01、02、09 有效，其余编号文档已冻结，描述的是重构前的应用，只作历史。重构入口见[总方案](../plans/2026-12-02-refactor-master-plan.md)，当前有效文件清单见 [MANIFEST §0](../MANIFEST.md)，AI 进场基线见根目录 `CLAUDE.md`。

## 文档索引

| 编号 | 文档 | 主笔 | 内容 |
|------|------|------|------|
| 01 | [spec](./01-spec.md) | 🧑 人 | AI 组织的能力地图与取用台——定位、组织模型、八条设计原则与边界 |
| 02 | [constitution](./02-constitution.md) | 🧑 人 | 项目宪法——10 条不可违反铁律，违反任一条项目即转型 |
| 03 | [product-spec](./03-product-spec.md) | 🤝 共创 | **已冻结** · UI 契约——双形态架构 / 布局 / 点击路径 / 交互频率 / 状态反馈 / 用户旅程 |
| 04 | [user-flows](./04-user-flows.md) | 🤝 共创 | **已冻结** · 关键用户流程补充——product-spec §4.5 未覆盖的边缘 / 异常 / 跨形态流程 |
| 05 | [design-spec](./05-design-spec.md) | 🤝 共创 | **已冻结** · 视觉规范——字号 / 间距 / 颜色 / 动画 Token 全 CSS Variables 化 + WCAG 实测 + 暗色模式 |
| 06 | [prd](./06-prd.md) | 🤖 AI | **已冻结** · 工程契约——数据模型三表式 / 状态机 / 升级回滚 / NFR / Boundaries 三段式 / 安全字段 |
| 07 | [features](./07-features.md) | 🤖 AI | **已冻结** · 功能清单运营视图——功能 × 状态 × 测试覆盖 × 版本，单一事实源 |
| 08 | [sitemap](./08-sitemap.md) | 🤖 AI | **已冻结** · 资产对象树 + 区域地图 + 焦点导航（单窗口一屏全景 + 浮层模型，无 URL 路由） |
| 09 | [tech-stack](./09-tech-stack.md) | 🤖 AI | 技术栈快照——Tauri 2.x + React 19.2 + rusqlite 0.32 + pnpm 10.x + Zustand 5 + Vitest 4 + CSS Modules |
| 10 | [ops-spec](./10-ops-spec.md) | 🤖 AI | **已冻结** · 运营规格——部署 / 性能预算 / 备份 / 升级回滚 / 监控（本地单人语境） |
| 11 | [test-spec](./11-test-spec.md) | 🤖 AI | **已冻结** · 测试规格——前端 Vitest + Rust workspace + 4 源码级 gate + CI 双 job + C1 bench gate（实测盘面，LLM Eval N/A）|
| — | [变更日志](./CHANGELOG.md) | — | 设计文档体系修订历史 |

## L5 派生上下文（协作契约）

> 派生自 L0 + L1 + ADR，是人/AI 与外部 AI 工具（Claude Design / v0 / Cursor 等）的接口契约。**不能独立起草**，上游变更触发 bump。详见 [[产品文档体系方法论]] v1.3 §5.15-16。

| 路径 | 用途 | 派生自 | 状态 |
|---|---|---|---|
| [CLAUDE-DESIGN](./CLAUDE-DESIGN.md) | 喂给 claude.ai/design 的 sticky context | 02-constitution + 05-design-spec + ADR-019 | 已冻结，只作历史 |
| [claude-design-prompts](../workflows/claude-design-prompts.md) | 在 Claude Design 跑 task 的 prompt 模板 + 迭代 checklist | CLAUDE-DESIGN | 已冻结，只作历史 |

## 关联目录

- `../plans/2026-12-02-refactor-master-plan.md` — 重构唯一入口，里程碑 M0–M5；其余方案多为重构前的历史
- `../adr/` — 架构决策记录，状态以各文件 frontmatter 为准，现行清单见 [MANIFEST §0](../MANIFEST.md)

## 重构前架构的派生分析（历史）

[2026-09-22 架构体系实作](../architecture-system-pilot/2026-09-22/README.md)：逆向架构、来源与命题、能力提炼、验证与方法反馈。分析基于 `317106d`，不替代以上产品契约或功能状态表；本索引中的历史阶段和数量摘要仍需按文件本体核查。


## 2026-09-23 常用网站功能草案（历史，已随旧产品层删除）

[常用网站设计增量](../website-tab/design-delta.md)、[ADR-030](../adr/030-website-library.md)和[执行证据](../website-tab/README.md)记录本轮正向实作。此增量尚未人审，不改变上列 ratified 文档的权威状态。
