# Prompt Hub

Prompt Hub 是一款 macOS 应用。按 **⌥ Space** 唤起搜索浮窗（HUD），按角色或关键词找到提示词，按 **Enter** 复制正文，再回到原来的应用粘贴。需要浏览角色与资源的关联时，打开组织资料库。

应用负责查找和复制，不会替你执行提示词。安装包不包含维护者的私人目录。没有组织数据的开发者可以先用仓库内的测试样例体验检索逻辑。

## 安装

从 [GitHub Releases](https://github.com/HuiW86/prompt-hub/releases/latest) 下载对应的 `.dmg`。Apple Silicon 选带 `aarch64` 的文件，Intel 选带 `x86_64` 的文件。安装步骤与快捷键冲突排查见[安装说明](docs/install.md)。

## 用公开样例跑通一次检索

使用 Node.js 22 和 [package.json](package.json) 指定的 pnpm。在仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run src/org/catalog-integration.test.tsx
```

这组测试会在临时目录生成样例数据，检查按角色查找、复制完整正文、搜索未命中和未登记技能的展示。它模拟了桌面接口，无需 Notion、签名密钥或 Rust，也不会操作系统剪贴板。

## 参与开发

- [贡献指南](CONTRIBUTING.md)介绍如何复现问题、选择测试和提交 PR。
- [问题列表](https://github.com/HuiW86/prompt-hub/issues)可查已有反馈。报告问题时请用虚构内容替换私人资料。
- [桌面界面](src/org/) · [目录生成器](scripts/org-catalog/) · [原生模块](src-tauri/) · [发布记录](docs/release-notes/)

代码使用 [MIT 许可证](LICENSE)。请勿随贡献上传无权公开的提示词或组织数据。
