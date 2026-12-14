import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readCatalog, readSkillInventory } from "./ipc";
import type { Entry } from "./catalog";
import {
  evaluateSkill,
  localProof,
  type ProofContext,
  type SkillDecision,
  type SkillInventory,
} from "./skill-policy";

/** Result of a fresh check; `invocation` is set only when it may be copied. */
export type SkillRecheck = {
  decision: SkillDecision;
  invocation: string | null;
};

/** The inventory and the catalog revision it was read against. */
type Proofs = { inventory: SkillInventory; revision: string | null } | null;

/** Judges one skill entry; null for entries that are not skills. */
export function decideSkill(
  entry: Entry,
  proofs: Proofs,
  revision: string | null,
  catalogOk: boolean,
): SkillDecision | null {
  if (entry.kind !== "skills" || !entry.skill) return null;
  // Evidence read against another catalog revision is not evidence for this one.
  const current = !!proofs && proofs.revision === revision;
  const context: ProofContext = {
    inventory: current ? proofs.inventory : null,
    catalogRevision: revision,
    catalogOk,
  };
  return evaluateSkill(entry.skill, localProof(entry.skill, context));
}

export function useCatalog() {
  const [entries, setEntries] = useState<Entry[]>([]),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [proofs, setProofs] = useState<Proofs>(null),
    [revisionState, setRevisionState] = useState<string | null>(null);
  const revision = useRef<string | null>(null);
  const entriesRef = useRef<Entry[]>([]);
  const generation = useRef(0);
  // Reads the catalog, then the local evidence against it. A failure keeps the
  // last complete list on screen but drops the evidence, so nothing can be
  // copied until both are read again (M-02 I-04).
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    let catalogOk = false;
    let current = entriesRef.current;
    try {
      const snapshot = await readCatalog(revision.current);
      if (request !== generation.current) return null;
      if (snapshot) {
        if (
          snapshot.revision !== revision.current ||
          snapshot.revision === null
        )
          setProofs(null);
        revision.current = snapshot.revision;
        entriesRef.current = current = snapshot.entries;
        setRevisionState(snapshot.revision);
        setEntries(snapshot.entries);
      }
      setError("");
      catalogOk = true;
    } catch {
      if (request === generation.current) {
        setError("无法读取本机目录，请检查目录文件后重试。");
        setProofs(null);
      }
    } finally {
      if (request === generation.current) setReady(true);
    }
    if (!catalogOk || request !== generation.current) return null;
    let next: Proofs;
    try {
      next = {
        inventory: await readSkillInventory(),
        revision: revision.current,
      };
    } catch {
      next = null;
    }
    if (request !== generation.current) return null;
    setProofs(next);
    return { entries: current, proofs: next, revision: revision.current };
  }, []);
  const reload = useCallback(async () => {
    await refresh();
  }, [refresh]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const catalogOk = ready && !error;
  const decide = useCallback(
    (entry: Entry) => decideSkill(entry, proofs, revisionState, catalogOk),
    [proofs, revisionState, catalogOk],
  );
  /**
   * Re-reads the catalog and this machine right before a copy (for I-05) and
   * returns the 调用句 to copy from that fresh read, never from the row on
   * screen. Null means do not copy: the read failed or was superseded, the
   * skill is gone, or it is not copyable now (see `decision.reasons`).
   */
  const recheck = useCallback(
    async (id: string): Promise<SkillRecheck | null> => {
      const fresh = await refresh();
      const entry = fresh?.entries.find((item) => item.id === id);
      if (!fresh || !entry) return null;
      const decision = decideSkill(entry, fresh.proofs, fresh.revision, true);
      const invocation = entry.skill?.invocation?.trim();
      return decision
        ? {
            decision,
            invocation: decision.copyable && invocation ? invocation : null,
          }
        : null;
    },
    [refresh],
  );
  const evidence = useMemo(
    () => ({ checked: !!proofs, configured: !!proofs?.inventory.configured }),
    [proofs],
  );
  return { entries, ready, error, reload, decide, recheck, evidence };
}
