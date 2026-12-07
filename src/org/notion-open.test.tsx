import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hud } from "./Hud";
import { isNotionUrl } from "./ipc";
import { Library } from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const architectUrl = "https://www.notion.so/db3bfcd19a0344c6b1da2651d39ad5c2";
const promptUrl = "https://app.notion.com/p/c18dde0846e149479d8ae42ac3512774";
const rows = [
  {
    id: "architect",
    kind: "roles",
    title: "架构师",
    body: "比较设计约束与权衡。",
    url: architectUrl,
  },
  {
    id: "pm",
    kind: "roles",
    title: "产品经理",
    body: "",
    url: "https://www.notion.so/733a421f32ae43a8a34c52a4faf9e9b2",
  },
  {
    id: "handoff",
    kind: "prompts",
    title: "交接方案",
    body: "输出方案交接清单",
    roleId: "architect",
    phase: "规划",
    url: promptUrl,
  },
  {
    id: "wiki",
    kind: "resources",
    title: "外部维基",
    body: "https://example.com/wiki",
    roleId: "architect",
    url: "https://example.com/wiki",
  },
];

describe("isNotionUrl", () => {
  it("accepts Notion page links on the two allowed origins", () => {
    expect(isNotionUrl(architectUrl)).toBe(true);
    expect(isNotionUrl(promptUrl)).toBe(true);
  });

  it.each([
    "",
    "https://www.notion.so/",
    "https://app.notion.com/",
    "http://www.notion.so/page",
    "https://notion.so/page",
    "https://www.notion.so.evil.com/page",
    "https://www.notion.so@evil.com/page",
    "https://evil.com/https://www.notion.so/page",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "HTTPS://WWW.NOTION.SO/page",
    "https://www.notion.so/page --args",
    "https://www.notion.so/page\nrm",
    "https://www.notion.so/page\u0000",
    "https://www.notion.so/\\evil.com",
  ])("rejects %j", (url) => {
    expect(isNotionUrl(url)).toBe(false);
  });
});

describe("open in Notion and visible gaps", () => {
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
          groups: [],
        };
    });
  });

  async function openInLibrary(query: string, title: string) {
    render(<Library />);
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    fireEvent.change(field, { target: { value: query } });
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(`^${title}`) }),
    );
    return screen.getByRole("article");
  }

  it("opens the entry's Notion page from the library detail header", async () => {
    const detail = await openInLibrary("交接", "交接方案");
    fireEvent.click(
      within(detail).getByRole("button", { name: "在 Notion 打开" }),
    );
    expect(invoke).toHaveBeenCalledWith("open_notion_url", { url: promptUrl });
  });

  it("offers no Notion action for a link outside Notion", async () => {
    const detail = await openInLibrary("维基", "外部维基");
    expect(
      within(detail).getByRole("button", { name: "复制" }),
    ).toBeInTheDocument();
    expect(
      within(detail).queryByRole("button", { name: "在 Notion 打开" }),
    ).toBeNull();
  });

  it("reports a failed launch instead of failing silently", async () => {
    const detail = await openInLibrary("交接", "交接方案");
    vi.mocked(invoke).mockRejectedValueOnce("denied");
    fireEvent.click(
      within(detail).getByRole("button", { name: "在 Notion 打开" }),
    );
    expect(await screen.findByText("无法在 Notion 打开，请重试")).toBeVisible();
  });

  it("shows all four work phases on the role workbench, with gaps marked", async () => {
    const detail = await openInLibrary("架构师", "架构师");
    for (const phase of ["规划", "执行", "检查", "改进"])
      expect(within(detail).getByRole("region", { name: phase })).toBeVisible();
    const planning = within(detail).getByRole("region", { name: "规划" });
    expect(
      within(planning).getByRole("button", { name: "交接方案" }),
    ).toBeVisible();
    for (const phase of ["执行", "检查", "改进"])
      expect(
        within(within(detail).getByRole("region", { name: phase })).getByText(
          "待补充",
        ),
      ).toBeVisible();
    expect(
      within(detail).getByRole("button", { name: "外部维基" }),
    ).toBeVisible();
  });

  it("copies a role's system prompt with a labelled button", async () => {
    const detail = await openInLibrary("架构师", "架构师");
    fireEvent.click(
      within(detail).getByRole("button", { name: "复制系统提示词" }),
    );
    await waitFor(() =>
      expect(copy).toHaveBeenCalledWith("比较设计约束与权衡。"),
    );
  });

  it("marks a role without a system prompt as pending instead of hiding it", async () => {
    const detail = await openInLibrary("产品经理", "产品经理");
    expect(within(detail).getByText("待补充系统提示词")).toBeVisible();
    expect(within(detail).queryByRole("button", { name: /复制/ })).toBeNull();
    expect(
      within(detail).getByRole("button", { name: "在 Notion 打开" }),
    ).toBeVisible();
  });

  it("opens the selected entry in Notion from the HUD action panel", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    fireEvent.change(field, { target: { value: "交接" } });
    await screen.findByRole("option", { name: /交接方案/ });
    fireEvent.keyDown(field, { key: "k", metaKey: true });
    fireEvent.click(
      await screen.findByRole("button", { name: "在 Notion 打开" }),
    );
    expect(invoke).toHaveBeenCalledWith("open_notion_url", { url: promptUrl });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("hide_window"));
  });

  it("leaves the Notion action out of the HUD panel for a non-Notion link", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    fireEvent.change(field, { target: { value: "维基" } });
    await screen.findByRole("option", { name: /外部维基/ });
    fireEvent.keyDown(field, { key: "k", metaKey: true });
    expect(
      await screen.findByRole("button", { name: "在资料库中查看" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "在 Notion 打开" })).toBeNull();
  });
});
