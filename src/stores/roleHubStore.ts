import { create } from "zustand";

import { ipc } from "../ipc";
import type { RoleHubCatalog } from "../ipc/roleHub";
import { toUserMessage } from "../utils/errorMessage";
import { useSkillStore } from "./skillStore";

interface RoleHubState {
  data: RoleHubCatalog | null;
  loading: boolean;
  importing: boolean;
  error: string | null;
  selectedRoleId: string | null;
  selectRole: (id: string | null) => void;
  load: () => Promise<void>;
  importIndex: (path: string) => Promise<void>;
  recordResourceUse: (id: string) => Promise<void>;
  openResource: (id: string) => Promise<void>;
}

// A pre-import read can finish after the import. Only the newest request may
// replace the catalog, and a failed refresh leaves the last good data usable.
let generation = 0;
export const useRoleHubStore = create<RoleHubState>()((set, get) => {
  const apply = (data: RoleHubCatalog) =>
    set((s) => ({
      data,
      selectedRoleId: data.roles.some((r) => r.id === s.selectedRoleId)
        ? s.selectedRoleId
        : (data.roles[0]?.id ?? null),
      error: null,
    }));
  const record = async (id: string, action: (id: string) => Promise<void>) => {
    await action(id);
    set(({ data }) =>
      data
        ? {
            data: {
              ...data,
              resources: data.resources.map((r) =>
                r.id === id ? { ...r, usageCount: r.usageCount + 1 } : r,
              ),
            },
          }
        : {},
    );
  };
  return {
    data: null,
    loading: false,
    importing: false,
    error: null,
    selectedRoleId: null,
    selectRole: (selectedRoleId) => set({ selectedRoleId }),
    load: async () => {
      if (get().loading || get().importing) return;
      const request = ++generation;
      set({ loading: true });
      try {
        const catalog = await ipc.listRoleHub();
        if (request === generation) apply(catalog);
      } catch (e) {
        if (request === generation)
          set({ error: toUserMessage(e, "角色目录加载失败") });
      } finally {
        if (request === generation) set({ loading: false });
      }
    },
    importIndex: async (path) => {
      if (get().importing) throw new Error("角色目录正在导入");
      ++generation;
      set({ importing: true, loading: false, error: null });
      try {
        const catalog = await ipc.importRoleHubIndex(path);
        apply(catalog);
        useSkillStore.setState({
          skills: catalog.skills,
          loaded: true,
          error: null,
        });
      } catch (e) {
        set({ error: toUserMessage(e, "角色目录导入失败") });
        throw e;
      } finally {
        set({ importing: false });
      }
    },
    recordResourceUse: (id) => record(id, ipc.recordResourceUse),
    openResource: (id) => record(id, ipc.openResource),
  };
});
