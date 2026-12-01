// Tauri builds target macOS first but the same binary can run on Windows /
// Linux, where the primary keyboard modifier is Ctrl, not ⌘. Functions are
// re-evaluated on every call so tests can override navigator.platform per
// describe block (utils/platform is otherwise stateless).

export function isMacLike(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPod|iPhone|iPad/.test(navigator.platform)
  );
}

// True iff the event's primary modifier matches the platform convention AND
// no secondary modifier is also held. Use in keyboard handlers that implement
// ⌘N / Ctrl+N style shortcuts.
export function isPrimaryModifier(e: KeyboardEvent): boolean {
  if (isMacLike()) {
    return e.metaKey && !e.ctrlKey;
  }
  return e.ctrlKey && !e.metaKey;
}

// Display label for the primary modifier — used in kbd hints next to keycaps.
export function primaryModifierLabel(): string {
  return isMacLike() ? "⌘" : "Ctrl+";
}

// Key name for the primary modifier in the aria-keyshortcuts syntax.
export function primaryModifierKey(): "Meta" | "Control" {
  return isMacLike() ? "Meta" : "Control";
}

// WebKit can report keyCode 229 on the last event of an IME composition,
// after isComposing has already flipped to false.
export function isComposingKey(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229;
}

// These surfaces are mounted only while open. A document-level shortcut
// must yield even if WebKit has temporarily left focus on the body.
export function hasOpenDialog(): boolean {
  return (
    document.querySelector(
      '[aria-modal="true"], [popover], [role="alertdialog"]',
    ) !== null
  );
}
