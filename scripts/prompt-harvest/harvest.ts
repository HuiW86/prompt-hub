import { createHash } from "node:crypto";

/** One prompt the user sent, after filtering and redaction. */
export type PromptRecord = {
  id: string;
  source: "claude-code" | "claude-ai";
  text: string;
  /** ISO 8601 timestamp. */
  at: string;
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  /** Last path segment of the Claude Code project, if any. */
  project?: string;
  /** claude.ai conversation id, if any. */
  conversation?: string;
};

export type RawPrompt = Omit<PromptRecord, "id" | "day">;

export type DropReason =
  | "command"
  | "too-short"
  | "too-long"
  | "pasted"
  | "secret";

export type FilterOptions = {
  minChars: number;
  maxChars: number;
};

export const defaultFilterOptions: FilterOptions = {
  minChars: 10,
  maxChars: 2000,
};

// ---------- Sources ----------

function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function toIso(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return undefined;
}

function lastSegment(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.at(-1);
}

/**
 * Parse Claude Code's ~/.claude/history.jsonl: one JSON object per line with
 * the typed prompt in `display`, a millisecond `timestamp` and the `project` path.
 * Entries at or before `afterIso` are skipped for incremental runs.
 */
export function parseClaudeCodeHistory(
  content: string,
  afterIso?: string,
): { prompts: RawPrompt[]; malformed: number } {
  const prompts: RawPrompt[] = [];
  let malformed = 0;
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      malformed++;
      continue;
    }
    const text = stringField(entry.display);
    const at = toIso(entry.timestamp);
    if (text === undefined || at === undefined) {
      malformed++;
      continue;
    }
    if (afterIso && at <= afterIso) continue;
    prompts.push({
      source: "claude-code",
      text,
      at,
      project: lastSegment(stringField(entry.project)),
    });
  }
  return { prompts, malformed };
}

type ClaudeAiBlock = { type?: unknown; text?: unknown };

/**
 * Parse a claude.ai data export's conversations.json. Only messages with
 * `sender: "human"` are kept, and only their `text` content blocks; messages
 * that carry nothing but tool results are skipped.
 */
export function parseClaudeAiExport(content: string): {
  prompts: RawPrompt[];
  malformed: number;
} {
  const data = JSON.parse(content) as unknown;
  if (!Array.isArray(data)) {
    throw new Error("conversations.json must be a JSON array");
  }
  const prompts: RawPrompt[] = [];
  let malformed = 0;
  for (const conv of data as Record<string, unknown>[]) {
    const conversation = stringField(conv?.uuid);
    const messages = conv?.chat_messages;
    if (!Array.isArray(messages)) {
      malformed++;
      continue;
    }
    for (const msg of messages as Record<string, unknown>[]) {
      if (msg?.sender !== "human") continue;
      const at = toIso(msg.created_at) ?? toIso(conv.created_at);
      if (!at) {
        malformed++;
        continue;
      }
      let text: string | undefined;
      if (Array.isArray(msg.content)) {
        const parts = (msg.content as ClaudeAiBlock[])
          .filter((b) => b?.type === "text" && typeof b.text === "string")
          .map((b) => b.text as string);
        text = parts.length > 0 ? parts.join("\n") : undefined;
      }
      // Older exports carry the message body in `text` only.
      if (text === undefined && !Array.isArray(msg.content)) {
        text = stringField(msg.text);
      }
      if (text === undefined) continue;
      prompts.push({ source: "claude-ai", text, at, conversation });
    }
  }
  return { prompts, malformed };
}

// ---------- Filter ----------

