import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { isComposingKey } from "../../utils/platform";
import { Button } from "./Button";
import { cx, type Layer } from "./cx";
import {
  AnchoredEditor,
  type DismissReason,
  EditorActions,
  EditorInput,
  EditorPanel,
  Input,
} from "./Editor";
import styles from "./primitives.module.css";

export interface PhraseFormValues {
  name: string;
  content: string;
}

/** Live draft state handed to a function-form `extraFields` slot. */
export interface PhraseFormExtraState {
  /**
   * The body differs from what is persisted. Computed with the SAME predicate
   * as the form's own dirty verdict (trimmed, against the persisted baseline)
   * so a slot can never disagree with the rule that decides whether an outside
   * click saves — see AlignmentPhraseEditor's 「这次为什么改」 input, which is
   * only writable once the body really moved (ADR-029 子决策 5).
   */
  contentDirty: boolean;
}

interface PhraseFormEditorBaseProps {
  layer: Layer;
  /**
   * Which write this form performs. It also fixes the DIRTY BASELINE, which is
   * why it cannot be inferred from `initialName` being present: a create form's
   * baseline is empty no matter what seeds the fields, because nothing is in
   * the DB yet. An undo-restored draft (ADR-025 子决策 2) arrives prefilled,
   * and measuring it against its own seed reported "unchanged".
   */
  mode: "create" | "edit";
  /** Seed values for the fields — an existing row, or a restored draft. */
  initialName?: string;
  initialContent?: string;
  /**
   * Body-field placeholder. Defaults to the phrase wording; Macro and draft
   * bodies are not 话术, and inheriting that label was a copy regression the
   * shared form introduced when those two surfaces folded into it (P1-b).
   */
  contentPlaceholder?: string;
  /** Localised aria-label for the panel (e.g. "编辑话术"). */
  ariaLabel: string;
  /** Extra fields rendered between the content textarea and the footer
   *  (e.g. ScenePanel's sub-stage select). The function form is called with the
   *  live draft state for slots that must react to it; plain nodes stay valid,
   *  so no existing call site changes. */
  extraFields?: ReactNode | ((state: PhraseFormExtraState) => ReactNode);
  /**
   * Whether a field OUTSIDE name/content has changed — the caller owns that
   * state, so only it can tell. It is OR-ed into the dirty verdict, which is
   * what makes an outside click SAVE a draft whose only change lives in
   * `extraFields` instead of taking the "nothing changed, close without an IPC"
   * branch and dropping it (ADR-025 子决策 2 的规则表). A partially filled
   * creation can also offer undo for a changed selection alone.
   */
  extraDirty?: boolean;
  /** Save button copy — create forms read "新增", edit forms read "保存". */
  submitLabel: string;
  className?: string;
  /**
   * Persists the draft. A REJECTION MUST BE SURFACED BY THE CALLER (an error
   * toast) and then re-thrown: this form only re-enables its save button and
   * stays open, and an outside-click save happens after the user has already
   * looked away, so a swallowed rejection is indistinguishable from success.
   */
  onSubmit: (values: PhraseFormValues) => Promise<void> | void;
  onClose: () => void;
  /**
   * The draft was abandoned with unsaved changes — `Esc` or 取消 (ADR-025
   * 子决策 2). The caller owns the undo affordance because only it knows
   * whether the draft was a creation (nothing in the DB to fall back on) or an
   * edit (original row still intact).
   */
  onDiscard?: (draft: PhraseFormValues) => void;
}

/**
 * `presentation` picks the container, and it is REQUIRED on purpose. It used to
 * be inferred from whether `anchor` appeared in the props object at all, which
 * made a single `{...props}` spread enough to conjure an invisible anchored
 * editor with a null anchor — a mode switch you could not see at the call site.
 *
 * - `anchored` — the top-layer floating panel (子决策 1); `anchor` is the
 *   trigger to pin against, `null` while its ref is still settling.
 * - `inline` — the in-flow `EditorPanel`. No production caller uses it since
 *   P1-b moved the last surface into the anchored layer (2026-08-20); it is
 *   kept as the flow-bound fallback and owns its own first focus (see below).
 */
