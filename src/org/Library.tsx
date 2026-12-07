import { useEffect, useRef, useState } from "react";
import {
  Table,
  TableHeader,
  Column,
  TableBody,
  Row,
  Cell,
} from "react-aria-components";
import {
  LibraryBig,
  Network,
  FolderOpen,
  Search,
  Copy,
  Check,
  X,
  Settings,
  FileText,
  SearchX,
  ExternalLink,
} from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import {
  labels,
  phases,
  searchCatalog,
  type Entry,
  type Kind,
} from "./catalog";
import { useCatalog } from "./useCatalog";
import { useUsage } from "./useUsage";
import { Preferences } from "./Preferences";
import { useUpdaterStore } from "./updater";
import { EntryMeta } from "./EntryMeta";
import { kindIcons } from "./kinds";
import { isNotionUrl, openInNotion } from "./ipc";
const marks: Record<string, string> = {
  R: "主责",
  A: "批准",
  C: "协作",
  I: "知会",
};
function Matrix({
  entries,
  open,
}: {
  entries: Entry[];
  open: (id: string) => void;
}) {
  const [flow, setFlow] = useState("");
  const stages = entries.filter((r) => r.kind === "stages"),
    roles = entries.filter((r) => r.kind === "roles"),
    flows = entries.filter((r) => r.kind === "flows");
  const path = flows.find((r) => r.id === flow)?.stageIds;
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
      <div className="section-title">
        <h1>组织图</h1>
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
      </div>
      {roles.length && stages.length ? (
        <>
          <Table
            className="matrix-table"
            aria-label="阶段与角色"
            onRowAction={(key) => open(String(key))}
          >
            <TableHeader>
              <Column isRowHeader>角色</Column>
              {stages.map((s) => (
                <Column
                  key={s.id}
                  className={path && !path.includes(s.id) ? "muted" : undefined}
                >
                  <button className="cell-link" onClick={() => open(s.id)}>
                    {s.title}
                  </button>
                  {entries
                    .filter(
                      (e) => e.kind === "deliverables" && e.stageId === s.id,
                    )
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
                    <Cell
                      key={s.id}
                      className={path && !path.includes(s.id) ? "muted" : ""}
                    >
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
            {entries
              .filter((e) => e.kind === "gates")
              .map((g) => (
                <button
                  className="btn btn-chip"
                  key={g.id}
                  onClick={() => open(g.id)}
                >
                  <GateIcon aria-hidden="true" />
                  {g.title}
                </button>
              ))}
          </div>
        </>
      ) : (
        <p className="placeholder">目录中尚无角色或阶段。</p>
      )}
    </section>
  );
}
const GateIcon = kindIcons.gates;
const kinds = Object.entries(labels) as [Kind, string][];
export function Library() {
  const { entries, ready, error, reload } = useCatalog();
  const [preferences, setPreferences] = useState(false);
  const updateAvailable = useUpdaterStore(
    (state) => state.status === "available",
  );
  const {
    counts,
    report,
    unmapped,
    error: usageError,
    reload: reloadUsage,
    record,
  } = useUsage(entries);
  const [view, setView] = useState<"matrix" | Kind>("matrix"),
    [id, setId] = useState(""),
    [query, setQuery] = useState(""),
    [notice, setNotice] = useState("");
  const origin = useRef<HTMLElement | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (id) backButton.current?.focus();
  }, [id]);
  useEffect(() => {
    if (notice !== "已复制") return;
    const timer = setTimeout(() => setNotice(""), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  const selected = entries.find((r) => r.id === id);
  function open(key: string) {
    origin.current = document.activeElement as HTMLElement;
    setId(key);
    setNotice("");
  }
  function back() {
    setId("");
    requestAnimationFrame(() => origin.current?.focus());
  }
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
    } catch {
      setNotice("已复制，使用记录保存失败。");
    }
  }
  async function openNotion(entry: Entry) {
    try {
      await openInNotion(entry.url);
    } catch {
      setNotice("无法在 Notion 打开，请重试");
    }
  }
  const searching = !!query.trim(),
    rows = searching
      ? searchCatalog(entries, query)
      : entries.filter((e) => e.kind === view);
  const linked = entries.filter((e) => e.roleIds.includes(id));
  const roleNames = new Map(
    entries.filter((e) => e.kind === "roles").map((r) => [r.id, r.title]),
  );
  const listLayout = searching || view !== "matrix";
  const copied = notice === "已复制";
  const SelectedIcon = selected ? kindIcons[selected.kind] : FileText;
  const linkRow = (r: Entry) => {
    const Icon = kindIcons[r.kind];
    return (
      <button className="link-row" key={r.id} onClick={() => open(r.id)}>
        <Icon aria-hidden="true" />
        <span>{r.title}</span>
      </button>
    );
  };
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
          selected?.kind === "roles" &&
          selected.body &&
          !window.getSelection()?.toString()
        ) {
          e.preventDefault();
          void copy(selected);
        }
      }}
    >
      <nav className="sidebar">
        <div className="brand">
          <LibraryBig aria-hidden="true" />
          Prompt Hub
        </div>
        <button
          className="nav-item"
          aria-current={
            !preferences && view === "matrix" && !searching ? "page" : undefined
          }
          onClick={() => {
            setPreferences(false);
            setView("matrix");
            setId("");
            setQuery("");
          }}
        >
          <Network aria-hidden="true" />
          <span className="nav-label">组织图</span>
        </button>
        <h2 className="nav-heading">资料库</h2>
        {kinds.map(([key, title]) => {
          const Icon = kindIcons[key];
          const count = entries.filter((e) => e.kind === key).length;
          return (
            <button
              className="nav-item"
              key={key}
              aria-current={
                !preferences && view === key && !searching ? "page" : undefined
              }
              onClick={() => {
                setPreferences(false);
                setView(key);
                setId("");
                setQuery("");
              }}
            >
              <Icon aria-hidden="true" />
              <span className="nav-label">{title}</span>
              {count > 0 && <span className="count">{count}</span>}
            </button>
          );
        })}
        <div className="nav-footer">
          <button
            className="nav-item"
            aria-current={preferences ? "page" : undefined}
            onClick={() => setPreferences(true)}
          >
            <Settings aria-hidden="true" />
            <span className="nav-label">设置</span>
            {updateAvailable && <span className="badge">有可用更新</span>}
          </button>
        </div>
      </nav>
      <Preferences open={preferences} />
      <div className="workspace" hidden={preferences}>
        <header className="toolbar">
          <div className="search-field">
            <Search aria-hidden="true" />
            <input
              aria-label="搜索资料库"
              placeholder="搜索标题、正文、角色或环节…"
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
          </div>
        </header>
        {error && (
          <p role="alert" className="banner banner-alert">
            {error}{" "}
            <button className="btn" onClick={() => void reload()}>
              重试
            </button>
          </p>
        )}
        {usageError && (
          <p role="alert" className="banner banner-alert">
            {usageError}{" "}
            <button className="btn" onClick={() => void reloadUsage()}>
              重试
            </button>
          </p>
        )}
        {ready && !error && report && report.migrated > 0 && (
          <p className="banner">
            已迁移 {report.migrated} 条使用记录
            {unmapped + report.malformed > 0 &&
              ` · 旧结构 ${unmapped + report.malformed} 条`}
            {report.malformed > 0 && `（含异常数据 ${report.malformed} 条）`}
          </p>
        )}
        <div className="panes" data-layout={listLayout ? "list" : "matrix"}>
          <div className="collection">
            {!listLayout ? (
              <Matrix entries={entries} open={open} />
            ) : (
              <>
                <div className="list-title">
                  <h1>{searching ? "搜索结果" : labels[view as Kind]}</h1>
                  {rows.length > 0 && (
                    <span className="count">{rows.length}</span>
                  )}
                </div>
                {rows.length ? (
                  rows.map((r) => (
                    <button
                      className="entry"
                      aria-current={r.id === id ? "true" : undefined}
                      key={r.id}
                      onClick={() => open(r.id)}
                    >
                      <strong>{r.title}</strong>
                      {r.summary && (
                        <span className="entry-summary">{r.summary}</span>
                      )}
                      <EntryMeta
                        entry={r}
                        roles={roleNames}
                        count={counts.get(r.id)?.count}
                        showKind={searching}
                      />
                    </button>
                  ))
                ) : (
                  <p className="placeholder">
                    {ready && searching && <SearchX aria-hidden="true" />}
                    {ready ? "没有条目" : "正在读取目录…"}
                  </p>
                )}
              </>
            )}
          </div>
          {selected ? (
            <article className="detail">
              <div className="detail-head">
                <div className="detail-bar">
                  <span className="eyebrow">
                    <SelectedIcon aria-hidden="true" />
                    {labels[selected.kind]}
                  </span>
                  <button
                    ref={backButton}
                    className="icon-btn"
                    aria-label="返回"
                    onClick={back}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
                <div className="detail-title">
                  <h1>{selected.title}</h1>
                  <div className="detail-actions">
                    {isNotionUrl(selected.url) && (
                      <button
                        className="btn"
                        onClick={() => void openNotion(selected)}
                      >
                        <ExternalLink aria-hidden="true" />在 Notion 打开
                      </button>
                    )}
                    {selected.body ? (
                      <button
                        className="btn btn-primary"
                        data-done={copied || undefined}
                        onClick={() => void copy(selected)}
                      >
                        {copied ? (
                          <Check aria-hidden="true" />
                        ) : (
                          <Copy aria-hidden="true" />
                        )}
                        {selected.kind === "roles" ? "复制系统提示词" : "复制"}
                      </button>
                    ) : (
                      selected.kind === "roles" && (
                        <span className="gap-note">待补充系统提示词</span>
                      )
                    )}
                  </div>
                </div>
                <EntryMeta
                  entry={selected}
                  roles={roleNames}
                  count={counts.get(selected.id)?.count}
                  usage="long"
                />
                {selected.summary && <p className="lead">{selected.summary}</p>}
              </div>
              <div className="detail-body">
                {selected.body && (
                  <section className="reading">
                    <h2 className="section-label">
                      {selected.kind === "roles" ? "系统提示词" : "正文"}
                    </h2>
                    <pre>{selected.body}</pre>
                  </section>
                )}
                {selected.kind === "roles" && (
                  <>
                    <section>
                      <h2 className="section-label">我在流程中的位置</h2>
                      <ul className="positions">
                        {entries
                          .filter(
                            (s) => s.kind === "stages" && selected.raci[s.id],
                          )
                          .map((s) => (
                            <li key={s.id}>
                              <span
                                className="raci"
                                data-mark={selected.raci[s.id]}
                              >
                                {selected.raci[s.id]}
                              </span>
                              {s.title} · {marks[selected.raci[s.id]]}
                            </li>
                          ))}
                      </ul>
                    </section>
                    <section>
                      <h2 className="section-label">标准</h2>
                      {linked
                        .filter((r) => r.kind === "standards")
                        .map((r) => (
                          <p className="standard" key={r.id}>
                            <strong>{r.title}</strong> {r.body}
                          </p>
                        ))}
                      <div className="link-list">
                        {linked
                          .filter(
                            (r) => r.kind === "prompts" && r.phase === "标准",
                          )
                          .map(linkRow)}
                      </div>
                    </section>
                    <section aria-labelledby="phases-label">
                      <h2 id="phases-label" className="section-label">
                        工作环节
                      </h2>
                      {phases.map((p) => {
                        const items = linked.filter(
                          (r) => r.phase === p && r.kind !== "resources",
                        );
                        return (
                          <section
                            className="phase"
                            key={p}
                            aria-label={p}
                            data-empty={!items.length || undefined}
                          >
                            <h3>{p}</h3>
                            {items.length ? (
                              <div className="link-list">
                                {items.map(linkRow)}
                              </div>
                            ) : (
                              <p className="gap-note">待补充</p>
                            )}
                          </section>
                        );
                      })}
                    </section>
                    {linked.some((r) => r.kind === "resources") && (
                      <section>
                        <h2 className="section-label">资源</h2>
                        <div className="link-list">
                          {linked
                            .filter((r) => r.kind === "resources")
                            .map(linkRow)}
                        </div>
                      </section>
                    )}
                  </>
                )}
                {selected.kind === "stages" && (
                  <div className="link-list">
                    {entries.filter((r) => r.stageId === id).map(linkRow)}
                  </div>
                )}
              </div>
            </article>
          ) : (
            listLayout &&
            rows.length > 0 && (
              <div className="detail-empty">
                <FileText aria-hidden="true" />
                选择一个条目查看全文
              </div>
            )
          )}
        </div>
        {notice && (
          <p role="status" className="toast">
            {notice}
          </p>
        )}
        {ready && !entries.length && !error && (
          <p className="empty">
            <FolderOpen aria-hidden="true" />
            本机还没有组织目录
          </p>
        )}
      </div>
    </main>
  );
}
