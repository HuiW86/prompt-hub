import { useCallback, useEffect, useRef, useState } from "react";
import { readCatalog } from "./ipc";
import type { Entry } from "./catalog";
export function useCatalog() {
  const [entries, setEntries] = useState<Entry[]>([]),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const revision = useRef<string | null>(null);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    try {
      const snapshot = await readCatalog(revision.current);
      if (request === generation.current) {
        if (snapshot) {
          revision.current = snapshot.revision;
          setEntries(snapshot.entries);
        }
        setError("");
      }
    } catch {
      if (request === generation.current)
        setError("无法读取本机目录，请检查目录文件后重试。");
    } finally {
      if (request === generation.current) setReady(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { entries, ready, error, reload };
}
