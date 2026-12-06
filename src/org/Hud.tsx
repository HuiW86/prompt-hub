import { useEffect, useRef, useState } from "react";
import {
  Autocomplete,
  Input,
  ListBox,
  ListBoxItem,
  SearchField,
} from "react-aria-components";
import { listen } from "@tauri-apps/api/event";
import { Search, LibraryBig, CornerDownLeft, Command } from "lucide-react";
import { type Entry, labels, searchCatalog } from "./catalog";
import { openLibrary, hideHud } from "./ipc";
import { useCatalog } from "./useCatalog";
import { useUsage } from "./useUsage";
const historyKey = "org-recent-copies";
function recentIds(): string[] {
  try {
    const values = JSON.parse(localStorage.getItem(historyKey) ?? "[]");
    return Array.isArray(values)
      ? values.filter((v) => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}
export function Hud() {
  const { entries, ready, error, reload } = useCatalog();
  const {
    counts,
    error: usageError,
    reload: reloadUsage,
    record,
  } = useUsage(entries);
  const [query, setQuery] = useState(""),
    [actions, setActions] = useState(false),
    [notice, setNotice] = useState(""),
    [active, setActive] = useState("");
  const [recent] = useState(recentIds);
  const input = useRef<HTMLInputElement>(null),
    composing = useRef(false),
    actionButton = useRef<HTMLButtonElement>(null);
  const activation = useRef(0);
  const overview = !query.trim();
  const score = (id: string) =>
    counts.get(id)?.lastUsedAt ??
    (recent.includes(id) ? -recent.indexOf(id) : -Infinity);
  const rows = overview
    ? [...entries].sort((left, right) => score(right.id) - score(left.id))
    : searchCatalog(entries, query);
  const selected = rows.find((row) => row.id === active) ?? rows[0];
  useEffect(() => {
    const subscription = listen("wake", () => {
      activation.current++;
      setActions(false);
      setQuery("");
      setNotice("");
      setActive("");
      input.current?.focus();
      void reload();
      void reloadUsage();
    });
    return () => {
      void subscription.then((f) => f());
    };
  }, [reload, reloadUsage]);
  useEffect(() => {
    if (actions) actionButton.current?.focus();
    else input.current?.focus();
  }, [actions, ready]);
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const observer = new MutationObserver(() => {
      const id = field.getAttribute("aria-activedescendant");
      setActive(
        id
          ? (document.getElementById(id)?.closest<HTMLElement>("[role=option]")
              ?.dataset.key ?? "")
          : "",
      );
    });
    observer.observe(field, {
      attributes: true,
      attributeFilter: ["aria-activedescendant"],
    });
    return () => observer.disconnect();
  }, [actions, ready]);
  async function activateEntry(row: Entry, stay = false) {
    const request = ++activation.current;
    try {
      if (
        ["roles", "stages", "gates", "flows", "deliverables"].includes(
          row.kind,
        ) ||
        !row.body
      ) {
        await openLibrary(row.id);
        return;
      }
      await navigator.clipboard.writeText(row.body);
    } catch {
      if (request === activation.current) setNotice("操作失败，请重试");
      return;
    }
    try {
      await record({ type: "copy", targetId: row.id, targetKind: row.kind });
    } catch {
      if (request === activation.current)
        setNotice("已复制，使用记录保存失败。");
      return;
    }
    if (request !== activation.current) return;
    if (stay) setNotice("已复制");
    else await hideHud().catch(() => setNotice("已复制，无法收起窗口。"));
  }
  return (
    <main
      className="hud"
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDownCapture={(e) => {
        if (
          composing.current ||
          e.nativeEvent.isComposing ||
          e.nativeEvent.keyCode === 229
        ) {
          e.stopPropagation();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (actions) setActions(false);
          else if (query) setQuery("");
          else void hideHud();
        }
        if (e.metaKey && (e.code === "KeyK" || e.key.toLowerCase() === "k")) {
          e.preventDefault();
          e.stopPropagation();
          setActions((v) => !v);
          return;
        }
        if (e.key === "Enter" && !actions && e.target === input.current) {
          e.preventDefault();
          e.stopPropagation();
          const id = input.current?.getAttribute("aria-activedescendant");
          const key = id
            ? document.getElementById(id)?.closest<HTMLElement>("[role=option]")
                ?.dataset.key
            : rows[0]?.id;
          const row = rows.find((r) => r.id === key);
          if (row && !e.repeat) void activateEntry(row, e.metaKey);
          if (!rows.length && !overview && ready && !error && !e.repeat)
            void record({ type: "search_miss", query }).catch(() =>
              setNotice("搜索记录保存失败。"),
            );
        }
      }}
    >
      {!actions && (
        <Autocomplete>
          <header>
            <Search aria-hidden="true" />
            <SearchField
              aria-label="搜索组织目录"
              value={query}
              onChange={(v) => {
                setQuery(v);
                setNotice("");
              }}
            >
              <Input
                ref={input}
                autoFocus
                placeholder="搜索提示词、角色、门和交付物…"
              />
            </SearchField>
            <button
              title="打开资料库"
              aria-label="打开资料库"
              onClick={() => void openLibrary()}
            >
              <LibraryBig />
            </button>
          </header>
          <div className="hud-content">
            <div className="results">
              <h2>{overview ? "全景" : "搜索结果"}</h2>
              <ListBox
                aria-label={overview ? "全景" : "搜索结果"}
                layout={overview ? "grid" : "stack"}
                orientation="vertical"
                className={overview ? "tiles" : "stack"}
                items={rows}
                onAction={(id) => {
                  const row = rows.find((r) => r.id === id);
                  if (row) void activateEntry(row);
                }}
                renderEmptyState={() =>
                  error ||
                  (ready
                    ? entries.length
                      ? "没有匹配的条目"
                      : "本机还没有组织目录"
                    : "正在读取目录…")
                }
              >
                {(row) => (
                  <ListBoxItem id={row.id} textValue={row.title}>
                    <small>{labels[row.kind]}</small>
                    <strong>{row.title}</strong>
                  </ListBoxItem>
                )}
              </ListBox>
            </div>
            {!overview && selected && (
              <aside className="preview">
                <small>{labels[selected.kind]}</small>
                <h2>{selected.title}</h2>
                {counts.has(selected.id) && (
                  <small>已使用 {counts.get(selected.id)?.count} 次</small>
                )}
                <p>{selected.summary}</p>
                <pre>{selected.body}</pre>
              </aside>
            )}
          </div>
        </Autocomplete>
      )}
      {actions && (
        <section className="actions">
          <h2>动作</h2>
          <button
            ref={actionButton}
            onClick={() =>
              void openLibrary(selected?.roleIds[0] || selected?.id || null)
            }
          >
            在资料库中查看
          </button>
        </section>
      )}
      <footer>
        <span role="status">{notice || error || usageError}</span>
        {error && <button onClick={() => void reload()}>重新读取</button>}
        {usageError && (
          <button onClick={() => void reloadUsage()}>重试读取使用记录</button>
        )}
        <span>
          <CornerDownLeft />{" "}
          {selected?.body &&
          !["roles", "stages", "gates", "flows", "deliverables"].includes(
            selected.kind,
          )
            ? "复制"
            : "打开"}
        </span>
        <button onClick={() => setActions((v) => !v)}>
          <Command /> K 动作
        </button>
      </footer>
    </main>
  );
}
