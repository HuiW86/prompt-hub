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
  ArrowLeft,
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
            aria-label="阶段与角色"
            onRowAction={(key) => open(String(key))}
          >
            <TableHeader>
              <Column isRowHeader>角色</Column>
              {stages.map((s) => (
                <Column key={s.id}>
                  <button onClick={() => open(s.id)}>{s.title}</button>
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
                    <button onClick={() => open(role.id)}>{role.title}</button>
                  </Cell>
                  {stages.map((s) => (
                    <Cell
                      key={s.id}
                      className={path && !path.includes(s.id) ? "muted" : ""}
                    >
                      <span title={marks[role.raci[s.id]] ?? "待分工"}>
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
                <button key={g.id} onClick={() => open(g.id)}>
                  {g.title}
                </button>
              ))}
          </div>
        </>
      ) : (
        <p>目录中尚无角色或阶段。</p>
      )}
    </section>
  );
}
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
    [notice, setNotice] = useState(""),
    [phase, setPhase] = useState(phases[0]);
  const origin = useRef<HTMLElement | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (id) backButton.current?.focus();
  }, [id]);
  const selected = entries.find((r) => r.id === id);
  function open(key: string) {
    origin.current = document.activeElement as HTMLElement;
    setId(key);
    setNotice("");
    setPhase(phases[0]);
  }
  function back() {
    setId("");
    requestAnimationFrame(() => origin.current?.focus());
  }
  useEffect(() => {
    const subscription = listen<string | null>("org-open", ({ payload }) => {
      setQuery("");
      setId(payload ?? "");
      setPhase(phases[0]);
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
  const searching = !!query.trim(),
    rows = searching
      ? searchCatalog(entries, query)
      : entries.filter((e) => e.kind === view);
  const linked = entries.filter((e) => e.roleIds.includes(id));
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
      <nav>
        <div className="brand">
          <LibraryBig />
          Prompt Hub
        </div>
        <button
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
          <Network />
          组织图
        </button>
        <h2>资料库</h2>
        {Object.entries(labels).map(([key, title]) => (
          <button
            key={key}
            aria-current={
              !preferences && view === key && !searching ? "page" : undefined
            }
            onClick={() => {
              setPreferences(false);
              setView(key as Kind);
              setId("");
              setQuery("");
            }}
          >
            {title}
          </button>
        ))}
        <button
          aria-current={preferences ? "page" : undefined}
          onClick={() => setPreferences(true)}
        >
          {updateAvailable ? "设置 · 有可用更新" : "设置"}
        </button>
      </nav>
      <Preferences open={preferences} />
      <div className="workspace" hidden={preferences}>
        <header>
          <Search />
          <input
            aria-label="搜索资料库"
            placeholder="搜索资料库…"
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
        </header>
        {error && (
          <p role="alert">
            {error} <button onClick={() => void reload()}>重试</button>
          </p>
        )}
        {usageError && (
          <p role="alert">
            {usageError}{" "}
            <button onClick={() => void reloadUsage()}>重试</button>
          </p>
        )}
        {ready && !error && report && report.migrated > 0 && (
          <p>
            已迁移 {report.migrated} 条使用记录
            {unmapped + report.malformed > 0 &&
              ` · 旧结构 ${unmapped + report.malformed} 条`}
            {report.malformed > 0 && `（含异常数据 ${report.malformed} 条）`}
          </p>
        )}
        <div className="panes">
          <div className="collection">
            {view === "matrix" && !searching ? (
              <Matrix entries={entries} open={open} />
            ) : (
              <>
                <h1>{searching ? "搜索结果" : labels[view as Kind]}</h1>
                {rows.length ? (
                  rows.map((r) => (
                    <button
                      className="entry"
                      aria-current={r.id === id ? "true" : undefined}
                      key={r.id}
                      onClick={() => open(r.id)}
                    >
                      <strong>{r.title}</strong>
                      <small>
                        {labels[r.kind]} {r.summary}
                      </small>
                    </button>
                  ))
                ) : (
                  <p>{ready ? "没有条目" : "正在读取目录…"}</p>
                )}
              </>
            )}
          </div>
          {selected && (
            <article>
              <button ref={backButton} aria-label="返回" onClick={back}>
                <ArrowLeft />
              </button>
              <small>{labels[selected.kind]}</small>
              <h1>{selected.title}</h1>
              <p>{selected.summary}</p>
              {counts.has(selected.id) && (
                <p>已使用 {counts.get(selected.id)?.count} 次</p>
              )}
              {selected.body && (
                <>
                  <h2>{selected.kind === "roles" ? "系统提示词" : "正文"}</h2>
                  <pre>{selected.body}</pre>
                  <button onClick={() => void copy(selected)}>
                    <Copy />
                    复制
                  </button>
                </>
              )}
              {selected.kind === "roles" && (
                <>
                  <h2>我在流程中的位置</h2>
                  {entries
                    .filter((s) => s.kind === "stages" && selected.raci[s.id])
                    .map((s) => (
                      <p key={s.id}>
                        {s.title} · {marks[selected.raci[s.id]]}
                      </p>
                    ))}
                  <h2>标准</h2>
                  {linked
                    .filter((r) => r.kind === "standards")
                    .map((r) => (
                      <p key={r.id}>
                        {r.title} {r.body}
                      </p>
                    ))}
                  {linked
                    .filter((r) => r.kind === "prompts" && r.phase === "标准")
                    .map((r) => (
                      <button
                        className="entry"
                        key={r.id}
                        onClick={() => open(r.id)}
                      >
                        {r.title}
                      </button>
                    ))}
                  <h2>工作环节</h2>
                  <select
                    aria-label="工作环节"
                    value={phase}
                    onChange={(e) => setPhase(e.target.value)}
                  >
                    {phases.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                  {linked
                    .filter((r) => r.phase === phase || r.kind === "resources")
                    .map((r) => (
                      <button
                        className="entry"
                        key={r.id}
                        onClick={() => open(r.id)}
                      >
                        {r.title}
                      </button>
                    ))}
                </>
              )}
              {selected.kind === "stages" &&
                entries
                  .filter((r) => r.stageId === id)
                  .map((r) => (
                    <button key={r.id} onClick={() => open(r.id)}>
                      {r.title}
                    </button>
                  ))}
            </article>
          )}
        </div>
        {notice && <p role="status">{notice}</p>}
        {ready && !entries.length && !error && (
          <p className="empty">
            <FolderOpen />
            本机还没有组织目录
          </p>
        )}
      </div>
    </main>
  );
}
