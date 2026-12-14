import { record } from "../../src/org/catalog-contract.ts";
import { enabledValue } from "../../src/org/skill-policy.ts";

/** roles relation listing the prompts a role owns (the reverse side of prompts.角色). */
export const rolePromptsField = "提示词";
/**
 * prompts select: a non-blank option means the prompt is an organizational
 * process asset shared by all roles; null means it is not. A blank name is
 * rejected rather than read either way.
 */
export const sharedAssetField = "组织过程资产";
/** Fields read only to rebuild prompts.角色; never written to the catalog. */
export const reverseRelationFields = {
  roles: [rolePromptsField],
  prompts: [sharedAssetField],
} as const;

const nonBlank = (value: unknown) =>
  typeof value === "string" && value.trim() !== "";
const canonicalId = (id: string) => id.replace(/-/g, "").toLowerCase();

/**
 * When prompts.角色 is a native relation the snapshot is returned unchanged.
 * When it is rich_text (legacy text), prompts.角色 is rebuilt by page ID from
 * roles.提示词 and handed on as the v1 relation; the legacy text is neither
 * read nor output, and the input snapshot is not modified. Any doubt about the
 * reverse relation stops generation: nothing is inferred from names.
 */
/** prompts.角色 is legacy text, so roles.提示词 must be read in full. */
export const isReverseSchema = (promptsSchema: unknown) =>
  record(record(promptsSchema)?.角色)?.type === "rich_text";

export function normalizePromptRoles(snapshot: unknown): unknown {
  const libraries = record(record(snapshot)?.libraries);
  const roles = record(libraries?.roles);
  const prompts = record(libraries?.prompts);
  const roleField = record(record(prompts?.properties)?.角色);
  if (!roleField || !isReverseSchema(prompts?.properties)) return snapshot;

  const fail = (message: string): never => {
    throw Error(`prompts/角色 reverse relation: ${message}`);
  };
  const rolesSchema = record(roles?.properties);
  const promptsSchema = record(prompts?.properties)!;
  if (
    typeof roles?.id !== "string" ||
    typeof prompts?.id !== "string" ||
    !rolesSchema ||
    !Array.isArray(roles.pages) ||
    !Array.isArray(prompts.pages)
  )
    fail("roles and prompts need a data source ID, schema and pages");
  const reverse = record(rolesSchema![rolePromptsField]);
  if (reverse?.type !== "relation")
    fail(`roles.${rolePromptsField} must be a relation`);
  const target = record(reverse!.relation)?.data_source_id;
  if (
    typeof target !== "string" ||
    canonicalId(target) !== canonicalId(prompts!.id as string)
  )
    fail(`roles.${rolePromptsField} must reference the prompts data source`);
  if (record(promptsSchema[sharedAssetField])?.type !== "select")
    fail(`prompts.${sharedAssetField} must be a select`);

  const pageId = (page: Record<string, unknown> | undefined) =>
    typeof page?.id === "string" && page.id.trim()
      ? canonicalId(page.id)
      : fail("page without ID");
  const promptPages = (prompts!.pages as unknown[]).map(record);
  const promptIds = new Set(promptPages.map(pageId));

  // Prompt ID -> roles listing it, and the enabled roles among them.
  const owners = new Map<string, string[]>();
  const enabledOwners = new Map<string, number>();
  for (const page of (roles!.pages as unknown[]).map(record)) {
    const roleId = pageId(page);
    const properties = record(page?.properties);
    const relation = record(properties?.[rolePromptsField]);
    if (relation?.type !== "relation" || !Array.isArray(relation.relation))
      fail(`roles/${roleId}: missing ${rolePromptsField} relation`);
    if (relation!.has_more !== false)
      fail(`roles/${roleId}: incomplete ${rolePromptsField} relation`);
    const enabled =
      record(record(properties?.启用状态)?.select)?.name === enabledValue;
    const seen = new Set<string>();
    for (const item of relation!.relation as unknown[]) {
      const raw = record(item)?.id;
      if (typeof raw !== "string" || !raw.trim())
        fail(`roles/${roleId}: invalid ${rolePromptsField} item`);
      const promptId = canonicalId(raw as string);
      if (seen.has(promptId))
        fail(`roles/${roleId}: duplicate ${rolePromptsField} ${promptId}`);
      seen.add(promptId);
      if (!promptIds.has(promptId))
        fail(`roles/${roleId}: unresolved ${rolePromptsField} ${promptId}`);
      owners.set(promptId, [...(owners.get(promptId) ?? []), roleId]);
      if (enabled)
        enabledOwners.set(promptId, (enabledOwners.get(promptId) ?? 0) + 1);
    }
  }

  const pages = promptPages.map((page) => {
    const id = pageId(page);
    const properties = record(page?.properties);
    if (record(properties?.角色)?.type !== "rich_text")
      fail(`prompts/${id}: 角色 must be rich_text like its schema`);
    const shared = record(properties?.[sharedAssetField]);
    if (
      shared?.type !== "select" ||
      (shared.select !== null && !nonBlank(record(shared.select)?.name))
    )
      fail(`prompts/${id}: invalid ${sharedAssetField} select`);
    const isShared = shared!.select !== null;
    const listed = owners.get(id) ?? [];
    if (isShared && listed.length)
      fail(
        `prompts/${id}: shared ${sharedAssetField} prompt is also on a role`,
      );
    const enabled =
      record(record(properties?.启用状态)?.select)?.name === enabledValue;
    if (enabled && !isShared && !enabledOwners.get(id))
      fail(
        `prompts/${id}: enabled prompt is neither shared nor on an enabled role`,
      );
    return {
      ...page,
      properties: {
        ...properties,
        角色: {
          type: "relation",
          has_more: false,
          relation: listed.map((roleId) => ({ id: roleId })),
        },
      },
    };
  });
  return {
    ...record(snapshot),
    libraries: {
      ...libraries,
      prompts: {
        ...prompts,
        properties: {
          ...promptsSchema,
          角色: {
            id: roleField.id,
            type: "relation",
            relation: { data_source_id: roles!.id },
          },
        },
        pages,
      },
    },
  };
}
