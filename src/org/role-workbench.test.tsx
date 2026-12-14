import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Library } from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const notion = (id: string) => `https://www.notion.so/${id}`;
const longPrompt = Array.from(
  { length: 12 },
  (_, i) => `第 ${i + 1} 条约束`,
).join("\n");
const rows = [
  { id: "design", kind: "stages", title: "方案设计" },
  { id: "review", kind: "stages", title: "评审" },
  {
    id: "architect",
    kind: "roles",
    title: "架构师",
    body: longPrompt,
    url: notion("architect0000"),
    raci: { design: "R", review: "C" },
  },
  {
    id: "pm",
    kind: "roles",
    title: "产品经理",
    body: "",
    url: notion("pm00000000000"),
  },
  {
    id: "plan",
    kind: "prompts",
    title: "方案草图",
    body: "画出三个候选方案",
    summary: "需求刚进来时",
    roleId: "architect",
    phase: "规划",
    url: notion("plan000000000"),
  },
  {
    id: "rubric",
    kind: "prompts",
    title: "设计评分表",
    body: "按评分表打分",
    roleId: "architect",
    phase: "标准",
    url: notion("rubric0000000"),
  },
  {
    id: "loose",
    kind: "prompts",
    title: "随手记录",
    body: "记录今天的决定",
    roleId: "architect",
    url: notion("loose00000000"),
  },
  {
    id: "adr-skill",
    kind: "skills",
    title: "写 ADR",
    body: "ADR 写作步骤",
    summary: "记录不可逆决策",
    roleId: "architect",
    url: notion("adrskill00000"),
  },
  {
    id: "diagram-skill",
    kind: "skills",
    title: "画架构图",
    body: "C4 画法",
    roleId: "architect",
    url: "https://example.com/c4",
  },
  {
    // A generated, enabled and verified skill (ADR-044): its 用途 is shown.
    id: "8e4b3f6d44444d5e9f6a0000000000aa",
    kind: "skills",
    url: notion("verified00000"),
    properties: {
      名称: "评审方案",
      用途: "按约束逐条评审方案",
      版本: "V1",
      状态: "可用",
      角色: ["architect"],
      启用状态: "已启用",
      正本: "github.com/HuiW86/skills/review",
      调用句: "/review",
      依赖: "无",
      验证版本: "V1",
      证据链接: "https://example.invalid/evidence",
    },
  },
  {
    id: "spec",
    kind: "deliverables",
    title: "技术方案",
    body: "方案模板",
    roleId: "architect",
    stageId: "design",
    url: notion("spec000000000"),
  },
  {
    id: "wiki",
    kind: "resources",
    title: "架构维基",
    body: "https://example.com/wiki",
    roleId: "architect",
    url: "https://example.com/wiki",
  },
];