export type PhraseFormEditorProps = PhraseFormEditorBaseProps &
  (
    | { presentation: "anchored"; anchor: HTMLElement | null }
    | { presentation: "inline"; anchor?: never }
  );

// Shared name + content editor for the four-grid phrase editors (AlignmentPhrases
// protocol phrases + ScenePanel task phrases). Owns the draft state, the
// IME-guarded Enter-to-save, and the trim/validation gate so callers only wire
// persistence. First focus is owned by the container in anchored mode
// (AnchoredEditorProps.initialFocus) and by this form only when inline. Enter in the name field commits; Cmd/Ctrl+Enter in the content
// textarea commits; Escape closes. The optional extraFields slot lets a caller
// inject additional controls (e.g. a sub-stage picker) without forking the form.
export function PhraseFormEditor(props: PhraseFormEditorProps) {
  const {
    layer,
    mode,
    initialName,
    initialContent,
    contentPlaceholder = "话术内容",
    ariaLabel,
    extraFields,
    extraDirty = false,
    submitLabel,
    className,
    onSubmit,
    onClose,
    onDiscard,
  } = props;
  const [name, setName] = useState(initialName ?? "");
  const [content, setContent] = useState(initialContent ?? "");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // Set when a dismissal was refused for failing validation, so the offending
  // field can say why instead of the panel just stubbornly staying open.
  const [showInvalid, setShowInvalid] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);

  // Inline mode focuses on mount; anchored mode hands the ref to the container
  // instead, which focuses it once the panel is placed and visible. Focusing
  // here in anchored mode would run against a hidden panel and do nothing
  // (G4 缺陷 D1) — see AnchoredEditorProps.initialFocus. `presentation` is
  // fixed at the call site for the life of the form, so the dependency below
  // only satisfies exhaustive-deps; in practice this fires once.
  const inline = props.presentation === "inline";
  useEffect(() => {
    if (inline) nameRef.current?.focus();
  }, [inline]);

  const canSave = name.trim().length > 0 && content.trim().length > 0;
  // Dirty is measured against WHAT IS PERSISTED, never against "was this field
  // focused" (ADR-025 子决策 2) — tabbing through a form must not make it dirty.
  // Compared trimmed so a stray space is not mistaken for an edit.
  //
  // A create form's persisted baseline is empty even when the fields are
  // seeded: see `mode`. Comparing against the seed instead made an
  // undo-restored draft read as not-dirty, so the outside-click rule table took
  // its "nothing changed, close without an IPC round trip" branch and threw the
  // restored text away — no save, no toast, right after the undo affordance had
  // promised the user it was back.
  const baseName = mode === "edit" ? (initialName ?? "") : "";
  const baseContent = mode === "edit" ? (initialContent ?? "") : "";
  const contentDirty = content.trim() !== baseContent.trim();
  const dirty = name.trim() !== baseName.trim() || contentDirty || extraDirty;

  const handleSave = async () => {
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSubmit({ name: name.trim(), content: content.trim() });
      // The caller closes on success; on failure it stays open, so re-enable.
      // Nothing is reported here on purpose — the message belongs to whoever
      // knows what the write was. See `onSubmit`: the caller must toast before
      // re-throwing, or a failed save looks exactly like a successful one.
    } catch {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Giving up on the draft. Escape and the 取消 button are the same decision,
  // so they run the same rule (ADR-025 子决策 2 的规则表 last row): 取消 used to
  // be wired straight to `onClose`, which meant one dirty draft got an undo
  // toast when abandoned by keyboard and nothing whatsoever by mouse.
  const handleAbandon = () => {
    if (savingRef.current) return;
    if (dirty) onDiscard?.({ name, content });
    onClose();
  };

  // ADR-025 子决策 2 rules table. Only reachable in anchored mode: an in-flow
  // editor has no "outside", and its Escape is handled by the field handlers.
  // Returns false when the dismissal is REFUSED, which is how the container
  // knows to swallow the rest of that press.
  const handleDismiss = (reason: DismissReason): boolean => {
    if (savingRef.current) return false;
    if (reason === "escape") {
      handleAbandon();
      return true;
    }
    // Clicking away is not a decision to throw work out — an empty name or
    // body means we cannot save it either, so hold the panel open and point at
    // the gap rather than silently dropping half a phrase.
    if (!canSave) {
      setShowInvalid(true);
      (name.trim().length === 0 ? nameRef : contentRef).current?.focus();
      return false;
    }
    // Nothing changed — close without spending an IPC round trip.
    if (!dirty) {
      onClose();
      return true;
    }
    // A press that replaces this editor can only proceed once its write has
    // succeeded. If the panel is still here on click, AnchoredEditor swallows
    // the click, preserving the draft even if the pending write later rejects.
    void handleSave();
    return false;
  };

  // Both fields commit on Cmd/Ctrl+Enter for one consistent submit key (A1-08).
  // The name field's bare Enter advances focus to the content textarea instead
  // of submitting — a single-line name almost always has a body still to fill,
  // so a lone Enter that saved half a phrase was a foot-gun. IME guard shared by
  // both: committing a pinyin/kana candidate fires an Enter whose isComposing is
  // still true, and swallowing it would eat the composition instead.
  const onNameKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && !isComposingKey(e.nativeEvent)) handleAbandon();
    if (e.key === "Enter") {
      if (isComposingKey(e.nativeEvent)) return;
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) void handleSave();
      else contentRef.current?.focus();
    }
  };

  const onContentKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape" && !isComposingKey(e.nativeEvent)) handleAbandon();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      if (isComposingKey(e.nativeEvent)) return;
      e.preventDefault();
      void handleSave();
    }
  };

  const nameMissing = showInvalid && name.trim().length === 0;
  const contentMissing = showInvalid && content.trim().length === 0;

  const fields = (
    <fieldset className={styles.editorFields} disabled={saving}>
      <Input
        ref={nameRef}
        placeholder="名称"
        value={name}
        aria-invalid={nameMissing || undefined}
        className={cx(nameMissing && styles.fieldInvalid)}
        onChange={(e) => {
          setName(e.target.value);
          setShowInvalid(false);
        }}
        onKeyDown={onNameKeyDown}
      />
      <EditorInput
        ref={contentRef}
        placeholder={contentPlaceholder}
        value={content}
        rows={3}
        aria-invalid={contentMissing || undefined}
        className={cx(contentMissing && styles.fieldInvalid)}
        onChange={(e) => {
          setContent(e.target.value);
          setShowInvalid(false);
        }}
        onKeyDown={onContentKeyDown}
      />
      {typeof extraFields === "function"
        ? extraFields({ contentDirty })
        : extraFields}
      {showInvalid && (
        <p role="status" className={styles.fieldHint}>
          名称与内容都不能为空，补齐后才能保存
        </p>
      )}
      {saving && (
        <p role="status" className={styles.fieldHint}>
          保存中…
        </p>
      )}
      <EditorActions>
        <Button intent="subtle" onClick={handleAbandon}>
          取消
        </Button>
        <Button
          layer={layer}
          intent="primary"
          onClick={() => void handleSave()}
          disabled={!canSave || saving}
        >
          {submitLabel}
        </Button>
      </EditorActions>
    </fieldset>
  );

  if (props.presentation === "anchored") {
    return (
      <AnchoredEditor
        anchor={props.anchor}
        layer={layer}
        ariaLabel={ariaLabel}
        className={className}
        onDismiss={handleDismiss}
        initialFocus={nameRef}
      >
        {fields}
      </AnchoredEditor>
    );
  }

  return (
    <EditorPanel
      layer={layer}
      role="group"
      aria-label={ariaLabel}
      className={className}
    >
      {fields}
    </EditorPanel>
  );
}
