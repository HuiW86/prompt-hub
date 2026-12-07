export const schemaVersion = 1;
export const phases = ["规划", "执行", "检查", "改进"];
export const promptPhases = [...phases, "标准"];
export const localIdField = "本地 ID";
/** Optional single-select on the roles data source; groups the role list. */
export const categoryField = "分类";
export const catalogFields = {
  roles: { 名称: "title", 系统提示词: "rich_text" },
  prompts: {
    名称: "title",
    正文: "rich_text",
    什么时候用: "rich_text",
    环节: "select",
    角色: "relation",
  },
} as const;
export type CatalogLibrary = keyof typeof catalogFields;
export const catalogLibraries: CatalogLibrary[] = ["roles", "prompts"];

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function catalogRow(library: CatalogLibrary, value: unknown) {
  const row = record(value);
  const id = row?.id;
  if (typeof id !== "string" || !id.trim())
    throw Error(`${library}: missing page ID`);
  const context = `${library}/${id}`;
  const properties = record(row?.properties);
  const field = (name: string) => {
    if (!properties || !Object.prototype.hasOwnProperty.call(properties, name))
      throw Error(`${context}: missing field ${name}`);
    return properties[name];
  };
  const string = (name: string, required = false) => {
    const text = field(name);
    if (typeof text !== "string" || (required && !text.trim()))
      throw Error(`${context}: invalid field ${name}`);
    return text;
  };
  const title = string("名称", true);
  const url = row?.url;
  if (typeof url !== "string" || !url.startsWith("https://"))
    throw Error(`${context}: invalid page URL`);
  if (library === "roles") {
    const category = properties?.[categoryField];
    if (category != null && typeof category !== "string")
      throw Error(`${context}: invalid field ${categoryField}`);
    return {
      id,
      title,
      url,
      category: typeof category === "string" ? category.trim() : "",
      body: string("系统提示词"),
      summary: "",
      phase: "",
      roleIds: [] as string[],
    };
  }
  const body = string("正文", true);
  const summary = string("什么时候用");
  const localId = properties?.[localIdField];
  if (localId !== undefined && typeof localId !== "string")
    throw Error(`${context}: invalid field ${localIdField}`);
  const phase = field("环节");
  if (
    phase !== null &&
    (typeof phase !== "string" || !promptPhases.includes(phase))
  )
    throw Error(`${context}: invalid field 环节`);
  const roleIds = field("角色");
  if (
    !Array.isArray(roleIds) ||
    roleIds.some((role) => typeof role !== "string" || !role.trim())
  )
    throw Error(`${context}: invalid field 角色`);
  if (new Set(roleIds).size !== roleIds.length)
    throw Error(`${context}: duplicate 角色 relation`);
  return {
    id,
    title,
    url,
    body,
    summary,
    phase: phase ?? "",
    roleIds: roleIds as string[],
    localId: typeof localId === "string" ? localId.trim() : "",
  };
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
