import { create } from "zustand";

import type { AlignmentPhrase, Phrase } from "../ipc/types";

type TextDraft = Pick<Phrase, "name" | "content">;
export interface ScenePhraseDraft extends TextDraft {
  subStageId: string | null;
}
export interface AlignmentCreateDraft extends TextDraft {
  coordinates: Pick<AlignmentPhrase, "layerId" | "domainId" | "modeId">;
}
type DraftRecovery =
  | {
      kind: "scene";
      sceneId: string;
      anchorSubStageId: string | null;
      draft: ScenePhraseDraft;
    }
  | { kind: "alignment"; phaseId: string; draft: AlignmentCreateDraft }
  | { kind: "macro"; anchorKey: string; draft: TextDraft };

// Window visibility is owned by the Tauri shell; this store only mirrors it so
// React can react (focus search input, dim background, etc.). Window control
// commands land in B4 — for now `setVisible` is the single source of truth in
// the renderer process.
// ADR-031: the panorama is where a wake lands. "prompts" is the organize
// workspace (the original dashboard), "websites" the site library, "skills"
// the skill board (ADR-033).
export type Workspace =
  | "panorama"
  | "skills"
  | "prompts"
  | "websites"
  | "roles"
  | "resources";

interface AppState {
  // One-shot handoff to the freshly mounted editor after undo from another tab.
  draftRecovery: DraftRecovery | null;
  recoverDraft: (draft: DraftRecovery) => void;
  isVisible: boolean;
  workspace: Workspace;
  // Whether the current workspace arrived by the user's own switch (Header).
  // Only then does the new view fade in; the wake reset to the panorama and
  // every other programmatic switch stay instant (C1: no entrance on wake).
  workspaceAnimated: boolean;
  setWorkspace: (workspace: Workspace, opts?: { animate?: boolean }) => void;
  activePhaseId: string | null;
  // Monotonic ping: bumped when the 待审 badge is clicked so ScenePanel jumps to
  // the 📥 草稿 tab. A counter (not a boolean) so repeated clicks re-fire even if
  // the panel is already showing the inbox (03-product-spec §13.3 区域 8).
  draftsViewRequestId: number;
  setVisible: (visible: boolean) => void;
  setActivePhase: (phaseId: string | null) => void;
  requestDraftsView: () => void;
}

export const useAppStore = create<AppState>()((set) => ({
  draftRecovery: null,
  recoverDraft: (draftRecovery) =>
    set({
      workspace: "prompts",
      workspaceAnimated: false,
      draftRecovery,
      ...(draftRecovery.kind === "alignment"
        ? { activePhaseId: draftRecovery.phaseId }
        : {}),
    }),
  isVisible: true,
  workspace: "panorama",
  workspaceAnimated: false,
  setWorkspace: (workspace, opts) =>
    set({ workspace, workspaceAnimated: opts?.animate === true }),
  activePhaseId: null,
  draftsViewRequestId: 0,
  setVisible: (isVisible) => set({ isVisible }),
  setActivePhase: (activePhaseId) => set({ activePhaseId }),
  requestDraftsView: () =>
    set((s) => ({ draftsViewRequestId: s.draftsViewRequestId + 1 })),
}));
