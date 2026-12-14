import { invoke } from "@tauri-apps/api/core";
import { parseCatalog, type Kind } from "./catalog";
import type { SkillInventory } from "./skill-policy";

type UsageInput =
  | { type: "copy"; targetKind: Kind; targetId: string }
  | { type: "search_miss"; query: string };

export type UsageReport = {
  migrated: number;
  malformed: number;
  withoutTarget: number;
  searchMisses: number;
  groups: {
    legacy: boolean;
    targetKind: string;
    targetId: string;
    count: number;
    lastUsedAt: string;
  }[];
};

export const readUsage = () => invoke<UsageReport>("org_usage_report");
export const recordUsage = (input: UsageInput) =>
  invoke<void>("org_record_usage", { input });

export async function readCatalog(knownRevision: string | null) {
  const response = await invoke<{
    revision: string | null;
    rows: unknown;
  } | null>("org_catalog", { knownRevision });
  return (
    response && {
      revision: response.revision,
      entries: parseCatalog(response.rows),
    }
  );
}
/**
 * Installed skill names and versions under the configured roots (M-02 I-04).
 * Anything not shaped like an inventory is an error, so it can never read as
 * evidence.
 */
export async function readSkillInventory() {
  const inventory = await invoke<SkillInventory | null>("org_skill_inventory");
  if (
    !inventory ||
    typeof inventory.configured !== "boolean" ||
    typeof inventory.rootsReadable !== "boolean" ||
    !Array.isArray(inventory.installs) ||
    !Array.isArray(inventory.unreadable) ||
    typeof inventory.checkedAtMs !== "number"
  )
    throw Error("skill inventory unavailable");
  return inventory;
}
/** Hides the calling window and hands focus back to the previous app. */
export const hideWindow = () => invoke<void>("hide_window");
export const readHotkey = () =>
  invoke<{ accelerator: string; registered: boolean }>("get_global_hotkey");
export const saveHotkey = (accelerator: string) =>
  invoke<void>("set_global_hotkey", { accelerator });
// Mirrors `is_notion_url` in src-tauri/src/org.rs: the trailing slash pins the
// host, and whitespace, control characters and backslashes are refused. The
// Rust command re-checks, so this only decides whether to offer the action.
const notionOrigins = ["https://www.notion.so/", "https://app.notion.com/"];
export const isNotionUrl = (url: string) =>
  notionOrigins.some(
    (origin) => url.length > origin.length && url.startsWith(origin),
  ) && !/[\p{White_Space}\p{Cc}\\]/u.test(url);
export const openInNotion = (url: string) =>
  invoke<void>("open_notion_url", { url });
export const openLibrary = (id: string | null = null) =>
  invoke<void>("open_org_library", { id });
export async function applyAccent() {
  const rgb = await invoke<number[] | null>("system_accent");
  if (rgb)
    document.documentElement.style.setProperty(
      "--org-accent",
      `rgb(${rgb.join(" ")})`,
    );
}
