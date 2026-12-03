---
type: adr
project: prompt-hub
status: Proposed
author: ai
created: 2026-12-03
description: 通过 macOS 原生验证选择提示词弹窗与组织矩阵的交互、材质及视觉。
related:
  - 038-keep-infrastructure-rewrite-product
  - 2026-12-02-refactor-master-plan
---

# ADR-040　M4 界面技术选型

## 1. 决策与范围

建议弹窗搜索采用 React Aria Components 的 Autocomplete + ListBox，组织图采用 Table。Tauri 通过现有的 window-vibrancy 提供 HUD 和侧栏材质。字体、正文颜色与强调色跟随 macOS，由项目 token 统一使用。

决策者为 HuiW86。范围为 [#70](https://github.com/HuiW86/prompt-hub/issues/70) 所指的应用重写界面，页面行为依据 [#68](https://github.com/HuiW86/prompt-hub/pull/68)，后续实现归入 [#63](https://github.com/HuiW86/prompt-hub/issues/63)。

## 2. 状态

**Proposed，待 HuiW86 签字。** 验证代码保存在[独立分支的固定提交](https://github.com/HuiW86/prompt-hub/tree/9669631f60d32597c5429acc0464b467939c4ca5)，本次送审内容为决策和证据。

## 3. 要解决的问题

在其他 Mac 应用中唤起 Prompt Hub，用户应能用拼音搜索、用方向键选中提示词、按 ↵ 复制后回到原任务。资料库中的阶段 × 角色矩阵还需要按格移动、打开角色并返回原位置。两处都依赖可预测的键盘焦点。约束来自宪法 C1、ADR-008、ADR-038 和仓库的 token 规范。[项目约定](../../CLAUDE.md)

## 4. 候选与取舍

| 候选 | 对这两条路径的判断 |
| --- | --- |
| React Aria Components 1.23.0 | 同一依赖覆盖搜索候选和二维表格。真机先测 GridList，随后验证 ListBox。 |
| cmdk | 命令面板适合弹窗，主窗口矩阵仍需单独解决。当前组合通过两条路径，保留 cmdk 作为弹窗的替代选项。[上游源码](https://github.com/dip/cmdk) |
| 自行实现键盘交互 | 可控制组合键和复制时机，但须自行维护逐格导航和辅助技术语义。本次手写范围限于应用动作、组字保护及焦点返回。 |
| 网页后台模板 | Square UI 的适用边界已记录在 [#69](https://github.com/HuiW86/prompt-hub/issues/69)。M4 沿用 Tauri、Vite、React 与项目 token。 |

## 5. 采用边界与出处审计

| 项目 | 来源与裁剪 |
| --- | --- |
| 搜索候选 | **经裁剪。** 在 macOS WKWebView 的真实目录中，Autocomplete + GridList 连按两次 ↓ 后仍无活动后代，↵ 未触发复制。改用同一依赖中的 ListBox 后，输入焦点可留在搜索框，活动候选随方向键移动。↵ 在原生输入事件中读取活动候选并复制，组字期间将按键交给输入法。GridList 可用于实际获得焦点的动作列表。[Adobe Autocomplete](https://react-aria.adobe.com/Autocomplete) · [ListBox](https://react-aria.adobe.com/ListBox) · [GridList](https://react-aria.adobe.com/GridList) |
| 组织图 | **经裁剪。** Table 管理四向导航。Prompt Hub 将 ↵ 映射到当前行的角色，Esc 后恢复到原单元格。行是角色，列是阶段。[Adobe Table](https://react-aria.adobe.com/Table) · [页面原型](https://github.com/HuiW86/prompt-hub/pull/68) |
| 原生材质 | **有出处。** 当前 Tauri 2.11.2 已间接依赖 window-vibrancy 0.6.0。使用窗口配置中的 hudWindow、sidebar，内容区使用不透明系统底色，仅侧栏显示底层材质。[Tauri 的 macOS 映射](https://github.com/tauri-apps/tauri/blob/tauri-v2.11.2/crates/tauri/src/vibrancy/macos.rs) |
| 字体和颜色 | **经裁剪。** 使用系统字体、Canvas / CanvasText 和 AppKit controlAccentColor。强调色用于焦点轮廓，前景与材质底色独立取样，避免把系统强调色当成白字对比度保证。[Apple HIG 色彩](https://developer.apple.com/design/human-interface-guidelines/color) · [AppKit 强调色](https://developer.apple.com/documentation/appkit/nscolor/controlaccentcolor) |

## 6. 验证与后果

在同一台 arm64 Mac、macOS 27.0（26A428）上，比较主线 `e121a8c` 和验证分支。每组预热 5 次、采样 50 次，使用隔离应用目录。生产包以相同配置构建，统计未签名 .app 中的普通文件字节总和。验证分支保留旧前端入口并增加验证入口，因此体积差包含整个验证界面的成本。

| 指标 | 主线 | 候选 |
| --- | ---: | ---: |
| Rust 唤起 P50 | 2.364 ms | 2.897 ms |
| Rust 唤起 P95 | 14.391 ms | **12.435 ms** |
| Rust 唤起 P99 | 16.036 ms | 13.715 ms |
| 生产 .app | 18,852,047 B | 18,932,927 B（+80,880 B，+0.43%） |
| 前端 dist | 771,695 B | 1,017,528 B（+245,833 B） |

两组 P95 都满足 200 ms 预算。计时涵盖 Rust 窗口调整、显示、聚焦及发出唤起事件。操作系统分发快捷键和渲染首帧的耗时仍须单独测量。

- **拼音与复制。** 验证包读取本机 76 条真实提示词快照。微信拼音组字时，↑、↓、↵、Esc 均由输入法处理。退出组字后，⌘K 打开动作，Esc 返回并逐层清除。连续两次 ↓ 后按 ↵，系统剪贴板内容与第二条正文逐字吻合，HUD 收起。测试后恢复了原剪贴板。
- **矩阵。** 由动作面板进入资料库，从第一个角色的数据格沿 → ↓ ← ↑ 回到起点。↵ 打开对应角色，Esc 返回原格。矩阵使用三角色、三阶段示例。
- **样式。** 验证组件的 CSS 中裸 px、hex、ms 均为零。浅色 HUD 正文与普通行、焦点行背景的截图取样对比度为 16.79 和 13.76；深色分别为 7.56 和 6.00。取样仅覆盖此台 Mac 的两种外观。
- **复验。** 生产构建、ESLint、701 项 Vitest 用例、浏览器键盘回归和打包后的 macOS 窗口实测通过。其他输入法、VoiceOver 朗读、侧栏 Tree 的实际信息架构，以及完整三栏主窗口留待正式实现验证。[测量数据与原生事件](assets/040/measurements.json) · [复验步骤](https://github.com/HuiW86/prompt-hub/blob/9669631f60d32597c5429acc0464b467939c4ca5/bench/m4-ui/README.md)

| 原生窗口 | 浅色 | 深色 |
| --- | --- | --- |
| HUD 搜索 | ![浅色 HUD](assets/040/main-light.png) | ![深色 HUD](assets/040/main-dark.png) |
| 资料库侧栏与矩阵 | ![浅色资料库](assets/040/library-light.png) | ![深色资料库](assets/040/library-dark.png) |

**反悔成本。** 弹窗的选择可独立更换，替换后需重跑真实输入法、活动候选、剪贴板和唤起测试。矩阵的替换需要重做逐格导航和返回焦点。材质和字体的选择可以通过窗口配置与 token 单独调整。签字后在新产品层实施，验证分支单独保留。
