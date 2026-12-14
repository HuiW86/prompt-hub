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
import { Hud } from "./Hud";
import { Library } from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

/**
 * M-02 I-05 (S1, S2): find a core skill from the skills page or the HUD, and
 * copy only a checked 调用句. Fixture rows are the formal catalog shape.
 */
const REV = "0123456789abcdef0123456789abcdef01234567";
const notion = (id: string) => `https://www.notion.so/${id}`;
const CORE = "11111111111141118111111111111111";
const BASIC = "22222222222242228222222222222222";
const PRO = "33333333333343338333333333333333";
const REVIEW = "44444444444444448444444444444444";
const LOOSE = "55555555555545558555555555555555";
const invocation = "/review 这个方案";
const purpose = "按约束逐条评审方案";

type Props = Record<string, string | string[]>;
const skill = (id: string, properties: Props) => ({
  id,
  kind: "skills",
  url: notion(id),
  properties: {
    角色: ["architect"],
    用途: "",
    版本: "",
    状态: "",
    ...properties,
  },
});

let review: Props;
let core: Props;
function catalog() {
  return [
    { id: "architect", kind: "roles", title: "架构师", body: "你是架构师" },
    {
      id: "split",
      kind: "prompts",
      title: "任务清单",
      body: "把需求拆成任务的提示词",
      roleId: "architect",
    },
    skill(CORE, core),
    skill(BASIC, {
      名称: "格式化 Markdown",
      用途: "整理 Markdown 排版",
      版本: "V1",
      状态: "可用",
      启用状态: "已启用",
      层级: "基础",
      来源: "社区",
    }),
    skill(PRO, {
      名称: "画架构图",
      用途: "C4 画法",
      版本: "V1",
      状态: "可用",
      启用状态: "已启用",
      层级: "专业",
      来源: "Anthropic",
    }),
    skill(REVIEW, review),
    skill(LOOSE, {
      名称: "随手技能",
      用途: "没有分级的技能",
      版本: "V1",
      状态: "待验证",
      启用状态: "已启用",
    }),
  ];
}

const now = Date.parse("2026-12-13T10:00:00Z");
let installs: { name: string; version: string | null; catalogId: null }[];
let usage: Record<string, number>;
let rejectClipboard: boolean;
const clipboard = vi.fn(async () => {
  if (rejectClipboard) throw Error("denied");
});
const copies = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(
      ([command, args]) =>
        command === "org_record_usage" &&
        (args as { input: { type: string } }).input.type === "copy",
    );

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  rejectClipboard = false;
  usage = { [BASIC]: 100 };
  installs = [{ name: "review", version: "V1", catalogId: null }];
  core = {
    名称: "需求编译",
    用途: "受限正文：需求编译的内部步骤",
    版本: "V0.1",
    状态: "待开发",
    启用状态: "待过滤",
    层级: "高阶核心",
    来源: "自建",
    别名: "把需求拆成任务\nRequirement Compilation",
    正本: "github.com/HuiW86/skills/compile",
    调用句: "/compile",
    依赖: "无",
  };
  review = {
    名称: "评审方案",
    用途: purpose,
    版本: "V1",
    状态: "可用",
    启用状态: "已启用",
    层级: "专业",
    来源: "自建",
    正本: "github.com/HuiW86/skills/review",
    调用句: invocation,
    依赖: "无",
    验证版本: "V1",
    证据链接: "https://example.invalid/evidence",
  };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: clipboard },
  });
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "org_catalog") return { revision: REV, rows: catalog() };
    if (command === "org_skill_inventory")
      return {
        configured: true,
        rootsReadable: true,
        installs,
        unreadable: [],
        scope: "this-device:macos",
        checkedAtMs: now,
        catalogSync: { revision: REV, syncedAtMs: now - 60_000 },
      };
    if (command === "org_usage_report")
      return {
        migrated: 0,
        malformed: 0,
        withoutTarget: 0,
        searchMisses: 0,
        groups: Object.entries(usage)
          .filter(([, count]) => count > 0)
          .map(([targetId, count]) => ({
            legacy: false,
            targetKind: "skills",
            targetId,
            count,
            lastUsedAt: "2026-12-12T09:00:00Z",
          })),
      };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

