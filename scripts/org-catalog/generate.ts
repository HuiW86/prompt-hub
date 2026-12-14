import { createHash, randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import {
  catalogFields,
  catalogLibraries,
  catalogRow,
  raciMarks,
  record,
  schemaVersion,
  sourceLibraries,
  validateLegacyIds,
  type CatalogLibrary,
  type FieldSpec,
  type SourceLibrary,
} from "../../src/org/catalog-contract.ts";
import {
  blockedSkills,
  isWithdrawn,
  lines,
} from "../../src/org/skill-policy.ts";
import { normalizePromptRoles } from "./role-relation.ts";
export { phases } from "../../src/org/catalog-contract.ts";

type CatalogRow = {
  id: string;
  url: string;
  properties: Record<string, unknown>;
  raci?: Record<string, string>;
};
type CatalogRows = Record<CatalogLibrary, CatalogRow[]>;

const compare = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;
const json = (data: unknown) => `${JSON.stringify(data, null, 2)}\n`;
const canonicalId = (id: string) => id.replace(/-/g, "").toLowerCase();

function propertyValue(
  property: Record<string, unknown>,
  type: string,
  context: string,
) {
  const value = property[type];
  if (type === "select") {
    if (value === null) return null;
    if (typeof record(value)?.name === "string") return record(value)?.name;
  } else if (type === "number") {
    if (value === null || typeof value === "number") return value;
  } else if (Array.isArray(value)) {
    if (type === "relation") {
      if (property.has_more !== false)
        throw Error(`${context}: incomplete relation`);
      const ids = value.map((part) => record(part)?.id);
      if (
        ids.every((id): id is string => typeof id === "string" && !!id.trim())
      )
        return ids.map(canonicalId).sort(compare);
    } else {
      const segments = value.map((part) => record(part)?.plain_text);
      if (segments.every((part): part is string => typeof part === "string"))
        return segments.join("");
    }
  }
  throw Error(`${context}: invalid ${type} value`);
}

/** Reads every source library into rows keyed by the Notion field names. */
function readSources(snapshot: unknown) {
  const input = record(normalizePromptRoles(snapshot));
  const source = record(input?.libraries);
  if (input?.schemaVersion !== schemaVersion || !source)
    throw Error("Unsupported Notion snapshot version");
  const sourceIds = {} as Record<SourceLibrary, string>;
  for (const library of sourceLibraries) {
    const id = record(source[library])?.id;
    if (typeof id !== "string" || !id.trim())
      throw Error(`${library}: missing data source, schema or pages`);
    sourceIds[library] = canonicalId(id);
  }
  const ids = new Set<string>();
  const rows = {} as Record<SourceLibrary, CatalogRow[]>;
  for (const library of sourceLibraries) {
    const database = record(source[library]);
    const schema = record(database?.properties);
    if (!schema || !Array.isArray(database?.pages))
      throw Error(`${library}: missing data source, schema or pages`);
    const fields: [string, FieldSpec][] = [];
    for (const [name, spec] of Object.entries(
      catalogFields[library] as Record<string, FieldSpec>,
    )) {
      const field = record(schema[name]);
      if (field === undefined && spec.optional) continue;
      if (field?.type !== spec.type)
        throw Error(`${library}: expected field ${name} of type ${spec.type}`);
      if (spec.type === "relation") {
        const target = record(field.relation)?.data_source_id;
        if (
          typeof target !== "string" ||
          canonicalId(target) !== sourceIds[spec.target!]
        )
          throw Error(
            `${library}: ${name} must reference the ${spec.target} data source`,
          );
      }
      fields.push([name, spec]);
    }
    rows[library] = [];
    for (const value of database.pages) {
      const page = record(value);
      const data = record(page?.properties);
      if (
        !page ||
        !data ||
        typeof page.id !== "string" ||
        !page.id.trim() ||
        typeof page.url !== "string" ||
        page.archived ||
        page.in_trash
      )
        throw Error(`${library}: invalid page or page properties`);
      const id = canonicalId(page.id);
      if (ids.has(id)) throw Error(`${library}/${id}: duplicate page ID`);
      ids.add(id);
      const properties: CatalogRow["properties"] = {};
      for (const [name, spec] of fields) {
        const field = record(data[name]);
        const context = `${library}/${id}/${name}`;
        if (field?.type !== spec.type)
          throw Error(`${context}: expected ${spec.type}`);
        properties[name] = propertyValue(field, spec.type, context);
      }
      rows[library].push({ id, url: page.url, properties });
    }
  }
  // Every relation must resolve to a page of its target library.
  const known = Object.fromEntries(
    sourceLibraries.map((library) => [
      library,
      new Set(rows[library].map((row) => row.id)),
    ]),
  ) as Record<SourceLibrary, Set<string>>;
  for (const library of sourceLibraries)
    for (const [name, spec] of Object.entries(
      catalogFields[library] as Record<string, FieldSpec>,
    )) {
      if (spec.type !== "relation") continue;
      for (const row of rows[library])
        for (const target of (row.properties[name] as string[] | undefined) ??
          [])
          if (!known[spec.target!].has(target))
            throw Error(
              `${library}/${row.id}: unresolved ${name} relation ${target}`,
            );
    }
  return rows;
}

/** RACI rows become roles[].raci: stage ID → R / A / C / I. */
function raciByRole(rows: CatalogRow[]) {
  const byRole = new Map<string, Record<string, string>>();
  for (const row of rows) {
    const [role, ...extraRoles] = row.properties.角色 as string[];
    const [stage, ...extraStages] = row.properties.阶段 as string[];
    const mark = raciMarks[row.properties.关系 as string];
    if (!role || !stage || !mark || extraRoles.length || extraStages.length)
      throw Error(
        `raci/${row.id}: needs exactly one 角色, one 阶段 and a 关系`,
      );
    const raci = byRole.get(role) ?? {};
    if (raci[stage] && raci[stage] !== mark)
      throw Error(`raci/${row.id}: conflicting 关系 for one role and stage`);
    raci[stage] = mark;
    byRole.set(role, raci);
  }
  return byRole;
}

/** Libraries whose rows can be taken; a withdrawn row there is not output. */
const withdrawable = ["prompts", "skills", "resources"] as const;
type Withdrawable = (typeof withdrawable)[number];
/** Skill relations whose withdrawn target withdraws the skill, by target library. */
const cascadeFields = { 来源提示词: "prompts", 依赖资源: "resources" } as const;
type CascadeField = keyof typeof cascadeFields;

/**
 * Status evidence for rows this generation leaves out on purpose. `direct`:
 * pages of that library whose own 状态 or 启用状态 withdraws them. `cascaded`:
 * skills left out only because a relation names a directly withdrawn page,
 * with the relations they carry in this snapshot.
 */
type Withdrawals = {
  direct: Record<Withdrawable, Set<string>>;
  cascaded: Map<string, Record<CascadeField, string[]>>;
};

/**
 * ADR-044 withdrawal and reference rules over generated rows. Returns notes
 * for the change log (dropped rows, duplicate 依赖 lines) and the withdrawal
 * evidence the deletion limit may exempt.
 */
function applySkillPolicy(rows: CatalogRows) {
  const notes: string[] = [];
  const withdrawals: Withdrawals = {
    direct: { prompts: new Set(), skills: new Set(), resources: new Set() },
    cascaded: new Map(),
  };
  const title = (row: CatalogRow) => String(row.properties.名称);
  for (const library of withdrawable)
    rows[library] = rows[library].filter((row) => {
      const withdrawn = isWithdrawn(
        row.properties.状态 as string | undefined,
        row.properties.启用状态 as string | undefined,
      );
      if (withdrawn) {
        withdrawals.direct[library].add(row.id);
        notes.push(
          `! ${library}: ${title(row)} (${row.id}) withdrawn, not output`,
        );
      }
      return !withdrawn;
    });
  const relations = (row: CatalogRow) =>
    Object.fromEntries(
      Object.keys(cascadeFields).map((field) => [
        field,
        (row.properties[field] as string[] | undefined) ?? [],
      ]),
    ) as Record<CascadeField, string[]>;
  const refs = (row: CatalogRow) => [
    ...((row.properties.来源提示词 as string[] | undefined) ?? []),
    ...((row.properties.依赖资源 as string[] | undefined) ?? []),
  ];
  // A skill citing a withdrawn skill is withdrawn too, so repeat to a fixpoint.
  for (;;) {
    const blocked = blockedSkills(
      rows.skills.map((row) => ({ id: row.id, refs: refs(row) })),
      new Set(sourceLibrariesOutput(rows).map((row) => row.id)),
    );
    if (!blocked.size) break;
    rows.skills = rows.skills.filter((row) => {
      if (blocked.has(row.id)) {
        withdrawals.cascaded.set(row.id, relations(row));
        notes.push(
          `! skills: ${title(row)} (${row.id}) cites withdrawn 来源提示词 or 依赖资源, not output`,
        );
      }
      return !blocked.has(row.id);
    });
  }
  // ADR-044 §5.2 rule 7: a 依赖 line naming a 依赖资源 target is a duplicate.
  const names = new Map(
    sourceLibrariesOutput(rows).map((row) => [row.id, title(row)]),
  );
  for (const row of rows.skills) {
    const text = row.properties.依赖;
    if (typeof text !== "string") continue;
    const related = new Set(
      ((row.properties.依赖资源 as string[] | undefined) ?? []).map(
        (id) => names.get(id) ?? "",
      ),
    );
    const kept = lines(text).filter((line) => {
      if (!related.has(line)) return true;
      notes.push(
        `! skills: ${title(row)} (${row.id}) 依赖 line "${line}" duplicates 依赖资源; delete it in Notion`,
      );
      return false;
    });
    row.properties.依赖 = kept.join("\n");
  }
  validateLegacyIds(
    new Set(sourceLibrariesOutput(rows).map((row) => row.id)),
    rows.skills.map((row) => catalogRow("skills", row)),
  );
  return { notes, withdrawals };
}

/**
 * Why a row of the previous catalog may leave without counting against the
 * deletion limit, or undefined when nothing proves it was withdrawn. Only a
 * page of the same library with the same ID and a withdrawing status proves a
 * withdrawal; a missing page never does. A skill left out for a withdrawn
 * relation counts only when the previous catalog already carried that same
 * relation and this snapshot still does.
 */
function withdrawalProof(
  withdrawals: Withdrawals,
  library: CatalogLibrary,
  id: string,
  before: Record<string, unknown> | undefined,
) {
  if ((withdrawable as readonly string[]).includes(library))
    if (withdrawals.direct[library as Withdrawable].has(id)) return "withdrawn";
  const now = library === "skills" && withdrawals.cascaded.get(id);
  if (!now || !before) return undefined;
  for (const [field, target] of Object.entries(cascadeFields) as [
    CascadeField,
    Withdrawable,
  ][]) {
    const old = before[field];
    if (
      Array.isArray(old) &&
      old.some(
        (ref) =>
          typeof ref === "string" &&
          now[field].includes(ref) &&
          withdrawals.direct[target].has(ref),
      )
    )
      return "cites a withdrawn page";
  }
  return undefined;
}

const sourceLibrariesOutput = (rows: CatalogRows) =>
  catalogLibraries.flatMap((library) => rows[library]);

export function generateCatalog(snapshot: unknown): CatalogRows {
  return buildCatalog(snapshot).rows;
}

function buildCatalog(snapshot: unknown) {
  const source = readSources(snapshot);
  const pick = (row: CatalogRow, library: CatalogLibrary) => {
    const names = Object.keys(
      library === "stages"
        ? Object.fromEntries(
            Object.entries(catalogFields.stages).filter(
              ([, spec]) => !(spec as FieldSpec).gate,
            ),
          )
        : catalogFields[library as SourceLibrary],
    );
    return {
      ...row,
      properties: Object.fromEntries(
        names
          .filter((name) => name in row.properties)
          .map((name) => [name, row.properties[name]]),
      ),
    };
  };
  const raci = raciByRole(source.raci);
  const stageOrder = new Map(
    source.stages.map((row) => [
      row.id,
      typeof row.properties.顺序 === "number"
        ? row.properties.顺序
        : Number.MAX_SAFE_INTEGER,
    ]),
  );
  const byStageOrder = (ids: string[]) =>
    [...ids].sort(
      (left, right) =>
        stageOrder.get(left)! - stageOrder.get(right)! || compare(left, right),
    );
  const rows = {} as CatalogRows;
  for (const library of catalogLibraries) {
    if (library === "gates") {
      rows.gates = source.stages.map((stage) => {
        const level = stage.properties.自主度等级;
        const properties: Record<string, unknown> = {
          名称: `${stage.properties.名称} · 出口门${level ? `（${level}）` : ""}`,
          阶段: [stage.id],
        };
        for (const [name, spec] of Object.entries(catalogFields.stages))
          if ((spec as FieldSpec).gate)
            properties[name] = stage.properties[name];
        return { id: `gate-${stage.id}`, url: stage.url, properties };
      });
    } else {
      rows[library] = source[library].map((row) => pick(row, library));
    }
    if (library === "roles")
      for (const row of rows.roles) {
        const marks = raci.get(row.id) ?? {};
        row.raci = Object.fromEntries(
          byStageOrder(Object.keys(marks)).map((stage) => [
            stage,
            marks[stage],
          ]),
        );
      }
    if (library === "flows")
      for (const row of rows.flows)
        for (const name of ["入口阶段", "经过阶段"])
          row.properties[name] = byStageOrder(row.properties[name] as string[]);
    rows[library].sort((left, right) => compare(left.id, right.id));
    for (const row of rows[library]) catalogRow(library, row);
  }
  const { notes, withdrawals } = applySkillPolicy(rows);
  return { rows, notes, withdrawals };
}

/** Previous rows by ID with a title for the change log; accepts the pre-contract arrays. */
async function previousRows(root: string, library: CatalogLibrary) {
  let raw: string;
  try {
    raw = await readFile(join(root, "catalog", `${library}.json`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed))
    return parsed.map((value) => {
      const row = record(value);
      if (typeof row?.id !== "string" || typeof row.title !== "string")
        throw Error(`${library}: invalid previous catalog file`);
      return {
        id: row.id,
        title: row.title,
        json: "",
        properties: undefined,
      };
    });
  const file = record(parsed);
  if (
    file?.schemaVersion !== schemaVersion ||
    file.library !== library ||
    !Array.isArray(file.rows)
  )
    throw Error(`${library}: invalid previous catalog file`);
  return file.rows.map((row) => {
    const fields = catalogRow(library, row);
    return {
      id: fields.id,
      title: fields.title,
      json: json(row),
      properties: record(record(row)?.properties),
    };
  });
}

/** The normal sync would drop rows nothing proves were withdrawn. */
class DeletionLimitError extends Error {}

/**
 * Writes the catalog from a Notion snapshot. Without `withdrawalPlan` this is
 * the normal sync: any deletion limit failure refuses the whole run. With it,
 * the outcome is also written there as JSON outside the org repo, and a run
 * the deletion limit refuses may instead publish the previous complete
 * catalog minus only the rows this snapshot proves were withdrawn (#106).
 */
export async function writeCatalog(
  snapshot: unknown,
  root: string,
  commitMessage?: string,
  withdrawalPlan?: string,
) {
  if (withdrawalPlan) await checkPlanPath(withdrawalPlan, root);
  const { rows, notes, withdrawals } = buildCatalog(snapshot);
  const changes: string[] = [];
  try {
    for (const library of catalogLibraries) {
      const previous = await previousRows(root, library);
      const old = new Map(previous.map((row) => [row.id, row]));
      const next = new Set(rows[library].map((row) => row.id));
      const removed = previous
        .filter((row) => !next.has(row.id))
        .map((row) => ({
          ...row,
          proof: withdrawalProof(withdrawals, library, row.id, row.properties),
        }));
      // Withdrawn rows leave freely; every other missing row is counted against
      // the old rows that remain, so withdrawals never widen the allowance.
      const missing = removed.filter((row) => !row.proof).length;
      const remaining = previous.length - (removed.length - missing);
      if (missing > remaining / 5)
        throw new DeletionLimitError(
          `${library}: deletion limit exceeded (${missing}/${remaining} rows missing without withdrawal evidence, max 20%; ${removed.length - missing} withdrawn not counted)`,
        );
      for (const row of removed)
        changes.push(
          `- ${library}: ${row.title} (${row.id})${row.proof ? `, ${row.proof}` : ""}`,
        );
      for (const row of rows[library]) {
        const before = old.get(row.id);
        if (!before || before.json !== json(row))
          changes.push(
            `${before ? "~" : "+"} ${library}: ${catalogRow(library, row).title} (${row.id})`,
          );
      }
    }
  } catch (error) {
    if (!withdrawalPlan || !(error instanceof DeletionLimitError)) throw error;
    return withdrawOnly(
      root,
      withdrawals,
      error,
      commitMessage,
      withdrawalPlan,
    );
  }
  const generation = await publish(
    root,
    rows,
    "sync Notion",
    [...changes, ...notes],
    commitMessage,
  );
  if (withdrawalPlan)
    await writePlan(withdrawalPlan, {
      schemaVersion: 1,
      mode: "normal",
      generation,
    });
}

/** Stages every library, then moves them over the catalog; returns the generation. */
async function publish(
  root: string,
  rows: Record<CatalogLibrary, unknown[]>,
  subject: string,
  lines: string[],
  commitMessage?: string,
) {
  const generation = createHash("sha256").update(json(rows)).digest("hex");
  await mkdir(root, { recursive: true });
  const staged = await mkdtemp(join(root, ".catalog-"));
  try {
    for (const library of catalogLibraries) {
      await writeFile(
        join(staged, `${library}.json`),
        json({
          schemaVersion,
          library,
          generation,
          rows: rows[library],
        }),
      );
    }
    if (commitMessage)
      await writeFile(
        commitMessage,
        `chore(catalog): ${subject}\n\n${lines.join("\n")}\n`,
      );
    const catalog = join(root, "catalog");
    await mkdir(catalog, { recursive: true });
    for (const library of catalogLibraries)
      await rename(
        join(staged, `${library}.json`),
        join(catalog, `${library}.json`),
      );
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
  return generation;
}

type Plan =
  | { schemaVersion: 1; mode: "normal"; generation: string }
  | {
      schemaVersion: 1;
      mode: "withdrawal-only";
      previousGeneration: string;
      generation: string;
    };

/** The path with every existing ancestor resolved through symlinks. */
async function realPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    const parent = dirname(path);
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || parent === path)
      throw error;
    return join(await realPath(parent), basename(path));
  }
}

