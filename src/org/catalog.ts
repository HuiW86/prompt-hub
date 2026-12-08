export const labels = {
  roles: "角色",
  stages: "阶段",
  prompts: "提示词",
  skills: "技能",
  resources: "资源",
  standards: "标准",
  gates: "门",
  deliverables: "交付物",
  flows: "流程模板",
} as const;
export type Kind = keyof typeof labels;
export type Entry = {
  id: string;
  title: string;
  localId: string;
  kind: Kind;
  body: string;
  summary: string;
  roleIds: string[];
  stageId: string;
  phase: string;
  raci: Record<string, string>;
  stageIds: string[];
  url: string;
  /** Roles only: the Notion 分类 group, or "" when unset. */
  category: string;
};
export function parseCatalog(data: unknown): Entry[] {
  if (!Array.isArray(data)) throw Error("目录应为列表");
  const ids = new Set<string>();
  const formalPrompts: Entry[] = [];
  const entries = data.map((row): Entry => {
    if (
      !row ||
      typeof row !== "object" ||
      !Object.prototype.hasOwnProperty.call(labels, row.kind)
    )
      throw Error("目录条目的名称、类型或唯一标识无效");
    const formal = row.properties !== undefined;
    if (formal && row.kind !== "roles" && row.kind !== "prompts")
      throw Error("目录条目的类型无效");
    const fields = formal ? catalogRow(row.kind, row) : row;
    if (
      typeof fields.id !== "string" ||
      !fields.id ||
      ids.has(fields.id) ||
      typeof fields.title !== "string" ||
      !fields.title.trim()
    )
      throw Error("目录条目的名称、类型或唯一标识无效");
    ids.add(row.id);
    const field = (key: string) =>
      typeof fields[key] === "string" ? fields[key] : "";
    const raci: Record<string, string> = {};
    if (row.raci && typeof row.raci === "object")
      for (const [key, mark] of Object.entries(row.raci)) {
        if (typeof mark === "string" && ["R", "A", "C", "I"].includes(mark))
          raci[key] = mark;
      }
    const entry: Entry = {
      id: row.id,
      title: fields.title,
      localId: field("localId"),
      kind: row.kind,
      summary: field("summary"),
      body: field("body"),
      roleIds: formal
        ? fields.roleIds
        : field("roleId")
          ? [field("roleId")]
          : [],
      stageId: field("stageId"),
      phase: field("phase"),
      raci,
      stageIds: Array.isArray(row.stageIds)
        ? row.stageIds.filter((id: unknown) => typeof id === "string")
        : [],
      url: field("url"),
      category: field("category").trim(),
    };
    if (formal && row.kind === "prompts") formalPrompts.push(entry);
    return entry;
  });
  validatePromptRoles(
    new Set(
      entries.filter((entry) => entry.kind === "roles").map((role) => role.id),
    ),
    formalPrompts,
  );
  return entries;
}

export function searchCatalog(entries: Entry[], query: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u);
  const roles = new Map(
    entries
      .filter((entry) => entry.kind === "roles")
      .map((role) => [role.id, role.title]),
  );
  // Title hits first (exact, then prefix, then anywhere), so the thing the
  // user named outranks everything that merely mentions it.
  const whole = terms.join(" ");
  const rank = (entry: Entry) => {
    const title = entry.title.toLocaleLowerCase();
    if (title === whole) return 0;
    if (title.startsWith(terms[0])) return 1;
    return terms.every((term) => title.includes(term)) ? 2 : 3;
  };
  const found = entries.filter((entry) => {
    const fields = [
      entry.title,
      entry.summary,
      entry.body,
      entry.phase,
      labels[entry.kind],
      ...entry.roleIds.map((id) => roles.get(id) ?? ""),
    ].map((field) => field.toLocaleLowerCase());
    return terms.every((term) => fields.some((field) => field.includes(term)));
  });
  const ranks = new Map(found.map((entry) => [entry.id, rank(entry)]));
  return found.sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
}
import { catalogRow, validatePromptRoles } from "./catalog-contract";
export { phases } from "./catalog-contract";
