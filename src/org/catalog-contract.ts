import {
  legacyId,
  lines,
  skillOrigins,
  skillTiers,
  type SkillMeta,
} from "./skill-policy.ts";

export const schemaVersion = 1;
export const phases = ["规划", "执行", "检查", "改进"];
export const promptPhases = [...phases, "标准"];
export const localIdField = "本地 ID";
/** Optional ASCII name for a prompt or skill; becomes the Agent Skills `name` and the slash command. */
export const englishNameField = "英文名";
/** ADR-044 旧 ID: legacy skill-index page IDs, one per line. */
export const legacyIdField = "旧 ID";
/** Optional single-select on the roles data source; groups the role list. */
export const categoryField = "分类";
/** ADR-037 §5.3: levels of autonomy, one per gate. */
export const autonomyLevels = ["操作者", "协作者", "顾问", "批准者", "观察者"];
/** ADR-036 §5.2: ISO/IEC/IEEE 15289 information item types. */
export const informationItemTypes = [
  "策略",
  "计划",
  "规程",
  "规格",
  "描述",
  "报告",
  "记录",
  "请求",
];
/** RACI data source 关系 options and the letters the catalog stores. */
export const raciMarks: Record<string, string> = {
  主责: "R",
  批准: "A",
  协作: "C",
  知会: "I",
};

export type FieldType =
  | "title"
  | "rich_text"
  | "select"
  | "relation"
  | "number";
/** Libraries read from Notion. `raci` only feeds roles.raci; gates derive from stages. */
export type SourceLibrary =
  | "roles"
  | "prompts"
  | "stages"
  | "deliverables"
  | "flows"
  | "skills"
  | "resources"
  | "raci";
export type FieldSpec = {
  type: FieldType;
  /** Absent from the data source schema is allowed; the field is then omitted. */
  optional?: boolean;
  /** Relation target library. */
  target?: SourceLibrary;
  /** Allowed select values; null (unset) is always allowed. */
  options?: readonly string[];
  /** Stage fields that describe the stage's exit gate go to gates.json, not stages.json. */
  gate?: boolean;
};

const text = { type: "rich_text" } as const;
const optionalText = { type: "rich_text", optional: true } as const;
const enabled = { type: "select", optional: true } as const;
const title = { type: "title" } as const;

export const catalogFields = {
  roles: {
    名称: title,
    系统提示词: text,
    [categoryField]: { type: "select", optional: true },
    团队类型: { type: "select", optional: true },
    定位: optionalText,
    启用状态: enabled,
  },
  prompts: {
    名称: title,
    正文: text,
    什么时候用: text,
    环节: { type: "select", options: promptPhases },
    角色: { type: "relation", target: "roles" },
    [localIdField]: optionalText,
    [englishNameField]: optionalText,
    启用状态: enabled,
  },
  stages: {
    名称: title,
    顺序: { type: "number" },
    说明: text,
    标准依据: text,
    自主度等级: { type: "select", options: autonomyLevels, gate: true },
    放行条件: { ...text, gate: true },
    必须满足: { ...text, gate: true },
    应该满足: { ...text, gate: true },
    把关人: { type: "relation", target: "roles", gate: true },
  },
  deliverables: {
    名称: title,
    信息项类型: { type: "select", options: informationItemTypes },
    阶段: { type: "relation", target: "stages" },
    产出角色: { type: "relation", target: "roles" },
    使用角色: { type: "relation", target: "roles" },
    验收依据: text,
    验收标准: text,
    模板: text,
    启用状态: enabled,
  },
  flows: {
    名称: title,
    出处: text,
    适用任务: text,
    说明: text,
    门的自主度: text,
    入口阶段: { type: "relation", target: "stages" },
    经过阶段: { type: "relation", target: "stages" },
    启用状态: enabled,
  },
  skills: {
    名称: title,
    用途: text,
    版本: text,
    状态: { type: "select" },
    角色: { type: "relation", target: "roles" },
    来源提示词: { type: "relation", target: "prompts", optional: true },
    [englishNameField]: optionalText,
    启用状态: enabled,
    // SkillMeta v1 (ADR-044 §5.1): all optional; absent means "unknown".
    层级: { type: "select", optional: true, options: skillTiers },
    来源: { type: "select", optional: true, options: skillOrigins },
    正本: optionalText,
    别名: optionalText,
    调用句: optionalText,
    依赖资源: { type: "relation", target: "resources", optional: true },
    依赖: optionalText,
    验证版本: optionalText,
    证据链接: optionalText,
    [legacyIdField]: optionalText,
  },
  resources: {
    名称: title,
    类型: { type: "select" },
    用途: text,
    内容与引用: text,
    状态: { type: "select", optional: true },
    关联角色: { type: "relation", target: "roles" },
    启用状态: enabled,
  },
  raci: {
    名称: title,
    角色: { type: "relation", target: "roles" },
    阶段: { type: "relation", target: "stages" },
    关系: { type: "select", options: Object.keys(raciMarks) },
  },
} satisfies Record<SourceLibrary, Record<string, FieldSpec>>;

