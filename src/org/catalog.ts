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
  /**
   * Skills only: SkillMeta v1 as the viewer may see it (ADR-044). A
   * not-enabled skill carries only the summary keys; judge it with evaluateSkill.
   */
  skill?: SkillMeta;
};
export function parseCatalog(data: unknown): Entry[] {
  if (!Array.isArray(data)) throw Error("目录应为列表");
  const ids = new Set<string>();
  const formalPrompts: Entry[] = [];
  const withdrawn = new Set<string>();
  const refs = new Map<string, unknown[]>();
  const entries = data.map((row): Entry => {
    if (
      !row ||
      typeof row !== "object" ||
      !Object.prototype.hasOwnProperty.call(labels, row.kind)
    )
      throw Error("目录条目的名称、类型或唯一标识无效");
    const formal = row.properties !== undefined;
    if (formal && row.kind === "standards") throw Error("目录条目的类型无效");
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
      stageIds: Array.isArray(fields.stageIds)
        ? fields.stageIds.filter((id: unknown) => typeof id === "string")
        : [],
      url: field("url"),
      category: field("category").trim(),
    };
    if (row.kind === "skills") {
      // Legacy rows have no registration: only the id, so nothing passes.
      const meta: SkillMeta = formal ? fields.skill : { id: row.id };
      const visible = visibleSkill(meta, evaluateSkill(meta, null));
      if (!visible) withdrawn.add(entry.id);
      else entry.skill = visible;
      // Only an enabled skill shows its 用途; a 待过滤 or legacy row shows the
      // approved summary (版本 · 状态) and nothing that could be copied.
      if (visible !== meta || visible === null) entry.body = "";
      const sources = formal ? fields.sourcePromptIds : row.sourcePromptIds;
      refs.set(entry.id, [
        ...(Array.isArray(sources) ? sources : []),
        ...(meta.dependencyIds ?? []),
      ]);
    } else if (
      (row.kind === "prompts" || row.kind === "resources") &&
      formal &&
      isWithdrawn(fields.status, fields.enablement)
    )
      withdrawn.add(entry.id);
    if (formal && row.kind === "prompts") formalPrompts.push(entry);
    return entry;
  });
  validatePromptRoles(
    new Set(
      entries.filter((entry) => entry.kind === "roles").map((role) => role.id),
    ),
    formalPrompts,
  );
  // Withdrawn rows and skills citing a withdrawn or missing source prompt are
  // not output, whatever catalog (old cache, legacy array, revert) they came from.
  const blocked = new Set(withdrawn);
  for (;;) {
    const next = blockedSkills(
      [...refs]
        .filter(([id]) => !blocked.has(id))
        .map(([id, list]) => ({
          id,
          refs: Array.isArray(list)
            ? list.filter((item): item is string => typeof item === "string")
            : [],
        })),
      new Set(
        entries.map((entry) => entry.id).filter((id) => !blocked.has(id)),
      ),
    );
    if (!next.size) break;
    for (const id of next) blocked.add(id);
  }
  const kept = entries.filter((entry) => !blocked.has(entry.id));
  validateLegacyIds(
    new Set(entries.map((entry) => entry.id)),
    kept.filter((entry) => entry.kind === "skills"),
  );
  return kept;
}

/** Case, width and runs of spaces do not change a query (NFKC, lowercased). */
const fold = (text: string) =>
  text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/gu, " ").trim();
/** Also drops spaces and punctuation: 「需求 编译」 and 「Requirement-Compilation」 still match. */
const squash = (text: string) => fold(text).replace(/[\s\p{P}]/gu, "");

/**
 * Matches every term against title, summary, body, phase, kind, roles and a
 * skill's 别名 (典型问法 live there too, ADR-044 §5.1). Ranking uses only the
 * text: usage never changes the order, so a rarely used core skill named
 * exactly still comes first.
 */
export function searchCatalog(entries: Entry[], query: string) {
  const terms = fold(query).split(" ");
  const roles = new Map(
    entries
      .filter((entry) => entry.kind === "roles")
      .map((role) => [role.id, role.title]),
  );
  // Title hits first (exact, then prefix, then anywhere), so the thing the
  // user named outranks everything that merely mentions it.
  const whole = squash(query);
  // A skill's 别名 names it as much as its title does (ADR-044 §5.1).
  const rank = (entry: Entry) =>
    Math.min(
      ...[entry.title, ...(entry.skill?.aliases ?? [])].map((name) => {
        const title = fold(name);
        if (squash(name) === whole) return 0;
        if (title.startsWith(terms[0])) return 1;
        return terms.every((term) => title.includes(term)) ||
          (!!whole && squash(name).includes(whole))
          ? 2
          : 3;
      }),
    );
  const found = entries.filter((entry) => {
    const fields = [
      entry.title,
      entry.summary,
      entry.body,
      entry.phase,
      labels[entry.kind],
      ...(entry.skill?.aliases ?? []),
      ...entry.roleIds.map((id) => roles.get(id) ?? ""),
    ];
    const folded = fields.map(fold);
    return (
      terms.every((term) => folded.some((field) => field.includes(term))) ||
      (!!whole && fields.some((field) => squash(field).includes(whole)))
    );
  });
  const ranks = new Map(found.map((entry) => [entry.id, rank(entry)]));
  return found.sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
}
import {
  catalogRow,
  validateLegacyIds,
  validatePromptRoles,
} from "./catalog-contract";
import {
  blockedSkills,
  evaluateSkill,
  isWithdrawn,
  visibleSkill,
  type SkillMeta,
} from "./skill-policy";
export { phases } from "./catalog-contract";
