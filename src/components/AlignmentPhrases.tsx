import {
  Fragment,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Pencil,
  Plus,
  Star,
  Trash2,
} from "lucide-react";

import { useAnchorRegistry } from "../hooks/useAnchorRegistry";
import { useCopy } from "../hooks/useCopy";
import { useRegionNav } from "../hooks/useRegionNav";
import { useUndoableDelete } from "../hooks/useUndoableDelete";
import { useAppStore, type AlignmentCreateDraft } from "../stores/appStore";
import { usePromptStore } from "../stores/promptStore";
import { useToastStore } from "../stores/toastStore";
import {
  buildAlignmentCopyText,
  formatAlignmentCoordinates,
} from "../utils/alignmentCopyText";
import { toUserMessage } from "../utils/errorMessage";
import type { AlignmentPhrase } from "../ipc/types";
import { alignmentUsageSource } from "../ipc/usageSource";

import {
  AlignmentPhraseEditor,
  type AlignmentPhraseSubmit,
} from "./alignment/AlignmentPhraseEditor";
import { ActionCluster, IconButton } from "./primitives";
import primitiveStyles from "./primitives/primitives.module.css";
import styles from "./AlignmentPhrases.module.css";

// Anchor key for the create form. Phrase ids are uuids, so a reserved literal
// cannot collide with one.
const GHOST_ADD_ANCHOR = "__ghost_add__";

