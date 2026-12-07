import {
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

  it("lists every linked prompt, skill, deliverable and resource at once", async () => {
    const bench = await openRole("架构师");
    const prompts = within(bench).getByRole("region", { name: "提示词" });
    for (const title of ["方案草图", "设计评分表", "随手记录"])
      expect(
        within(prompts).getByRole("article", { name: title }),
      ).toBeVisible();
    expect(
      within(prompts).getByRole("button", { name: /全部\s*3/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(prompts).getByText("未分环节", { selector: ".chip" }),
    ).toBeVisible();
    expect(await within(prompts).findByText("已使用 5 次")).toBeVisible();
    expect(within(prompts).getByText("需求刚进来时")).toBeVisible();
    expect(
      within(prompts).getByText("执行、检查、改进环节待补充"),
    ).toBeVisible();

    const skills = within(bench).getByRole("region", { name: "技能" });
    expect(
      within(skills).getByRole("article", { name: "写 ADR" }),
    ).toBeVisible();
    expect(
      within(skills).getByRole("article", { name: "画架构图" }),
    ).toBeVisible();
    expect(within(skills).getByText("记录不可逆决策")).toBeVisible();
    expect(
      within(skills).getByRole("button", { name: "在 Notion 打开「写 ADR」" }),
    ).toBeVisible();
    expect(
      within(skills).queryByRole("button", {
        name: "在 Notion 打开「画架构图」",
      }),
    ).toBeNull();

    expect(
      within(within(bench).getByRole("region", { name: "交付物" })).getByRole(
        "article",
        { name: "技术方案" },
      ),
    ).toBeVisible();
    expect(
      within(within(bench).getByRole("region", { name: "资源" })).getByRole(
        "article",
        { name: "架构维基" },
      ),
    ).toBeVisible();
    expect(
      within(within(bench).getByRole("region", { name: "标准" })).getByText(
        "待补充",
      ),
    ).toBeVisible();
  });

  it("shows the role's identity: RACI positions, system prompt, copy and Notion", async () => {
    const bench = await openRole("架构师");
    const positions = within(bench).getByRole("list", {
      name: "我在流程中的位置",
    });
    expect(within(positions).getByText(/方案设计 · 主责/)).toBeVisible();
    expect(within(positions).getByText(/评审 · 协作/)).toBeVisible();

    fireEvent.click(within(bench).getByRole("button", { name: "展开全文" }));
    expect(within(bench).getByRole("button", { name: "收起" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    fireEvent.click(
      within(bench).getByRole("button", { name: "复制系统提示词" }),
    );
    await waitFor(() => expect(copy).toHaveBeenCalledWith(longPrompt));
    expect(
      await within(bench).findByRole("button", { name: "已复制系统提示词" }),
    ).toBeVisible();
    fireEvent.click(
      within(bench).getByRole("button", { name: "在 Notion 打开" }),
    );
    expect(invoke).toHaveBeenCalledWith("open_notion_url", {
      url: notion("architect0000"),
    });
  });

  it("copies a prompt straight from its card and records the use", async () => {
    const bench = await openRole("架构师");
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
  });

  it("expands a card to read the full body", async () => {
    const bench = await openRole("架构师");
    const card = within(bench).getByRole("article", { name: "随手记录" });
    expect(within(card).queryByText("记录今天的决定")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "随手记录" }));
    expect(within(card).getByText("记录今天的决定")).toBeVisible();
  });

  it("filters prompts by phase chip and marks empty core phases as gaps", async () => {
    const bench = await openRole("架构师");
    const prompts = within(bench).getByRole("region", { name: "提示词" });
    const chip = (name: RegExp) =>
      within(prompts).getByRole("button", { name });
    fireEvent.click(chip(/^规划/));
    expect(chip(/^规划/)).toHaveAttribute("aria-pressed", "true");
    expect(within(prompts).getAllByRole("article")).toHaveLength(1);
    expect(
      within(prompts).getByRole("article", { name: "方案草图" }),
    ).toBeVisible();

    expect(chip(/^执行\s*待补充/)).toBeVisible();
    fireEvent.click(chip(/^执行/));
    expect(within(prompts).queryAllByRole("article")).toHaveLength(0);
    expect(within(prompts).getByText("执行环节待补充")).toBeVisible();
    fireEvent.click(within(prompts).getByRole("button", { name: "查看全部" }));
    expect(
      within(prompts).getByRole("button", { name: /全部\s*3/ }),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(chip(/^未分环节/));
    expect(
      within(prompts).getByRole("article", { name: "随手记录" }),
    ).toBeVisible();
  });

  it("marks a role with no assets as gaps instead of hiding sections", async () => {
    const bench = await openRole("产品经理");
    expect(within(bench).getByText("待补充系统提示词")).toBeVisible();
    expect(within(bench).queryByRole("button", { name: /复制/ })).toBeNull();
    expect(within(bench).getByText("流程位置待补充")).toBeVisible();
    expect(within(bench).getByText("待补充提示词")).toBeVisible();
    for (const group of ["技能", "交付物", "资源", "标准"])
      expect(
        within(within(bench).getByRole("region", { name: group })).getByText(
          "待补充",
        ),
      ).toBeVisible();
  });

  it("keeps the role list beside the workbench when opened from 角色", async () => {
    await openRole("架构师");
    fireEvent.click(screen.getByRole("button", { name: /^产品经理/ }));
    expect(
      screen.getByRole("article", { name: "产品经理 工作台" }),
    ).toBeVisible();
  });

  it("zooms in from the organization matrix and returns to it", async () => {
    render(<Library />);
    const matrixRole = await screen.findByRole("button", { name: "架构师" });
    fireEvent.click(matrixRole);
    const bench = screen.getByRole("article", { name: "架构师 工作台" });
    expect(
      screen.getByRole("heading", { name: "组织图", hidden: true }),
    ).not.toBeVisible();
    fireEvent.click(within(bench).getByRole("button", { name: "返回组织图" }));
    expect(screen.queryByRole("article", { name: "架构师 工作台" })).toBeNull();
    expect(screen.getByRole("heading", { name: "组织图" })).toBeVisible();
  });
});
