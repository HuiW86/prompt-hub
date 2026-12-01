import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the Tauri plugins BEFORE importing the store — it captures `check` /
// `relaunch` at module load.
const checkMock = vi.fn();
const relaunchMock = vi.fn();
vi.mock("@tauri-apps/plugin-updater", () => ({
  check: (...args: unknown[]) => checkMock(...args),
}));
vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: (...args: unknown[]) => relaunchMock(...args),
}));

import { useToastStore } from "../toastStore";
import { useUpdaterStore } from "../updaterStore";

const initial = useUpdaterStore.getState();

describe("updaterStore", () => {
  beforeEach(() => {
    useUpdaterStore.setState(initial, true);
    checkMock.mockReset();
    relaunchMock.mockReset();
    vi.restoreAllMocks();
  });

  // ADR-017 §5.3 / constitution A2: the total switch governs ALL egress. With
  // the switch off, check() must never reach the network — not even on a manual
  // trigger. This is the load-bearing zero-egress guarantee.
  it("check() makes zero network calls when disabled", async () => {
    useUpdaterStore.setState({ enabled: false });
    await useUpdaterStore.getState().check(true);
    expect(checkMock).not.toHaveBeenCalled();
    expect(useUpdaterStore.getState().status).toBe("idle");
  });

  it("check() queries the updater when enabled and reports an available version", async () => {
    checkMock.mockResolvedValue({ version: "0.2.0" });
    useUpdaterStore.setState({ enabled: true, optInDecided: true });
    await useUpdaterStore.getState().check();
    expect(checkMock).toHaveBeenCalledOnce();
    expect(useUpdaterStore.getState().status).toBe("available");
    expect(useUpdaterStore.getState().availableVersion).toBe("0.2.0");
  });

  // ADR-017 §5.1: the A2 exemption covers current version + target and nothing
  // else. reqwest's default User-Agent carries library versions — a precise
  // fingerprint — so both requests must pin it. check() and downloadAndInstall()
  // take headers separately, so dropping either one reopens the leak.
  it("pins a fixed User-Agent on both the check and the download request", async () => {
    checkMock.mockResolvedValue({ version: "0.2.0" });
    useUpdaterStore.setState({ enabled: true, optInDecided: true });
    await useUpdaterStore.getState().check();
    expect(checkMock).toHaveBeenCalledWith({
      headers: { "User-Agent": "prompt-hub-updater" },
    });

    relaunchMock.mockResolvedValue(undefined);
    const downloadAndInstall = vi.fn(async () => {});
    useUpdaterStore.setState({
      status: "available",
      update: { downloadAndInstall } as never,
    });
    await useUpdaterStore.getState().downloadAndInstall();
    expect(downloadAndInstall).toHaveBeenCalledWith(expect.any(Function), {
      headers: { "User-Agent": "prompt-hub-updater" },
    });
  });

  it("check() reports up-to-date when the plugin returns null", async () => {
    checkMock.mockResolvedValue(null);
    useUpdaterStore.setState({ enabled: true, optInDecided: true });
    await useUpdaterStore.getState().check();
    expect(useUpdaterStore.getState().status).toBe("uptodate");
    expect(useUpdaterStore.getState().availableVersion).toBeNull();
  });

  it("acceptOptIn enables the switch and kicks off a check", async () => {
    checkMock.mockResolvedValue(null);
    useUpdaterStore.getState().acceptOptIn();
    expect(useUpdaterStore.getState().enabled).toBe(true);
    expect(useUpdaterStore.getState().optInDecided).toBe(true);
    expect(checkMock).toHaveBeenCalledOnce();
  });

  // P0-4: an auto (startup) check failure must stay silent — no "error" status
  // (which drives the persistent UpdaterBanner) and no toast. Otherwise every
  // offline release launch grows a stuck "更新失败" banner pushing the whole
  // dashboard down.
  it("auto check() failure is silent: no error status, no error field, no toast", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const toastSpy = vi.spyOn(useToastStore.getState(), "show");
    checkMock.mockRejectedValue(new Error("network unreachable"));
    useUpdaterStore.setState({ enabled: true, optInDecided: true });
    await useUpdaterStore.getState().check();
    expect(useUpdaterStore.getState().status).toBe("idle");
    // No UI surface renders `error` outside status === "error" — keeping the
    // message around would be a dead state, so the silent path clears it.
    expect(useUpdaterStore.getState().error).toBeNull();
    expect(toastSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledOnce();
  });

  // Manual trigger (设置页「检查更新」) keeps the loud failure feedback:
  // error status (banner + settings status line) plus a toast.
  it("manual check() failure surfaces error status and error toast", async () => {
    const toastSpy = vi.spyOn(useToastStore.getState(), "showError");
    checkMock.mockRejectedValue(new Error("boom"));
    useUpdaterStore.setState({ enabled: true, optInDecided: true });
    await useUpdaterStore.getState().check(true);
    expect(useUpdaterStore.getState().status).toBe("error");
    expect(toastSpy).toHaveBeenCalledWith("检查更新失败");
  });

  // acceptOptIn is an explicit user gesture — its kicked-off check runs as
  // manual so a failure right after enabling is not silently swallowed.
  it("acceptOptIn failure is surfaced (manual semantics)", async () => {
    const toastSpy = vi.spyOn(useToastStore.getState(), "showError");
    checkMock.mockRejectedValue(new Error("boom"));
    useUpdaterStore.getState().acceptOptIn();
    await vi.waitFor(() => {
      expect(useUpdaterStore.getState().status).toBe("error");
    });
    expect(toastSpy).toHaveBeenCalledWith("检查更新失败");
  });

  it("declineOptIn records the decision without enabling egress", () => {
    useUpdaterStore.getState().declineOptIn();
    expect(useUpdaterStore.getState().enabled).toBe(false);
    expect(useUpdaterStore.getState().optInDecided).toBe(true);
  });

  it("drops a superseded check when updates are disabled and enabled again", async () => {
    let finish!: (value: unknown) => void;
    const staleUpdate = {
      version: "old",
      close: vi.fn().mockResolvedValue(undefined),
    };
    checkMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce({ version: "current" });
    useUpdaterStore.setState({ enabled: true });
    const pending = useUpdaterStore.getState().check();
    useUpdaterStore.getState().declineOptIn();
    expect(useUpdaterStore.getState().status).toBe("idle");
    useUpdaterStore.getState().acceptOptIn();
    await vi.waitFor(() =>
      expect(useUpdaterStore.getState().availableVersion).toBe("current"),
    );
    finish(staleUpdate);
    await pending;
    expect(staleUpdate.close).toHaveBeenCalledOnce();
    expect(useUpdaterStore.getState().availableVersion).toBe("current");
  });

  it("revokes an existing install offer on opt-out", async () => {
    const update = {
      version: "0.3.0",
      close: vi.fn().mockResolvedValue(undefined),
      downloadAndInstall: vi.fn(),
    };
    checkMock.mockResolvedValue(update);
    useUpdaterStore.setState({ enabled: true });
    await useUpdaterStore.getState().check();
    useUpdaterStore.getState().declineOptIn();
    await useUpdaterStore.getState().downloadAndInstall();
    expect(useUpdaterStore.getState()).toMatchObject({
      status: "idle",
      availableVersion: null,
      update: null,
    });
    expect(update.close).toHaveBeenCalledOnce();
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
  });

  // P1-6: downloadAndInstall relays DownloadEvent chunks into downloadProgress so
  // the banner can show a determinate bar. Started(contentLength) → Progress →
  // Finished must land at 1.0.
  it("downloadAndInstall reports determinate progress from download events", async () => {
    relaunchMock.mockResolvedValue(undefined);
    const downloadAndInstall = vi.fn(async (onEvent: (e: unknown) => void) => {
      onEvent({ event: "Started", data: { contentLength: 100 } });
      expect(useUpdaterStore.getState().downloadProgress).toBe(0);
      onEvent({ event: "Progress", data: { chunkLength: 25 } });
      expect(useUpdaterStore.getState().downloadProgress).toBe(0.25);
      onEvent({ event: "Progress", data: { chunkLength: 75 } });
      expect(useUpdaterStore.getState().downloadProgress).toBe(1);
      onEvent({ event: "Finished" });
    });
    useUpdaterStore.setState({
      enabled: true,
      optInDecided: true,
      status: "available",
      update: { downloadAndInstall } as never,
    });
    await useUpdaterStore.getState().downloadAndInstall();
    expect(downloadAndInstall).toHaveBeenCalledOnce();
    expect(relaunchMock).toHaveBeenCalledOnce();
  });

  // When the server sends no Content-Length, progress stays null (indeterminate)
  // rather than dividing by zero.
  it("downloadAndInstall keeps progress null when content length is unknown", async () => {
    relaunchMock.mockResolvedValue(undefined);
    const downloadAndInstall = vi.fn(async (onEvent: (e: unknown) => void) => {
      onEvent({ event: "Started", data: {} });
      onEvent({ event: "Progress", data: { chunkLength: 10 } });
      expect(useUpdaterStore.getState().downloadProgress).toBeNull();
      onEvent({ event: "Finished" });
    });
    useUpdaterStore.setState({
      enabled: true,
      optInDecided: true,
      status: "available",
      update: { downloadAndInstall } as never,
    });
    await useUpdaterStore.getState().downloadAndInstall();
    expect(useUpdaterStore.getState().downloadProgress).toBeNull();
  });

  it("downloadAndInstall failure surfaces error status and clears progress", async () => {
    const toastSpy = vi.spyOn(useToastStore.getState(), "showError");
    const downloadAndInstall = vi.fn(async () => {
      throw new Error("disk full");
    });
    useUpdaterStore.setState({
      enabled: true,
      optInDecided: true,
      status: "available",
      update: { downloadAndInstall } as never,
    });
    await useUpdaterStore.getState().downloadAndInstall();
    expect(useUpdaterStore.getState().status).toBe("error");
    expect(useUpdaterStore.getState().downloadProgress).toBeNull();
    expect(toastSpy).toHaveBeenCalledWith("更新安装失败");
  });
});
