import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { open } from "@tauri-apps/plugin-dialog";
import type { RoleHubCatalog } from "../../ipc/roleHub";
import { useRoleHubStore } from "../../stores/roleHubStore";
import { usePromptStore } from "../../stores/promptStore";
import { useAppStore } from "../../stores/appStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { ResourceCenter } from "./ResourceCenter";
import { RoleHubPanel } from "./RoleHubPanel";
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const catalog: RoleHubCatalog = {
  imported: true,
  importedAt: "2026-12-01T10:00:00Z",
  roles: [
    {
      id: "role",
      name: "审查员",
      description: "验证交付",
      links: [
        {
          kind: "prompt",
          targetId: "external",
          name: "缺少本地资产",
          localId: null,
        },
        {
          kind: "prompt",
          targetId: "cue",
          name: "暂停",
          localKind: "alignment_phrase",
          localId: "cue",
        },
        { kind: "resource", targetId: "r", name: "资料" },
        { kind: "capability", targetId: "c", name: "验证" },
      ],
    },
  ],
  resources: [
    {
      id: "r",
      name: "资料",
      kind: "link",
      value: "https://example.org/",
      description: "手册",
      groupName: "",
      permissionBoundary: "",
      usageCount: 3,
    },
  ],
  capabilities: [{ id: "c", name: "验证", description: "检验交付结果" }],
  orgCommons: [
    {
      id: "common",
      name: "通用约定",
      items: [{ id: "p", name: "术语", content: "词语对照" }],
    },
  ],
  skills: [],
};
const initial = useRoleHubStore.getState();
const promptInitial = usePromptStore.getState();
const recordCopy = vi.fn();
const recordResourceUse = vi.fn();
const openResource = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  useRoleHubStore.setState(
    {
      ...initial,
      data: catalog,
      load: vi.fn().mockResolvedValue(undefined),
      recordResourceUse,
      openResource,
    },
    true,
  );
  useSettingsStore.setState({ interactionMode: "organize" });
  usePromptStore.setState(
    {
      ...promptInitial,
      recordCopy,
      alignmentPhrasesByPhase: {
        live: [
          {
            id: "cue",
            name: "暂停",
            content: "停下来",
            phaseId: "live",
            isDefault: false,
            usageCount: 0,
            lastUsedAt: null,
            createdAt: "2026-12-01",
            notes: null,
            deprecated: false,
            orderIndex: 0,
            kind: "cue",
            layerId: null,
            domainId: null,
            modeId: null,
            cueAxis: null,
            contentRevisedAt: null,
          },
        ],
      },
    },
    true,
  );
});
it("resolves a local cue and keeps dangling links read-only", async () => {
  render(<RoleHubPanel />);
  expect(screen.getByText("本机没有这条")).toBeVisible();
  expect(screen.getByText("检验交付结果")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "复制提示词 暂停" }));
  await waitFor(() =>
    expect(recordCopy).toHaveBeenCalledWith(
      expect.objectContaining({ source: "live_cue", targetId: "cue" }),
      true,
    ),
  );
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith("停下来");
});
it("searches common items by body, copies them and clears the search with Escape", async () => {
  render(<RoleHubPanel />);
  const input = screen.getByRole("searchbox");
  fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: "对照" } });
  fireEvent.click(screen.getByRole("button", { name: "复制 术语" }));
  await waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("词语对照"),
  );
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue("");
  expect(screen.getByRole("heading", { name: "审查员" })).toBeVisible();
});
it("opens links by ID, counts successful copies, and navigates back to a referring role", async () => {
  render(<ResourceCenter />);
  const card = screen.getByRole("article");
  fireEvent.click(within(card).getByRole("button", { name: "打开 资料" }));
  await waitFor(() => expect(openResource).toHaveBeenCalledWith("r"));
  fireEvent.click(within(card).getByRole("button", { name: "复制网址 资料" }));
  await waitFor(() => expect(recordResourceUse).toHaveBeenCalledWith("r"));
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
    "https://example.org/",
  );
  fireEvent.click(within(card).getByRole("button", { name: "审查员" }));
  expect(useAppStore.getState().workspace).toBe("roles");
  expect(useRoleHubStore.getState().selectedRoleId).toBe("role");
});
it("keeps local websites available before the first import; cancelled chooser writes nothing", async () => {
  const importIndex = vi.fn();
  useRoleHubStore.setState({
    data: { ...catalog, imported: false, importedAt: null },
    importIndex,
  });
  vi.mocked(open).mockResolvedValue(null);
  render(<ResourceCenter />);
  expect(
    screen.getByText(
      "选择从 Notion 数据生成的角色目录 JSON，即可查看角色、技能和资源。",
    ),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "导入角色目录…" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "导入角色目录…" })).toBeEnabled(),
  );
  expect(importIndex).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "本机网站" }));
  expect(useAppStore.getState().workspace).toBe("websites");
});

