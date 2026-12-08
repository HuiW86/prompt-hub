/** Mirrors `DEFAULT_GLOBAL_HOTKEY` in repo-core/src/settings.rs. */
export const defaultHotkey = "Alt+Space";

const modifierKeys = new Set(["Meta", "Control", "Alt", "Shift", "OS"]);

type KeyChord = Pick<
  KeyboardEvent,
  "code" | "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

/**
 * Turns a pressed chord into the accelerator the global-shortcut plugin
 * parses, e.g. ⌥Space → "Alt+Space". Returns null while only modifiers are
 * down, or when no modifier is held: a bare key would swallow ordinary typing
 * in every other app.
 */
export function acceleratorFrom(event: KeyChord): string | null {
  if (modifierKeys.has(event.key) || !event.code) return null;
  const mods = [
    event.metaKey && "Command",
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
  ].filter(Boolean);
  if (!mods.length) return null;
  // Physical key names, so ⌥ composing a symbol on macOS does not change the
  // recorded key: KeyP → P, Digit1 → 1, Space and F5 stay as they are.
  const key = event.code.replace(/^(Key|Digit)/, "");
  return [...mods, key].join("+");
}

const symbols: Record<string, string> = {
  COMMAND: "⌘",
  CMD: "⌘",
  SUPER: "⌘",
  META: "⌘",
  CMDORCTRL: "⌘",
  COMMANDORCONTROL: "⌘",
  CONTROL: "⌃",
  CTRL: "⌃",
  ALT: "⌥",
  OPTION: "⌥",
  SHIFT: "⇧",
};
const keyNames: Record<string, string> = {
  SPACE: "Space",
  ENTER: "↩",
  ARROWUP: "↑",
  ARROWDOWN: "↓",
  ARROWLEFT: "←",
  ARROWRIGHT: "→",
  BACKQUOTE: "`",
  COMMA: ",",
  PERIOD: ".",
  SLASH: "/",
  SEMICOLON: ";",
  QUOTE: "'",
  MINUS: "-",
  EQUAL: "=",
};

/** "Alt+Space" → ["⌥", "Space"], in the order macOS menus show them. */
export function hotkeyKeys(accelerator: string): string[] {
  const parts = accelerator.split("+").filter(Boolean);
  const order = ["⌃", "⌥", "⇧", "⌘"];
  const mods = parts
    .map((part) => symbols[part.toUpperCase()])
    .filter(Boolean)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const key = parts.find((part) => !symbols[part.toUpperCase()]) ?? "";
  const name = keyNames[key.toUpperCase()] ?? key.toUpperCase();
  return [...mods, name].filter(Boolean);
}
