# Prompt Hub

macOS 本地提示词工作台，使用全局快捷键唤起窗口，找到需要的提示词并复制到当前任务。

在其他应用里按 **⌥ Space** 打开工作台，找到提示词并复制，再按一次收起。根据 Mac 芯片选择安装包，快捷键冲突处理见[安装与使用](docs/install.md)。

## 本地开发

使用 pnpm 安装依赖。已准备好 Rust 和 Tauri 开发环境后，在根目录运行 `pnpm install` 和 `pnpm tauri dev` 启动桌面应用。前端在 [src](src/)，原生集成在 [src-tauri](src-tauri/)。

运行 `pnpm test` 检查前端测试，`pnpm build` 检查类型并构建前端。各版本交付内容见[发布记录](docs/release-notes/)。

## 作者

Eric Wang（[GitHub](https://github.com/HuiW86)），[SkillNav](https://skillnav.dev) 作者。SkillNav 帮助中文开发者发现、评估和使用 AI Agent 工具，作者的其他作品见 [skillnav.dev/works](https://skillnav.dev/works)。
