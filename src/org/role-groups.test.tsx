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
import { parseCatalog } from "./catalog";
import { Library } from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const role = (id: string, title: string, category?: string) => ({
  id,
  kind: "roles",
  title,
  body: `你是${title}`,
  ...(category === undefined ? {} : { category }),
});

let rows: object[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "org_catalog") return { revision: "x", rows };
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

async function openRoles() {
  render(<Library />);
  fireEvent.click(await screen.findByRole("button", { name: "角色" }));
  await waitFor(() =>
    expect(collection().querySelector(".row-main")).not.toBeNull(),
  );
  return screen.getByRole("button", { name: "角色" });
}
const collection = () =>
  document.querySelector<HTMLElement>(".panes > .collection") as HTMLElement;
const headers = () =>
  within(collection())
    .queryAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);
const roleNames = () =>
  [...collection().querySelectorAll(".row-main strong")].map(
    (e) => e.textContent,
  );

describe("role list groups", () => {
  it("reads 分类 from a formal Notion row", () => {
    const [grouped, plain] = parseCatalog([
      {
        id: "a",
        kind: "roles",
        url: "https://www.notion.so/a1",
        properties: { 名称: "架构师", 系统提示词: "", 分类: " 研发与质量 " },
      },
      {
        id: "b",
        kind: "roles",
        url: "https://www.notion.so/b1",
        properties: { 名称: "运营", 系统提示词: "", 分类: null },
      },
    ]);
    expect(grouped.category).toBe("研发与质量");
    expect(plain.category).toBe("");
  });

  it("orders the five standard groups, then custom ones, then 未分类", async () => {
    rows = [
      role("ops", "运维", "平台与基建"),
      role("free", "自由职业者"),
      role("coach", "教练", "陪伴与成长"),
      role("qa", "QA", "研发与质量"),
      role("pm", "产品经理", "产品与设计"),
      role("me", "真我", "治理与道层"),
      role("seo", "SEO", "交付与增长"),
      role("dev", "工程师", "研发与质量"),
    ];
    await openRoles();
    expect(headers()).toEqual([
      "治理与道层",
      "产品与设计",
      "研发与质量",
      "交付与增长",
      "平台与基建",
      "陪伴与成长",
      "未分类",
    ]);
    expect(roleNames()).toEqual([
      "真我",
      "产品经理",
      "QA",
      "工程师",
      "SEO",
      "运维",
      "教练",
      "自由职业者",
    ]);
    // The default selection is the first row in this order.
    expect(
      await screen.findByRole("article", { name: "真我 工作台" }),
    ).toBeVisible();
  });

  it("hides 未分类 when every role has a group", async () => {
    rows = [role("qa", "QA", "研发与质量"), role("me", "真我", "治理与道层")];
    await openRoles();
    expect(headers()).toEqual(["治理与道层", "研发与质量"]);
  });

  it("stays a flat list with no headers when no role has a group", async () => {
    rows = [role("qa", "QA"), role("me", "真我")];
    await openRoles();
    expect(headers()).toEqual([]);
    expect(roleNames()).toEqual(["QA", "真我"]);
  });

  it("filters across groups while searching and hides empty groups", async () => {
    rows = [
      role("arch", "架构师", "研发与质量"),
      role("chief", "首席思想架构师", "治理与道层"),
      role("pm", "产品经理", "产品与设计"),
      {
        id: "p",
        kind: "prompts",
        title: "架构评审",
        body: "x",
        roleId: "arch",
      },
    ];
    const nav = await openRoles();
    fireEvent.change(screen.getByRole("textbox", { name: "搜索资料库" }), {
      target: { value: "架构" },
    });
    expect(headers()).toEqual(["治理与道层", "研发与质量"]);
    expect(roleNames()).toEqual(["首席思想架构师", "架构师"]);
    expect(nav).toHaveAttribute("aria-current", "page");
  });

  it("moves focus across group headers with the arrow keys", async () => {
    rows = [
      role("me", "真我", "治理与道层"),
      role("pm", "产品经理", "产品与设计"),
      role("qa", "QA", "研发与质量"),
    ];
    await openRoles();
    const button = (name: string) =>
      within(collection()).getByRole("button", { name });
    act(() => button("真我").focus());
    fireEvent.keyDown(button("真我"), { key: "ArrowDown" });
    expect(button("产品经理")).toHaveFocus();
    fireEvent.keyDown(button("产品经理"), { key: "ArrowDown" });
    expect(button("QA")).toHaveFocus();
    fireEvent.keyDown(button("QA"), { key: "ArrowUp" });
    expect(button("产品经理")).toHaveFocus();
  });
});
