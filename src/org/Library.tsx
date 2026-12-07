import { useEffect, useRef, useState } from "react";
import {
  Table,
  TableHeader,
  Column,
  TableBody,
  Row,
  Cell,
} from "react-aria-components";
import { Search, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { labels, searchCatalog, type Entry, type Kind } from "./catalog";
import { useCatalog } from "./useCatalog";
import { useUsage } from "./useUsage";
import { Preferences } from "./Preferences";
import { useUpdaterStore } from "./updater";
import { EntryRow, Reader } from "./Entry";
import { metaLine } from "./kinds";
import { openInNotion } from "./ipc";
import { RoleWorkbench } from "./RoleWorkbench";

const marks: Record<string, string> = {
  R: "主责",
  A: "批准",
  C: "协作",
  I: "知会",
};
const kinds = Object.entries(labels) as [Kind, string][];

/** Stages × roles RACI grid; a flow template dims the stages it skips. */
function Matrix({
  entries,
  open,
}: {
  entries: Entry[];
  open: (id: string) => void;
}) {
  const [flow, setFlow] = useState("");
  const of = (kind: Kind) => entries.filter((e) => e.kind === kind);
  const stages = of("stages"),
    roles = of("roles"),
    flows = of("flows");
  const path = flows.find((f) => f.id === flow)?.stageIds;
  const muted = (id: string) => (path && !path.includes(id) ? "muted" : "");
  if (!roles.length || !stages.length)
    return <p className="placeholder">目录中尚无角色或阶段。</p>;
  return (
    <section
      className="matrix"
      onKeyDownCapture={(event) => {
        if (event.key !== "Enter" || event.repeat) return;
        const row = (event.target as HTMLElement).closest<HTMLElement>(
          "tr[data-role]",
        );
        if (!row?.dataset.role) return;
        event.preventDefault();
        event.stopPropagation();
        open(row.dataset.role);
      }}
    >
      {flows.length > 0 && (
        <select
          className="select"
          aria-label="流程模板"
          value={flow}
          onChange={(e) => setFlow(e.target.value)}
        >
          <option value="">全部阶段</option>
          {flows.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title}
            </option>
          ))}
        </select>
      )}
      <Table
        className="matrix-table"
        aria-label="阶段与角色"
        onRowAction={(key) => open(String(key))}
      >
        <TableHeader>
          <Column isRowHeader>角色</Column>
          {stages.map((s) => (
            <Column key={s.id} className={muted(s.id)}>
              <button className="cell-link" onClick={() => open(s.id)}>
                {s.title}
              </button>
              {entries
                .filter((e) => e.kind === "deliverables" && e.stageId === s.id)
                .map((e) => (
                  <small key={e.id}>{e.title}</small>
                ))}
            </Column>
          ))}
        </TableHeader>
        <TableBody>
          {roles.map((role) => (
            <Row id={role.id} key={role.id} data-role={role.id}>
              <Cell>
                <button className="cell-link" onClick={() => open(role.id)}>
                  {role.title}
                </button>
              </Cell>
              {stages.map((s) => (
                <Cell key={s.id} className={muted(s.id)}>
                  <span
                    className="raci"
                    data-mark={role.raci[s.id] || undefined}
                    title={marks[role.raci[s.id]] ?? "待分工"}
                  >
                    {role.raci[s.id] || "—"}
                  </span>
                </Cell>
              ))}
            </Row>
          ))}
        </TableBody>
      </Table>
      <div className="gates">
        {of("gates").map((g) => (
          <button
            className="btn btn-quiet"
            key={g.id}
            onClick={() => open(g.id)}
          >
            {g.title}
          </button>
        ))}
      </div>
    </section>
  );
}

