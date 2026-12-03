import { invoke } from "@tauri-apps/api/core";
import { parseCatalog } from "./catalog";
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
export const hideHud = () => invoke<void>("hide_window");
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
