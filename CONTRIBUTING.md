# 为 Prompt Hub 做贡献

可以从复现一个问题、改进安装说明或补一个回归测试开始。先搜索 [Issues](https://github.com/HuiW86/prompt-hub/issues) 和 [PR](https://github.com/HuiW86/prompt-hub/pulls)。已有记录时，直接在原讨论补充版本、复现步骤和新证据。较大的交互改动或目录格式变更请先讨论预期行为。

## 第一次运行

Fork 仓库并克隆自己的副本，从最新的上游 main 建分支。在仓库根目录用 Node.js 22 和 pnpm 10.29.3（版本以 [package.json](package.json) 为准）运行：

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run src/org/catalog-integration.test.tsx
```

打开[集成测试](src/org/catalog-integration.test.tsx)，从按关联角色检索的用例开始。它读取[公开样例](scripts/org-catalog/fixtures/snapshot.json)，生成临时目录，用模拟的桌面接口验证复制结果。想测试新场景，可以在用例里复制一份样例对象，只改一个角色关联，检查检索结果和复制文本。不要用真实资料替换共享样例。

| 想改的地方 | 从哪里看 | 最小验证 |
| --- | --- | --- |
| 浮窗、资料库、复制行为 | [src/org](src/org/) | `pnpm exec vitest run src/org/catalog-integration.test.tsx` |
| 技能显示与取用条件 | [skill-policy.ts](src/org/skill-policy.ts) | `pnpm exec vitest run src/org/skill-policy.test.ts` |
| 样例目录生成 | [generate.ts](scripts/org-catalog/generate.ts) | `pnpm exec vitest run scripts/org-catalog/generate.test.ts` |

## 验证改动

前端提交前对照 [CI](.github/workflows/ci.yml) 运行：

```sh
pnpm lint
pnpm exec prettier --check .
pnpm test
pnpm build
```

在 macOS 上安装 Xcode 命令行工具、Rust 稳定版及 rustfmt、clippy 后，可用 `pnpm tauri dev` 启动桌面应用。原生改动在仓库根目录运行：

```sh
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --workspace --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --workspace --manifest-path src-tauri/Cargo.toml
```

涉及全局快捷键、输入法或窗口焦点时，记录 macOS 版本、芯片、触发步骤和观察到的行为。改变唤起路径时附上同机前后 `pnpm bench:hotkey-wake` 结果。用模拟接口通过的测试不能代替真机验证，未做的检查请标明。

## 提交与隐私

1. 修复 Bug 时，先用最小样例重现，再验证修复。文档改动请核对链接和命令。
2. 用 `git diff --check` 检查格式，并复查暂存内容。去掉令牌、密钥、真实 Notion 链接、个人路径、剪贴板内容和未经脱敏的截图。普通贡献无需配置同步或触发发布。
3. 将分支推到自己的 Fork，向 `HuiW86/prompt-hub:main` 提交 PR。说明用户会看到的变化、关联问题、验证结果和未覆盖范围。一个 PR 聚焦一个可独立验收的改动。

提交前请确认你有权按本仓库的 [MIT 许可证](LICENSE) 分享所提交的内容。
