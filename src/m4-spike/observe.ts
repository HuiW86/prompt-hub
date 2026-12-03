import { emit } from "@tauri-apps/api/event";
import { isTauri } from "@tauri-apps/api/core";

// Native test observations omit queries, clipboard contents and catalog identifiers.
export function observe(kind: string, detail?: number | number[]) {
  if (!isTauri()) return;
  void emit("m4-observation", { kind, detail });
}