const reader = () => screen.getByRole("article", { name: "全文" });
const facts = () => within(reader()).getByRole("region", { name: "技能详情" });
const fact = (name: string) =>
  within(facts()).getByText(name, { selector: "dt" }).nextElementSibling!;
const listed = () =>
  [...document.querySelectorAll(".collection .row-main")].map((row) =>
    row.getAttribute("aria-label"),
  );

async function openSkills() {
  const view = render(<Library />);
  fireEvent.click(await screen.findByRole("button", { name: "技能" }));
  await screen.findByRole("button", { name: "需求编译" });
  // Wait for the local evidence so decisions are final.
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("org_skill_inventory"),
  );
  return view;
}
const chip = (group: string, name: string) =>
  within(screen.getByRole("group", { name: group })).getByRole("button", {
    name,
  });

describe("skills page: find a core skill (S1)", () => {
  it("shows only 高阶核心 after one click, and usage never changes the tier", async () => {
    const view = await openSkills();
    fireEvent.click(chip("层级", "高阶核心"));
    expect(listed()).toEqual(["需求编译"]);
    // An untiered skill is not guessed into any tier.
    fireEvent.click(chip("层级", "未分类"));
    expect(listed()).toEqual(["随手技能"]);
    fireEvent.click(chip("层级", "未分类"));
    expect(listed()).toHaveLength(5);

    // Invert the usage: the core skill is now the most used.
    view.unmount();
    usage = { [CORE]: 100, [BASIC]: 0 };
    await openSkills();
    fireEvent.click(screen.getByRole("button", { name: "需求编译" }));
    expect(await screen.findByText(/已使用 100 次/)).toBeVisible();
    fireEvent.click(chip("层级", "高阶核心"));
    expect(listed()).toEqual(["需求编译"]);
    fireEvent.click(chip("层级", "高阶核心"));
    fireEvent.click(chip("层级", "基础"));
    expect(listed()).toEqual(["格式化 Markdown"]);
  });

  it.each([
    "需求编译",
    "把需求拆成任务",
    "Requirement Compilation",
    "requirement-compilation",
  ])(
    "puts the same registration first for 「%s」, in the skills page and globally",
    async (query) => {
      await openSkills();
      const field = screen.getByRole("textbox", { name: "搜索资料库" });
      fireEvent.change(field, { target: { value: query } });
      expect(listed()[0]).toBe("需求编译");
      fireEvent.click(screen.getByRole("button", { name: "组织图" }));
      fireEvent.change(field, { target: { value: query } });
      expect(listed()[0]).toBe("需求编译");
    },
  );

  it("combines 层级, 来源, 状态 and text, and clears them all at once", async () => {
    await openSkills();
    fireEvent.click(chip("来源", "自建"));
    expect(listed()).toEqual(["需求编译", "评审方案"]);
    fireEvent.click(chip("状态", "待开发"));
    expect(listed()).toEqual(["需求编译"]);
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    fireEvent.change(field, { target: { value: "评审" } });
    expect(listed()).toEqual([]);
    expect(screen.getByText("没有匹配的条目")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "清空搜索和筛选" }));
    expect(field).toHaveValue("");
    expect(listed()).toHaveLength(5);
    expect(chip("来源", "自建")).toHaveAttribute("aria-pressed", "false");
  });

  it("peels filters with Esc before putting the library away", async () => {
    await openSkills();
    fireEvent.click(chip("层级", "高阶核心"));
    fireEvent.keyDown(screen.getByRole("main"), { key: "Escape" });
    expect(listed()).toHaveLength(5);
    expect(invoke).not.toHaveBeenCalledWith("hide_window");
    fireEvent.keyDown(screen.getByRole("main"), { key: "Escape" });
    expect(invoke).toHaveBeenCalledWith("hide_window");
  });

  it("shows a 待过滤 skill as its approved summary only, with no way to copy", async () => {
    await openSkills();
    fireEvent.click(screen.getByRole("button", { name: "需求编译" }));
    expect(
      within(screen.getByRole("button", { name: "需求编译" })).getByText(
        /待过滤/,
      ),
    ).toBeVisible();
    expect(fact("审核")).toHaveTextContent("待开发 · 待过滤");
    expect(fact("用途")).toHaveTextContent("未公开");
    expect(fact("正本")).toHaveTextContent("未公开");
    expect(fact("调用句")).toHaveTextContent("未公开");
    expect(fact("登记")).toHaveTextContent(notion(CORE));
    expect(reader()).not.toHaveTextContent("受限正文");
    expect(reader()).not.toHaveTextContent("/compile");
    // Reasons a summary can state; hidden fields are not called missing.
    expect(within(reader()).getByRole("note")).toHaveTextContent(
      "不能复制调用句：未启用；状态不是「可用」；其余信息未公开",
    );
    expect(within(reader()).getByRole("note")).not.toHaveTextContent(
      /正本|没有调用句|依赖/,
    );
    expect(
      within(reader()).getByRole("button", { name: "复制调用句" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "复制「需求编译」" }),
    ).toBeNull();
    // Keyboard: Enter on the row, Enter in the search, ⌘C.
    const row = screen.getByRole("button", { name: "需求编译" });
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("main"), { key: "c", metaKey: true });
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    fireEvent.change(field, { target: { value: "需求编译" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await act(async () => {});
    expect(clipboard).not.toHaveBeenCalled();
    expect(copies()).toHaveLength(0);
  });
});