/** Gate fields carried in gates.json; 名称 and 阶段 are filled by the generator. */
export const gateFields: Record<string, FieldSpec> = {
  名称: title,
  阶段: { type: "relation", target: "stages" },
  ...Object.fromEntries(
    Object.entries(catalogFields.stages).filter(
      ([, spec]) => (spec as FieldSpec).gate,
    ),
  ),
};

export const sourceLibraries = Object.keys(catalogFields) as SourceLibrary[];
/** Files the generator writes, all from one generation. */
export const catalogLibraries = [
  "roles",
  "prompts",
  "stages",
  "gates",
  "deliverables",
  "flows",
  "skills",
  "resources",
] as const;
export type CatalogLibrary = (typeof catalogLibraries)[number];

export function fieldsOf(library: CatalogLibrary): Record<string, FieldSpec> {
  if (library === "gates") return gateFields;
  const fields = catalogFields[library] as Record<string, FieldSpec>;
  return library === "stages"
    ? Object.fromEntries(
        Object.entries(fields).filter(([, spec]) => !spec.gate),
      )
    : fields;
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export type CatalogFields = {
  id: string;
  title: string;
  url: string;
  body: string;
  summary: string;
  phase: string;
  roleIds: string[];
  stageId: string;
  stageIds: string[];
  category: string;
  localId: string;
  /** Optional ASCII name (英文名) for prompts and skills. */
  englishName: string;
  /** Skills: prompts the skill was distilled from (来源提示词). */
  sourcePromptIds: string[];
  /** 状态 select, or "" when the library has none or it is unset. */
  status: string;
  /** 启用状态 select, or "" when absent or unset. */
  enablement: string;
  /** Skills only: SkillMeta v1 (ADR-044). */
  skill?: SkillMeta;
};

const joinLines = (pairs: [string, string][], separator = "\n") =>
  pairs
    .filter(([, value]) => value.trim())
    .map(([label, value]) => (label ? `${label}：${value}` : value))
    .join(separator);
const dot = (...parts: string[]) =>
  parts.filter((part) => part.trim()).join(" · ");

/**
 * Validates one generated row against the library's field contract and maps it
 * to the flat fields the app and the plugin generator read.
 */
export function catalogRow(
  library: CatalogLibrary,
  value: unknown,
): CatalogFields {
  const row = record(value);
  const id = row?.id;
  if (typeof id !== "string" || !id.trim())
    throw Error(`${library}: missing page ID`);
  const context = `${library}/${id}`;
  const properties = record(row?.properties);
  if (!properties) throw Error(`${context}: missing properties`);
  const url = row?.url;
  if (typeof url !== "string" || !url.startsWith("https://"))
    throw Error(`${context}: invalid page URL`);
  const values: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(fieldsOf(library))) {
    if (!Object.prototype.hasOwnProperty.call(properties, name)) {
      if (spec.optional) continue;
      throw Error(`${context}: missing field ${name}`);
    }
    const field = properties[name];
    const valid =
      spec.type === "relation"
        ? Array.isArray(field) &&
          field.every((item) => typeof item === "string" && item.trim()) &&
          new Set(field).size === field.length
        : spec.type === "number"
          ? field === null || typeof field === "number"
          : spec.type === "select"
            ? field === null ||
              (typeof field === "string" &&
                (!spec.options || spec.options.includes(field)))
            : typeof field === "string";
    if (!valid) throw Error(`${context}: invalid field ${name}`);
    values[name] = field;
  }
  const str = (name: string) =>
    typeof values[name] === "string" ? (values[name] as string) : "";
  const ids = (name: string) =>
    Array.isArray(values[name]) ? (values[name] as string[]) : [];
  const name = str("名称");
  if (!name.trim()) throw Error(`${context}: invalid field 名称`);
  const base: CatalogFields = {
    id,
    title: name,
    url,
    body: "",
    summary: "",
    phase: "",
    roleIds: [],
    stageId: "",
    stageIds: [],
    category: "",
    localId: "",
    englishName: "",
    sourcePromptIds: [],
    status: str("状态").trim(),
    enablement: str("启用状态").trim(),
  };
  switch (library) {
    case "roles":
      return {
        ...base,
        body: str("系统提示词"),
        category: str(categoryField).trim(),
      };
    case "prompts":
      if (!str("正文").trim()) throw Error(`${context}: invalid field 正文`);
      return {
        ...base,
        body: str("正文"),
        summary: str("什么时候用"),
        phase: str("环节"),
        roleIds: ids("角色"),
        localId: str(localIdField).trim(),
        englishName: str(englishNameField).trim(),
      };
    case "stages": {
      const order = values["顺序"];
      return {
        ...base,
        title: typeof order === "number" ? `${order}. ${name}` : name,
        summary: str("标准依据"),
        body: joinLines(
          [
            ["", str("说明")],
            ["标准依据", str("标准依据")],
          ],
          "\n\n",
        ),
      };
    }
    case "gates":
      return {
        ...base,
        roleIds: ids("把关人"),
        stageId: ids("阶段")[0] ?? "",
        summary: str("放行条件"),
        body: joinLines(
          [
            ["自主度等级", str("自主度等级")],
            ["放行条件", str("放行条件")],
            ["必须满足", str("必须满足") && `\n${str("必须满足")}`],
            ["应该满足", str("应该满足") && `\n${str("应该满足")}`],
          ],
          "\n\n",
        ),
      };
    case "deliverables":
      return {
        ...base,
        roleIds: ids("产出角色"),
        stageId: ids("阶段")[0] ?? "",
        summary: dot(str("信息项类型"), str("验收依据")),
        body: joinLines([
          ["信息项类型", str("信息项类型")],
          ["验收依据", str("验收依据")],
          ["验收标准", str("验收标准")],
          ["模板", str("模板")],
        ]),
      };
    case "flows":
      return {
        ...base,
        stageIds: ids("经过阶段"),
        summary: dot(str("出处"), str("适用任务")),
        body: joinLines([
          ["出处", str("出处")],
          ["适用任务", str("适用任务")],
          ["说明", str("说明")],
          ["门的自主度", str("门的自主度")],
        ]),
      };
    case "skills":
      return {
        ...base,
        roleIds: ids("角色"),
        summary: dot(str("版本"), str("状态")),
        body: str("用途"),
        englishName: str(englishNameField).trim(),
        sourcePromptIds: ids("来源提示词"),
        skill: skillMeta(context, id, str, ids),
      };
    case "resources":
      return {
        ...base,
        roleIds: ids("关联角色"),
        summary: dot(str("类型"), str("用途")),
        body: str("内容与引用"),
      };
  }
}

