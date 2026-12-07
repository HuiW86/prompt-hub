import { useEffect, useState } from "react";
import { readHotkey, saveHotkey } from "./ipc";
import { useUpdaterStore } from "./updater";
import type { useUsage } from "./useUsage";

export function Preferences({
  open,
  usage: { report, unmapped },
}: {
  open: boolean;
  usage: ReturnType<typeof useUsage>;
}) {
  const [accelerator, setAccelerator] = useState("");
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [hotkeyError, setHotkeyError] = useState("");
  const [saving, setSaving] = useState(false);
  const updater = useUpdaterStore();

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
      <form
        className="pref-group"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          try {
            await saveHotkey(accelerator.trim());
            setRegistered(true);
            setHotkeyError("");
          } catch (error) {
            setHotkeyError(String(error));
            const hotkey = await readHotkey().catch(() => null);
            if (hotkey) setRegistered(hotkey.registered);
          } finally {
            setSaving(false);
          }
        }}
      >
        <label className="pref-field">
          <span className="pref-label">唤起快捷键</span>
          <input
            className="text-field"
            type="text"
            value={accelerator}
            onChange={(event) => setAccelerator(event.target.value)}
            placeholder="Alt+Space"
          />
        </label>
        <button
          className="btn"
          type="submit"
          disabled={saving || !accelerator.trim()}
        >
          保存快捷键
        </button>
        {registered === false && <p role="alert">唤起快捷键未注册。</p>}
        {hotkeyError && <p role="alert">{hotkeyError}</p>}
      </form>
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
      {report && report.migrated > 0 && (
        <p className="pref-note">
          已迁移 {report.migrated} 条使用记录
          {unmapped + report.malformed > 0 &&
            ` · 旧结构 ${unmapped + report.malformed} 条`}
          {report.malformed > 0 && `（含异常数据 ${report.malformed} 条）`}
        </p>
      )}
    </section>
  );
}