export function Library() {
  const { entries, ready, error, reload } = useCatalog();
  const usage = useUsage(entries);
  const { counts, record } = usage;
  const updateAvailable = useUpdaterStore((s) => s.status === "available");
  const [preferences, setPreferences] = useState(false),
    [view, setView] = useState<"matrix" | Kind>("matrix"),
    [id, setId] = useState(""),
    [query, setQuery] = useState(""),
    [notice, setNotice] = useState(""),
    [lastCopied, setLastCopied] = useState("");
  const origin = useRef<HTMLElement | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);

  const selected = entries.find((e) => e.id === id);
  const searching = !!query.trim();
  const listLayout = searching || view !== "matrix";
  const workbench = selected?.kind === "roles";
  const rows = searching
    ? searchCatalog(entries, query)
    : entries.filter((e) => e.kind === view);
  const roleNames = new Map(
    entries.filter((e) => e.kind === "roles").map((r) => [r.id, r.title]),
  );
  const copiedId = notice === "已复制" ? lastCopied : "";

  // Opening from the matrix replaces it, so focus follows to the way back.
  // In a list, focus stays on the row so arrow keys keep browsing.
  useEffect(() => {
    if (id && !listLayout) backButton.current?.focus();
  }, [id, listLayout]);
  useEffect(() => {
    if (notice !== "已复制") return;
    const timer = setTimeout(() => setNotice(""), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  const { reload: reloadUsage } = usage;
  useEffect(() => {
    const subscription = listen<string | null>("org-open", ({ payload }) => {
      setQuery("");
      setId(payload ?? "");
      setView("matrix");
      setPreferences(false);
      setNotice("");
      void reload();
      void reloadUsage();
    });
    return () => {
      void subscription.then((f) => f());
    };
  }, [reload, reloadUsage]);

  function open(key: string) {
    if (key === id) return;
    origin.current = document.activeElement as HTMLElement;
    setId(key);
    setNotice("");
  }
  function back() {
    setId("");
    requestAnimationFrame(() => origin.current?.focus());
  }
  function go(next: "matrix" | Kind) {
    setPreferences(false);
    setView(next);
    setId("");
    setQuery("");
  }
  async function copy(entry: Entry) {
    try {
      await navigator.clipboard.writeText(entry.body);
    } catch {
      setNotice("复制失败，请重试");
      return;
    }
    try {
      await record({
        type: "copy",
        targetId: entry.id,
        targetKind: entry.kind,
      });
      setNotice("已复制");
      setLastCopied(entry.id);
    } catch {
      setNotice("已复制，使用记录保存失败。");
    }
  }
  async function openNotion(entry: Entry) {
    await openInNotion(entry.url).catch(() =>
      setNotice("无法在 Notion 打开，请重试"),
    );
  }
  const current = (key: "matrix" | Kind) =>
    !preferences && view === key && !searching ? "page" : undefined;

  return (
    <main
      className="library"
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.key === "Escape") {
          if (preferences) setPreferences(false);
          else if (id) back();
          else setQuery("");
        }
        if (
          e.metaKey &&
          e.key.toLowerCase() === "c" &&
          workbench &&
          selected.body &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          void copy(selected);
        }
      }}
    >
      <nav className="sidebar">
        <button
          className="nav-item"
          aria-current={current("matrix")}
          onClick={() => go("matrix")}
        >
          组织图
        </button>
        <div className="nav-group">
          {kinds.map(([key, title]) => (
            <button
              className="nav-item"
              key={key}
              aria-current={current(key)}
              onClick={() => go(key)}
            >
              {title}
            </button>
          ))}
        </div>
        <button
          className="nav-item nav-settings"
          aria-current={preferences ? "page" : undefined}
          onClick={() => setPreferences(true)}
        >
          设置
          {updateAvailable && (
            <span className="dot" role="img" aria-label="有可用更新" />
          )}
        </button>
      </nav>
      <Preferences open={preferences} usage={usage} />
      <div className="workspace" hidden={preferences}>
        <header className="toolbar">
          <label className="search-field">
            <Search aria-hidden="true" />
            <input
              aria-label="搜索资料库"
              placeholder="搜索"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setId("");
                setNotice("");
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.repeat &&
                  !e.nativeEvent.isComposing &&
                  e.nativeEvent.keyCode !== 229 &&
                  searching &&
                  !rows.length &&
                  ready &&
                  !error
                )
                  void record({ type: "search_miss", query }).catch(() =>
                    setNotice("搜索记录保存失败。"),
                  );
              }}
            />
            {query && (
              <button
                className="icon-btn"
                aria-label="清除搜索"
                onClick={() => {
                  setQuery("");
                  setId("");
                }}
              >
                <X aria-hidden="true" />
              </button>
            )}
          </label>
        </header>
        {error && (
          <p role="alert" className="banner">
            {error}
            <button className="btn" onClick={() => void reload()}>
              重试
            </button>
          </p>
        )}
        {usage.error && (
          <p role="alert" className="banner">
            {usage.error}
            <button className="btn" onClick={() => void reloadUsage()}>
              重试
            </button>
          </p>
        )}
        <div
          className="panes"
          data-layout={listLayout ? "list" : "matrix"}
          data-workbench={workbench || undefined}
        >
          <div
            className="collection"
            data-rows
            hidden={workbench && !listLayout}
          >
            {!listLayout ? (
              <Matrix entries={entries} open={open} />
            ) : rows.length ? (
              <ul className="rows">
                {rows.map((r) => (
                  <EntryRow
                    key={r.id}
                    entry={r}
                    sub={[searching && labels[r.kind], r.summary]
                      .filter(Boolean)
                      .join(" · ")}
                    active={r.id === id}
                    copied={copiedId === r.id}
                    select={() => open(r.id)}
                    copy={() => void copy(r)}
                  />
                ))}
              </ul>
            ) : (
              <p className="placeholder">
                {ready ? "没有条目" : "正在读取目录…"}
              </p>
            )}
          </div>
          {workbench ? (
            <RoleWorkbench
              key={selected.id}
              role={selected}
              entries={entries}
              back={listLayout ? undefined : back}
              backRef={backButton}
              counts={counts}
              copiedId={copiedId}
              copy={(entry) => void copy(entry)}
              openNotion={(entry) => void openNotion(entry)}
            />
          ) : (
            selected && (
              <Reader
                key={selected.id}
                entry={selected}
                meta={metaLine(
                  selected,
                  roleNames,
                  counts.get(selected.id)?.count,
                  !listLayout,
                )}
                copied={copiedId === selected.id}
                copy={() => void copy(selected)}
                openNotion={() => void openNotion(selected)}
                close={listLayout ? undefined : back}
                closeRef={backButton}
              >
                {selected.kind === "stages" && (
                  <nav className="links">
                    {entries
                      .filter((e) => e.stageId === id)
                      .map((e) => (
                        <button key={e.id} onClick={() => open(e.id)}>
                          {e.title}
                        </button>
                      ))}
                  </nav>
                )}
              </Reader>
            )
          )}
        </div>
        {notice && (
          <p role="status" className="toast">
            {notice}
          </p>
        )}
        {ready && !entries.length && !error && (
          <p className="placeholder empty">本机还没有组织目录</p>
        )}
      </div>
    </main>
  );
}
