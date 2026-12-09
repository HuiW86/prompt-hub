import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceleratorFrom, hotkeyKeys } from "./hotkey";
import { Library } from "./Library";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (
    name: string,
    handler: (event: { payload: unknown }) => void,
  ) => {
    listeners.set(name, handler);
    return () => listeners.delete(name);
  },
}));

const rows = [
  { id: "design", kind: "stages", title: "方案设计" },
  { id: "build", kind: "stages", title: "实现" },
  { id: "fast", kind: "flows", title: "快速通道", stageIds: ["design"] },
  { id: "g1", kind: "gates", title: "方案评审门", body: "通过标准" },
  {
    id: "architect",
    kind: "roles",
    title: "架构师",
    body: "你是架构师",
    raci: { design: "R" },
  },
  {
    id: "plan",
    kind: "prompts",
    title: "方案草图",
    body: "画出三个候选方案",
    roleId: "architect",
    phase: "规划",
  },
];

let hotkey = "Alt+Space";
let refuse = false;
beforeEach(() => {
  vi.clearAllMocks();
  listeners.clear();
  hotkey = "Alt+Space";
  refuse = false;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "org_catalog") return { revision: "x", rows };
    if (command === "org_usage_report")
      return {
        migrated: 0,
        malformed: 0,
        withoutTarget: 0,
        searchMisses: 0,
        groups: [],
      };
    if (command === "get_global_hotkey")
      return { accelerator: hotkey, registered: true };
    if (command === "set_global_hotkey") {
      if (refuse) throw "快捷键不可用，请选择其他组合";
      hotkey = (args as { accelerator: string }).accelerator;
    }
  });
});

describe("hotkey chords", () => {
  const chord = (code: string, key: string, mods: Partial<KeyboardEvent>) =>
    acceleratorFrom({
      code,
      key,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...mods,
    });
  it("records the physical key with its modifiers", () => {
    expect(chord("Space", " ", { altKey: true })).toBe("Alt+Space");
    expect(chord("KeyP", "π", { metaKey: true, shiftKey: true })).toBe(
      "Command+Shift+P",
    );
    expect(chord("Digit1", "1", { ctrlKey: true })).toBe("Control+1");
  });
  it("waits while only modifiers are down and refuses a bare key", () => {
    expect(chord("AltLeft", "Alt", { altKey: true })).toBeNull();
    expect(chord("KeyP", "p", {})).toBeNull();
  });
  it("shows chords the way macOS menus do", () => {
    expect(hotkeyKeys("Alt+Space")).toEqual(["⌥", "Space"]);
    expect(hotkeyKeys("Shift+Command+P")).toEqual(["⇧", "⌘", "P"]);
    expect(hotkeyKeys("CmdOrCtrl+Alt+k")).toEqual(["⌥", "⌘", "K"]);
  });
});

describe("library follows the eight UX principles", () => {
  it("reopening without a target keeps the reader where they were", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: /^阶段/ }));
    expect(await screen.findByRole("button", { name: "实现" })).toBeVisible();
    await act(async () => listeners.get("org-open")?.({ payload: null }));
    expect(screen.getByRole("button", { name: "阶段" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("opens an asset from the HUD inside its role's workbench", async () => {
    render(<Library />);
    await screen.findByText("方案设计");
    await act(async () => listeners.get("org-open")?.({ payload: "plan" }));
    const bench = await screen.findByRole("article", { name: "架构师 工作台" });
    const reader = screen.getByRole("article", { name: "全文" });
    expect(within(reader).getByRole("heading", { level: 2 })).toHaveTextContent(
      "方案草图",
    );
    expect(
      within(bench).getByRole("button", { name: "返回组织图" }),
    ).toBeVisible();
  });

  it("explains RACI marks and labels the gates on the org chart", async () => {
    render(<Library />);
    expect(await screen.findByText("主责")).toBeVisible();
    expect(screen.getByText("待分工")).toBeVisible();
    expect(screen.getByRole("group", { name: "门" })).toBeVisible();
  });

  it("pressing the chosen flow template again returns to 全部", async () => {
    render(<Library />);
    const filters = await screen.findByRole("group", { name: "流程模板" });
    const fast = within(filters).getByRole("button", { name: "快速通道" });
    fireEvent.click(fast);
    expect(fast).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(fast);
    expect(
      within(filters).getByRole("button", { name: "全部" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("Enter in search does the top result's main action, as in the HUD", async () => {
    render(<Library />);
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    await screen.findByText("方案设计");
    fireEvent.change(field, { target: { value: "方案评审门" } });
    fireEvent.keyDown(field, { key: "Enter" });
    // A gate is structure: Enter shows it rather than copying its body.
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(
      within(screen.getByRole("article", { name: "全文" })).getByRole(
        "heading",
      ),
    ).toHaveTextContent("方案评审门");
  });

  it("the 设置 button toggles, and search says when nothing matches", async () => {
    render(<Library />);
    const settings = await screen.findByRole("button", { name: "设置" });
    fireEvent.click(settings);
    expect(settings).toHaveAttribute("aria-current", "page");
    fireEvent.click(settings);
    expect(settings).not.toHaveAttribute("aria-current");
    fireEvent.change(screen.getByRole("textbox", { name: "搜索资料库" }), {
      target: { value: "不存在的东西" },
    });
    expect(screen.getByText("没有匹配的条目")).toBeVisible();
  });

  it("records a new shortcut by pressing it, saves at once and can restore", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    const field = await screen.findByRole("button", { name: "唤起快捷键" });
    expect(await within(field).findByText("⌥")).toBeVisible();
    fireEvent.click(field);
    expect(field).toHaveTextContent("请按下新的快捷键");
    // Esc while recording cancels it and does not leave 设置.
    fireEvent.keyDown(field, { key: "Escape", code: "Escape" });
    expect(field).not.toHaveTextContent("请按下");
    expect(screen.getByRole("button", { name: "设置" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(field);
    await act(async () => {
      fireEvent.keyDown(field, {
        key: "p",
        code: "KeyP",
        metaKey: true,
        shiftKey: true,
      });
    });
    expect(invoke).toHaveBeenCalledWith("set_global_hotkey", {
      accelerator: "Command+Shift+P",
    });
    expect(await screen.findByText("已生效")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));
    expect(await screen.findByText("⌥")).toBeVisible();
    expect(hotkey).toBe("Alt+Space");
  });

  it("keeps the old shortcut and says so when the new one is taken", async () => {
    refuse = true;
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    const field = await screen.findByRole("button", { name: "唤起快捷键" });
    await within(field).findByText("⌥");
    fireEvent.click(field);
    await act(async () => {
      fireEvent.keyDown(field, { key: "k", code: "KeyK", ctrlKey: true });
    });
    expect(await screen.findByText(/仍使用原快捷键/)).toBeVisible();
    expect(within(field).getByText("⌥")).toBeVisible();
  });
});
