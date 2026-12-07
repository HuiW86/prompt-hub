import type { KeyboardEvent, ReactNode, Ref } from "react";
import { Check, Copy, ExternalLink, X } from "lucide-react";
import type { Entry } from "./catalog";
import { isNotionUrl } from "./ipc";

function CopyLabel({ copied }: { copied: boolean }) {
  return copied ? (
    <>
      <Check aria-hidden="true" />
      已复制
    </>
  ) : (
    <>
      <Copy aria-hidden="true" />
      复制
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
  const copyable = copy && entry.body ? copy : undefined;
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

/** Full text of one entry: title, one meta line, copy, Notion, body. */
export function Reader({
  entry,
  title = entry.title,
  meta,
  copied,
  copy,
  openNotion,
  close,
  closeRef,
  children,
}: {
  entry: Entry;
  title?: string;
  meta?: string;
  copied: boolean;
  copy: () => void;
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
          {entry.body && (
            <button
              className="btn btn-primary"
              data-done={copied || undefined}
              onClick={copy}
            >
              <CopyLabel copied={copied} />
            </button>
          )}
          <NotionButton entry={entry} open={openNotion} />
        </div>
      </header>
      {entry.body && <pre className="reader-body">{entry.body}</pre>}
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
