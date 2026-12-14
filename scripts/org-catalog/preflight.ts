import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  catalogLibraries,
  catalogRow,
  schemaVersion,
  sourceLibraries,
  type CatalogLibrary,
} from "../../src/org/catalog-contract.ts";

/** Secrets and variables the sync job needs; NOTION_<LIBRARY>_DATA_SOURCE_ID matches notion.ts. */
export const requiredVariables = [
  "ORG_REPO_TOKEN",
  "ORG_CATALOG_SIGNING_KEY",
  "NOTION_TOKEN",
  ...sourceLibraries.map(
    (library) => `NOTION_${library.toUpperCase()}_DATA_SOURCE_ID`,
  ),
];

/**
 * Names of required variables that are unset or blank. GitHub Actions passes an
 * unset secret or variable as an empty string, so blank counts as missing.
 * Only names are returned; values never leave this function.
 */
export function missingVariables(env: NodeJS.ProcessEnv) {
  return requiredVariables.filter((name) => !env[name]?.trim());
}

export type CatalogFileState =
  | { library: CatalogLibrary; format: "missing" }
  | { library: CatalogLibrary; format: "legacy-array"; rows: number }
  | {
      library: CatalogLibrary;
      format: "current";
      rows: number;
      generation: string;
    };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads catalog/<library>.json in an organization checkout without changing it.
 * Accepts the pre-contract flat arrays (rows with string id and title) and the
 * current versioned files; anything else is reported as invalid by name.
 */
export async function inspectCatalog(root: string) {
  const states: CatalogFileState[] = [];
  const problems: string[] = [];
  for (const library of catalogLibraries) {
    const file = `catalog/${library}.json`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(join(root, file), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        states.push({ library, format: "missing" });
        continue;
      }
      problems.push(`${file} is not readable JSON`);
      continue;
    }
    if (Array.isArray(parsed)) {
      if (
        parsed.every(
          (row) =>
            isRecord(row) &&
            typeof row.id === "string" &&
            typeof row.title === "string",
        )
      )
        states.push({ library, format: "legacy-array", rows: parsed.length });
      else
        problems.push(
          `${file} is a legacy array with rows lacking id or title`,
        );
      continue;
    }
    if (
      isRecord(parsed) &&
      parsed.schemaVersion === schemaVersion &&
      parsed.library === library &&
      typeof parsed.generation === "string" &&
      Array.isArray(parsed.rows)
    ) {
      const rows = parsed.rows;
      try {
        for (const row of rows) catalogRow(library, row);
      } catch {
        problems.push(`${file} has a row that breaks the catalog contract`);
        continue;
      }
      states.push({
        library,
        format: "current",
        rows: parsed.rows.length,
        generation: parsed.generation,
      });
      continue;
    }
    problems.push(
      `${file} matches neither the legacy array nor schemaVersion ${schemaVersion}`,
    );
  }
  const generations = new Set(
    states.flatMap((state) =>
      state.format === "current" ? [state.generation] : [],
    ),
  );
  return { states, problems, mixedGenerations: generations.size > 1 };
}

export type PreflightOptions = {
  /** Check the required secrets and variables. */
  env?: NodeJS.ProcessEnv;
  /** Destination repository visibility as reported by the GitHub API. */
  visibility?: string;
  /** Organization checkout whose existing catalog must be readable. */
  orgRepo?: string;
  /** Organization checkout holding freshly generated output to publish. */
  output?: string;
};

/**
 * Problems with freshly generated output: all eight files must exist in the
 * current contract and share one SHA-256 generation before publishing.
 */
export async function verifyOutput(root: string) {
  const catalog = await inspectCatalog(root);
  const problems = [...catalog.problems];
  const missing = catalog.states.filter((state) => state.format === "missing");
  if (missing.length)
    problems.push(
      `Generated catalog lacks: ${missing.map((state) => state.library).join(", ")}`,
    );
  const legacy = catalog.states.filter(
    (state) => state.format === "legacy-array",
  );
  if (legacy.length)
    problems.push(
      `Generated catalog still has legacy arrays: ${legacy.map((state) => state.library).join(", ")}`,
    );
  if (
    catalog.states.some(
      (state) =>
        state.format === "current" && !/^[0-9a-f]{64}$/.test(state.generation),
    )
  )
    problems.push(
      "Generated catalog has a generation that is not a SHA-256 hex digest",
    );
  if (catalog.mixedGenerations)
    problems.push("Generated catalog mixes generations");
  return problems;
}

/** Runs the requested checks; any problem means the sync must not write. */
export async function preflight(options: PreflightOptions) {
  const problems: string[] = [];
  const notes: string[] = [];
  if (options.env) {
    const missing = missingVariables(options.env);
    if (missing.length) problems.push(`Missing: ${missing.join(", ")}`);
  }
  if (options.visibility !== undefined && options.visibility !== "private")
    problems.push("Destination repository is not private");
  if (options.orgRepo !== undefined) {
    const catalog = await inspectCatalog(options.orgRepo);
    problems.push(...catalog.problems);
    const legacy = catalog.states.filter(
      (state) => state.format === "legacy-array",
    );
    if (legacy.length)
      notes.push(
        `Legacy arrays will be replaced: ${legacy.map((state) => state.library).join(", ")}`,
      );
    if (catalog.mixedGenerations)
      notes.push(
        "Existing catalog mixes generations; the next run rewrites all eight files",
      );
  }
  if (options.output !== undefined)
    problems.push(...(await verifyOutput(options.output)));
  return { problems, notes };
}

async function main() {
  const { values } = parseArgs({
    options: {
      env: { type: "boolean", default: false },
      visibility: { type: "string" },
      "org-repo": { type: "string" },
      output: { type: "string" },
    },
  });
  if (
    !values.env &&
    values.visibility === undefined &&
    !values["org-repo"] &&
    !values.output
  ) {
    console.error(
      "Usage: node scripts/org-catalog/preflight.ts [--env] [--visibility <value>] [--org-repo <path>] [--output <path>]",
    );
    return 2;
  }
  const { problems, notes } = await preflight({
    env: values.env ? process.env : undefined,
    visibility: values.visibility,
    orgRepo: values["org-repo"],
    output: values.output,
  });
  for (const note of notes) console.log(note);
  if (problems.length) {
    for (const problem of problems)
      console.error(`Preflight failed: ${problem}`);
    console.error("The catalog was not published.");
    return 1;
  }
  console.log("Preflight passed");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main();
