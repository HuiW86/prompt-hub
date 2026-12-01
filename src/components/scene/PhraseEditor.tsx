import { useState } from "react";

import type { SubStage } from "../../ipc/types";
import { usePromptStore } from "../../stores/promptStore";
import { useToastStore } from "../../stores/toastStore";
import { toUserMessage } from "../../utils/errorMessage";
import { PhraseFormEditor, type PhraseFormValues } from "../primitives";

import styles from "../ScenePanel.module.css";
import { type EditTarget, UNGROUPED_KEY } from "./constants";

export interface ScenePhraseDraft extends PhraseFormValues {
  subStageId: string | null;
}

interface EditorProps {
  target: Exclude<EditTarget, null>;
  sceneId: string;
  subStages: SubStage[];
  /**
   * Trigger element the panel pins to (ADR-025 子决策 1): the phrase card when
   * editing, the column's add-phrase ghost button when creating. `null` while
   * that element's ref is still settling.
   */
  anchor: HTMLElement | null;
  // The add-phrase ghost card prefills the create form with the column's
  // sub-stage so the new phrase lands in place (task 6); when left undefined the
  // create form defaults to ungrouped.
  initialSubStageId?: string | null;
  /** Values of a discarded draft the undo toast put back (create only). */
  initialDraft?: ScenePhraseDraft | null;
  onClose: () => void;
  /** A dirty create draft was abandoned — the caller owns the undo toast. */
  onDiscard?: (draft: ScenePhraseDraft) => void;
  onError: (msg: string) => void;
}

export function PhraseEditor({
  target,
  sceneId,
  subStages,
  anchor,
  initialSubStageId,
  initialDraft,
  onClose,
  onDiscard,
  onError,
}: EditorProps) {
  const createPhrase = usePromptStore((s) => s.createPhrase);
  const updatePhrase = usePromptStore((s) => s.updatePhrase);
  const showToast = useToastStore((s) => s.show);
  const existing = target.mode === "edit" ? target.phrase : null;

  // Sub-stage picker is the one field beyond name/content, so it rides the
  // shared editor's extraFields slot rather than forking the whole form.
  const originalSubStage = existing ? existing.subStageId : initialSubStageId;
  const [subStageValue, setSubStageValue] = useState(
    (initialDraft ? initialDraft.subStageId : originalSubStage) ??
      UNGROUPED_KEY,
  );
  const subStageId = subStageValue === UNGROUPED_KEY ? null : subStageValue;

  const orderedSubStages = [...subStages].sort(
    (a, b) => a.orderIndex - b.orderIndex,
  );

  const handleSubmit = async ({ name, content }: PhraseFormValues) => {
    try {
      if (existing) {
        await updatePhrase({ id: existing.id, name, content, subStageId });
        // Match the delete path's feedback strength (A1-07): a save is a write
        // like a delete, so it earns the same explicit confirmation toast.
        showToast("已保存话术");
      } else {
        await createPhrase({ sceneId, name, content, subStageId });
        showToast("已新增话术");
      }
      onClose();
    } catch (err) {
      onError(toUserMessage(err, "保存失败"));
      // Re-throw so the shared editor re-enables its save button.
      throw err;
    }
  };

  return (
    <PhraseFormEditor
      layer="task"
      presentation="anchored"
      anchor={anchor}
      mode={existing ? "edit" : "create"}
      ariaLabel={existing ? "编辑话术" : "新增话术"}
      initialName={existing?.name ?? initialDraft?.name}
      initialContent={existing?.content ?? initialDraft?.content}
      submitLabel={existing ? "保存" : "新增"}
      onSubmit={handleSubmit}
      onClose={onClose}
      // Only a creation has nothing to fall back on; an edit's original row is
      // still in the DB (ADR-025 子决策 2 的规则表 last row).
      onDiscard={
        existing
          ? undefined
          : (values) => onDiscard?.({ ...values, subStageId })
      }
      extraDirty={subStageId !== (originalSubStage ?? null)}
      extraFields={
        subStages.length > 0 && (
          <select
            className={styles.subStageSelect}
            aria-label="所属子阶段"
            value={subStageValue}
            onChange={(e) => setSubStageValue(e.target.value)}
          >
            <option value={UNGROUPED_KEY}>未分组</option>
            {orderedSubStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )
      }
    />
  );
}