it("resolves common protocols from local assets and refuses to copy missing mappings", async () => {
  useRoleHubStore.setState({
    data: {
      ...catalog,
      orgCommons: [
        {
          id: "protocols",
          name: "公共协议",
          items: [
            {
              id: "hit",
              name: "已映射",
              content: "旧索引正文",
              localKind: "alignment_phrase",
              localId: "cue",
            },
            {
              id: "miss",
              name: "尚未对齐",
              content: "不能复制旧正文",
              localKind: "alignment_phrase",
              localId: null,
            },
          ],
        },
      ],
    },
  });
  render(<RoleHubPanel />);
  fireEvent.click(screen.getByRole("button", { name: "公共协议" }));
  expect(screen.getByText("本机没有这条")).toBeVisible();
  expect(screen.queryByText("旧索引正文")).toBeNull();
  expect(screen.queryByText("不能复制旧正文")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "复制提示词 暂停" }));
  await waitFor(() =>
    expect(recordCopy).toHaveBeenCalledWith(
      expect.objectContaining({ source: "live_cue", targetId: "cue" }),
      true,
    ),
  );
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith("停下来");
});

const command = {
  id: "cmd",
  name: "部署脚本",
  kind: "command" as const,
  value: "pnpm deploy",
  description: "发布",
  groupName: "运维",
  permissionBoundary: "",
  usageCount: 0,
};
function resourceHeading() {
  return within(screen.getByRole("main")).getByRole("heading", { level: 2 });
}

it("explains an imported catalog without resources, even while a keyword is typed", () => {
  useRoleHubStore.setState({ data: { ...catalog, resources: [] } });
  render(<ResourceCenter />);
  expect(screen.getByText("这份目录里没有资源")).toBeVisible();
  for (const value of ["   ", "资料"]) {
    fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
    expect(screen.getByText("这份目录里没有资源")).toBeVisible();
    expect(screen.queryByText("没有找到相关资源")).toBeNull();
    expect(screen.queryByRole("button", { name: "清空筛选" })).toBeNull();
  }
});

it("treats a whitespace-only keyword as no filter", () => {
  render(<ResourceCenter />);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "   " } });
  expect(screen.getByRole("article")).toBeVisible();
  expect(resourceHeading()).toHaveTextContent("全部资源 共 1 条");
  expect(screen.queryByRole("button", { name: "清空筛选" })).toBeNull();
});

it("shows a no-match state and clears keyword and kind in one step", () => {
  useRoleHubStore.setState({
    data: { ...catalog, resources: [...catalog.resources, command] },
  });
  render(<ResourceCenter />);
  const rail = screen.getByRole("navigation", { name: "资源类型" });
  fireEvent.click(within(rail).getByRole("button", { name: "链接 1" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "不存在" },
  });
  expect(screen.getByText("没有找到相关资源")).toBeVisible();
  expect(
    within(rail).getByRole("button", { name: "全部资源 0" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "清空筛选" }));
  expect(screen.getByRole("searchbox")).toHaveValue("");
  expect(
    within(rail).getByRole("button", { name: "全部资源 2" }),
  ).toHaveAttribute("aria-current", "true");
  expect(screen.getAllByRole("article")).toHaveLength(2);
});

it("offers matches from other kinds when the selected kind has none", () => {
  useRoleHubStore.setState({
    data: { ...catalog, resources: [...catalog.resources, command] },
  });
  render(<ResourceCenter />);
  const rail = screen.getByRole("navigation", { name: "资源类型" });
  fireEvent.click(within(rail).getByRole("button", { name: "快捷指令 1" }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: " 手册 " },
  });
  expect(within(rail).getByRole("button", { name: "链接 1" })).toBeVisible();
  expect(
    within(rail).getByRole("button", { name: "快捷指令 0" }),
  ).toBeVisible();
  expect(screen.getByText("「快捷指令」里没有，其他类型有 1 条")).toBeVisible();
  expect(
    screen.getByText("点下方按钮保留搜索词查看，或直接切换左侧类型。"),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "在全部资源中查看（1）" }),
  );
  expect(screen.getByRole("searchbox")).toHaveValue(" 手册 ");
  expect(resourceHeading()).toHaveTextContent("全部资源 1 / 目录共 2 条");
  expect(screen.getByRole("heading", { name: "资料" })).toBeVisible();
  // With results on screen, the header still offers a full reset.
  fireEvent.click(screen.getByRole("button", { name: "清空筛选" }));
  expect(screen.getByRole("searchbox")).toHaveValue("");
  expect(screen.getAllByRole("article")).toHaveLength(2);
});

it("clears the search box from its inline button and keeps focus there", () => {
  render(<ResourceCenter />);
  const input = screen.getByRole("searchbox");
  expect(screen.queryByRole("button", { name: "清空搜索" })).toBeNull();
  fireEvent.change(input, { target: { value: "资料" } });
  fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(screen.queryByRole("button", { name: "清空搜索" })).toBeNull();
});
