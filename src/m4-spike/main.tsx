import { createRoot } from "react-dom/client";
import { Hud, Library } from "./Surfaces";

import { isTauri } from "@tauri-apps/api/core";
import { applySystemAccent } from "./ipc";

if (isTauri()) {
  void applySystemAccent();
  window.addEventListener("focus", () => void applySystemAccent());
}
createRoot(document.getElementById("root")!).render(
  new URLSearchParams(location.search).has("library") ? <Library /> : <Hud />,
);
