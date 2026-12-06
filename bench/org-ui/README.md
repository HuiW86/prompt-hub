# Prompt Hub 新界面与 Mac 验收

`pnpm tauri dev` 启动新产品界面，`pnpm tauri build` 构建对应桌面包。运行后使用已配置的唤起键（默认 ⌥Space）。空查询进入三列全景，输入后进入带预览的单列搜索。↵ 复制正文或打开结构条目，⌘K 打开可用动作。资料库以阶段 × 角色矩阵为入口，可进入角色工作台或按库浏览。

## 本机目录

应用从应用数据目录下的 `org/catalog` 只读加载。按照 ADR-039，`org` 可以是生成物仓库的本地 Git 副本。唤起时检查本地 HEAD，仅在版本变更时重读。也支持普通目录进行预览。读取失败时保留当前窗口上次成功载入的条目，并显示重试入口。

正式生成物的契约见 [接入说明](../../scripts/org-catalog/README.md)。原生验收 fixture 使用兼容的原型数组。每个文件是 JSON 数组，名称取自 `prompts、roles、stages、skills、resources、standards、gates、deliverables、flows`。条目需要跨文件唯一的 `id` 与 `title`。正文、摘要、角色关联、阶段关联及工作环节分别使用 `body、summary、roleId、stageId、phase`；角色分工使用 `raci`（阶段 ID 到 R/A/C/I 的映射），流程模板使用有序的 `stageIds`。可运行样例见同目录的 `fixture.py`。

## 复验 ADR-040 §7

在已登录、显示器点亮的 Mac 上运行。测试驱动需要辅助功能与屏幕录制权限。关闭其他正在运行的同标识验收实例。验收使用独立 bundle ID、临时目录、14 条合成条目和专用唤起键 Ctrl+Option+Shift+J。首帧采样仅捕获测试窗口，不保存画面。请在运行期间留出键盘与剪贴板。

```sh
pnpm install --frozen-lockfile
pnpm tauri build --bundles app --no-sign --config '{"identifier":"dev.prompt-hub.orgbench","bundle":{"createUpdaterArtifacts":false}}'
tools_dir="$(mktemp -d)"
swiftc bench/org-ui/driver.swift bench/org-ui/Chord.swift -o "$tools_dir/drive"
swiftc bench/org-ui/first-frame.swift bench/org-ui/Chord.swift -o "$tools_dir/first-frame"
swiftc bench/org-ui/preserve.swift -o "$tools_dir/preserve"
app="$PWD/src-tauri/target/release/bundle/macos/prompt-hub.app/Contents/MacOS/prompt-hub"
"$tools_dir/preserve" bench/org-ui/check-native.py "$app" "$tools_dir/drive" --frame "$tools_dir/first-frame" --keys --library
```

- **首帧**。在同一台 Mac 上预热 5 次、采样 30 次。起点取真实系统快捷键的 J 键按下事件投递前的单调时钟；终点取 ScreenCaptureKit 合成帧的显示时间。对稳定显示时列表内部的边缘特征做校准。每轮先确认隐藏，再以首个恢复至少 75% 校准特征的帧计时。用 nearest-rank P95 对照 200 ms 预算。这衡量常驻进程的唤起。
- **拼音**。在启动应用前启用并选择系统「简体拼音」。输入 ni，操作候选并提交汉字；验证第二段组字取消后保留前文。⌘K 与 Esc 往返动作面板后，↵ 复制搜索结果，逐字比对剪贴板并检查窗口收起。
- **全景**。在三列列表上依次按 ↓ → ↓ ↑ ← → ↓。每次读取原生辅助功能焦点，最后按 ↵ 并比对第二行第二列的正文。重新唤起后 Esc 收起。另从 HUD 的动作进入资料库，检查角色详情的返回按钮与 Esc。
- **恢复**。驱动仅向测试进程发送导航与文字按键，系统级投递限于专用唤起键。退出时还原由测试切换的输入法。剪贴板包装器仅在当前值仍是测试写入的样例正文时恢复先前内容。

## 本次记录

macOS 27.0（26A428）arm64 的 Release 验收包，30 次唤起 P50 为 114.6 ms，P95 为 124.4 ms。系统输入源标识为 `com.apple.inputmethod.SCIM.ITABC`。候选操作后搜索框值为「你」，组字取消、动作返回、搜索复制及全景复制均通过。原始耗时和原生观察见 [results.json](results.json)。

| 快捷键唤起的全景 | 资料库与角色工作台 |
| --- | --- |
| ![三列全景，搜索输入框已获焦](screens/hud.png) | ![资料库左侧导航、中间矩阵与右侧角色详情](screens/library.png) |
