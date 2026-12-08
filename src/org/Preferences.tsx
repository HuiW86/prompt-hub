import { useEffect, useState } from "react";
import { readHotkey, saveHotkey } from "./ipc";
import { acceleratorFrom, defaultHotkey, hotkeyKeys } from "./hotkey";
import { useUpdaterStore } from "./updater";

export function Preferences({ open }: { open: boolean }) {
  const [accelerator, setAccelerator] = useState("");
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [hotkeyError, setHotkeyError] = useState("");
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const [hotkeyStatus, setHotkeyStatus] = useState("");
  const updater = useUpdaterStore();

  // Saved the moment a chord is pressed; on failure the app keeps the old
  // shortcut (set_global_hotkey restores it), so nothing is lost.
  async function save(next: string) {
    setSaving(true);
    setHotkeyError("");
    setHotkeyStatus("");
    try {
      await saveHotkey(next);
      setAccelerator(next);
      setRegistered(true);
      setHotkeyStatus("已生效");
    } catch (error) {
      setHotkeyError(`${String(error)}，仍使用原快捷键`);
      const hotkey = await readHotkey().catch(() => null);
      if (hotkey) {
        setAccelerator(hotkey.accelerator);
        setRegistered(hotkey.registered);
      }
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    void useUpdaterStore.getState().check();
  }, []);
  useEffect(() => {
    if (!open) return;
    let current = true;
    void readHotkey().then(
      (hotkey) => {
        if (!current || !hotkey) return;
        setAccelerator(hotkey.accelerator);
        setRegistered(hotkey.registered);
        setHotkeyError("");
        setHotkeyStatus("");
      },
      () => {
        if (current) setHotkeyError("无法读取唤起快捷键。");
      },
    );
    return () => {
      current = false;
    };
  }, [open]);

  return (
    <section
      className="collection preferences"
      hidden={!open}
      aria-label="设置"
    >
      <h1>设置</h1>
      <div className="pref-group">
        <span className="pref-label" id="hotkey-label">
          唤起快捷键
        </span>
        <button
          className="hotkey-field"
          aria-labelledby="hotkey-label"
          aria-describedby="hotkey-status"
          data-recording={recording || undefined}
          disabled={saving}
          onClick={() => {
            setRecording(true);
            setHotkeyStatus("");
            setHotkeyError("");
          }}
          onBlur={() => setRecording(false)}
          onKeyDown={(event) => {
            if (!recording) return;
            event.preventDefault();
            event.stopPropagation();
            const plain =
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              !event.shiftKey;
            if (event.key === "Escape" && plain) {
              setRecording(false);
              return;
            }
            const next = acceleratorFrom(event.nativeEvent);
            if (next) {
              setRecording(false);
              void save(next);
            } else if (plain && event.key.length === 1)
              setHotkeyError("请同时按住 ⌘、⌥、⌃ 或 ⇧ 中的至少一个");
          }}
        >
          {recording
            ? "请按下新的快捷键…"
            : accelerator
              ? hotkeyKeys(accelerator).map((key) => <kbd key={key}>{key}</kbd>)
              : "未设置"}
        </button>
        {!recording &&
          accelerator &&
          accelerator.toLowerCase() !== defaultHotkey.toLowerCase() && (
            <button
              className="btn btn-quiet"
              disabled={saving}
              onClick={() => void save(defaultHotkey)}
            >
              恢复默认
            </button>
          )}
        <p id="hotkey-status" className="pref-hint" role="status">
          {recording
            ? hotkeyError || "按 esc 取消"
            : hotkeyError ||
              hotkeyStatus ||
              (registered === false
                ? "快捷键未生效，请点按上方重新设置"
                : "点按上方即可更换")}
        </p>
      </div>
      <div className="pref-group">
        <label className="pref-check">
          <input
            type="checkbox"
            checked={updater.enabled}
            disabled={updater.status === "downloading"}
            onChange={(event) =>
              event.target.checked
                ? updater.acceptOptIn()
                : updater.declineOptIn()
            }
          />
          自动检查更新
        </label>
        {updater.enabled && (
          <button
            className="btn"
            disabled={["checking", "downloading"].includes(updater.status)}
            onClick={() => void updater.check(true)}
          >
            检查更新
          </button>
        )}
        {updater.status === "available" && (
          <button
            className="btn btn-primary"
            onClick={() => void updater.downloadAndInstall()}
          >
            安装 {updater.availableVersion} 并重新启动
          </button>
        )}
        {updater.status === "checking" && <p role="status">正在检查更新…</p>}
        {updater.status === "uptodate" && <p role="status">已是最新版本</p>}
        {updater.status === "downloading" && (
          <p role="status">
            正在安装更新…
            <progress
              aria-label="更新下载进度"
              value={updater.downloadProgress ?? undefined}
              max={1}
            />
          </p>
        )}
        {updater.status === "error" && (
          <p role="alert">更新失败。{updater.error}</p>
        )}
      </div>
    </section>
  );
}