describe("copy a checked 调用句 (S2)", () => {
  it("shows the registration and copies the 调用句 exactly from the library, counting once", async () => {
    await openSkills();
    fireEvent.click(screen.getByRole("button", { name: "评审方案" }));
    expect(fact("用途")).toHaveTextContent(purpose);
    expect(fact("版本")).toHaveTextContent("V1");
    expect(fact("审核")).toHaveTextContent("可用 · 已启用 · 已核验 V1");
    expect(fact("安装")).toHaveTextContent("已安装");
    expect(fact("依赖")).toHaveTextContent("无");
    expect(fact("证据")).toHaveTextContent("https://example.invalid/evidence");
    expect(fact("正本")).toHaveTextContent("github.com/HuiW86/skills/review");
    const catalogReads = vi
      .mocked(invoke)
      .mock.calls.filter(([c]) => c === "org_catalog").length;
    fireEvent.click(
      within(reader()).getByRole("button", { name: "复制调用句" }),
    );
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(invocation));
    expect(clipboard).not.toHaveBeenCalledWith(purpose);
    // The copy re-read the catalog and this machine first.
    expect(
      vi.mocked(invoke).mock.calls.filter(([c]) => c === "org_catalog").length,
    ).toBeGreaterThan(catalogReads);
    await waitFor(() => expect(copies()).toHaveLength(1));
    expect(copies()[0][1]).toEqual({
      input: { type: "copy", targetId: REVIEW, targetKind: "skills" },
    });
  });

  it("copies a canonical link without counting it as use", async () => {
    await openSkills();
    fireEvent.click(screen.getByRole("button", { name: "评审方案" }));
    fireEvent.click(screen.getByRole("button", { name: "复制正本地址" }));
    await waitFor(() =>
      expect(clipboard).toHaveBeenCalledWith("github.com/HuiW86/skills/review"),
    );
    expect(copies()).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalledWith(
      "open_notion_url",
      expect.anything(),
    );
  });

  it("copies with Enter in the HUD and lets a refused clipboard be retried without counting", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /评审方案/ });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("org_skill_inventory"),
    );
    fireEvent.change(field, { target: { value: "评审方案" } });
    expect(screen.getByText("复制调用句", { selector: ".hint" })).toBeVisible();
    rejectClipboard = true;
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText("复制失败，请重试")).toBeVisible();
    expect(copies()).toHaveLength(0);
    rejectClipboard = false;
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("hide_window"));
    expect(clipboard).toHaveBeenLastCalledWith(invocation);
    expect(copies()).toHaveLength(1);
  });

  it.each<[string, () => void, string]>([
    [
      "a missing dependency",
      () => (review = { ...review, 依赖: "Node 22" }),
      "依赖未满足",
    ],
    [
      "version drift",
      () => (installs = [{ name: "review", version: "V2", catalogId: null }]),
      "本机版本与登记版本不一致",
    ],
    [
      "installed but not verified",
      () => (review = { ...review, 验证版本: "V0" }),
      "当前版本未核验",
    ],
    [
      "a withdrawal",
      () => (review = { ...review, 启用状态: "已撤回" }),
      "已不在目录中",
    ],
  ])(
    "refuses after %s found by the fresh check, without copying or counting",
    async (_, change, reason) => {
      render(<Hud />);
      const field = screen.getByLabelText("搜索组织目录");
      await screen.findByRole("option", { name: /评审方案/ });
      await waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("org_skill_inventory"),
      );
      fireEvent.change(field, { target: { value: "评审方案" } });
      // The screen still says copyable; the copy must check again.
      change();
      fireEvent.keyDown(field, { key: "Enter" });
      expect(await screen.findByRole("status")).toHaveTextContent(reason);
      expect(clipboard).not.toHaveBeenCalled();
      expect(copies()).toHaveLength(0);
    },
  );

  it("gives a 待过滤 skill's reasons in the HUD and never copies its 用途", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /需求编译/ });
    fireEvent.change(field, { target: { value: "Requirement Compilation" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("需求编译");
    expect(screen.getByText("查看原因", { selector: ".hint" })).toBeVisible();
    expect(screen.getByRole("button", { name: /复制调用句/ })).toBeDisabled();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "不能复制调用句：未启用；状态不是「可用」；其余信息未公开",
    );
    expect(clipboard).not.toHaveBeenCalled();
    expect(copies()).toHaveLength(0);
  });

  it("ignores Enter while an input method is composing", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /评审方案/ });
    fireEvent.change(field, { target: { value: "评审方案" } });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    await act(async () => {});
    expect(clipboard).not.toHaveBeenCalled();
  });

  it("falls back to the visible row when the active option is gone", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /评审方案/ });
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("org_skill_inventory"),
    );
    fireEvent.change(field, { target: { value: "评审方案" } });
    // The previous query's option no longer exists in the DOM.
    field.setAttribute("aria-activedescendant", "stale-option-id");
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(invocation));
  });

  it("keeps copying a prompt's body unchanged", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /任务清单/ });
    fireEvent.change(field, { target: { value: "任务清单" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(clipboard).toHaveBeenCalledWith("把需求拆成任务的提示词"),
    );
    await waitFor(() => expect(copies()).toHaveLength(1));
  });
});

describe("role view (S1, S2)", () => {
  it("offers copy only for a checked skill, and it copies the 调用句", async () => {
    render(<Library />);
    fireEvent.click(await screen.findByRole("button", { name: "角色" }));
    fireEvent.click(await screen.findByRole("button", { name: "架构师" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("org_skill_inventory"),
    );
    const bench = screen.getByRole("article", { name: "架构师 工作台" });
    const skills = within(within(bench).getByRole("region", { name: "技能" }));
    expect(
      skills.queryByRole("button", { name: "复制「需求编译」" }),
    ).toBeNull();
    fireEvent.keyDown(skills.getByRole("button", { name: "需求编译" }), {
      key: "Enter",
    });
    await act(async () => {});
    expect(clipboard).not.toHaveBeenCalled();
    fireEvent.click(skills.getByRole("button", { name: "复制「评审方案」" }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith(invocation));
    await waitFor(() => expect(copies()).toHaveLength(1));
  });
});
