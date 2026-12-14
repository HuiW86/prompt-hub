import { useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import type { Entry } from "./catalog";
import { isNotionUrl } from "./ipc";
import { reasonsLine } from "./kinds";
import type { SkillDecision } from "./skill-policy";

function CopyLabel({
  copied,
  name = "复制",
}: {
  copied: boolean;
  name?: string;
}) {
  return copied ? (
    <>
      <Check aria-hidden="true" />
      已复制
    </>
  ) : (
    <>
      <Copy aria-hidden="true" />
      {name}
    </>
  );
}

/** Arrow keys move between rows of the same list. */
function moveFocus(event: KeyboardEvent<HTMLElement>, step: 1 | -1) {
  const list = event.currentTarget.closest("[data-rows]");
  const rows = [...(list?.querySelectorAll<HTMLElement>(".row-main") ?? [])];
  const next = rows[rows.indexOf(event.currentTarget) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * A list row: title and one faint line. Click or focus selects. With `copy`,
 * Enter or double-click copies and a quiet copy button appears on hover or
 * focus; without it the row is plain navigation. `hover` lets a parent
 * follow the pointer.
 */
export function EntryRow({
  entry,
  title = entry.title,
  sub = entry.summary,
  copyLabel = `复制「${entry.title}」`,
  active,
  copied,
  select,
  copy,
  hover,
}: {
  entry: Entry;
  title?: string;
  sub?: string;
  copyLabel?: string;
  active: boolean;
  copied: boolean;
  select: () => void;
  copy?: () => void;
  hover?: (inside: boolean) => void;
}) {
  // The caller decides: a body for assets, a checked 调用句 for skills.
  const copyable = copy;
  return (
    <li
      className="row"
      data-active={active || undefined}
      onMouseEnter={() => hover?.(true)}
      onMouseLeave={() => hover?.(false)}
    >
      <button
        className="row-main"
        aria-label={title}
        aria-current={active || undefined}
        onClick={select}
        onFocus={select}
        onDoubleClick={copyable}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") moveFocus(event, 1);
          else if (event.key === "ArrowUp") moveFocus(event, -1);
          else if (event.key === "Enter" && !event.repeat) {
            if (!copyable) return;
            event.preventDefault();
            copyable();
          }
        }}
      >
        <strong>{title}</strong>
        {sub && <span>{sub}</span>}
      </button>
      {copyable && (
        <button
          className="btn row-copy"
          data-done={copied || undefined}
          aria-label={copyLabel}
          onClick={copyable}
        >
          <CopyLabel copied={copied} />
        </button>
      )}
    </li>
  );
}

/**
 * Full text of one entry: title, one meta line, copy, Notion, body. A skill
 * shows {@link SkillFacts} instead of a body; its copy button stays visible
 * but disabled while the 调用句 may not be copied.
 */
export function Reader({
  entry,
  title = entry.title,
  meta,
  copied,
  copy,
  copyName,
  openNotion,
  close,
  closeRef,
  children,
}: {
  entry: Entry;
  title?: string;
  meta?: string;
  copied: boolean;
  /** Omitted: nothing may be copied (a skill then shows a disabled button). */
  copy?: () => void;
  copyName?: string;
  openNotion: () => void;
  close?: () => void;
  closeRef?: Ref<HTMLButtonElement>;
  children?: ReactNode;
}) {
  return (
    <article className="reader" aria-label="全文">
      <header className="reader-head">
        <div className="reader-title">
          <h2>{title}</h2>
          {close && (
            <button
              ref={closeRef}
              className="icon-btn"
              aria-label="关闭"
              onClick={close}
            >
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        {meta && <p className="meta">{meta}</p>}
        {entry.summary && <p className="meta">{entry.summary}</p>}
        <div className="reader-actions">
          {(copy || entry.kind === "skills") && (
            <button
              className="btn btn-primary"
              data-done={copied || undefined}
              disabled={!copy}
              onClick={copy}
            >
              <CopyLabel copied={copied} name={copyName} />
            </button>
          )}
          <NotionButton entry={entry} open={openNotion} />
        </div>
      </header>
      {entry.body && entry.kind !== "skills" && (
        <pre className="reader-body">{entry.body}</pre>
      )}
      {children}
    </article>
  );
}

export function NotionButton({
  entry,
  open,
}: {
  entry: Entry;
  open: () => void;
}) {
  if (!isNotionUrl(entry.url)) return null;
  return (
    <button
      className="btn btn-secondary"
      aria-label="在 Notion 打开"
      onClick={open}
    >
      <ExternalLink aria-hidden="true" />
      Notion
    </button>
  );
}

/**
 * What a skill's registration says and what this machine shows (ADR-044):
 * 用途, 依赖, 版本, 审核, 安装, 证据, 登记 and 正本. A not-enabled skill
 * carries only its approved summary keys, so the rest reads 未公开. Links are
 * shown as text and may be copied, never opened from here.
 */
export function SkillFacts({
  entry,
  decision,
  entries,
}: {
  entry: Entry;
  decision: SkillDecision | null;
  entries: Entry[];
}) {
  const meta = entry.skill;
  if (entry.kind !== "skills") return null;
  const full = decision?.display === "full" && !!meta;
  const hidden = "未公开";
  const unknown = "未知";
  const titles = new Map(entries.map((item) => [item.id, item.title]));
  const dependencies = [
    ...(meta?.dependencyIds ?? []).map((id) => titles.get(id) ?? id),
    ...(meta?.dependencies ?? []),
  ];
  const reasons = decision?.reasons ?? [];
  // Local evidence is matched by 调用句, which a summary does not carry.
  const install = !full
    ? hidden
    : !decision
      ? unknown
      : reasons.includes("no-local-proof")
        ? `${unknown}（缺少本机证据）`
        : reasons.includes("no-permission")
          ? `${unknown}（无权读取本机技能目录）`
          : !decision.installed
            ? "本机未安装"
            : reasons.includes("version-drift")
              ? "已安装，版本与登记不一致"
              : "已安装";
  const review = [
    meta?.status ?? `状态${unknown}`,
    meta?.enablement ?? "未启用",
    full &&
      (decision.verified
        ? `已核验 ${meta.verifiedVersion}`
        : meta.verifiedVersion
          ? `核验版本 ${meta.verifiedVersion} 与当前不符`
          : "未核验"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="skill-facts" aria-label="技能详情">
      {decision && !decision.copyable && (
        <p className="skill-blocked" role="note">
          不能复制调用句：{reasonsLine(decision) || "未通过核验"}
        </p>
      )}
      <dl>
        <dt>用途</dt>
        <dd>{full ? entry.body || unknown : hidden}</dd>
        <dt>层级</dt>
        <dd>{meta?.tier ?? "未分类"}</dd>
        <dt>来源</dt>
        <dd>{meta?.origin ?? unknown}</dd>
        <dt>版本</dt>
        <dd>{meta?.version ?? unknown}</dd>
        <dt>审核</dt>
        <dd>{review}</dd>
        <dt>安装</dt>
        <dd>{install}</dd>
        <dt>依赖</dt>
        <dd>
          {!full
            ? hidden
            : dependencies.length
              ? dependencies.join("、")
              : unknown}
        </dd>
        <dt>调用句</dt>
        <dd>
          {!full ? (
            hidden
          ) : meta.invocation ? (
            <code>{meta.invocation}</code>
          ) : (
            unknown
          )}
        </dd>
        <dt>证据</dt>
        <dd>
          {!full ? (
            hidden
          ) : meta.evidence?.length ? (
            <ul>
              {meta.evidence.map((link) => (
                <li key={link}>
                  <LinkText text={link} label="证据" />
                </li>
              ))}
            </ul>
          ) : (
            unknown
          )}
        </dd>
        <dt>登记</dt>
        <dd>
          {entry.url ? <LinkText text={entry.url} label="登记" /> : unknown}
        </dd>
        <dt>正本</dt>
        <dd>
          {!full ? (
            hidden
          ) : meta.canonical ? (
            <LinkText text={meta.canonical} label="正本" />
          ) : (
            unknown
          )}
        </dd>
      </dl>
    </section>
  );
}

/** A link shown as text with a quiet copy: not opened, not counted as use. */
function LinkText({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"" | "done" | "failed">("");
  return (
    <span className="link-text">
      <code>{text}</code>
      <button
        className="btn btn-quiet"
        aria-label={`复制${label}地址`}
        data-done={state === "done" || undefined}
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => setState("done"),
            () => setState("failed"),
          )
        }
      >
        {state === "done" ? (
          <Check aria-hidden="true" />
        ) : (
          <Copy aria-hidden="true" />
        )}
        {state === "failed" ? "复制失败，重试" : "复制"}
      </button>
    </span>
  );
}
