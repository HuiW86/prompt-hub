import { useEffect, useState, type Ref } from "react";
import { ArrowLeft } from "lucide-react";
import { labels, phases, type Entry, type Kind } from "./catalog";
import { EntryRow, NotionButton, Reader, SkillFacts } from "./Entry";
import { copyName, metaLine, readerCopies, rowCopies } from "./kinds";
import type { SkillDecision } from "./skill-policy";
import { useHoverIntent } from "./useHoverIntent";

const marks: Record<string, string> = {
  R: "主责",
  A: "批准",
  C: "协作",
  I: "知会",
};
const unphased = "未分环节";
const systemPrompt = "系统提示词";
const filters = ["全部", ...phases, "标准", unphased];
const groups: Kind[] = ["skills", "deliverables", "resources", "standards"];
const noRoles = new Map<string, string>();

/**
 * One role, zoomed in (requirements §2.2): every linked asset in a compact
 * list, and the full text of the row under the pointer or focus beside it.
 * Core phases without prompts stay visible as gaps (requirements §2.4).
 */
export function RoleWorkbench({
  role,
  initialPreview,
  entries,
  back,
  backRef,
  counts,
  decide,
  copiedId,
  copy,
  openNotion,
  onPreview,
}: {
  role: Entry;
  /** An asset to show first, e.g. the one the HUD asked to see. */
  initialPreview?: string;
  entries: Entry[];
  back?: () => void;
  backRef: Ref<HTMLButtonElement>;
  counts: Map<string, { count: number }>;
  /** The skill policy for one entry; null for anything but a skill. */
  decide: (entry: Entry) => SkillDecision | null;
  copiedId: string;
  copy: (entry: Entry) => void;
  openNotion: (entry: Entry) => void;
  onPreview: (entry: Entry | undefined) => void;
}) {
  const linked = entries.filter((e) => e.roleIds.includes(role.id));
  const prompts = linked.filter((e) => e.kind === "prompts");
  const phaseOf = (prompt: Entry) => prompt.phase || unphased;
  const [filter, setFilter] = useState("全部");
  const shown =
    filter === "全部" ? prompts : prompts.filter((p) => phaseOf(p) === filter);
  const tally = (key: string) =>
    key === "全部"
      ? prompts.length
      : prompts.filter((p) => phaseOf(p) === key).length;
  const positions = entries.filter(
    (s) => s.kind === "stages" && role.raci[s.id],
  );

  const first = role.body ? role : (prompts[0] ?? linked[0]);
  const [previewId, setPreviewId] = useState(initialPreview ?? first?.id ?? "");
  const previewed =
    previewId === role.id
      ? role
      : (linked.find((e) => e.id === previewId) ?? first);
  const hover = useHoverIntent(setPreviewId);
  // ⌘C in the library copies whatever the reader shows.
  useEffect(() => {
    onPreview(previewed);
  }, [onPreview, previewed]);

  const row = (
    entry: Entry,
    props: Partial<Parameters<typeof EntryRow>[0]> = {},
  ) => (
    <EntryRow
      key={entry.id}
      entry={entry}
      active={previewed?.id === entry.id}
      copied={copiedId === entry.id}
      select={() => setPreviewId(entry.id)}
      // Enter copies assets, as everywhere; structure only shows in the
      // reader; a skill copies its 调用句 only once it is checked.
      copy={rowCopies(entry, decide(entry)) ? () => copy(entry) : undefined}
      hover={hover(entry.id)}
      {...props}
    />
  );

  return (
    <article className="workbench" aria-label={`${role.title} 工作台`}>
      <div className="bench-list" data-rows>
        <header className="bench-head">
          {back && (
            <button
              ref={backRef}
              className="btn btn-quiet"
              aria-label="返回组织图"
              onClick={back}
            >
              <ArrowLeft aria-hidden="true" />
              组织图
            </button>
          )}
          <div className="bench-title">
            <h1>{role.title}</h1>
            <NotionButton entry={role} open={() => openNotion(role)} />
          </div>
          {positions.length ? (
            <ul className="positions" aria-label="我在流程中的位置">
              {positions.map((s) => (
                <li key={s.id} title={`${s.title} · ${marks[role.raci[s.id]]}`}>
                  <span className="raci" data-mark={role.raci[s.id]}>
                    {role.raci[s.id]}
                  </span>
                  {s.title}
                </li>
              ))}
            </ul>
          ) : (
            <p className="gap">流程位置待补充</p>
          )}
        </header>

        {role.body ? (
          <ul className="rows">
            {row(role, {
              title: systemPrompt,
              copy: () => copy(role),
              sub: role.body.trim().split("\n")[0],
              copyLabel: "复制系统提示词",
            })}
          </ul>
        ) : (
          <p className="gap">待补充系统提示词</p>
        )}

        <section aria-label="提示词">
          <h3>提示词</h3>
          <div className="filters" role="group" aria-label="按环节筛选">
            {filters.map((key) => {
              const n = tally(key);
              const core = phases.includes(key);
              if (!n && !core && key !== "全部") return null;
              const gap = core && !n;
              return (
                <button
                  key={key}
                  className="filter"
                  aria-pressed={filter === key}
                  // A gap is drawn (dashed), not written, so pills stay short.
                  aria-label={gap ? `${key} 待补充` : undefined}
                  title={gap ? "待补充" : undefined}
                  data-gap={gap || undefined}
                  // Pressing the chosen phase again goes back to 全部.
                  onClick={() => setFilter(filter === key ? "全部" : key)}
                >
                  {key}
                  {!gap && <span>{n}</span>}
                </button>
              );
            })}
          </div>
          {shown.length ? (
            <ul className="rows">
              {shown.map((p) =>
                row(p, {
                  sub: [phaseOf(p), p.summary].filter(Boolean).join(" · "),
                }),
              )}
            </ul>
          ) : (
            <p className="gap">
              待补充
              {filter !== "全部" && prompts.length > 0 && (
                <button
                  className="btn btn-quiet"
                  onClick={() => setFilter("全部")}
                >
                  查看全部
                </button>
              )}
            </p>
          )}
        </section>

        {groups.map((kind) => {
          const items = linked.filter((e) => e.kind === kind);
          return (
            <section key={kind} aria-label={labels[kind]}>
              <h3>{labels[kind]}</h3>
              {items.length ? (
                <ul className="rows">{items.map((e) => row(e))}</ul>
              ) : (
                <p className="gap">待补充</p>
              )}
            </section>
          );
        })}
      </div>

      {previewed ? (
        <Reader
          key={previewed.id}
          entry={previewed}
          title={previewed === role ? systemPrompt : undefined}
          meta={
            previewed === role
              ? role.title
              : metaLine(previewed, noRoles, counts.get(previewed.id)?.count)
          }
          copied={copiedId === previewed.id}
          copy={
            readerCopies(previewed, decide(previewed))
              ? () => copy(previewed)
              : undefined
          }
          copyName={copyName(previewed)}
          openNotion={() => openNotion(previewed)}
        >
          <SkillFacts
            entry={previewed}
            decision={decide(previewed)}
            entries={entries}
          />
        </Reader>
      ) : (
        <div className="reader" />
      )}
    </article>
  );
}
