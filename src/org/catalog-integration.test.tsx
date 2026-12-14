import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { writeCatalog } from "../../scripts/org-catalog/generate";
import fixture from "../../scripts/org-catalog/fixtures/snapshot.json";
import { Hud } from "./Hud";
import { Library } from "./Library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

describe("organization UI with the generated Notion catalog", () => {
  let root: string;
  let rows: unknown[];
  let skillRows: unknown[];
  const copy = vi.fn(async () => {});
  const fullBody = "  根据【需求规格】输出：\n1. 约束\n2. 验收依据\n";
  const promptId = "c18dde0846e149479d8ae42ac3512774";
  let newCopies = 0;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "org-ui-"));
    await writeCatalog(fixture, root);
    rows = [];
    for (const kind of ["prompts", "roles"]) {
      const file = JSON.parse(
        await readFile(join(root, "catalog", `${kind}.json`), "utf8"),
      );
      for (const row of file.rows) rows.push({ ...row, kind });
    }
    const skills = JSON.parse(
      await readFile(join(root, "catalog", "skills.json"), "utf8"),
    );
    skillRows = skills.rows.map((row: object) => ({ ...row, kind: "skills" }));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));
  beforeEach(() => {
    vi.clearAllMocks();
    newCopies = 0;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "org_catalog")
        return { revision: "fixture", rows: [...rows, ...skillRows] };
      if (command === "org_record_usage" && "input" in (args ?? {})) {
        const input = (args as { input: { type: string } }).input;
        if (input.type === "copy") newCopies++;
      }
      if (command === "org_usage_report") {
        return {
          migrated: 80,
          malformed: 3,
          withoutTarget: 1,
          searchMisses: 0,
          groups: [
            {
              legacy: true,
              targetKind: "macro",
              targetId: "59f57f8b-9ec2-4c2b-8522-fe022835827f",
              count: 73,
              lastUsedAt: "2026-10-08T14:00:05Z",
            },
            {
              legacy: true,
              targetKind: "phrase",
              targetId: "removed-phrase",
              count: 3,
              lastUsedAt: "2026-10-08T06:00:00Z",
            },
            {
              legacy: false,
              targetKind: "prompts",
              targetId: promptId,
              count: newCopies,
              lastUsedAt: "2026-11-30T09:00:00Z",
            },
          ].filter((group) => group.count > 0),
        };
      }
    });
  });
  afterEach(() => Reflect.deleteProperty(navigator, "clipboard"));

  it("searches the HUD by either linked role and copies the exact body with Enter", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /交接方案/ });
    await waitFor(() =>
      expect(screen.getAllByRole("option")[0]).toHaveTextContent("交接方案"),
    );
    fireEvent.change(field, { target: { value: "产品经理 交接" } });
    expect(screen.getByRole("option", { name: /交接方案/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /记录会议决定/ })).toBeNull();
    fireEvent.change(field, { target: { value: "架构师 交接" } });
    expect(screen.getByRole("option", { name: /交接方案/ })).toBeVisible();
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(copy).toHaveBeenCalledWith(fullBody));
    expect(invoke).toHaveBeenCalledWith("org_record_usage", {
      input: { type: "copy", targetId: promptId, targetKind: "prompts" },
    });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("hide_window"));
  });

  it("finds the prompt by role in the library and copies its complete text", async () => {
    render(<Library />);
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    fireEvent.change(field, { target: { value: "架构师 交接" } });
    fireEvent.click(await screen.findByRole("button", { name: "交接方案" }));
    expect(await screen.findByText(/已使用 73 次/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith(fullBody));
    expect(await screen.findByRole("status")).toHaveTextContent("已复制");
    expect(await screen.findByText(/已使用 74 次/)).toBeVisible();
    // A one-off migration tally is no use day to day, so 设置 leaves it out.
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(screen.queryByText(/已迁移/)).not.toBeInTheDocument();
  });

  it("records a search miss only when the user submits a query without a match", async () => {
    render(<Library />);
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    await screen.findByText("目录里还没有角色或阶段。");
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("org_usage_report"),
    );
    fireEvent.change(field, { target: { value: "回滚复盘" } });
    expect(invoke).not.toHaveBeenCalledWith(
      "org_record_usage",
      expect.anything(),
    );
    fireEvent.keyDown(field, { key: "Enter" });
    expect(invoke).toHaveBeenCalledWith("org_record_usage", {
      input: { type: "search_miss", query: "回滚复盘" },
    });
    expect(copy).not.toHaveBeenCalled();
  });

  it("never copies a generated skill's 用途: without a registration it shows only its summary", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /架构决策记录/ });
    fireEvent.change(field, { target: { value: "架构决策记录" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("架构决策记录");
    expect(screen.queryByText("给待定的技术选择，产出 ADR。")).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "不能复制调用句：未启用",
    );
    expect(copy).not.toHaveBeenCalled();
    expect(newCopies).toBe(0);
  });
});
