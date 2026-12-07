import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Library } from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const rows = [
  { id: "design", kind: "stages", title: "方案设计" },
  { id: "review", kind: "stages", title: "评审" },
  { id: "fast", kind: "flows", title: "快速通道", stageIds: ["design"] },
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
  {
    id: "rubric",
    kind: "prompts",
    title: "设计评分表",
    body: "按评分表打分",
    roleId: "architect",
    phase: "检查",
  },
];

describe("library P0 fixes", () => {
  const copy = vi.fn(async () => {});
  let recordFails = false;
  beforeEach(() => {
    vi.clearAllMocks();
    recordFails = false;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "org_catalog") return { revision: "x", rows };
      if (command === "org_record_usage" && recordFails) throw "db locked";
      if (command === "org_usage_report")
        return {
          migrated: 0,
          malformed: 0,
          withoutTarget: 0,
          searchMisses: 0,
          groups: [],
        };
    });
  });
  afterEach(() => vi.useRealTimers());

  const reader = () => screen.getByRole("article", { name: "全文" });
  const readerTitle = () => within(reader()).getByRole("heading", { level: 2 });
  async function openPrompts() {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "提示词" }));
    await screen.findByRole("button", { name: "方案草图" });
  }

  it("shows the first row by default and follows the pointer in a list", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openPrompts();
    expect(readerTitle()).toHaveTextContent("方案草图");
    const row = screen
      .getByRole("button", { name: "设计评分表" })
      .closest("li")!;
    fireEvent.mouseEnter(row);
    await act(() => vi.advanceTimersByTimeAsync(40));
    expect(readerTitle()).toHaveTextContent("方案草图");
    await act(() => vi.advanceTimersByTimeAsync(80));
    expect(readerTitle()).toHaveTextContent("设计评分表");
    expect(within(reader()).getByText("按评分表打分")).toBeVisible();
  });

  it("opens the first role's workbench in the role list", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "角色" }));
    expect(
      await screen.findByRole("article", { name: "架构师 工作台" }),
    ).toBeVisible();
  });

  it("⌘C copies what the reader shows, in a list and in the workbench", async () => {
    await openPrompts();
    fireEvent.click(screen.getByRole("button", { name: "设计评分表" }));
    fireEvent.keyDown(screen.getByRole("main"), { key: "c", metaKey: true });
    await waitFor(() => expect(copy).toHaveBeenLastCalledWith("按评分表打分"));

    fireEvent.click(screen.getByRole("button", { name: "角色" }));
    const bench = await screen.findByRole("article", { name: "架构师 工作台" });
    fireEvent.keyDown(screen.getByRole("main"), { key: "c", metaKey: true });
    await waitFor(() => expect(copy).toHaveBeenLastCalledWith("你是架构师"));
    fireEvent.click(within(bench).getByRole("button", { name: "方案草图" }));
    fireEvent.keyDown(screen.getByRole("main"), { key: "c", metaKey: true });
    await waitFor(() =>
      expect(copy).toHaveBeenLastCalledWith("画出三个候选方案"),
    );
  });

  it("⌘F / ⌘K focus the search, ↓ reaches the first result, Enter copies it", async () => {
    render(<Library />);
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "搜索资料库",
    });
    fireEvent.change(field, { target: { value: "评分" } });
    field.blur();
    fireEvent.keyDown(screen.getByRole("main"), { key: "f", metaKey: true });
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(2);
    field.blur();
    fireEvent.keyDown(screen.getByRole("main"), { key: "k", metaKey: true });
    expect(field).toHaveFocus();

    await screen.findByRole("button", { name: "设计评分表" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "设计评分表" })).toHaveFocus();

    act(() => field.focus());
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(copy).toHaveBeenCalledWith("按评分表打分"));
    expect(invoke).not.toHaveBeenCalledWith(
      "org_record_usage",
      expect.objectContaining({
        input: expect.objectContaining({ type: "search_miss" }),
      }),
    );
  });

  it("keeps the ✓ when saving usage fails, and every notice clears itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    recordFails = true;
    await openPrompts();
    fireEvent.click(screen.getByRole("button", { name: "复制「方案草图」" }));
    await waitFor(() => expect(copy).toHaveBeenCalled());
    expect(
      await screen.findByRole("button", { name: "复制「方案草图」" }),
    ).toHaveTextContent("已复制");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已复制，使用记录保存失败。",
    );
    await act(() => vi.advanceTimersByTimeAsync(2500));
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen.getByRole("button", { name: "复制「方案草图」" }),
    ).toHaveTextContent(/^复制$/);
  });

  it("filters the matrix by flow template with the same pills", async () => {
    render(<Library />);
    const flows = await screen.findByRole("group", { name: "流程模板" });
    const all = within(flows).getByRole("button", { name: "全部" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(within(flows).getByRole("button", { name: "快速通道" })).toHaveClass(
      "filter",
    );
    fireEvent.click(within(flows).getByRole("button", { name: "快速通道" }));
    expect(
      within(flows).getByRole("button", { name: "快速通道" }),
    ).toHaveAttribute("aria-pressed", "true");
    const header = (name: string) =>
      screen.getByRole("button", { name }).closest("th")!;
    expect(header("评审")).toHaveClass("muted");
    expect(header("方案设计")).not.toHaveClass("muted");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("keeps one primary on screen: no copy wall, quiet rows, one Notion style", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "角色" }));
    const bench = await screen.findByRole("article", { name: "架构师 工作台" });
    const roleRow = screen
      .getByRole("button", { name: "架构师" })
      .closest("li")!;
    expect(within(roleRow).queryByRole("button", { name: /复制/ })).toBeNull();

    const rowCopy = within(bench).getByRole("button", {
      name: "复制「方案草图」",
    });
    expect(rowCopy).not.toHaveClass("btn-primary");
    const primaries = document.querySelectorAll(".btn-primary");
    expect(primaries).toHaveLength(1);
    expect(within(reader()).getByRole("button", { name: "复制" })).toBe(
      primaries[0],
    );
  });

  it("draws an empty phase as a short dashed pill", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "角色" }));
    const bench = await screen.findByRole("article", { name: "架构师 工作台" });
    const pill = within(bench).getByRole("button", { name: "执行 待补充" });
    expect(pill).toHaveTextContent(/^执行$/);
    expect(pill).toHaveAttribute("data-gap");
    expect(
      within(bench).getByRole("button", { name: /^规划/ }),
    ).toHaveTextContent("规划1");
  });

  describe("putting the library away", () => {
    const hidden = () =>
      vi.mocked(invoke).mock.calls.filter(([c]) => c === "hide_window").length;
    const main = () => screen.getByRole("main");

    it("hides after every kind of copy", async () => {
      await openPrompts();
      fireEvent.click(within(reader()).getByRole("button", { name: "复制" }));
      await waitFor(() => expect(hidden()).toBe(1));

      fireEvent.click(
        screen.getByRole("button", { name: "复制「设计评分表」" }),
      );
      await waitFor(() => expect(hidden()).toBe(2));

      fireEvent.doubleClick(screen.getByRole("button", { name: "方案草图" }));
      await waitFor(() => expect(hidden()).toBe(3));

      fireEvent.keyDown(screen.getByRole("button", { name: "方案草图" }), {
        key: "Enter",
      });
      await waitFor(() => expect(hidden()).toBe(4));

      fireEvent.keyDown(main(), { key: "c", metaKey: true });
      await waitFor(() => expect(hidden()).toBe(5));

      const field = screen.getByRole("textbox", { name: "搜索资料库" });
      fireEvent.change(field, { target: { value: "评分" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(hidden()).toBe(6));
      expect(copy).toHaveBeenCalledTimes(6);
    });

    it("stays open when the usage record fails or text is selected", async () => {
      recordFails = true;
      await openPrompts();
      fireEvent.click(within(reader()).getByRole("button", { name: "复制" }));
      expect(await screen.findByRole("status")).toHaveTextContent(
        "使用记录保存失败",
      );
      expect(hidden()).toBe(0);

      const selection = vi
        .spyOn(window, "getSelection")
        .mockReturnValue({ toString: () => "方案" } as Selection);
      fireEvent.keyDown(main(), { key: "c", metaKey: true });
      expect(copy).toHaveBeenCalledTimes(1);
      expect(hidden()).toBe(0);
      selection.mockRestore();
    });

    it("Esc peels one layer per press, then hides", async () => {
      render(<Library />);
      // Matrix → zoomed role: the first Esc goes back, the next one hides.
      fireEvent.click(await screen.findByRole("button", { name: "架构师" }));
      await screen.findByRole("article", { name: "架构师 工作台" });
      fireEvent.keyDown(main(), { key: "Escape" });
      expect(
        screen.queryByRole("article", { name: "架构师 工作台" }),
      ).toBeNull();
      expect(hidden()).toBe(0);

      // A query is cleared before the window goes.
      const field = screen.getByRole("textbox", { name: "搜索资料库" });
      fireEvent.change(field, { target: { value: "评分" } });
      fireEvent.keyDown(main(), { key: "Escape" });
      expect(field).toHaveValue("");
      expect(hidden()).toBe(0);

      // Settings close first.
      fireEvent.click(screen.getByRole("button", { name: "设置" }));
      fireEvent.keyDown(main(), { key: "Escape" });
      expect(screen.getByRole("button", { name: "设置" })).not.toHaveAttribute(
        "aria-current",
      );
      expect(hidden()).toBe(0);

      fireEvent.keyDown(main(), { key: "Escape" });
      await waitFor(() => expect(hidden()).toBe(1));
    });

    it("Esc in a list hides even with a row selected", async () => {
      await openPrompts();
      fireEvent.click(screen.getByRole("button", { name: "设计评分表" }));
      fireEvent.keyDown(main(), { key: "Escape" });
      await waitFor(() => expect(hidden()).toBe(1));
    });
  });
});
