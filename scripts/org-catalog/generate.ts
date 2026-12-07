import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  catalogFields,
  catalogLibraries,
  catalogRow,
  categoryField,
  localIdField,
  record,
  schemaVersion,
  validatePromptRoles,
  type CatalogLibrary,
} from "../../src/org/catalog-contract.ts";

type CatalogRow = {
  id: string;
  url: string;
  properties: Record<string, unknown>;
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

export function generateCatalog(snapshot: unknown): CatalogRows {
  const input = record(snapshot);
  const source = record(input?.libraries);
  if (input?.schemaVersion !== schemaVersion || !source)
    throw Error("Unsupported Notion snapshot version");
  const roleSourceId = record(source.roles)?.id;
  const ids = new Set<string>();
  const rows: CatalogRows = { roles: [], prompts: [] };
  for (const library of catalogLibraries) {
    const database = record(source[library]);
    const schema = record(database?.properties);
    if (
      typeof database?.id !== "string" ||
      !database.id.trim() ||
      !schema ||
      !Array.isArray(database.pages)
    )
      throw Error(`${library}: missing data source, schema or pages`);
    const fields = Object.entries(catalogFields[library]);
    if (library === "prompts" && schema[localIdField] !== undefined)
      fields.push([localIdField, "rich_text"]);
    if (library === "roles" && schema[categoryField] !== undefined)
      fields.push([categoryField, "select"]);
    for (const [name, type] of fields) {
      const field = record(schema[name]);
      if (field?.type !== type)
        throw Error(`${library}: expected field ${name} of type ${type}`);
      if (type === "relation") {
        const target = record(field.relation)?.data_source_id;
        if (
          typeof target !== "string" ||
          typeof roleSourceId !== "string" ||
          canonicalId(target) !== canonicalId(roleSourceId)
        )
          throw Error(
            `${library}: ${name} must reference the roles data source`,
          );
      }
    }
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
      for (const [name, type] of fields) {
        const field = record(data[name]);
        const context = `${library}/${id}/${name}`;
        if (field?.type !== type) throw Error(`${context}: expected ${type}`);
        properties[name] = propertyValue(field, type, context);
      }
      const row = { id, url: page.url, properties };
      catalogRow(library, row);
      rows[library].push(row);
    }
    rows[library].sort((left, right) => compare(left.id, right.id));
  }
  validatePromptRoles(
    new Set(rows.roles.map((role) => role.id)),
    rows.prompts.map((prompt) => catalogRow("prompts", prompt)),
  );
  return rows;
}

async function previousRows(root: string, library: CatalogLibrary) {
  let raw: string;
  try {
    raw = await readFile(join(root, "catalog", `${library}.json`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const file = record(JSON.parse(raw));
  if (
    file?.schemaVersion !== schemaVersion ||
    file.library !== library ||
    !Array.isArray(file.rows)
  )
    throw Error(`${library}: invalid previous catalog file`);
  return file.rows as CatalogRow[];
}

export async function writeCatalog(
  snapshot: unknown,
  root: string,
  commitMessage?: string,
) {
  const rows = generateCatalog(snapshot);
  const changes: string[] = [];
  for (const library of catalogLibraries) {
    const previous = await previousRows(root, library);
    const old = new Map(
      previous.map((row) => [catalogRow(library, row).id, row]),
    );
    const next = new Set(rows[library].map((row) => row.id));
    const removed = previous.filter((row) => !next.has(row.id));
    if (removed.length > previous.length / 5)
      throw Error(
        `${library}: deletion limit exceeded (${removed.length}/${previous.length}, max 20%)`,
      );
    for (const row of removed)
      changes.push(
        `- ${library}: ${catalogRow(library, row).title} (${row.id})`,
      );
    for (const row of rows[library]) {
      const before = old.get(row.id);
      if (!before || json(before) !== json(row))
        changes.push(
          `${before ? "~" : "+"} ${library}: ${catalogRow(library, row).title} (${row.id})`,
        );
    }
  }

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
        `chore(catalog): sync Notion\n\n${changes.join("\n")}\n`,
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
}
