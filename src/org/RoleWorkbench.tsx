import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import { ArrowLeft, Check, Copy, ExternalLink, X } from "lucide-react";
import { labels, phases, type Entry, type Kind } from "./catalog";
import { isNotionUrl } from "./ipc";
import { kindIcons } from "./kinds";

const marks: Record<string, string> = {
  R: "主责",
  A: "批准",
  C: "协作",
  I: "知会",
};
const unphased = "未分环节";
const systemPrompt = "系统提示词";
const PromptIcon = kindIcons.prompts;
const RoleIcon = kindIcons.roles;
const promptFilters = ["全部", ...phases, "标准", unphased];
const assetKinds: Kind[] = ["skills", "deliverables", "resources", "standards"];
/** Hover must rest this long before the preview follows, so a pointer
 *  sweeping across the list does not flicker the reading pane. */
export const hoverDelay = 90;

type Actions = {
  counts: Map<string, { count: number }>;
  copiedId: string;
  copy: (entry: Entry) => void;
  openNotion: (entry: Entry) => void;
};
type Rows = Actions & {
  previewId: string;
  preview: (entry: Entry, delayed?: boolean) => void;
  cancelHover: () => void;
};

const firstLine = (text: string) => text.trim().split("\n")[0] ?? "";

function CopyLabel({ copied, idle }: { copied: boolean; idle: string }) {
  return (
    <>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? "已复制" : idle}
    </>
  );
}

