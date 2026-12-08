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
import { copiesBody, metaLine } from "./kinds";
import { hideWindow, openInNotion } from "./ipc";
import { RoleWorkbench } from "./RoleWorkbench";
import { useHoverIntent } from "./useHoverIntent";
import { groupRoles } from "./roleGroups";

const marks: Record<string, string> = {
  R: "主责",
  A: "批准",
  C: "协作",
  I: "知会",
};
const kinds = Object.entries(labels) as [Kind, string][];
/** How long a transient notice or a copied ✓ stays up. */
const noticeTime = 2400;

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
    return <p className="placeholder">目录里还没有角色或阶段。</p>;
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
        <div className="filters" role="group" aria-label="流程模板">
          {[{ id: "", title: "全部" }, ...flows].map((f) => (
            <button
              key={f.id}
              className="filter"
              aria-pressed={flow === f.id}
              // Pressing the chosen template again goes back to 全部.
              onClick={() => setFlow(flow === f.id ? "" : f.id)}
            >
              {f.title}
            </button>
          ))}
        </div>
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
      <p className="legend">
        {Object.entries(marks).map(([mark, name]) => (
          <span key={mark}>
            <span className="raci" data-mark={mark}>
              {mark}
            </span>
            {name}
          </span>
        ))}
        <span>
          <span className="raci">—</span>
          待分工
        </span>
      </p>
      {of("gates").length > 0 && (
        <div className="gates" role="group" aria-label="门">
          <span className="gates-label">门</span>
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
      )}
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
    // Set when the HUD asks to show an asset: open its role's workbench with
    // that asset in the reader instead of a bare page.
    [jump, setJump] = useState(""),
    [query, setQuery] = useState(""),
    // Fresh objects, so a repeated message restarts its timer.
    [notice, setNotice] = useState<{ text: string } | null>(null),
    [copied, setCopied] = useState<{ id: string } | null>(null);
  const flash = (text: string) => setNotice({ text });
  const origin = useRef<HTMLElement | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const previewed = useRef<Entry | undefined>(undefined);
  const backButton = useRef<HTMLButtonElement>(null);

  const searching = !!query.trim();
  const listLayout = searching || view !== "matrix";
  // Searching from the role list stays inside it, so its groups still apply.
  const roleSearch = searching && view === "roles";
  const found = searching
    ? searchCatalog(entries, query).filter(
        (e) => !roleSearch || e.kind === "roles",
      )
    : entries.filter((e) => e.kind === view);
  const groups =
    view === "roles" && (!searching || roleSearch) ? groupRoles(found) : null;
  const rows = groups ? groups.flatMap((g) => g.roles) : found;
  // A non-empty list always shows something: the first row until one is
  // chosen (Apple Notes).
  const target = entries.find((e) => e.id === id);
  const owner =
    jump && jump === id && target && target.kind !== "roles"
      ? entries.find((e) => e.kind === "roles" && target.roleIds.includes(e.id))
      : undefined;
  const selected = owner ?? target ?? (listLayout ? rows[0] : undefined);
  const workbench = selected?.kind === "roles";
  const roleNames = new Map(
    entries.filter((e) => e.kind === "roles").map((r) => [r.id, r.title]),
  );
  const copiedId = copied?.id ?? "";
  const hover = useHoverIntent(setId);

  // Opening from the matrix replaces it, so focus follows to the way back.
  // In a list, focus stays on the row so arrow keys keep browsing.
  useEffect(() => {
    if (id && !listLayout) backButton.current?.focus();
  }, [id, listLayout]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), noticeTime);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), noticeTime);
    return () => clearTimeout(timer);
  }, [copied]);
  const { reload: reloadUsage } = usage;
  useEffect(() => {
    const subscription = listen<string | null>("org-open", ({ payload }) => {
      setNotice(null);
      // Opened without a target: keep the reader where they left off.
      if (payload) {
        setQuery("");
        setId(payload);
        setJump(payload);
        setView("matrix");
        setPreferences(false);
      }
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
    setJump("");
    setId(key);
  }
  function back() {
    setJump("");
    setId("");
    requestAnimationFrame(() => origin.current?.focus());
  }
  function go(next: "matrix" | Kind) {
    setPreferences(false);
    setView(next);
    setJump("");
    setId("");
    setQuery("");
  }
  async function copy(entry: Entry) {
    try {
      await navigator.clipboard.writeText(entry.body);
    } catch {
      flash("复制失败，请重试");
      return;
    }
    setCopied({ id: entry.id });
    try {
      await record({
        type: "copy",
        targetId: entry.id,
        targetKind: entry.kind,
      });
      flash("已复制");
    } catch {
      // Stay open so the failure is seen (same as the HUD).
      flash("已复制，使用记录保存失败。");
      return;
    }
    // Copying is the end of a lookup: put the library away and return focus.
    await hideWindow().catch(() => flash("已复制，无法收起窗口。"));
  }
  async function openNotion(entry: Entry) {
    await openInNotion(entry.url).catch(() =>
      flash("无法在 Notion 打开，请重试"),
    );
  }
  const current = (key: "matrix" | Kind) =>
    !preferences && view === key && (!searching || roleSearch)
      ? "page"
      : undefined;
  const row = (r: Entry) => (
    <EntryRow
      key={r.id}
      entry={r}
      sub={[searching && !roleSearch && labels[r.kind], r.summary]
        .filter(Boolean)
        .join(" · ")}
      active={r.id === selected?.id}
      copied={copiedId === r.id}
      select={() => open(r.id)}
      // Enter does what it does in the HUD: copy assets, open structure.
      copy={copiesBody(r) ? () => void copy(r) : undefined}
      hover={r.kind === "roles" ? undefined : hover(r.id)}
    />
  );

  return (
    <main
      className="library"
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        // The shortcut recorder in 设置 takes every key while it listens.
        if ((e.target as HTMLElement).dataset?.recording) return;
        if (e.key === "Escape") {
          // Peel one layer per press; with nothing left, put the library away.
          if (preferences) setPreferences(false);
          else if (id && !listLayout) back();
          else if (query) {
            setQuery("");
            setId("");
          } else void hideWindow().catch(() => {});
        }
        if (!e.metaKey) return;
        const key = e.key.toLowerCase();
        if (key === "f" || key === "k") {
          e.preventDefault();
          setPreferences(false);
          search.current?.focus();
          search.current?.select();
        }
        // ⌘C copies what the reader shows, unless text is selected.
        const target = workbench ? previewed.current : selected;
        if (
          key === "c" &&
          target?.body &&
          !(e.target instanceof HTMLInputElement) &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          void copy(target);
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
          onClick={() => setPreferences((open) => !open)}
        >
          设置
          {updateAvailable && (
            <span className="dot" role="img" aria-label="有可用更新" />
          )}
        </button>
      </nav>
      <Preferences open={preferences} />
      <div className="workspace" hidden={preferences}>
        <header className="toolbar">
          <label className="search-field">
            <Search aria-hidden="true" />
            <input
              ref={search}
              aria-label="搜索资料库"
              placeholder="搜索提示词、角色、门和交付物…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setId("");
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
                  return;
                if (e.key === "ArrowDown" && listLayout && rows.length) {
                  e.preventDefault();
                  document
                    .querySelector<HTMLElement>(".collection .row-main")
                    ?.focus();
                }
                if (e.key !== "Enter" || e.repeat || !searching) return;
                // Same as the HUD: the top result's main action.
                const first = rows[0];
                if (first && copiesBody(first)) void copy(first);
                else if (first)
                  document
                    .querySelector<HTMLElement>(".collection .row-main")
                    ?.focus();
                else if (!rows.length && ready && !error)
                  void record({ type: "search_miss", query }).catch(() =>
                    flash("搜索记录保存失败。"),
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
        {ready && !entries.length && !error ? (
          <div className="placeholder empty">
            <p>本机还没有组织目录</p>
            <p>在 Notion 维护的组织内容同步到本机后，会自动出现在这里。</p>
          </div>
        ) : (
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
                groups ? (
                  groups.map((g) => (
                    <section key={g.name} className="group" aria-label={g.name}>
                      <h3>{g.name}</h3>
                      <ul className="rows">{g.roles.map(row)}</ul>
                    </section>
                  ))
                ) : (
                  <ul className="rows">{rows.map(row)}</ul>
                )
              ) : (
                <p className="placeholder">
                  {!ready
                    ? "正在读取目录…"
                    : searching
                      ? "没有匹配的条目"
                      : view !== "matrix" && `目录里还没有${labels[view]}`}
                </p>
              )}
            </div>
            {workbench ? (
              <RoleWorkbench
                // A HUD jump into an open workbench remounts it on the asset.
                key={owner ? `${selected.id}/${id}` : selected.id}
                role={selected}
                initialPreview={owner ? id : undefined}
                entries={entries}
                back={listLayout ? undefined : back}
                backRef={backButton}
                counts={counts}
                copiedId={copiedId}
                copy={(entry) => void copy(entry)}
                openNotion={(entry) => void openNotion(entry)}
                onPreview={(entry) => {
                  previewed.current = entry;
                }}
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
                        .filter((e) => e.stageId === selected.id)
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
        )}
        {notice && (
          <p role="status" className="toast">
            {notice.text}
          </p>
        )}
      </div>
    </main>
  );
}
