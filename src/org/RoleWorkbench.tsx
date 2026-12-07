import { useState, type Ref } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  X,
} from "lucide-react";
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
const PromptIcon = kindIcons.prompts;
const promptFilters = ["全部", ...phases, "标准", unphased];
/** Bodies longer than this start collapsed so the assets below stay in view. */
const longBody = (body: string) =>
  body.length > 360 || body.split("\n").length > 8;

type Actions = {
  counts: Map<string, { count: number }>;
  copiedId: string;
  copy: (entry: Entry) => void;
  openNotion: (entry: Entry) => void;
};

function AssetCard({
  entry,
  counts,
  copiedId,
  copy,
  openNotion,
  showPhase = false,
}: Actions & { entry: Entry; showPhase?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const count = counts.get(entry.id)?.count;
  const copied = copiedId === entry.id;
  const bodyId = `asset-body-${entry.id}`;
  const hasNotion = isNotionUrl(entry.url);
  return (
    <article className="asset" aria-label={entry.title}>
      <button
        className="asset-title"
        aria-expanded={entry.body ? expanded : undefined}
        aria-controls={entry.body ? bodyId : undefined}
        title={entry.body ? (expanded ? "收起正文" : "展开正文") : undefined}
        disabled={!entry.body}
        onClick={() => setExpanded((value) => !value)}
      >
        <strong>{entry.title}</strong>
        {entry.body && <ChevronDown aria-hidden="true" />}
      </button>
      {(showPhase || !!count) && (
        <span className="chips">
          {showPhase && (
            <span className="chip chip-phase">{entry.phase || unphased}</span>
          )}
          {!!count && (
            <span className="chip chip-count">已使用 {count} 次</span>
          )}
        </span>
      )}
      {entry.summary && <p className="asset-summary">{entry.summary}</p>}
      {expanded && <pre id={bodyId}>{entry.body}</pre>}
      {(entry.body || hasNotion) && (
        <div className="asset-actions">
          {entry.body && (
            <button
              className="btn"
              data-done={copied || undefined}
              aria-label={`复制「${entry.title}」`}
              onClick={() => copy(entry)}
            >
              {copied ? (
                <Check aria-hidden="true" />
              ) : (
                <Copy aria-hidden="true" />
              )}
              {copied ? "已复制" : "复制"}
            </button>
          )}
          {hasNotion && (
            <button
              className="icon-btn"
              title="在 Notion 打开"
              aria-label={`在 Notion 打开「${entry.title}」`}
              onClick={() => openNotion(entry)}
            >
              <ExternalLink aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function AssetGroup({
  kind,
  items,
  actions,
}: {
  kind: Kind;
  items: Entry[];
  actions: Actions;
}) {
  const Icon = kindIcons[kind];
  return (
    <section className="asset-group" aria-label={labels[kind]}>
      <h3>
        <Icon aria-hidden="true" />
        {labels[kind]}
        {items.length > 0 && <span className="count">{items.length}</span>}
      </h3>
      {items.length ? (
        <div className="asset-grid">
          {items.map((entry) => (
            <AssetCard key={entry.id} entry={entry} {...actions} />
          ))}
        </div>
      ) : (
        <p className="gap-note">待补充</p>
      )}
    </section>
  );
}

/**
 * The zoomed-in view of one role (requirements §2.2): who the role is, where
 * it sits in the flow, and every asset linked to it — nothing filtered away.
 * Core phases without prompts stay visible as gaps (requirements §2.4).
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
  const [bodyOpen, setBodyOpen] = useState(false);
  const linked = entries.filter((e) => e.roleIds.includes(role.id));
  const of = (kind: Kind) => linked.filter((e) => e.kind === kind);
  const prompts = of("prompts");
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
  const copied = actions.copiedId === role.id;
  const collapsible = longBody(role.body);
  const systemPromptId = `system-prompt-${role.id}`;
  return (
    <article className="detail workbench" aria-label={`${role.title} 工作台`}>
      <header className="detail-head workbench-head">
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
        <div className="detail-title">
          <h1>{role.title}</h1>
          <div className="detail-actions">
            {isNotionUrl(role.url) && (
              <button className="btn" onClick={() => actions.openNotion(role)}>
                <ExternalLink aria-hidden="true" />在 Notion 打开
              </button>
            )}
            {role.body ? (
              <button
                className="btn btn-primary"
                data-done={copied || undefined}
                title="复制系统提示词 (⌘C)"
                onClick={() => actions.copy(role)}
              >
                {copied ? (
                  <Check aria-hidden="true" />
                ) : (
                  <Copy aria-hidden="true" />
                )}
                {copied ? "已复制系统提示词" : "复制系统提示词"}
              </button>
            ) : (
              <span className="gap-note">待补充系统提示词</span>
            )}
          </div>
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
        {role.body && (
          <div className="reading system-prompt">
            <span className="section-label">系统提示词</span>
            <pre
              id={systemPromptId}
              data-clamped={(collapsible && !bodyOpen) || undefined}
            >
              {role.body}
            </pre>
            {collapsible && (
              <button
                className="btn btn-quiet"
                aria-expanded={bodyOpen}
                aria-controls={systemPromptId}
                onClick={() => setBodyOpen((value) => !value)}
              >
                {bodyOpen ? "收起" : "展开全文"}
              </button>
            )}
          </div>
        )}
      </header>
      <div className="workbench-body">
        <section className="asset-group" aria-label="提示词">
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
            <div className="asset-grid">
              {shown.map((entry) => (
                <AssetCard
                  key={entry.id}
                  entry={entry}
                  showPhase
                  {...actions}
                />
              ))}
            </div>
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
        <AssetGroup kind="skills" items={of("skills")} actions={actions} />
        <div className="asset-columns">
          <AssetGroup
            kind="deliverables"
            items={of("deliverables")}
            actions={actions}
          />
          <AssetGroup
            kind="resources"
            items={of("resources")}
            actions={actions}
          />
          <AssetGroup
            kind="standards"
            items={of("standards")}
            actions={actions}
          />
        </div>
      </div>
    </article>
  );
}