const inside = (root: string, path: string) => {
  const rest = relative(root, path);
  return (
    !rest ||
    (rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest))
  );
};

/**
 * The plan must be a new file outside the org repo, also once symlinks are
 * resolved: an existing file there is never removed or replaced, so a plan
 * left at that path can only come from a run that succeeded.
 */
async function checkPlanPath(plan: string, root: string) {
  if (
    inside(resolve(root), resolve(plan)) ||
    inside(await realPath(resolve(root)), await realPath(resolve(plan)))
  )
    throw Error("--withdrawal-plan must be outside the org repo");
  const existing = await lstat(plan).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing) throw Error("--withdrawal-plan must name a new file");
}

/**
 * Written last, so it names only a catalog already in place: through a
 * temporary file of its own, created exclusively, then linked to the plan
 * path, which fails rather than replace a file that appeared meanwhile.
 */
async function writePlan(plan: string, data: Plan) {
  const partial = join(
    dirname(plan),
    `.${basename(plan)}.${randomUUID()}.partial`,
  );
  await writeFile(partial, json(data), { flag: "wx" });
  try {
    await link(partial, plan);
  } finally {
    await unlink(partial);
  }
}

/**
 * The previous catalog, all eight libraries of one generation whose rows
 * still hash to it: anything else is not the catalog that was signed.
 */
