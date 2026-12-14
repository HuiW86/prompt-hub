import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  catalogRow,
  englishNameField,
  schemaVersion,
  type CatalogLibrary,
} from "../../src/org/catalog-contract.ts";
import {
  blockedSkills,
  evaluateSkill,
  isWithdrawn,
  type SkillMeta,
  type SkillReason,
} from "../../src/org/skill-policy.ts";

export type RoleItem = {
  id: string;
  name: string;
  systemPrompt: string;
  category: string;
  url: string;
  raci: Record<string, string>;
};

export type PromptItem = {
  id: string;
  title: string;
  body: string;
  whenToUse: string;
  phase: string | null;
  roleIds: string[];
  url: string;
  /** Optional ASCII name (英文名); the slash command name when set. */
  englishName?: string;
};

export type SkillItem = {
  id: string;
  title: string;
  roleIds: string[];
  /** 版本 · 状态; shown to people, never used as the skill description. */
  summary: string;
  /** 用途: what the skill does and when to use it; the skill description. */
  body: string;
  url: string;
  /** Optional ASCII name (英文名); the Agent Skills `name` when set. */
  englishName?: string;
  /** 来源提示词: prompts whose 正文 is the skill's procedure. */
  sourcePromptIds?: string[];
  /** SkillMeta v1 (ADR-044); legacy rows carry only the id, so they never ship. */
  meta?: SkillMeta;
};

export type DeliverableItem = {
  id: string;
  title: string;
  roleId: string;
  stageId: string;
  summary: string;
  body: string;
  url: string;
};

export type StageItem = {
  id: string;
  title: string;
  summary: string;
  body: string;
  url: string;
};

export type GateItem = {
  id: string;
  title: string;
  stageId: string;
  summary: string;
  body: string;
  url: string;
};

export type OrgCatalog = {
  /** IDs of every other row a 依赖资源 relation may point to. */
  knownIds?: string[];
  roles: RoleItem[];
  prompts: PromptItem[];
  skills: SkillItem[];
  deliverables: DeliverableItem[];
  stages: StageItem[];
  gates: GateItem[];
};

export type BuildOptions = {
  roles?: string[];
  includePlaceholders?: boolean;
  marketplaceName?: string;
  ownerName?: string;
};

export type GeneratedFile = {
  path: string;
  content: string;
};

export type PluginSummary = {
  slug: string;
  roleId: string;
  roleName: string;
  category: string;
  skillCount: number;
  promptCount: number;
  stageCount: number;
  deliverableCount: number;
};

export type SkippedRole = {
  roleId: string;
  roleName: string;
  reason: "human" | "placeholder" | "filtered";
};

/** A prompt or skill without 英文名, published under a fallback name. */
export type FallbackName = {
  kind: "skill" | "prompt";
  id: string;
  title: string;
  slug: string;
};

/** A skill of a generated role that the plugin does not ship, and why. */
export type WithheldSkill = {
  id: string;
  title: string;
  reasons: (SkillReason | "source-prompt-missing" | "dependency-missing")[];
};

export type BuildResult = {
  generation: string;
  withheld: WithheldSkill[];
  files: GeneratedFile[];
  plugins: PluginSummary[];
  skipped: SkippedRole[];
  fallbackNames: FallbackName[];
};

const KNOWN_ROLE_SLUGS: Record<string, string> = {
  产品经理: "product-manager",
  架构师: "system-architect",
  工程师: "software-engineer",
  QA: "qa-engineer",
  市场分析师: "market-analyst",
  技术专家: "staff-engineer",
  "产品 UI 设计助理": "ui-design-assistant",
  首席思想架构师: "chief-thought-architect",
  "Paperclip 平台专家": "paperclip-expert",
  真我: "true-self",
  "SEO 数字员工": "seo-specialist",
  安全专家: "security-engineer",
  流程经理: "process-manager",
  运营客服: "operations-support",
  DevOps: "devops",
  经营管理: "business-ops",
  可用性评审员: "usability-reviewer",
  "IT 运维助理": "it-ops-assistant",
};

