import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "./catalog";
import { readUsage, recordUsage, type UsageReport } from "./ipc";

function summarize(entries: Entry[], report: UsageReport | null) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const byLocalId = new Map<string, string | null>();
  for (const entry of entries) {
    if (
      entry.localId &&
      ["prompts", "skills", "resources"].includes(entry.kind)
    ) {
      const key = `${entry.kind}/${entry.localId}`;
      byLocalId.set(key, byLocalId.has(key) ? null : entry.id);
    }
  }
  const counts = new Map<string, { count: number; lastUsedAt: number }>();
  let unmapped = report?.withoutTarget ?? 0;
  for (const group of report?.groups ?? []) {
    const { legacy, targetKind, targetId, count } = group;
    const kind = ["skills", "resources"].includes(targetKind)
      ? targetKind
      : "prompts";
    const id = legacy
      ? byLocalId.get(`${kind}/${targetId}`)
      : byId.get(targetId)?.kind === targetKind
        ? targetId
        : null;
    if (!id) {
      if (legacy) unmapped += count;
      continue;
    }
    const previous = counts.get(id);
    const lastUsedAt = Date.parse(group.lastUsedAt);
    counts.set(id, {
      count: (previous?.count ?? 0) + count,
      lastUsedAt: Math.max(previous?.lastUsedAt ?? -Infinity, lastUsedAt),
    });
  }
  return { counts, unmapped };
}

export function useUsage(entries: Entry[]) {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    try {
      const snapshot = await readUsage();
      if (request === generation.current) {
        setReport(snapshot);
        setError("");
      }
    } catch {
      if (request === generation.current)
        setError("无法读取使用记录，请重试。");
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const record = async (input: Parameters<typeof recordUsage>[0]) => {
    await recordUsage(input);
    void reload();
  };
  const { counts, unmapped } = useMemo(
    () => summarize(entries, report),
    [entries, report],
  );
  return {
    counts,
    unmapped,
    report,
    error,
    reload,
    record,
  };
}