async function previousCatalog(root: string) {
  const rows = {} as Record<CatalogLibrary, unknown[]>;
  const generations = new Set<unknown>();
  for (const library of catalogLibraries) {
    let file: Record<string, unknown> | undefined;
    try {
      file = record(
        JSON.parse(
          await readFile(join(root, "catalog", `${library}.json`), "utf8"),
        ),
      );
    } catch {
      file = undefined;
    }
    if (
      file?.schemaVersion !== schemaVersion ||
      file.library !== library ||
      typeof file.generation !== "string" ||
      !Array.isArray(file.rows)
    )
      throw Error(
        `withdrawal-only: ${library} is not a complete previous catalog`,
      );
    for (const row of file.rows) catalogRow(library, row);
    generations.add(file.generation);
    rows[library] = file.rows;
  }
  const [generation] = generations;
  if (
    generations.size !== 1 ||
    createHash("sha256").update(json(rows)).digest("hex") !== generation
  )
    throw Error(
      "withdrawal-only: previous catalog is not one intact generation",
    );
  return { generation: generation as string, rows };
}

/**
 * The previous catalog minus the rows this snapshot proves were withdrawn:
 * a withdrawn page of the same library and ID, or a skill whose previous
 * 来源提示词 / 依赖资源 names such a page. Nothing is added or edited, and a
 * row that is only missing stays as it was signed.
 */
