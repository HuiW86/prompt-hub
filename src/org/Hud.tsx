import { useEffect, useRef, useState } from "react";
import {
  Autocomplete,
  Button,
  Input,
  ListBox,
  ListBoxItem,
  SearchField,
} from "react-aria-components";
import { listen } from "@tauri-apps/api/event";
import { Search, LibraryBig, X, ExternalLink, Copy } from "lucide-react";
import { type Entry, searchCatalog } from "./catalog";
import { openLibrary, hideWindow, isNotionUrl, openInNotion } from "./ipc";
import { useCatalog } from "./useCatalog";
import { useUsage } from "./useUsage";
import {
  copiesBody,
  copyName,
  copyText,
  kindIcons,
  metaLine,
  readerCopies,
  rowCopies,
  skillLine,
} from "./kinds";
import { SkillFacts } from "./Entry";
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
  const { entries, ready, error, reload, decide, recheck } = useCatalog();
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
  const roleNames = new Map(
    entries.filter((e) => e.kind === "roles").map((r) => [r.id, r.title]),
  );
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
  /** Enter: copy an asset, open structure in the library. The reader's
   *  复制 button passes `copy` to copy any body, as in the library. A skill
   *  always goes through a fresh check and copies its 调用句, or says why not. */
  async function activateEntry(
    row: Entry,
    stay = false,
    copy = copiesBody(row) || row.kind === "skills",
  ) {
    const request = ++activation.current;
    if (!copy) {
      await openLibrary(row.id).catch(() => {
        if (request === activation.current) setNotice("无法打开资料库，请重试");
      });
      return;
    }
    const result = await copyText(row, recheck);
    if (request !== activation.current) return;
    if ("blocked" in result) {
      setNotice(result.blocked);
      return;
    }
    try {
      await navigator.clipboard.writeText(result.text);
    } catch {
      if (request === activation.current) setNotice("复制失败，请重试");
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
    else await hideWindow().catch(() => setNotice("已复制，无法收起窗口。"));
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
          else void hideWindow();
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
          // After the query changes, aria-activedescendant can still name a
          // row that is gone; fall back to what the reader shows, never to
          // the stale row.
          const row = rows.find((r) => r.id === key) ?? selected;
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
          <header className="hud-search">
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
              <Button className="icon-btn" aria-label="清除搜索">
                <X aria-hidden="true" />
              </Button>
            </SearchField>
            <button
              className="icon-btn"
              title="打开资料库"
              aria-label="打开资料库"
              onClick={() =>
                void openLibrary().catch(() =>
                  setNotice("无法打开资料库，请重试"),
                )
              }
            >
              <LibraryBig aria-hidden="true" />
            </button>
          </header>
          <div className="hud-content" data-preview={!overview || undefined}>
            <div className="results">
              <ListBox
                aria-label={overview ? "全景" : "搜索结果"}
                layout={overview ? "grid" : "stack"}
                orientation="vertical"
                className={overview ? "hud-list tiles" : "hud-list"}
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
                {(row) => {
                  const Icon = kindIcons[row.kind];
                  return (
                    <ListBoxItem id={row.id} textValue={row.title}>
                      <Icon aria-hidden="true" />
                      <span className="option-text">
                        <strong>{row.title}</strong>
                        {skillLine(row) && <small>{skillLine(row)}</small>}
                      </span>
                    </ListBoxItem>
                  );
                }}
              </ListBox>
            </div>
            {!overview && selected && (
              <aside className="reader">
                <header className="reader-head">
                  <h2>{selected.title}</h2>
                  <p className="meta">
                    {metaLine(
                      selected,
                      roleNames,
                      counts.get(selected.id)?.count,
                      true,
                    )}
                  </p>
                  {selected.summary && (
                    <p className="meta">{selected.summary}</p>
                  )}
                  {(selected.body || selected.kind === "skills") && (
                    <div className="reader-actions">
                      <button
                        className="btn btn-primary"
                        disabled={!readerCopies(selected, decide(selected))}
                        onClick={() =>
                          void activateEntry(selected, false, true)
                        }
                      >
                        <Copy aria-hidden="true" />
                        {copyName(selected)}
                      </button>
                    </div>
                  )}
                </header>
                {selected.body && selected.kind !== "skills" && (
                  <pre className="reader-body">{selected.body}</pre>
                )}
                <SkillFacts
                  entry={selected}
                  decision={decide(selected)}
                  entries={entries}
                />
              </aside>
            )}
          </div>
        </Autocomplete>
      )}
      {actions && (
        <section className="actions">
          <button
            className="link-row"
            ref={actionButton}
            // The library opens the asset inside its role's workbench.
            onClick={() =>
              void openLibrary(selected?.id ?? null).catch(() =>
                setNotice("无法打开资料库，请重试"),
              )
            }
          >
            <LibraryBig aria-hidden="true" />
            在资料库中查看
          </button>
          {selected && isNotionUrl(selected.url) && (
            <button
              className="link-row"
              onClick={() => {
                const request = ++activation.current;
                void openInNotion(selected.url).then(
                  () => void hideWindow().catch(() => {}),
                  () => {
                    if (request === activation.current)
                      setNotice("无法在 Notion 打开，请重试");
                  },
                );
              }}
            >
              <ExternalLink aria-hidden="true" />在 Notion 打开
            </button>
          )}
        </section>
      )}
      <footer>
        <span role="status">{notice || error || usageError}</span>
        {error && (
          <button className="btn" onClick={() => void reload()}>
            重试
          </button>
        )}
        {usageError && (
          <button className="btn" onClick={() => void reloadUsage()}>
            重试
          </button>
        )}
        {selected && (
          <span className="hint">
            <kbd>↵</kbd>
            {selected.kind === "skills"
              ? readerCopies(selected, decide(selected))
                ? "复制调用句"
                : "查看原因"
              : copiesBody(selected)
                ? "复制"
                : "在资料库打开"}
          </span>
        )}
        {selected && rowCopies(selected, decide(selected)) && (
          <span className="hint">
            <kbd>⌘</kbd>
            <kbd>↵</kbd>
            复制并保留
          </span>
        )}
        <button className="hint" onClick={() => setActions((v) => !v)}>
          <kbd>⌘</kbd>
          <kbd>K</kbd>
          动作
        </button>
        <span className="hint">
          <kbd>esc</kbd>
          {actions ? "返回" : query ? "清空" : "隐藏"}
        </span>
      </footer>
    </main>
  );
}