function skillMeta(
  context: string,
  id: string,
  str: (name: string) => string,
  ids: (name: string) => string[],
): SkillMeta {
  const meta: SkillMeta = { id };
  const single = (key: keyof SkillMeta, name: string) => {
    const value = str(name).trim();
    if (value) Object.assign(meta, { [key]: value });
  };
  const multi = (key: keyof SkillMeta, name: string) => {
    const values = lines(str(name));
    if (values.length) Object.assign(meta, { [key]: values });
  };
  single("version", "版本");
  single("status", "状态");
  single("enablement", "启用状态");
  single("tier", "层级");
  single("origin", "来源");
  single("canonical", "正本");
  multi("aliases", "别名");
  single("invocation", "调用句");
  if (ids("依赖资源").length) meta.dependencyIds = ids("依赖资源");
  multi("dependencies", "依赖");
  single("verifiedVersion", "验证版本");
  multi("evidence", "证据链接");
  const legacy = lines(str(legacyIdField)).map((value) => {
    const parsed = legacyId(value);
    if (!parsed) throw Error(`${context}: invalid field ${legacyIdField}`);
    return parsed;
  });
  if (legacy.length) meta.legacyIds = [...new Set(legacy)];
  return meta;
}

/**
 * ADR-044 §5.2 rule 5: a legacy ID belongs to at most one skill and never
 * equals a current page ID, so it cannot take over another row's history.
 */
export function validateLegacyIds(
  currentIds: ReadonlySet<string>,
  skills: Iterable<{ id: string; title: string; skill?: SkillMeta }>,
) {
  const owners = new Map<string, string>();
  for (const skill of skills)
    for (const legacy of skill.skill?.legacyIds ?? []) {
      if (currentIds.has(legacy))
        throw Error(
          `skills/${skill.id}: ${legacyIdField} ${legacy} is a current page ID (${skill.title})`,
        );
      const owner = owners.get(legacy);
      if (owner && owner !== skill.id)
        throw Error(
          `skills/${skill.id}: ${legacyIdField} ${legacy} also on skills/${owner} (${skill.title})`,
        );
      owners.set(legacy, skill.id);
    }
}

export function validatePromptRoles(
  roleIds: ReadonlySet<string>,
  prompts: Iterable<{ id: string; roleIds: string[] }>,
) {
  for (const prompt of prompts)
    for (const roleId of prompt.roleIds)
      if (!roleIds.has(roleId))
        throw Error(`prompts/${prompt.id}: unresolved 角色 relation ${roleId}`);
}