export function AlignmentPhrases() {
  const activePhaseId = useAppStore((s) => s.activePhaseId);
  const phrasesByPhase = usePromptStore((s) => s.alignmentPhrasesByPhase);
  // Coordinate names, for the chip's short label and for the copy prefix. The
  // by-id map is held in the store rather than derived here so reading it never
  // hands Zustand a freshly built object.
  const axisValuesById = usePromptStore((s) => s.alignmentAxisValuesById);
  const reorderAlignmentPhrases = usePromptStore(
    (s) => s.reorderAlignmentPhrases,
  );
  const deleteAlignmentPhrase = usePromptStore((s) => s.deleteAlignmentPhrase);
  const setDefaultAlignmentPhrase = usePromptStore(
    (s) => s.setDefaultAlignmentPhrase,
  );
  const createAlignmentPhrase = usePromptStore((s) => s.createAlignmentPhrase);
  const updateAlignmentPhrase = usePromptStore((s) => s.updateAlignmentPhrase);
  const copy = useCopy();
  const flashId = useToastStore((s) => s.flashTargetId);
  const showToast = useToastStore((s) => s.show);
  const showError = useToastStore((s) => s.showError);
  const showWithAction = useToastStore((s) => s.showWithAction);
  const armUndo = useUndoableDelete();
  const onRegionKeyDown = useRegionNav();

  const phrases =
    activePhaseId != null ? (phrasesByPhase[activePhaseId] ?? []) : [];

  // In-place editing state (mirrors ScenePanel's view-mode clusters — ADR-021):
  // no global editMode. editingId swaps a chip for the inline editor; adding
  // opens the create editor; the store stays the single source of truth so a
  // phase switch resets these via the id/flag going stale, not a reset effect.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // A discarded creation draft, restored by the undo toast (ADR-025 子决策 2).
  // Edits need no equivalent — the original row is still in the DB.
  const [restoredDraft, setRestoredDraft] =
    useState<AlignmentCreateDraft | null>(null);

  const recovery = useAppStore((s) => s.draftRecovery);
  useEffect(() => {
    if (recovery?.kind !== "alignment") return;
    setRestoredDraft(recovery.draft);
    setAdding(true);
    useAppStore.setState({ draftRecovery: null });
  }, [recovery]);

  // ADR-025 子决策 1: the editor now floats above its trigger instead of
  // replacing it, so the chip has to stay mounted and hand over its element.
  // Anchors are keyed by phrase id; the ghost-add button anchors the create form.
  const anchors = useAnchorRegistry();

  // A phase switch strands any open editor over a list the user can no longer
  // see; a stale editingId simply matches nothing, but adding must be cleared
  // explicitly. Derive the reset from activePhaseId via a render guard rather
  // than an effect: if the editing target vanished, drop the state.
  const editingExists =
    editingId != null && phrases.some((p) => p.id === editingId);
  if (editingId != null && !editingExists) setEditingId(null);

  // ADR-028 子决策 3: one click deletes, the toast carries the way back. The
  // 「永久删除？」confirm is gone along with the confirmingId it needed.
  const handleDelete = async (p: AlignmentPhrase) => {
    try {
      await deleteAlignmentPhrase(p.id);
      armUndo({ kind: "alignment_phrase", id: p.id, name: p.name });
    } catch (err) {
      // Backend rejects deleting a phase's default phrase — surface the reason.
      // That rejection is NOT undoable (nothing was deleted), so it stays an
      // error toast with no 撤销.
      showError(toUserMessage(err, "删除失败"));
    }
  };

  // P3-6: swap the phase's protocol default (create is always non-default and
  // delete refuses the default, so this is the only way it can ever change).
  const handleSetDefault = async (id: string) => {
    if (activePhaseId == null) return;
    try {
      await setDefaultAlignmentPhrase(activePhaseId, id);
      showToast("已设为默认");
    } catch (err) {
      showError(toUserMessage(err, "设为默认失败"));
    }
  };

  // ←→ swaps a phrase with its neighbour in the row, persisting the new order
  // through reorder_alignment_phrases. Buttons over drag: the chip's whole body
  // is the copy hot-zone (spec 复制即完成), so a drag handle would fight it
  // (ADR-021 子决策 1 — 拖拽 → 按钮移动).
  const handleMove = async (id: string, dir: -1 | 1) => {
    if (activePhaseId == null) return;
    const idx = phrases.findIndex((p) => p.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= phrases.length) return;
    const ids = phrases.map((p) => p.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    try {
      await reorderAlignmentPhrases(activePhaseId, ids);
    } catch (err) {
      showError(toUserMessage(err, "排序保存失败"));
    }
  };

  // Both write paths report their own failures. Every other action in this file
  // already does (delete / move / set-default), and a save has one reason more:
  // since ADR-025 子决策 2 an outside click also saves, so the write lands after
  // the user's attention has moved on. Unreported, a failed save is pixel-for-
  // pixel a successful one. Re-throw after the toast so the shared editor
  // re-enables its save button and holds the draft (see its `onSubmit` doc).
  const handleCreate = async ({
    name,
    content,
    coordinates,
  }: AlignmentPhraseSubmit) => {
    if (activePhaseId == null) return;
    try {
      await createAlignmentPhrase({
        phaseId: activePhaseId,
        name,
        content,
        coordinates,
      });
    } catch (err) {
      showError(toUserMessage(err, "新增失败"));
      throw err;
    }
    // Confirm the save with the same feedback strength as delete (A1-07).
    showToast("已新增对齐话术");
    setRestoredDraft(null);
    setAdding(false);
  };

  // Abandoning a dirty create form (Esc or 取消) throws away text that exists
  // nowhere else, so the toast carries the only route back to it (ADR-025
  // 子决策 2).
  const handleDiscardDraft = (draft: AlignmentCreateDraft) => {
    if (!activePhaseId) return;
    showWithAction("已放弃草稿", {
      label: "撤销",
      onClick: () =>
        useAppStore.getState().recoverDraft({
          kind: "alignment",
          phaseId: activePhaseId,
          draft,
        }),
    });
  };

  const handleUpdate = async (
    id: string,
    { name, content, notes, coordinates }: AlignmentPhraseSubmit,
  ) => {
    try {
      await updateAlignmentPhrase({ id, name, content, notes, coordinates });
    } catch (err) {
      showError(toUserMessage(err, "保存失败"));
      throw err;
    }
    showToast("已保存对齐话术");
    setEditingId(null);
  };

  return (
    <section
      className={styles.phrases}
      aria-label="对齐话术"
      data-region="alignment-phrases"
      tabIndex={0}
      onKeyDown={onRegionKeyDown}
    >
      <span className={styles.label}>对齐</span>
      {phrases.length === 0 && !adding ? (
        <span className={styles.empty}>
          {activePhaseId == null ? "未选相位" : "暂无对齐话术"}
        </span>
      ) : (
        phrases.map((p, idx) => (
          // The chip stays mounted while editing — it is the anchor, and the
          // row must not collapse a slot out from under the floating panel.
          <Fragment key={p.id}>
            {editingId === p.id && (
              <AlignmentPhraseEditor
                phrase={p}
                anchor={anchors.get(p.id)}
                onSubmit={(values) => handleUpdate(p.id, values)}
                onClose={() => setEditingId(null)}
              />
            )}
            <PhraseChip
              phrase={p}
              coordinates={formatAlignmentCoordinates(p, axisValuesById)}
              anchorRef={anchors.ref(p.id)}
              flash={flashId === p.id}
              canMoveLeft={idx > 0}
              canMoveRight={idx < phrases.length - 1}
              onCopy={() =>
                void copy(
                  // Never the raw content: the coordinate prefix is assembled
                  // at copy time, identically at every entry point (contract b).
                  buildAlignmentCopyText(p, axisValuesById),
                  {
                    targetType: "alignment",
                    targetId: p.id,
                    // A cue records `live_cue` wherever it is copied from, so
                    // it can never be mistaken for an opening anchor.
                    source: alignmentUsageSource(p, "phase_bar"),
                    modifierIds: null,
                    sopId: null,
                    sopStepOrder: null,
                    phaseId: p.phaseId,
                  },
                  p.id,
                )
              }
              onSetDefault={() => void handleSetDefault(p.id)}
              onEdit={() => setEditingId(p.id)}
              onMove={(dir) => void handleMove(p.id, dir)}
              onDelete={() => void handleDelete(p)}
            />
          </Fragment>
        ))
      )}

      {/* Ghost add entry (ADR-021): the create editor anchors to this button,
          which stays put so the row's trailing slot never jumps. */}
      {activePhaseId != null && (
        <>
          {adding && (
            <AlignmentPhraseEditor
              phrase={null}
              anchor={anchors.get(GHOST_ADD_ANCHOR)}
              initialDraft={restoredDraft}
              onSubmit={handleCreate}
              onClose={() => {
                setRestoredDraft(null);
                setAdding(false);
              }}
              onDiscard={handleDiscardDraft}
            />
          )}
          <button
            type="button"
            ref={anchors.ref(GHOST_ADD_ANCHOR)}
            className={styles.ghostAdd}
            aria-label="新增对齐话术"
            data-nav-item
            tabIndex={-1}
            onClick={() => setAdding(true)}
          >
            <Plus size={12} aria-hidden strokeWidth={2} />
            <span>新增</span>
          </button>
        </>
      )}
    </section>
  );
}

interface PhraseChipProps {
  phrase: AlignmentPhrase;
  /** Pre-formatted 层 · 域 · 模式 short label, or null when all three are NULL
   *  — in which case the chip renders no coordinate element at all. */
  coordinates: string | null;
  /** Hands the chip element up so the anchored editor can pin to it. */
  anchorRef: (el: HTMLElement | null) => void;
  flash: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onCopy: () => void;
  onSetDefault: () => void;
  onEdit: () => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}

// A view-mode alignment-phrase chip: the whole chip copies (primary action), so
// every action-cluster button stops propagation to never trigger a copy. The
// cluster (set-default / edit / move / delete) reveals on hover/focus-within,
// mirroring ScenePanel's ViewPhraseCard (ADR-021). Delete fires on the first
// click and is undone from the toast (ADR-028 子决策 3), so the chip no longer
// swaps itself for a confirm row.
function PhraseChip({
  phrase,
  coordinates,
  anchorRef,
  flash,
  canMoveLeft,
  canMoveRight,
  onCopy,
  onSetDefault,
  onEdit,
  onMove,
  onDelete,
}: PhraseChipProps) {
  const stop = (fn: () => void) => (e: ReactMouseEvent) => {
    e.stopPropagation();
    fn();
  };

  // A chip-styled div (role="button") rather than the Chip <button> primitive:
  // the revealed action cluster nests IconButtons, and buttons can't nest in a
  // button. The whole chip copies; cluster buttons stop propagation.
  const cls = [
    styles.chip,
    // .protocol scopes --layer for the active fill (mirrors the Chip primitive).
    primitiveStyles.protocol,
    phrase.isDefault ? styles.chipActive : styles.chipDim,
    flash ? primitiveStyles.flash : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={anchorRef}
      role="button"
      tabIndex={-1}
      className={cls}
      data-nav-item
      aria-label={phrase.name}
      onClick={onCopy}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onCopy();
        }
      }}
    >
      <span
        className={phrase.isDefault ? styles.dot : styles.dotDim}
        aria-hidden
      />
      <span className={styles.chipName} title={phrase.name}>
        {phrase.name}
      </span>
      {/* Coordinates sit between the name and the action cluster on the SAME
          line — no second row, so --h-phrases / --h-chip are untouched. The
          name truncates first; this label never does, because phrases in one
          phase are often told apart by their coordinates rather than by name
          (03-product-spec 区域 2-bis 「截断优先级」). Rendered only when at
          least one axis resolves, so a zero-coordinate chip is pixel-identical
          to what it was before ADR-029. */}
      {coordinates != null && (
        <span className={styles.chipCoords}>{coordinates}</span>
      )}
      <ActionCluster className={styles.chipActions}>
        {/* Only non-defaults offer the swap — the current default already shows
            the filled dot. */}
        {!phrase.isDefault && (
          <IconButton
            aria-label={`设为默认 ${phrase.name}`}
            data-nav-item
            tabIndex={-1}
            onClick={stop(onSetDefault)}
          >
            <Star size={12} aria-hidden strokeWidth={2} />
          </IconButton>
        )}
        <IconButton
          aria-label={`前移 ${phrase.name}`}
          data-nav-item
          tabIndex={-1}
          disabled={!canMoveLeft}
          onClick={stop(() => onMove(-1))}
        >
          <ArrowLeft size={12} aria-hidden strokeWidth={2} />
        </IconButton>
        <IconButton
          aria-label={`后移 ${phrase.name}`}
          data-nav-item
          tabIndex={-1}
          disabled={!canMoveRight}
          onClick={stop(() => onMove(1))}
        >
          <ArrowRight size={12} aria-hidden strokeWidth={2} />
        </IconButton>
        <IconButton
          aria-label={`编辑 ${phrase.name}`}
          data-nav-item
          tabIndex={-1}
          onClick={stop(onEdit)}
        >
          <Pencil size={12} aria-hidden strokeWidth={2} />
        </IconButton>
        <IconButton
          aria-label={`删除 ${phrase.name}`}
          data-nav-item
          tabIndex={-1}
          onClick={stop(onDelete)}
        >
          <Trash2 size={12} aria-hidden strokeWidth={2} />
        </IconButton>
      </ActionCluster>
    </div>
  );
}
