import { getCurrentWindow } from "@tauri-apps/api/window";
import { createRoot } from "react-dom/client";
import { Hud } from "./Hud";
import { Library } from "./Library";
import { applyAccent } from "./ipc";
import "../styles/tokens.css";
import "./layout.css";
void applyAccent().catch(() => {});
window.addEventListener("focus", () => void applyAccent().catch(() => {}));
createRoot(document.getElementById("root")!).render(
  getCurrentWindow().label === "library" ? <Library /> : <Hud />,
);