describe("role workbench", () => {
  const copy = vi.fn(async () => {});
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "org_catalog") return { revision: "fixture", rows };
      if (command === "org_usage_report")
        return {
          migrated: 0,
          malformed: 0,
          withoutTarget: 0,
          searchMisses: 0,
          groups: [
            {
              legacy: false,
              targetKind: "prompts",
              targetId: "plan",
              count: 5,
              lastUsedAt: "2026-12-01T09:00:00Z",
            },
          ],
        };
    });
  });

  async function openRole(title: string) {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: /^角色/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(`^${title}`) }),
    );
    return screen.getByRole("article", { name: `${title} 工作台` });
  }

  const preview = () => screen.getByRole("article", { name: "全文" });
  const previewTitle = () =>
    within(preview()).getByRole("heading", { level: 2 });

  it("lists every linked asset as a plain row: title, one line, copy", async () => {
    const bench = await openRole("架构师");
    const prompts = within(bench).getByRole("region", { name: "提示词" });
    for (const title of ["方案草图", "设计评分表", "随手记录"]) {
      expect(
        within(prompts).getByRole("button", { name: title }),
      ).toBeVisible();
      expect(
        within(prompts).getByRole("button", { name: `复制「${title}」` }),
      ).toBeVisible();
    }
    expect(within(prompts).getByText("规划 · 需求刚进来时")).toBeVisible();
    expect(
      within(prompts).getByText("未分环节", { selector: ".row-main span" }),
    ).toBeVisible();
    expect(
      within(prompts).getByRole("button", { name: /全部\s*3/ }),
    ).toHaveAttribute("aria-pressed", "true");

    const group = (name: string) =>
      within(within(bench).getByRole("region", { name }));
    expect(group("技能").getByRole("button", { name: "写 ADR" })).toBeVisible();
    expect(
      group("技能").getByRole("button", { name: "画架构图" }),
    ).toBeVisible();
    expect(group("技能").getByText("记录不可逆决策")).toBeVisible();
    expect(
      group("交付物").getByRole("button", { name: "技术方案" }),
    ).toBeVisible();
    expect(
      group("资源").getByRole("button", { name: "架构维基" }),
    ).toBeVisible();
    expect(group("标准").getByText("待补充")).toBeVisible();
  });

  it("shows the role's identity and reads the system prompt first", async () => {
    const bench = await openRole("架构师");
    const positions = within(bench).getByRole("list", {
      name: "我在流程中的位置",
    });
    expect(within(positions).getByTitle("方案设计 · 主责")).toHaveTextContent(
      "R方案设计",
    );
    expect(within(positions).getByTitle("评审 · 协作")).toBeVisible();

    expect(previewTitle()).toHaveTextContent("系统提示词");
    expect(within(preview()).getByText(/第 12 条约束/)).toBeVisible();

    fireEvent.click(
      within(bench).getByRole("button", { name: "复制系统提示词" }),
    );
    await waitFor(() => expect(copy).toHaveBeenCalledWith(longPrompt));
    const head = within(bench).getByRole("heading", { level: 1 })
      .parentElement as HTMLElement;
    fireEvent.click(
      within(head).getByRole("button", { name: "在 Notion 打开" }),
    );
    expect(invoke).toHaveBeenCalledWith("open_notion_url", {
      url: notion("architect0000"),
    });
  });

  it("follows the pointer after a short rest and keeps it while reading", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const bench = await openRole("架构师");
      const row = (name: string) =>
        within(bench).getByRole("button", { name }).closest("li")!;
      fireEvent.mouseEnter(row("方案草图"));
      fireEvent.mouseLeave(row("方案草图"));
      fireEvent.mouseEnter(row("写 ADR"));
      await act(() => vi.advanceTimersByTimeAsync(40));
      expect(previewTitle()).toHaveTextContent("系统提示词");
      await act(() => vi.advanceTimersByTimeAsync(80));
      expect(previewTitle()).toHaveTextContent("写 ADR");
      // A legacy skill row has no registration: only its summary shows (ADR-044).
      expect(within(preview()).queryByText("ADR 写作步骤")).toBeNull();
      expect(within(preview()).getByText("记录不可逆决策")).toBeVisible();
      fireEvent.mouseLeave(row("写 ADR"));
      fireEvent.mouseEnter(row("评审方案"));
      await act(() => vi.advanceTimersByTimeAsync(120));
      expect(previewTitle()).toHaveTextContent("评审方案");
      expect(within(preview()).getByText("按约束逐条评审方案")).toBeVisible();
      fireEvent.mouseLeave(row("评审方案"));
      fireEvent.mouseEnter(row("写 ADR"));
      await act(() => vi.advanceTimersByTimeAsync(120));
      expect(previewTitle()).toHaveTextContent("写 ADR");
      fireEvent.mouseLeave(row("写 ADR"));
      fireEvent.mouseEnter(preview());
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(previewTitle()).toHaveTextContent("写 ADR");
    } finally {
      vi.useRealTimers();
    }
  });

  it("previews on keyboard focus and moves with the arrow keys", async () => {
    const bench = await openRole("架构师");
    const first = within(bench).getByRole("button", { name: "方案草图" });
    act(() => first.focus());
    expect(previewTitle()).toHaveTextContent("方案草图");
    expect(within(preview()).getByText("规划 · 已使用 5 次")).toBeVisible();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      within(bench).getByRole("button", { name: "设计评分表" }),
    );
    expect(previewTitle()).toHaveTextContent("设计评分表");
  });

  it("copies from the row button without losing the current preview", async () => {
    const bench = await openRole("架构师");
    fireEvent.click(within(bench).getByRole("button", { name: "写 ADR" }));
    fireEvent.click(
      within(bench).getByRole("button", { name: "复制「方案草图」" }),
    );
    await waitFor(() => expect(copy).toHaveBeenCalledWith("画出三个候选方案"));
    expect(invoke).toHaveBeenCalledWith("org_record_usage", {
      input: { type: "copy", targetId: "plan", targetKind: "prompts" },
    });
    expect(
      await within(bench).findByRole("button", { name: "复制「方案草图」" }),
    ).toHaveTextContent("已复制");
    expect(previewTitle()).toHaveTextContent("写 ADR");
  });

  it("copies assets with Enter or a double-click on the row", async () => {
    const bench = await openRole("架构师");
    fireEvent.keyDown(within(bench).getByRole("button", { name: "随手记录" }), {
      key: "Enter",
    });
    await waitFor(() => expect(copy).toHaveBeenCalledWith("记录今天的决定"));
    copy.mockClear();
    fireEvent.doubleClick(
      within(bench).getByRole("button", { name: "方案草图" }),
    );
    await waitFor(() => expect(copy).toHaveBeenCalledWith("画出三个候选方案"));
  });

  it("only shows a deliverable on Enter, as the HUD does, and copies it from the reader", async () => {
    const bench = await openRole("架构师");
    const row = within(bench).getByRole("button", { name: "技术方案" });
    copy.mockClear();
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.doubleClick(row);
    expect(previewTitle()).toHaveTextContent("技术方案");
    expect(copy).not.toHaveBeenCalled();
    expect(
      within(bench).queryByRole("button", { name: "复制「技术方案」" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(bench).getByRole("button", { name: /^(复制|已复制)$/ }),
    );
    await waitFor(() => expect(copy).toHaveBeenCalledWith("方案模板"));
  });

  it("pressing the chosen phase again returns to 全部", async () => {
    const bench = await openRole("架构师");
    const filters = within(bench).getByRole("group", { name: "按环节筛选" });
    const first = within(filters).getAllByRole("button")[1];
    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-pressed", "false");
    expect(
      within(filters).getByRole("button", { name: /^全部/ }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("copies the previewed body with the big 复制 button and confirms it", async () => {
    const bench = await openRole("架构师");
    fireEvent.click(within(bench).getByRole("button", { name: "方案草图" }));
    const main = within(preview()).getByRole("button", { name: "复制" });
    expect(main).toHaveClass("btn-primary");
    fireEvent.click(main);
    await waitFor(() => expect(copy).toHaveBeenCalledWith("画出三个候选方案"));
    expect(
      await within(preview()).findByRole("button", { name: "已复制" }),
    ).toBeVisible();
    fireEvent.click(
      within(preview()).getByRole("button", { name: "在 Notion 打开" }),
    );
    expect(invoke).toHaveBeenCalledWith("open_notion_url", {
      url: notion("plan000000000"),
    });
  });

  it("filters prompts by phase and marks empty core phases as gaps", async () => {
    const bench = await openRole("架构师");
    const prompts = within(bench).getByRole("region", { name: "提示词" });
    const chip = (name: RegExp) =>
      within(prompts).getByRole("button", { name });
    const rowsIn = () => within(prompts).queryAllByRole("listitem");
    fireEvent.click(chip(/^规划/));
    expect(chip(/^规划/)).toHaveAttribute("aria-pressed", "true");
    expect(rowsIn()).toHaveLength(1);
    expect(
      within(prompts).getByRole("button", { name: "方案草图" }),
    ).toBeVisible();

    expect(chip(/^执行\s*待补充/)).toBeVisible();
    fireEvent.click(chip(/^执行/));
    expect(rowsIn()).toHaveLength(0);
    expect(
      within(prompts).getByText(/^待补充/, { selector: ".gap" }),
    ).toBeVisible();
    fireEvent.click(within(prompts).getByRole("button", { name: "查看全部" }));
    expect(chip(/^全部\s*3/)).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(chip(/^未分环节/));
    expect(
      within(prompts).getByRole("button", { name: "随手记录" }),
    ).toBeVisible();
  });

  it("marks a role with no assets as gaps instead of hiding sections", async () => {
    const bench = await openRole("产品经理");
    expect(within(bench).getByText("待补充系统提示词")).toBeVisible();
    expect(within(bench).queryByRole("button", { name: /复制/ })).toBeNull();
    expect(within(bench).getByText("流程位置待补充")).toBeVisible();
    for (const group of ["提示词", "技能", "交付物", "资源", "标准"])
      expect(
        within(within(bench).getByRole("region", { name: group })).getByText(
          /^待补充/,
          { selector: ".gap" },
        ),
      ).toBeVisible();
  });

  it("keeps the role list beside the workbench when opened from 角色", async () => {
    await openRole("架构师");
    fireEvent.click(screen.getByRole("button", { name: "产品经理" }));
    expect(
      screen.getByRole("article", { name: "产品经理 工作台" }),
    ).toBeVisible();
  });

  it("zooms in from the organization matrix and returns to it", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "架构师" }));
    const bench = screen.getByRole("article", { name: "架构师 工作台" });
    const back = within(bench).getByRole("button", { name: "返回组织图" });
    expect(back).toHaveFocus();
    expect(
      screen.getByRole("grid", { name: "阶段与角色", hidden: true }),
    ).not.toBeVisible();
    fireEvent.click(back);
    expect(screen.queryByRole("article", { name: "架构师 工作台" })).toBeNull();
    expect(screen.getByRole("grid", { name: "阶段与角色" })).toBeVisible();
  });
});
