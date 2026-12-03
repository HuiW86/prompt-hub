# #70 macOS 界面验证

基线为 `e121a8c`。本分支并排构建旧入口和 `spike.html`，Tauri 的 HUD 与资料库窗口打开后者。变更只供复验。原生截图使用内置的三条示例。

1. 运行 `pnpm install --frozen-lockfile` 和 `pnpm build`。运行 `pnpm exec vite preview --port 1420 --strictPort`，再在另一终端执行 `pnpm bench:hotkey-wake`。仓库脚本自动为每次运行创建临时应用目录。
2. 运行 `pnpm tauri build --bundles app --no-sign --config '{"bundle":{"createUpdaterArtifacts":false}}'`。两次均按普通文件字节数累加比较整个 `.app`，原始终端结果见 ADR 附件。
3. 以一次性应用目录启动测试包。下面的 Python 代码只为子进程设置 HOME。可先将 `PROMPT_HUB_SPIKE_CATALOG` 设为本机 JSON 路径。JSON 为数组，每项包含字符串 `id`、`名称`、`正文`。关闭实例即可结束。

   ```python
   import os, subprocess, tempfile
   binary = "src-tauri/target/release/bundle/macos/prompt-hub.app/Contents/MacOS/prompt-hub"
   with tempfile.TemporaryDirectory() as temp:
       subprocess.run([binary], env=dict(os.environ, HOME=temp,
           PROMPT_HUB_SPIKE_PREVIEW="main", PROMPT_HUB_SPIKE_THEME="light",
           PROMPT_HUB_SPIKE_OBSERVE="1"), check=True)
   ```

4. 拼音输入 `ni`，在候选中按 ↑、↓、↵。再次组字按 Esc，确认搜索框保留已提交字符，窗口持续可见。⌘K 打开动作，Esc 返回，再按 Esc 清空。连续按两次 ↓ 后按 ↵，核对系统剪贴板与第二条正文并确认窗口收起。可在公开示例中先练习。
5. 重新唤起，⌘K 后按 ↵ 打开资料库。从表格按 Tab 和 → 进入首个数据格，按 → ↓ ← ↑ 回到原格，再按 ↵ 打开对应角色，Esc 返回原格。使用 `main`、`library` 和 `light`、`dark` 的四种组合复拍。
6. 浏览器回归使用 Python Playwright 和 Chromium。运行 `pnpm exec vite --port 1470 --strictPort`，另开终端运行 `python3 bench/m4-ui/webcheck.py`。可用 `CHROMIUM_BIN` 指定已安装的 Chromium。浏览器回归使用示例数据和合成组字事件。

验收数字与原生键盘事件保存在 [measurements.json](../../docs/adr/assets/040/measurements.json)。
