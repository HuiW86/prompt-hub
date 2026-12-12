import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  cleanPrompts,
  defaultFilterOptions,
  defaultGroupOptions,
  groupPrompts,
  mergeCorpus,
  parseClaudeAiExport,
  parseClaudeCodeHistory,
  renderCandidates,
  type PromptRecord,
  type RawPrompt,
} from "./harvest.ts";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function expandHome(p: string): string {
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

if (hasFlag("--help")) {
  console.log(
    "Usage: pnpm org:harvest [--workdir <dir>] [--history <history.jsonl>] [--no-history]\n" +
      "                        [--claude-export <conversations.json or folder>]\n" +
      "                        [--min-days 2] [--threshold 0.4] [--no-gitleaks]",
  );
  process.exit(0);
}

const workdir = resolve(
  expandHome(arg("--workdir") ?? "~/.prompt-hub/harvest"),
);
const historyPath = resolve(
  expandHome(arg("--history") ?? "~/.claude/history.jsonl"),
);
const exportArg = arg("--claude-export");
const minDays = Number(arg("--min-days") ?? defaultGroupOptions.minDays);
const threshold = Number(arg("--threshold") ?? defaultGroupOptions.threshold);

/** Refuse a work directory inside any git working tree: raw prompts must not be committed. */
function insideGitRepo(dir: string): string | undefined {
  let current = dir;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

const repo = insideGitRepo(workdir);
if (repo) {
  console.error(
    `Refusing to write raw prompts inside a git repository (${repo}). Choose a --workdir outside any repository.`,
  );
  process.exit(1);
}
await mkdir(workdir, { recursive: true, mode: 0o700 });

const corpusPath = join(workdir, "prompts.jsonl");
const statePath = join(workdir, "state.json");

type State = { historyAfter?: string };
const state: State = existsSync(statePath)
  ? (JSON.parse(await readFile(statePath, "utf8")) as State)
  : {};

const raws: RawPrompt[] = [];
let malformed = 0;
let historyLatest = state.historyAfter;

if (!hasFlag("--no-history")) {
  if (existsSync(historyPath)) {
    const parsed = parseClaudeCodeHistory(
      await readFile(historyPath, "utf8"),
      state.historyAfter,
    );
    raws.push(...parsed.prompts);
    malformed += parsed.malformed;
    for (const p of parsed.prompts) {
      if (!historyLatest || p.at > historyLatest) historyLatest = p.at;
    }
    console.log(
      `Claude Code history: ${parsed.prompts.length} new prompt(s) since ${state.historyAfter ?? "the beginning"}`,
    );
  } else {
    console.log(`Claude Code history not found at ${historyPath}; skipped.`);
  }
}

if (exportArg) {
  let exportPath = resolve(expandHome(exportArg));
  if ((await stat(exportPath)).isDirectory()) {
    exportPath = join(exportPath, "conversations.json");
  }
  const parsed = parseClaudeAiExport(await readFile(exportPath, "utf8"));
  raws.push(...parsed.prompts);
  malformed += parsed.malformed;
  console.log(`claude.ai export: ${parsed.prompts.length} message(s) you sent`);
}

/** Run gitleaks over the raw prompts when installed; returns flagged indexes or a status. */
async function gitleaksScan(
  prompts: RawPrompt[],
): Promise<{ status: string; flagged: Set<number> }> {
  const flagged = new Set<number>();
  if (hasFlag("--no-gitleaks")) return { status: "disabled", flagged };
  const probe = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    return { status: "not installed (built-in rules only)", flagged };
  }
  if (prompts.length === 0) return { status: "used", flagged };
  const dir = await mkdtemp(join(tmpdir(), "prompt-harvest-"));
  try {
    const input = join(dir, "prompts.txt");
    const report = join(dir, "report.json");
    // One JSON string per line keeps line numbers aligned with prompt indexes.
    await writeFile(
      input,
      prompts.map((p) => JSON.stringify(p.text)).join("\n"),
      { mode: 0o600 },
    );
    const run = spawnSync(
      "gitleaks",
      [
        "dir",
        input,
        "--no-banner",
        "--redact",
        "--exit-code",
        "0",
        "--report-format",
        "json",
        "--report-path",
        report,
      ],
      { encoding: "utf8" },
    );
    if (run.status !== 0 || !existsSync(report)) {
      return {
        status: `failed (exit ${run.status ?? "?"}; built-in rules only)`,
        flagged,
      };
    }
    const findings = JSON.parse(await readFile(report, "utf8")) as {
      StartLine?: number;
    }[];
    for (const f of findings ?? []) {
      if (typeof f.StartLine === "number") flagged.add(f.StartLine - 1);
    }
    return { status: `used (${flagged.size} prompt(s) flagged)`, flagged };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const scan = await gitleaksScan(raws);
const { records, stats } = cleanPrompts(
  raws,
  defaultFilterOptions,
  scan.flagged,
);

const existing: PromptRecord[] = existsSync(corpusPath)
  ? (await readFile(corpusPath, "utf8"))
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as PromptRecord)
  : [];
const { corpus, added } = mergeCorpus(existing, records);

await writeFile(
  corpusPath,
  corpus.map((r) => JSON.stringify(r)).join("\n") + (corpus.length ? "\n" : ""),
  { mode: 0o600 },
);

const groups = groupPrompts(corpus, {
  ...defaultGroupOptions,
  minDays,
  threshold,
});
const generatedAt = new Date().toISOString();
await writeFile(
  join(workdir, "candidates.json"),
  JSON.stringify({ generatedAt, corpusSize: corpus.length, groups }, null, 2),
  { mode: 0o600 },
);
await writeFile(
  join(workdir, "candidates.md"),
  renderCandidates(groups, { generatedAt, corpusSize: corpus.length }),
  { mode: 0o600 },
);
await writeFile(
  statePath,
  JSON.stringify({ historyAfter: historyLatest }, null, 2),
  { mode: 0o600 },
);

console.log(
  [
    `gitleaks: ${scan.status}`,
    `Kept ${stats.kept}; dropped ${stats.command} command(s), ${stats["too-short"]} too short, ${stats["too-long"]} too long, ${stats.pasted} with pasted blocks, ${stats.secret} with secrets; ${malformed} malformed`,
    `Corpus: ${corpus.length} prompt(s) (${added} new)`,
    `Candidates: ${groups.length} group(s) seen on ≥${minDays} days → ${join(workdir, "candidates.md")}`,
  ].join("\n"),
);
