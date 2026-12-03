import { invoke } from "@tauri-apps/api/core";
export type Entry = { id: string; title: string; body: string };
export const catalog = () => invoke<Entry[] | null>("catalog");
export const hide = () => invoke<void>("hide_window");
export const showLibrary = () => invoke<void>("show_library");
export async function applySystemAccent() {
  const rgb = await invoke<number[] | null>("system_accent");
  if (rgb)
    document.documentElement.style.setProperty(
      "--m4-focus",
      `rgb(${rgb.join(" ")})`,
    );
}
