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
  const copy = vi.fn(async () => {});
  const fullBody = "  根据【需求规格】输出：\n1. 约束\n2. 验收依据\n";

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
  });
  afterAll(() => rm(root, { recursive: true, force: true }));
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "org_catalog" ? { revision: "fixture", rows } : undefined,
    );
  });
  afterEach(() => Reflect.deleteProperty(navigator, "clipboard"));

  it("searches the HUD by either linked role and copies the exact body with Enter", async () => {
    render(<Hud />);
    const field = screen.getByLabelText("搜索组织目录");
    await screen.findByRole("option", { name: /交接方案/ });
    fireEvent.change(field, { target: { value: "产品经理 交接" } });
    expect(screen.getByRole("option", { name: /交接方案/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /记录会议决定/ })).toBeNull();
    fireEvent.change(field, { target: { value: "架构师 交接" } });
    expect(screen.getByRole("option", { name: /交接方案/ })).toBeVisible();
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(copy).toHaveBeenCalledWith(fullBody));
    expect(invoke).toHaveBeenCalledWith("hide_window");
  });

  it("finds the prompt by role in the library and copies its complete text", async () => {
    render(<Library />);
    const field = screen.getByRole("textbox", { name: "搜索资料库" });
    fireEvent.change(field, { target: { value: "架构师 交接" } });
    const result = await screen.findByRole("button", { name: /交接方案/ });
    fireEvent.click(result);
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith(fullBody));
    expect(await screen.findByText("已复制")).toBeVisible();
  });
});