const RACI_LABELS: Record<string, string> = {
  R: "主责 (R)",
  A: "批准 (A)",
  C: "协作 (C)",
  I: "知会 (I)",
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const json = (data: unknown) => `${JSON.stringify(data, null, 2)}\n`;
const canonicalId = (id: string) => id.replace(/-/g, "").toLowerCase();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asRawString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && !!item.trim())
    .map(canonicalId);
}

function parseRows(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const rec = asRecord(raw);
  if (rec && Array.isArray(rec.rows)) return rec.rows;
  return [];
}

/**
 * Generated rows carry Notion fields under `properties`; map them to the flat
 * shape of the pre-contract snapshot so one parser reads both.
 */
function flatRow(
  library: CatalogLibrary,
  rec: Record<string, unknown>,
): Record<string, unknown> {
  if (!asRecord(rec.properties)) return rec;
  const fields = catalogRow(library, rec);
  return {
    ...fields,
    roleId: fields.roleIds[0] ?? "",
  };
}

async function readJsonOptional(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

const pluginLibraries = [
  "roles",
  "prompts",
  "skills",
  "deliverables",
  "stages",
  "gates",
  "resources",
  "flows",
] as const;

/**
 * Generated files must all come from one generation of the current contract;
 * a mix of generations, or of legacy arrays and generated files, is refused.
 */
function checkGeneration(raw: Record<string, unknown>) {
  const generations = new Set<unknown>();
  let legacy = false;
  for (const [library, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      if (value.length) legacy = true;
      continue;
    }
    const file = asRecord(value);
    if (
      !file ||
      file.schemaVersion !== schemaVersion ||
      file.library !== library ||
      typeof file.generation !== "string" ||
      !Array.isArray(file.rows)
    )
      throw Error(`${library}: invalid catalog file`);
    generations.add(file.generation);
  }
  if (generations.size > 1 || (generations.size && legacy))
    throw Error("Catalog files come from different generations");
}

export async function loadOrgCatalog(catalogDir: string): Promise<OrgCatalog> {
  const loaded = await Promise.all(
    pluginLibraries.map(async (library) => {
      const value = await readJsonOptional(join(catalogDir, `${library}.json`));
      return [library, value] as const;
    }),
  );
  const raw = Object.fromEntries(loaded) as Record<
    (typeof pluginLibraries)[number],
    unknown
  >;
  checkGeneration(raw);
  const {
    roles: rolesRaw,
    prompts: promptsRaw,
    skills: skillsRaw,
    deliverables: deliverablesRaw,
    stages: stagesRaw,
    gates: gatesRaw,
  } = raw;

  const roles: RoleItem[] = [];
  for (const item of parseRows(rolesRaw)) {
    const rec = asRecord(item);
    if (!rec) continue;
    const props = asRecord(rec.properties);
    const id = canonicalId(asString(rec.id));
    const name = props ? asString(props["名称"]) : asString(rec.title);
    if (!id || !name) continue;
    const raciRaw = asRecord(rec.raci) ?? {};
    const raci: Record<string, string> = {};
    for (const [k, v] of Object.entries(raciRaw)) {
      if (typeof v === "string" && v.trim()) raci[canonicalId(k)] = v.trim();
    }
    roles.push({
      id,
      name,
      systemPrompt: props
        ? asRawString(props["系统提示词"]).trim()
        : asRawString(rec.body).trim(),
      category: props ? asString(props["分类"]) : asString(rec.category),
      url: asString(rec.url),
      raci,
    });
  }

  const prompts: PromptItem[] = [];
  for (const item of parseRows(promptsRaw)) {
    const rec = asRecord(item);
    if (!rec) continue;
    const props = asRecord(rec.properties);
    const id = canonicalId(asString(rec.id));
    const title = props ? asString(props["名称"]) : asString(rec.title);
    const body = props ? asRawString(props["正文"]) : asRawString(rec.body);
    if (!id || !title || !body.trim()) continue;
    if (props && isWithdrawn(undefined, asString(props["启用状态"]))) continue;
    const phaseRaw = props ? props["环节"] : rec.phase;
    prompts.push({
      id,
      title,
      body,
      whenToUse: props ? asString(props["什么时候用"]) : asString(rec.summary),
      phase:
        typeof phaseRaw === "string" && phaseRaw.trim()
          ? phaseRaw.trim()
          : null,
      roleIds: props
        ? asStringArray(props["角色"])
        : asStringArray(rec.roleIds),
      url: asString(rec.url),
      englishName: props
        ? asString(props[englishNameField])
        : asString(rec.englishName),
    });
  }

  const skills: SkillItem[] = [];
  for (const item of parseRows(skillsRaw)) {
    const raw = asRecord(item);
    if (!raw) continue;
    const rec = flatRow("skills", raw);
    const id = canonicalId(asString(rec.id));
    const title = asString(rec.title);
    if (!id || !title) continue;
    // Only generated rows carry a registration; a legacy row (or an old cache
    // claiming one) is read with the id alone, so it never ships.
    const meta = asRecord(raw.properties)
      ? ((rec.skill as SkillMeta | undefined) ?? { id })
      : { id };
    if (isWithdrawn(meta.status, meta.enablement)) continue;
    const roleIds = asStringArray(rec.roleIds);
    const legacyRoleId = canonicalId(asString(rec.roleId));
    skills.push({
      id,
      title,
      roleIds: roleIds.length ? roleIds : legacyRoleId ? [legacyRoleId] : [],
      summary: asString(rec.summary),
      body: asRawString(rec.body).trim(),
      url: asString(rec.url),
      englishName: asString(rec.englishName),
      sourcePromptIds: asStringArray(rec.sourcePromptIds),
      meta,
    });
  }

  const deliverables: DeliverableItem[] = [];
  for (const item of parseRows(deliverablesRaw)) {
    const raw = asRecord(item);
    if (!raw) continue;
    const rec = flatRow("deliverables", raw);
    const id = canonicalId(asString(rec.id));
    const title = asString(rec.title);
    if (!id || !title) continue;
    deliverables.push({
      id,
      title,
      roleId: canonicalId(asString(rec.roleId)),
      stageId: canonicalId(asString(rec.stageId)),
      summary: asString(rec.summary),
      body: asRawString(rec.body).trim(),
      url: asString(rec.url),
    });
  }

  const stages: StageItem[] = [];
  for (const item of parseRows(stagesRaw)) {
    const raw = asRecord(item);
    if (!raw) continue;
    const rec = flatRow("stages", raw);
    const id = canonicalId(asString(rec.id));
    const title = asString(rec.title);
    if (!id || !title) continue;
    stages.push({
      id,
      title,
      summary: asString(rec.summary),
      body: asRawString(rec.body).trim(),
      url: asString(rec.url),
    });
  }

  const gates: GateItem[] = [];
  for (const item of parseRows(gatesRaw)) {
    const raw = asRecord(item);
    if (!raw) continue;
    const rec = flatRow("gates", raw);
    const id = canonicalId(asString(rec.id));
    const title = asString(rec.title);
    if (!id || !title) continue;
    gates.push({
      id,
      title,
      stageId: canonicalId(asString(rec.stageId)),
      summary: asString(rec.summary),
      body: asRawString(rec.body).trim(),
      url: asString(rec.url),
    });
  }

  const knownIds = [...pluginLibraries]
    .filter((library) => library !== "skills" && library !== "prompts")
    .flatMap((library) =>
      parseRows(raw[library]).flatMap((row) => {
        const rec = asRecord(row);
        if (!rec) return [];
        const props = asRecord(rec.properties);
        if (
          props &&
          isWithdrawn(asString(props["状态"]), asString(props["启用状态"]))
        )
          return [];
        const id = canonicalId(asString(rec.id));
        return id ? [id] : [];
      }),
    );
  return {
    knownIds: [
      ...knownIds,
      ...prompts.map((p) => p.id),
      ...skills.map((s) => s.id),
    ],
    roles,
    prompts,
    skills,
    deliverables,
    stages,
    gates,
  };
}

function toKebabAscii(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function uniqueSlug(
  preferred: string,
  prefix: string,
  id: string,
  used: Set<string>,
): string {
  // Notion UUIDs share leading timestamp/shard bits (e.g. 40c0ba95...); use
  // the trailing random hex characters so fallback slugs never collide.
  const shortId = id.slice(-8);
  const base = toKebabAscii(preferred) || `${prefix}-${shortId}`;
  let candidate =
    base.slice(0, 48).replace(/-+$/g, "") || `${prefix}-${shortId}`;
  if (used.has(candidate)) {
    const withId = `${candidate.slice(0, 39).replace(/-+$/g, "")}-${shortId}`;
    candidate = withId;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${withId.slice(0, 44)}-${suffix++}`;
    }
  }
  used.add(candidate);
  return candidate;
}

/** Agent Skills `name`: lowercase letters, digits and single hyphens. */
function validEnglishName(value: string | undefined): string {
  const name = (value ?? "").trim().toLowerCase();
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 48 ? name : "";
}

function isHumanRole(role: RoleItem): boolean {
  return (
    role.systemPrompt.includes("不生成角色插件") ||
    role.systemPrompt.includes("人，不是数字员工") ||
    role.name.includes("组织负责人")
  );
}

function isPlaceholderRole(role: RoleItem): boolean {
  return (
    role.systemPrompt.startsWith("占位") ||
    role.systemPrompt.includes("内容待填")
  );
}

function yamlQuote(value: string): string {
  return JSON.stringify(value.replace(/\s+/g, " ").trim());
}

function oneLineDescription(primary: string, fallback: string): string {
  const clean = primary
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  const text = clean || fallback;
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

function buildFlowPositionSection(
  role: RoleItem,
  stagesById: Map<string, StageItem>,
  gatesByStageId: Map<string, GateItem>,
  roleDeliverables: DeliverableItem[],
): string {
  const stageEntries = Object.entries(role.raci)
    .map(([stageId, code]) => ({
      stageId,
      code,
      stage: stagesById.get(stageId),
    }))
    .sort((a, b) =>
      compare(a.stage?.title ?? a.stageId, b.stage?.title ?? b.stageId),
    );

  const lines: string[] = ["## 我在流程中的位置", ""];

  if (stageEntries.length === 0) {
    lines.push("流程分工（RACI）待补充。");
  } else {
    lines.push("### 阶段分工（RACI）", "");
    for (const { stageId, code, stage } of stageEntries) {
      const label = RACI_LABELS[code] ?? code;
      const stageTitle = stage?.title ?? stageId;
      lines.push(`- **${stageTitle}**：${label}`);
    }
  }

  if (roleDeliverables.length > 0) {
    lines.push("", "### 负责交付物", "");
    for (const item of roleDeliverables) {
      const stageTitle = stagesById.get(item.stageId)?.title;
      const prefix = stageTitle ? `[${stageTitle}] ` : "";
      lines.push(
        `- **${prefix}${item.title}**${item.summary ? ` — ${item.summary}` : ""}`,
      );
    }
  }

  const responsibleStages = stageEntries.filter(
    (entry) => entry.code === "R" || entry.code === "A",
  );
  const relevantGates = responsibleStages
    .map((entry) => gatesByStageId.get(entry.stageId))
    .filter((gate): gate is GateItem => Boolean(gate));

  if (relevantGates.length > 0) {
    lines.push("", "### 需通过的出口门", "");
    for (const gate of relevantGates) {
      lines.push(`#### ${gate.title}`, "");
      lines.push(gate.body || gate.summary || "门标准待补充。");
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd();
}

function renderAgentMarkdown(
  slug: string,
  role: RoleItem,
  flowPosition: string,
): string {
  const description = oneLineDescription(
    role.systemPrompt,
    `${role.name} 角色代理`,
  );
  const parts = [
    "---",
    `name: ${slug}`,
    `description: ${yamlQuote(description)}`,
    "---",
    "",
    `# ${role.name}`,
    "",
    role.systemPrompt || "系统提示词待补充。",
    "",
    flowPosition,
  ];
  if (role.url) {
    parts.push("", `> Notion 源页面：${role.url}`);
  }
  return `${parts.join("\n")}\n`;
}

/**
 * A shipped skill is a read-only pointer to its 正本 (ADR-044): it never copies
 * the procedure, so the plugin cannot become a second editable source. Source
 * prompts ship as their own commands and are named here, not inlined.
 */
function renderSkillMarkdown(
  skillSlug: string,
  skill: SkillItem,
  meta: SkillMeta,
  sourcePrompts: PromptItem[],
): string {
  // 用途 says what the skill does and when to use it, which is what the agent
  // matches on; 版本 · 状态 (summary) is for people and never the description.
  const description = oneLineDescription(skill.body, skill.title);
  const parts = [
    "---",
    `name: ${skillSlug}`,
    `description: ${yamlQuote(description)}`,
    "---",
    "",
    `# ${skill.title}`,
  ];
  if (skill.body) parts.push("", skill.body);
  parts.push(
    "",
    `- 执行正本：${meta.canonical}`,
    `- 版本：${meta.version}（已验证）`,
  );
  if (meta.invocation) parts.push(`- 调用句：${meta.invocation}`);
  if (meta.dependencies?.length)
    parts.push(`- 依赖：${meta.dependencies.join("；")}`);
  if (sourcePrompts.length)
    parts.push(
      `- 来源提示词：${sourcePrompts.map((prompt) => prompt.title).join("；")}`,
    );
  parts.push(
    "",
    "> 本文件由 prompt-hub 生成，只读，不是正本；修改请到执行正本或 Notion 技能库。",
  );
  if (skill.url) parts.push(`> Notion 源页面：${skill.url}`);
  return `${parts.join("\n")}\n`;
}

function renderPromptSkillMarkdown(
  promptSlug: string,
  prompt: PromptItem,
): string {
  const phasePrefix = prompt.phase ? `[${prompt.phase}] ` : "";
  const description = oneLineDescription(
    prompt.whenToUse || `${phasePrefix}${prompt.title}`,
    `${phasePrefix}${prompt.title}`,
  );
  const parts = [
    "---",
    `name: ${promptSlug}`,
    `description: ${yamlQuote(description)}`,
    "disable-model-invocation: true",
    "---",
    "",
    `# ${prompt.title}`,
  ];
  if (prompt.phase || prompt.whenToUse) {
    parts.push("");
    if (prompt.phase) parts.push(`- 环节：${prompt.phase}`);
    if (prompt.whenToUse) parts.push(`- 什么时候用：${prompt.whenToUse}`);
  }
  parts.push("", prompt.body.trimEnd());
  if (prompt.url) {
    parts.push("", `> Notion 源页面：${prompt.url}`);
  }
  return `${parts.join("\n")}\n`;
}

export function buildOrgPlugins(
  catalog: OrgCatalog,
  options: BuildOptions = {},
): BuildResult {
  const marketplaceName = options.marketplaceName ?? "prompt-hub-org";
  const ownerName = options.ownerName ?? "HuiW86";
  const roleFilter = options.roles?.length
    ? new Set(options.roles.map((r) => r.trim().toLowerCase()).filter(Boolean))
    : null;

  const stagesById = new Map(catalog.stages.map((s) => [s.id, s]));
  const promptsById = new Map(catalog.prompts.map((p) => [p.id, p]));
  const knownIds = new Set(catalog.knownIds ?? []);
  // Withheld skills are reported once, by ID, whatever role they belong to.
  const withheld = new Map<string, WithheldSkill>();
  const blocked = blockedSkills(
    catalog.skills.map((s) => ({ id: s.id, refs: s.sourcePromptIds ?? [] })),
    new Set(promptsById.keys()),
  );
  const shippable = (skill: SkillItem) => {
    const meta = skill.meta ?? { id: skill.id };
    const reasons: WithheldSkill["reasons"] = evaluateSkill(
      meta,
      null,
    ).reasons.filter(
      (reason) => reason !== "no-invocation" && reason !== "no-local-proof",
    );
    if (blocked.has(skill.id)) reasons.push("source-prompt-missing");
    if ((meta.dependencyIds ?? []).some((id) => !knownIds.has(id)))
      reasons.push("dependency-missing");
    if (reasons.length)
      withheld.set(skill.id, { id: skill.id, title: skill.title, reasons });
    return reasons.length === 0;
  };
  const fallbackNames = new Map<string, FallbackName>();
  const gatesByStageId = new Map(catalog.gates.map((g) => [g.stageId, g]));

  const sortedRoles = [...catalog.roles].sort((a, b) => compare(a.id, b.id));
  const usedRoleSlugs = new Set<string>();
  const files: GeneratedFile[] = [];
  const plugins: PluginSummary[] = [];
  const skipped: SkippedRole[] = [];

  const marketplacePlugins: Array<{
    name: string;
    source: string;
    description: string;
    version: string;
    category?: string;
  }> = [];

  for (const role of sortedRoles) {
    if (isHumanRole(role)) {
      skipped.push({ roleId: role.id, roleName: role.name, reason: "human" });
      continue;
    }

    const preferredSlug = KNOWN_ROLE_SLUGS[role.name] ?? role.name;
    const roleSlug = uniqueSlug(preferredSlug, "role", role.id, usedRoleSlugs);

    if (
      roleFilter &&
      !roleFilter.has(role.name.toLowerCase()) &&
      !roleFilter.has(roleSlug.toLowerCase()) &&
      !roleFilter.has(role.id)
    ) {
      skipped.push({
        roleId: role.id,
        roleName: role.name,
        reason: "filtered",
      });
      continue;
    }

    if (!options.includePlaceholders && isPlaceholderRole(role)) {
      skipped.push({
        roleId: role.id,
        roleName: role.name,
        reason: "placeholder",
      });
      continue;
    }

    const roleSkills = catalog.skills
      .filter((s) => s.roleIds.includes(role.id) && shippable(s))
      .sort((a, b) => compare(a.id, b.id));
    const rolePrompts = catalog.prompts
      .filter((p) => p.roleIds.includes(role.id))
      .sort((a, b) => compare(a.id, b.id));
    const roleDeliverables = catalog.deliverables
      .filter((d) => d.roleId === role.id)
      .sort((a, b) => compare(a.id, b.id));

    const description = oneLineDescription(
      role.systemPrompt,
      `${role.name} 角色插件`,
    );
    const pluginRoot = `plugins/${roleSlug}`;

    files.push({
      path: `${pluginRoot}/.claude-plugin/plugin.json`,
      content: json({
        name: roleSlug,
        version: "0.1.0",
        description,
        author: { name: ownerName },
      }),
    });

    const flowPosition = buildFlowPositionSection(
      role,
      stagesById,
      gatesByStageId,
      roleDeliverables,
    );
    files.push({
      path: `${pluginRoot}/agents/${roleSlug}.md`,
      content: renderAgentMarkdown(roleSlug, role, flowPosition),
    });

    const usedSkillSlugs = new Set<string>();
    for (const skill of roleSkills) {
      const englishName = validEnglishName(skill.englishName);
      const skillSlug = uniqueSlug(
        englishName || skill.title,
        "skill",
        skill.id,
        usedSkillSlugs,
      );
      if (!englishName)
        fallbackNames.set(`skill:${skill.id}`, {
          kind: "skill",
          id: skill.id,
          title: skill.title,
          slug: skillSlug,
        });
      const sourcePrompts = (skill.sourcePromptIds ?? [])
        .map((id) => promptsById.get(id))
        .filter((p): p is PromptItem => Boolean(p))
        .sort((a, b) => compare(a.id, b.id));
      files.push({
        path: `${pluginRoot}/skills/${skillSlug}/SKILL.md`,
        content: renderSkillMarkdown(
          skillSlug,
          skill,
          skill.meta!,
          sourcePrompts,
        ),
      });
    }

    for (const prompt of rolePrompts) {
      const englishName = validEnglishName(prompt.englishName);
      const promptSlug = uniqueSlug(
        englishName || prompt.title,
        "prompt",
        prompt.id,
        usedSkillSlugs,
      );
      if (!englishName)
        fallbackNames.set(`prompt:${prompt.id}`, {
          kind: "prompt",
          id: prompt.id,
          title: prompt.title,
          slug: promptSlug,
        });
      files.push({
        path: `${pluginRoot}/skills/${promptSlug}/SKILL.md`,
        content: renderPromptSkillMarkdown(promptSlug, prompt),
      });
    }

    const entry: {
      name: string;
      source: string;
      description: string;
      version: string;
      category?: string;
    } = {
      name: roleSlug,
      source: `./${pluginRoot}`,
      description,
      version: "0.1.0",
    };
    if (role.category) entry.category = role.category;
    marketplacePlugins.push(entry);

    plugins.push({
      slug: roleSlug,
      roleId: role.id,
      roleName: role.name,
      category: role.category,
      skillCount: roleSkills.length,
      promptCount: rolePrompts.length,
      stageCount: Object.keys(role.raci).length,
      deliverableCount: roleDeliverables.length,
    });
  }

  marketplacePlugins.sort((a, b) => compare(a.name, b.name));
  plugins.sort((a, b) => compare(a.slug, b.slug));

  const generation = createHash("sha256")
    .update(
      json(
        files
          .slice()
          .sort((a, b) => compare(a.path, b.path))
          .map((f) => [f.path, f.content]),
      ),
    )
    .digest("hex");

  files.push({
    path: ".claude-plugin/marketplace.json",
    content: json({
      name: marketplaceName,
      owner: { name: ownerName },
      metadata: {
        description:
          "AI 组织角色插件市场（由 prompt-hub 从 Notion 目录自动生成，请勿手改）",
        version: "0.1.0",
        generation,
      },
      plugins: marketplacePlugins,
    }),
  });

  files.push({
    path: "plugins/README.md",
    content: [
      "# AI 组织角色插件（自动生成）",
      "",
      "本目录由 `prompt-hub` 的 `pnpm org:plugins` 从 `catalog/` 自动生成，请勿手工修改。",
      "",
      `当前共生成 **${plugins.length}** 个角色插件（generation: \`${generation.slice(0, 12)}\`）：`,
      "",
      ...plugins.map(
        (p) =>
          `- \`${p.slug}\`（${p.roleName}）：1 agent / ${p.skillCount} skills / ${p.promptCount} commands`,
      ),
      "",
    ].join("\n"),
  });

  files.sort((a, b) => compare(a.path, b.path));

  return {
    generation,
    withheld: [...withheld.values()].sort((a, b) => compare(a.id, b.id)),
    files,
    plugins,
    skipped,
    fallbackNames: [...fallbackNames.values()].sort(
      (a, b) => compare(a.kind, b.kind) || compare(a.id, b.id),
    ),
  };
}

export async function writeOrgPlugins(
  catalogDir: string,
  outDir: string,
  options: BuildOptions = {},
): Promise<BuildResult> {
  const catalog = await loadOrgCatalog(catalogDir);
  const result = buildOrgPlugins(catalog, options);

  await mkdir(outDir, { recursive: true });
  const staged = await mkdtemp(join(outDir, ".plugins-stage-"));
  try {
    for (const file of result.files) {
      const target = join(staged, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, "utf8");
    }

    await mkdir(join(outDir, ".claude-plugin"), { recursive: true });
    await rename(
      join(staged, ".claude-plugin", "marketplace.json"),
      join(outDir, ".claude-plugin", "marketplace.json"),
    );

    const destPlugins = join(outDir, "plugins");
    await rm(destPlugins, { recursive: true, force: true });
    await rename(join(staged, "plugins"), destPlugins);
  } finally {
    await rm(staged, { recursive: true, force: true });
  }

  return result;
}
