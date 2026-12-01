import {
  type ComponentPropsWithRef,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { isComposingKey } from "../../utils/platform";
import { useAnchoredPosition } from "../../hooks/useAnchoredPosition";

import { cx, type Layer } from "./cx";
import styles from "./primitives.module.css";

export function Input({ className, ...rest }: ComponentPropsWithRef<"input">) {
  return <input className={cx(styles.input, className)} {...rest} />;
}

export function EditorInput({
  className,
  ...rest
}: ComponentPropsWithRef<"textarea">) {
  return <textarea className={cx(styles.editorInput, className)} {...rest} />;
}

interface EditorPanelProps extends ComponentPropsWithRef<"div"> {
  layer?: Layer;
}

export function EditorPanel({
  layer = "neutral",
  className,
  ...rest
}: EditorPanelProps) {
  return (
    <div
      className={cx(styles.editorPanel, styles[layer], className)}
      {...rest}
    />
  );
}

export function EditorActions({
  className,
  ...rest
}: ComponentPropsWithRef<"div">) {
  return <div className={cx(styles.editorActions, className)} {...rest} />;
}

/** Why the panel is closing — the caller decides what that means for the draft
 *  (ADR-025 子决策 2 的规则表). */
export type DismissReason = "outside" | "escape";

export interface AnchoredEditorProps {
  /** Element the panel pins to; also where focus returns on close. */
  anchor: HTMLElement | null;
  layer?: Layer;
  /** Localised aria-label for the panel (e.g. "编辑话术"). */
  ariaLabel: string;
  className?: string;
  /**
   * Reports the intent; the caller applies 子决策 2 的规则表 and unmounts the
   * panel if it decides to close. Return `false` to say the dismissal was
   * REFUSED (a draft that fails validation) — see the pointerdown handler for
   * what that buys.
   */
  onDismiss: (reason: DismissReason) => boolean | void;
  /**
   * The field to focus once the panel is placed. Children must NOT focus
   * themselves on mount (no `autoFocus`, no mount-time `focus()`): the panel is
   * `visibility: hidden` until its first measurement lands, and focus() on a
   * hidden element is a silent no-op in WebKit — that was G4 缺陷 D1, every
   * editor in v0.2.0 opening with nothing focused.
   *
   * One shot: it fires in the commit that carries the first position and
   * never again, so the target must be mounted unconditionally with the panel
   * (both consumers render their name field that way). A target that appears
   * later — behind a condition or Suspense — would open unfocused.
   *
   * Required, not optional: a panel that nobody focuses is D1 all over again,
   * plus a panel deaf to Escape until clicked (the Escape handler only listens
   * while focus is inside). There is no legitimate "no first focus" case — a
   * panel without a field points this at itself with `tabIndex={-1}`.
   */
  initialFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
}

// Editing surface that leaves the host's document flow (ADR-025 子决策 1).
//
// The panel renders into the TOP LAYER via the native `popover` attribute
// rather than a React portal. That distinction is the whole point: a portal
// would move the DOM node out of the protocol band, and the band's ~20 token
// remaps (--fg-1 / --surface-1 / --accent …) are plain CSS inheritance
// (ADR-020) — the panel would render dark text on dark ground. The top layer
// changes only paint and stacking, so the ancestor chain, and therefore every
// inherited custom property, survives intact.
//
// Three long-standing traps fall out for free: ancestor `overflow: hidden` no
// longer clips (the trigger bug — the host row is 44px tall with a hidden
// overflow, which made 保存/取消 unreachable), z-index competition is moot, and
// the hover-lift `transform` on Macro / Scene cards can no longer capture the
// panel as a containing block.
//
// Dismissal is ours, not the platform's: native light-dismiss only hides, and
// 子决策 2 requires "click outside = save and close". So the popover is
// `manual` and this component reports intent; the caller applies the rules.
//
// MOUNTED MEANS OPEN — there is deliberately no `open` prop. The teardown
// below is what returns focus to the trigger, so a version that rendered
// `null` for `open={false}` while staying mounted would swallow that focus
// return, silently, for any caller that reached for the prop instead of
// unmounting. One way to close is the only safe number.
//
// Opening is three steps in a fixed order — place, show, focus — and this
// component owns all three because it is the one that hides the panel:
//   1. the ref callback promotes the node to the top layer so it can be
//      measured (a `display: none` node measures 0×0 and would never flip);
//   2. useAnchoredPosition measures and places it in a layout effect, and the
//      inline `visibility` flips to visible in the commit that carries the
//      first position;
//   3. the layout effect below, keyed on that first position, moves focus into
//      `initialFocus`.
// A child that focused itself on mount would run between 1 and 2, against a
// hidden element, and do nothing (G4 缺陷 D1).
export function AnchoredEditor({
  anchor,
  layer = "neutral",
  ariaLabel,
  className,
  onDismiss,
  initialFocus,
  children,
}: AnchoredEditorProps) {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const position = useAnchoredPosition(anchor, panel);

  // Keep the dismiss callback out of the listener effects' dependency lists:
  // it is re-created every render by callers that close over draft state, and
  // re-subscribing a pointerdown listener mid-interaction drops the event.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  // Anchor is read through a ref by the unmount cleanup, which must see the
  // latest one without re-running (a re-run would steal focus mid-edit).
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;

  // Whether focus was inside the panel, sampled while it still is.
  const heldFocusRef = useRef(false);

  // Read through a ref so the first-focus effect below keys on placement
  // alone; a caller re-creating the ref object per render must not re-focus.
  const initialFocusRef = useRef(initialFocus);
  initialFocusRef.current = initialFocus;

  // Step 1 (see the opening-order note above). Promoted into the TOP LAYER
  // here rather than in an effect, on purpose: ref callbacks run during
  // commit, before the layout effect that measures the panel, and until the
  // popover is shown the UA sheet keeps it `display: none` — a node that
  // measures 0×0 could never be placed.
  const attachPanel = useCallback((el: HTMLDivElement | null) => {
    setPanel(el);
    if (!el) return;
    // Not every environment has the API (older webviews); mounting plainly is
    // better than throwing, even though the panel would then be flow-bound.
    if (typeof el.showPopover === "function") el.showPopover();
  }, []);

  // Armed when a dismissal is refused, to neutralise the click that the same
  // press is about to deliver. Without it "不关闭" only means "not closed by
  // THIS route": the press that was refused still lands as a click on whatever
  // is underneath, and every host keeps its editing target in a single slot
  // (AlignmentPhrases' `editingId`), so hitting another row's edit button
  // reassigns that slot and unmounts the very panel that just refused to
  // close — draft and all. Refusing has to make the press do nothing at all.
  const swallowClickRef = useRef(false);

  useEffect(() => {
    if (!panel) return;

    // pointerdown, not click: a click fires after the mousedown already moved
    // focus, so a "save on outside" that waited for click would race the blur.
    const onPointerDown = (e: PointerEvent) => {
      // Every press starts a fresh verdict; a stale arm must never outlive the
      // press that set it.
      swallowClickRef.current = false;
      const target = e.target as Node | null;
      if (!target) return;
      if (panel.contains(target)) return;
      // The anchor is the container's own footprint, not "outside", and the
      // container owns a re-press on it outright: no close, no save, no host
      // click, and focus stays in the editor.
      //
      // It is emphatically NOT a toggle, which is what this branch used to
      // claim. Not one of the four hosts implements one: the Macro header
      // 新增 button re-sets the same editing target (same React key → the very
      // same panel stays mounted), the draft inbox 编辑 button re-opens, and on
      // the chip / phrase-card hosts the anchor's own click is COPY — which
      // would put the phrase on the clipboard, and in 调用态 hide the window,
      // out from under an open editor. So the click has to be swallowed.
      if (anchor?.contains(target)) {
        // Both mechanisms are the refused-dismissal branch's, for the same
        // reason. preventDefault cancels the compatibility mousedown, whose
        // default action would move focus onto the anchor (every one of them
        // carries `tabIndex={-1}`, so it takes focus happily) — typing would
        // then go nowhere and Escape would reach the window instead of the
        // panel, which is G4 缺陷 O7. The swallow keeps the host's click
        // handler from running at all.
        e.preventDefault();
        swallowClickRef.current = true;
        // Focus is only reclaimed if it had already fallen out of the panel;
        // pressing the anchor mid-edit must leave the caret in the field the
        // user was typing into, not yank it back to the first one.
        if (!heldFocusRef.current || !panel.contains(document.activeElement)) {
          initialFocusRef.current?.current?.focus();
          heldFocusRef.current = panel.contains(document.activeElement);
        }
        return;
      }
      if (dismissRef.current("outside") !== false) return;
      swallowClickRef.current = true;
      // Also suppress the compatibility mousedown, whose default action would
      // move focus onto whatever was pressed — the caller has just focused the
      // offending field to explain itself, and losing focus a beat later would
      // undo that. `click` still fires regardless, hence the swallow above.
      e.preventDefault();
    };

    // Capture on document, so this runs before React's root listener and the
    // click never reaches any component handler.
    const onClick = (e: MouseEvent) => {
      if (!swallowClickRef.current) return;
      swallowClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    };

    // Escape is handled here as well as in the form fields: the panel can hold
    // focus on a non-input (a button, or the panel itself), where the fields'
    // own handlers never see the key.
    const onKeyDown = (e: KeyboardEvent) => {
      // Keyboard activation can synthesise a click with no pointerdown ahead of
      // it, so disarm here too rather than let an arm survive into it.
      swallowClickRef.current = false;
      if (e.key !== "Escape") return;
      // "The panel currently holds focus" is too strict on its own: when a
      // focused descendant UNMOUNTS — collapsing an inline delete confirmation
      // by pressing its own cancel button — focus falls to <body>, no focusin
      // fires, and the panel would go permanently deaf to Escape until the user
      // clicked back into it. Nothing is focused in that state, so no other
      // component has a competing claim on the key; the panel that held focus
      // last still owns it.
      const active = document.activeElement;
      const focusFellAway =
        heldFocusRef.current && (active === null || active === document.body);
      if (!panel.contains(active) && !focusFellAway) return;
      // Escape dismisses the IME candidate list first. Leave the native
      // default intact and keep the key away from both form and app shortcuts.
      if (isComposingKey(e)) {
        e.stopPropagation();
        return;
      }
      // Native popover close-on-Esc would skip our discard semantics.
      e.preventDefault();
      e.stopPropagation();
      dismissRef.current("escape");
    };

    // Whether focus lives in the panel has to be tracked as it happens: by the
    // time the teardown below runs, React has already detached the panel, so
    // asking "does it contain activeElement" would always answer no (the answer
    // is `body`). Seeded from the current state so a re-subscription (anchor
    // change) does not forget focus that is already inside.
    heldFocusRef.current = panel.contains(document.activeElement);
    const onFocusIn = () => {
      heldFocusRef.current = panel.contains(document.activeElement);
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  }, [panel, anchor]);

  // Step 3: first focus, in the commit that made the panel visible. A layout
  // effect so it lands before paint, like the placement it follows. Keyed on
  // "has a position" rather than the position itself: repositioning on scroll
  // or resize must not yank focus back to the first field mid-edit.
  const placed = position !== null;
  useLayoutEffect(() => {
    if (!placed) return;
    const target = initialFocusRef.current?.current;
    if (!target) return;
    target.focus();
    // The focusin listener above also records this, but it is subscribed in a
    // passive effect and this is a layout effect — settle the fact directly
    // rather than lean on their relative order. Measured against the PANEL,
    // which is what the teardown and Escape paths ask about: a target outside
    // the panel must not count as the panel holding focus.
    heldFocusRef.current = panel?.contains(document.activeElement) ?? false;
  }, [placed, panel]);

  // Focus returns to the trigger when the panel goes away, so a keyboard user
  // lands back on the chip they opened rather than at the top of the region.
  // Empty deps: this must fire exactly once, on teardown. Anything in the list
  // would make it re-run mid-edit and yank focus out of the field being typed
  // into.
  useEffect(
    () => () => {
      // A dismissal caused by clicking some other control must leave that
      // control focused, so this only reclaims focus the panel actually held.
      // Safe against the click case even so: pointerdown (and this teardown)
      // run before mousedown's default focus, which then wins.
      if (heldFocusRef.current) anchorRef.current?.focus();
    },
    [],
  );

  return (
    <div
      ref={attachPanel}
      popover="manual"
      role="group"
      aria-label={ariaLabel}
      className={cx(styles.anchoredEditor, styles[layer], className)}
      // Set once the first measurement lands: the entrance plays then, from
      // the anchor's side, never at the unpositioned origin.
      data-side={position ? (position.flipped ? "above" : "below") : undefined}
      style={{
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        // Frame-relative, so it cannot live in CSS: the dashboard is an inset
        // floating frame, not the viewport. Paired with an internal scroll so a
        // panel too tall for the frame keeps its footer reachable.
        maxHeight: position?.maxHeight,
        overflowY: "auto",
        // Until the first measurement lands the panel has no honest place to
        // be; hiding it for that one layout pass avoids a flash at (0,0).
        visibility: position ? "visible" : "hidden",
      }}
    >
      {children}
    </div>
  );
}