/** Move focus to the previous / next row anywhere in the asset list. */
function moveFocus(event: KeyboardEvent<HTMLElement>, step: 1 | -1) {
  const list = event.currentTarget.closest(".bench-list");
  if (!list) return;
  const rows = [...list.querySelectorAll<HTMLElement>(".row-main")];
  const next = rows[rows.indexOf(event.currentTarget) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * One compact list row: title, phase, a single line of what it is for, and a
 * labelled copy button. Hover, focus and click drive the preview; double-click
 * and Enter copy the body directly.
 */
function AssetRow({
  entry,
  title = entry.title,
  summary = entry.summary,
  copyLabel = `复制「${entry.title}」`,
  showPhase = false,
  counts,
  copiedId,
  copy,
  previewId,
  preview,
  cancelHover,
}: Rows & {
  entry: Entry;
  title?: string;
  summary?: string;
  copyLabel?: string;
  showPhase?: boolean;
}) {
  const count = counts.get(entry.id)?.count;
  const copied = copiedId === entry.id;
  const active = previewId === entry.id;
  return (
    <li
      className="row"
      data-active={active || undefined}
      onMouseEnter={() => preview(entry, true)}
      onMouseLeave={cancelHover}
    >
      <button
        className="row-main"
        aria-label={title}
        aria-current={active || undefined}
        onClick={() => preview(entry)}
        onFocus={() => preview(entry)}
        onDoubleClick={() => entry.body && copy(entry)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") moveFocus(event, 1);
          else if (event.key === "ArrowUp") moveFocus(event, -1);
          else if (event.key === "Enter" && !event.repeat) {
            event.preventDefault();
            if (entry.body) copy(entry);
          }
        }}
      >
        <span className="row-title">
          <strong>{title}</strong>
          {showPhase && (
            <span className="chip chip-phase">{entry.phase || unphased}</span>
          )}
          {!!count && (
            <span className="chip chip-count" title={`已使用 ${count} 次`}>
              {count} 次
            </span>
          )}
        </span>
        {summary && <span className="row-summary">{summary}</span>}
      </button>
      {entry.body && (
        <button
          className="btn btn-row-copy"
          data-done={copied || undefined}
          aria-label={copyLabel}
          onClick={() => copy(entry)}
        >
          <CopyLabel copied={copied} idle="复制" />
        </button>
      )}
    </li>
  );
}

function AssetGroup({
  kind,
  items,
  rows,
}: {
  kind: Kind;
  items: Entry[];
  rows: Rows;
}) {
  const Icon = kindIcons[kind];
  return (
    <section className="bench-group" aria-label={labels[kind]}>
      <h3>
        <Icon aria-hidden="true" />
        {labels[kind]}
        {items.length > 0 && <span className="count">{items.length}</span>}
      </h3>
      {items.length ? (
        <ul className="rows">
          {items.map((entry) => (
            <AssetRow key={entry.id} entry={entry} {...rows} />
          ))}
        </ul>
      ) : (
        <p className="gap-note">待补充</p>
      )}
    </section>
  );
}

/** The always-on reading pane: full title, meta and body of one entry. */
function Preview({
  entry,
  role,
  counts,
  copiedId,
  copy,
  openNotion,
}: Actions & { entry: Entry | undefined; role: Entry }) {
  if (!entry)
    return (
      <aside className="bench-preview" aria-label="全文预览">
        <p className="gap-note">这个角色还没有可预览的内容，待补充</p>
      </aside>
    );
  const isRole = entry.id === role.id;
  const count = counts.get(entry.id)?.count;
  const copied = copiedId === entry.id;
  const Icon = kindIcons[entry.kind];
  return (
    <aside className="bench-preview" aria-label="全文预览">
      <div className="preview-head">
        <span className="eyebrow">
          <Icon aria-hidden="true" />
          {isRole ? `${role.title} · ${systemPrompt}` : labels[entry.kind]}
        </span>
        <h2>{isRole ? systemPrompt : entry.title}</h2>
        {(entry.kind === "prompts" || !!count) && (
          <span className="chips">
            {entry.kind === "prompts" && (
              <span className="chip chip-phase">{entry.phase || unphased}</span>
            )}
            {!!count && (
              <span className="chip chip-count">已使用 {count} 次</span>
            )}
          </span>
        )}
        {entry.summary && <p className="lead">{entry.summary}</p>}
        <div className="preview-actions">
          {entry.body && (
            <button
              className="btn btn-primary btn-copy-main"
              data-done={copied || undefined}
              title={isRole ? "复制系统提示词 (⌘C)" : undefined}
              onClick={() => copy(entry)}
            >
              <CopyLabel copied={copied} idle="复制正文" />
            </button>
          )}
          {isNotionUrl(entry.url) && (
            <button className="btn" onClick={() => openNotion(entry)}>
              <ExternalLink aria-hidden="true" />在 Notion 打开
            </button>
          )}
        </div>
      </div>
      {entry.body ? (
        <pre className="preview-body">{entry.body}</pre>
      ) : (
        <p className="gap-note">正文待补充</p>
      )}
    </aside>
  );
}

/**
 * The zoomed-in view of one role (requirements §2.2): a compact list of every
 * asset linked to the role on the left, and the full text of whichever row is
 * under the pointer or focus on the right. Core phases without prompts stay
 * visible as gaps (requirements §2.4).
 */
export function RoleWorkbench({
  role,
  entries,
  backLabel,
  backRef,
  back,
  ...actions
}: Actions & {
  role: Entry;
  entries: Entry[];
  backLabel: string | null;
  backRef: Ref<HTMLButtonElement>;
  back: () => void;
}) {
  const [filter, setFilter] = useState("全部");
  const linked = entries.filter((e) => e.roleIds.includes(role.id));
  const of = (kind: Kind) => linked.filter((e) => e.kind === kind);
  const prompts = of("prompts");
  const fallback = role.body ? role : (prompts[0] ?? linked[0]);
  const [previewId, setPreviewId] = useState(fallback?.id ?? "");
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hover.current), []);
  const cancelHover = () => clearTimeout(hover.current);
  const preview = (entry: Entry, delayed = false) => {
    cancelHover();
    if (delayed)
      hover.current = setTimeout(() => setPreviewId(entry.id), hoverDelay);
    else setPreviewId(entry.id);
  };
  const previewed =
    previewId === role.id
      ? role
      : (linked.find((e) => e.id === previewId) ?? fallback);

  const phaseOf = (prompt: Entry) => prompt.phase || unphased;
  const tally = (key: string) =>
    key === "全部"
      ? prompts.length
      : prompts.filter((p) => phaseOf(p) === key).length;
  const gaps = phases.filter((p) => !tally(p));
  const shown =
    filter === "全部" ? prompts : prompts.filter((p) => phaseOf(p) === filter);
  const positions = entries.filter(
    (s) => s.kind === "stages" && role.raci[s.id],
  );
  const rows: Rows = { ...actions, previewId, preview, cancelHover };
  return (
    <article className="detail workbench" aria-label={`${role.title} 工作台`}>
      <div className="bench-list">
        <header className="bench-identity">
          <div className="detail-bar">
            {backLabel ? (
              <button
                ref={backRef}
                className="btn btn-quiet"
                title={`${backLabel} (Esc)`}
                onClick={back}
              >
                <ArrowLeft aria-hidden="true" />
                {backLabel}
              </button>
            ) : (
              <span className="eyebrow">角色工作台</span>
            )}
            {!backLabel && (
              <button
                ref={backRef}
                className="icon-btn"
                title="关闭工作台 (Esc)"
                aria-label="关闭工作台"
                onClick={back}
              >
                <X aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="bench-title">
            <h1>{role.title}</h1>
            {isNotionUrl(role.url) && (
              <button className="btn" onClick={() => actions.openNotion(role)}>
                <ExternalLink aria-hidden="true" />在 Notion 打开
              </button>
            )}
          </div>
          <ul className="chips positions" aria-label="我在流程中的位置">
            {positions.length ? (
              positions.map((s) => (
                <li className="chip chip-raci" key={s.id}>
                  <span className="raci" data-mark={role.raci[s.id]}>
                    {role.raci[s.id]}
                  </span>
                  {s.title} · {marks[role.raci[s.id]]}
                </li>
              ))
            ) : (
              <li className="gap-note">流程位置待补充</li>
            )}
          </ul>
        </header>

        <section className="bench-group" aria-label={systemPrompt}>
          <h3>
            <RoleIcon aria-hidden="true" />
            {systemPrompt}
          </h3>
          {role.body ? (
            <ul className="rows">
              <AssetRow
                entry={role}
                title={systemPrompt}
                summary={firstLine(role.body)}
                copyLabel="复制系统提示词"
                {...rows}
              />
            </ul>
          ) : (
            <p className="gap-note">待补充系统提示词</p>
          )}
        </section>

        <section className="bench-group" aria-label="提示词">
          <h3>
            <PromptIcon aria-hidden="true" />
            提示词
          </h3>
          <div className="filter-chips" role="group" aria-label="按环节筛选">
            {promptFilters.map((key) => {
              const n = tally(key);
              const core = phases.includes(key);
              if (!n && !core && key !== "全部") return null;
              return (
                <button
                  key={key}
                  className="filter-chip"
                  aria-pressed={filter === key}
                  data-gap={(core && !n) || undefined}
                  onClick={() => setFilter(key)}
                >
                  {key}
                  <span className="count">{core && !n ? "待补充" : n}</span>
                </button>
              );
            })}
          </div>
          {filter === "全部" && gaps.length > 0 && prompts.length > 0 && (
            <p className="gap-note">{gaps.join("、")}环节待补充</p>
          )}
          {shown.length ? (
            <ul className="rows">
              {shown.map((entry) => (
                <AssetRow key={entry.id} entry={entry} showPhase {...rows} />
              ))}
            </ul>
          ) : (
            <div className="gap-note gap-note-row">
              <span>
                {filter === "全部" ? "待补充提示词" : `${filter}环节待补充`}
              </span>
              {filter !== "全部" && prompts.length > 0 && (
                <button
                  className="btn btn-quiet"
                  onClick={() => setFilter("全部")}
                >
                  查看全部
                </button>
              )}
            </div>
          )}
        </section>

        {assetKinds.map((kind) => (
          <AssetGroup key={kind} kind={kind} items={of(kind)} rows={rows} />
        ))}
      </div>
      <Preview entry={previewed} role={role} {...actions} />
    </article>
  );
}
