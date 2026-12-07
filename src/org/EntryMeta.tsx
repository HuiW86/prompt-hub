import { labels, type Entry } from "./catalog";
import { roleTitles } from "./kinds";

/**
 * Pill row for an entry: kind (optional), linked roles, work phase and usage.
 * `usage="long"` spells the count out ("已使用 N 次") for the detail header;
 * `usage="short"` keeps list rows compact.
 */
export function EntryMeta({
  entry,
  roles,
  count,
  showKind = false,
  usage = "short",
}: {
  entry: Entry;
  roles: Map<string, string>;
  count?: number;
  showKind?: boolean;
  usage?: "short" | "long";
}) {
  const names = roleTitles(entry, roles);
  if (!showKind && !names.length && !entry.phase && !count) return null;
  return (
    <span className="chips">
      {showKind && <span className="chip chip-kind">{labels[entry.kind]}</span>}
      {names.map((name) => (
        <span className="chip" key={name}>
          {name}
        </span>
      ))}
      {entry.phase && <span className="chip chip-phase">{entry.phase}</span>}
      {!!count &&
        (usage === "long" ? (
          <span className="chip chip-count">已使用 {count} 次</span>
        ) : (
          <span className="chip chip-count" title={`已使用 ${count} 次`}>
            {count} 次
          </span>
        ))}
    </span>
  );
}