async function withdrawOnly(
  root: string,
  withdrawals: Withdrawals,
  refused: DeletionLimitError,
  commitMessage: string | undefined,
  plan: string,
) {
  const previous = await previousCatalog(root);
  const changes: string[] = [];
  const rows = {} as Record<CatalogLibrary, unknown[]>;
  for (const library of catalogLibraries)
    rows[library] = previous.rows[library].filter((value) => {
      const row = catalogRow(library, value);
      const proof = withdrawnBefore(
        withdrawals,
        library,
        row.id,
        record(record(value)?.properties),
      );
      if (proof)
        changes.push(`- ${library}: ${row.title} (${row.id}), ${proof}`);
      return !proof;
    });
  if (!changes.length) throw refused;
  const generation = await publish(
    root,
    rows,
    "withdraw only",
    [...changes, `! normal sync refused: ${refused.message}`],
    commitMessage,
  );
  await writePlan(plan, {
    schemaVersion: 1,
    mode: "withdrawal-only",
    previousGeneration: previous.generation,
    generation,
  });
}

/** Withdrawal evidence for a previous row, judged on its previous relations only. */
function withdrawnBefore(
  withdrawals: Withdrawals,
  library: CatalogLibrary,
  id: string,
  before: Record<string, unknown> | undefined,
) {
  if ((withdrawable as readonly string[]).includes(library))
    if (withdrawals.direct[library as Withdrawable].has(id)) return "withdrawn";
  if (library !== "skills" || !before) return undefined;
  for (const [field, target] of Object.entries(cascadeFields) as [
    CascadeField,
    Withdrawable,
  ][]) {
    const old = before[field];
    if (
      Array.isArray(old) &&
      old.some(
        (ref) => typeof ref === "string" && withdrawals.direct[target].has(ref),
      )
    )
      return "cites a withdrawn page";
  }
  return undefined;
}