const pastedPlaceholder = /\[Pasted text #\d+[^\]]*\]/;
const imagePlaceholder = /\[Image #\d+\]/g;

function charCount(text: string): number {
  return [...text].length;
}

/** Returns the cleaned text, or the reason the prompt is dropped. */
export function filterPrompt(
  text: string,
  options: FilterOptions = defaultFilterOptions,
): { text: string } | { drop: DropReason } {
  const trimmed = text.replace(imagePlaceholder, "").trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("!")) {
    return { drop: "command" };
  }
  if (pastedPlaceholder.test(trimmed)) return { drop: "pasted" };
  const n = charCount(trimmed);
  if (n < options.minChars) return { drop: "too-short" };
  if (n > options.maxChars) return { drop: "too-long" };
  return { text: trimmed };
}

// ---------- Redaction ----------

/** Secret formats; a hit drops the whole prompt. Patterns follow common gitleaks rules. */
export const secretPatterns: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{20,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:ntn|secret)_[A-Za-z0-9]{30,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /(?:password|passwd|pwd|token|secret|api[_-]?key|密码|口令|令牌|密钥)\s*[:=：]\s*\S{6,}/i,
];

export function hasSecret(text: string): boolean {
  return secretPatterns.some((re) => re.test(text));
}

const personalPatterns: readonly [RegExp, string][] = [
  // ID card numbers before phone numbers: an ID contains 11-digit runs.
  [/(?<![0-9Xx])\d{17}[\dXx](?![0-9Xx])/g, "【身份证号】"],
  [/(?<!\d)1[3-9]\d{9}(?!\d)/g, "【手机号】"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "【邮箱】"],
];

/** Mask personal information that rules can recognise. Names are left to human review. */
export function maskPersonalInfo(text: string): string {
  let out = text;
  for (const [re, label] of personalPatterns) out = out.replace(re, label);
  return out;
}

// ---------- Records ----------

export function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function recordId(raw: RawPrompt): string {
  return createHash("sha256")
    .update(`${raw.source}\u0000${raw.at}\u0000${raw.text}`)
    .digest("hex")
    .slice(0, 16);
}

export type CleanStats = Record<DropReason, number> & { kept: number };

export function emptyStats(): CleanStats {
  return {
    kept: 0,
    command: 0,
    "too-short": 0,
    "too-long": 0,
    pasted: 0,
    secret: 0,
  };
}

/**
 * Filter, drop secrets and mask personal info. `extraSecretIndexes` are
 * indexes into `raws` flagged by an external scanner such as gitleaks.
 */
export function cleanPrompts(
  raws: RawPrompt[],
  options: FilterOptions = defaultFilterOptions,
  extraSecretIndexes: ReadonlySet<number> = new Set(),
): { records: PromptRecord[]; stats: CleanStats } {
  const stats = emptyStats();
  const records: PromptRecord[] = [];
  raws.forEach((raw, index) => {
    const filtered = filterPrompt(raw.text, options);
    if ("drop" in filtered) {
      stats[filtered.drop]++;
      return;
    }
    if (extraSecretIndexes.has(index) || hasSecret(filtered.text)) {
      stats.secret++;
      return;
    }
    const text = maskPersonalInfo(filtered.text);
    records.push({
      ...raw,
      id: recordId(raw),
      text,
      day: localDay(raw.at),
    });
    stats.kept++;
  });
  return { records, stats };
}

/** Merge new records into the corpus by id, keeping time order. */
export function mergeCorpus(
  existing: PromptRecord[],
  incoming: PromptRecord[],
): { corpus: PromptRecord[]; added: number } {
  const seen = new Set(existing.map((r) => r.id));
  const fresh = incoming.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
  const corpus = [...existing, ...fresh].sort((a, b) =>
    a.at < b.at ? -1 : a.at > b.at ? 1 : 0,
  );
  return { corpus, added: fresh.length };
}

// ---------- Grouping ----------

/** Character trigrams over letters and digits only; works for Chinese without segmentation. */
export function trigrams(text: string): Set<string> {
  const chars = [...text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")];
  const grams = new Set<string>();
  if (chars.length < 3) {
    if (chars.length > 0) grams.add(chars.join(""));
    return grams;
  }
  for (let i = 0; i + 3 <= chars.length; i++) {
    grams.add(chars.slice(i, i + 3).join(""));
  }
  return grams;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const g of small) if (large.has(g)) shared++;
  return shared / (a.size + b.size - shared);
}

export type GroupOptions = {
  /** Minimum trigram Jaccard similarity to the group's first prompt. */
  threshold: number;
  /** A group must span at least this many distinct days. */
  minDays: number;
  /** Samples kept per group. */
  samples: number;
  /** Sample length cap in characters. */
  sampleChars: number;
};

export const defaultGroupOptions: GroupOptions = {
  threshold: 0.4,
  minDays: 2,
  samples: 3,
  sampleChars: 300,
};

export type CandidateGroup = {
  count: number;
  days: number;
  firstDay: string;
  lastDay: string;
  sources: PromptRecord["source"][];
  projects: string[];
  samples: string[];
};

function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max).join("")}…`;
}

/**
 * Greedy grouping: each prompt joins the most similar existing group whose
 * first prompt is at or above the threshold, else starts a new group.
 * Only groups seen on at least `minDays` distinct days are returned,
 * most-days first.
 */
export function groupPrompts(
  records: PromptRecord[],
  options: GroupOptions = defaultGroupOptions,
): CandidateGroup[] {
  const groups: { rep: Set<string>; members: PromptRecord[] }[] = [];
  for (const record of records) {
    const grams = trigrams(record.text);
    let best: (typeof groups)[number] | undefined;
    let bestScore = options.threshold;
    for (const group of groups) {
      const score = jaccard(grams, group.rep);
      if (score >= bestScore) {
        best = group;
        bestScore = score;
      }
    }
    if (best) best.members.push(record);
    else groups.push({ rep: grams, members: [record] });
  }

  const candidates: CandidateGroup[] = [];
  for (const { members } of groups) {
    const days = [...new Set(members.map((m) => m.day))].sort();
    if (days.length < options.minDays) continue;
    const samples: string[] = [];
    const seenText = new Set<string>();
    for (const m of [...members].reverse()) {
      const key = m.text.replace(/\s+/g, " ");
      if (seenText.has(key)) continue;
      seenText.add(key);
      samples.push(truncate(m.text, options.sampleChars));
      if (samples.length >= options.samples) break;
    }
    candidates.push({
      count: members.length,
      days: days.length,
      firstDay: days[0],
      lastDay: days.at(-1)!,
      sources: [...new Set(members.map((m) => m.source))].sort(),
      projects: [
        ...new Set(members.flatMap((m) => (m.project ? [m.project] : []))),
      ].sort(),
      samples,
    });
  }
  return candidates.sort(
    (a, b) =>
      b.days - a.days ||
      b.count - a.count ||
      (a.lastDay < b.lastDay ? 1 : a.lastDay > b.lastDay ? -1 : 0),
  );
}

// ---------- Report ----------

export function renderCandidates(
  groups: CandidateGroup[],
  meta: { generatedAt: string; corpusSize: number },
): string {
  const lines = [
    "# 对话记录里反复出现的提示词（候选）",
    "",
    `生成时间：${meta.generatedAt}；语料 ${meta.corpusSize} 条；候选 ${groups.length} 组。`,
    "",
    "每组按出现的天数排序。样例已过滤密钥、遮盖手机号、身份证号和邮箱；客户名等仍需人工检查。",
    "",
  ];
  groups.forEach((g, i) => {
    const where = [
      g.sources.join("、"),
      g.projects.length > 0 ? `项目 ${g.projects.join("、")}` : "",
    ]
      .filter(Boolean)
      .join("；");
    lines.push(
      `## 候选 ${i + 1}`,
      "",
      `出现 ${g.count} 次，跨 ${g.days} 天（${g.firstDay} 至 ${g.lastDay}）；来源：${where}`,
      "",
    );
    for (const s of g.samples) {
      lines.push(`> ${s.replace(/\n/g, "\n> ")}`, "");
    }
  });
  return lines.join("\n");
}
