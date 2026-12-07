import type { Entry } from "./catalog";

/** The Notion 分类 options in their intended order. */
export const roleCategories = [
  "治理与道层",
  "产品与设计",
  "研发与质量",
  "交付与增长",
  "平台与基建",
];
export const uncategorized = "未分类";

/**
 * Groups roles by 分类: the standard groups first, then any other category
 * in first-seen order, then 未分类. Returns null when no role has a
 * category, so an ungrouped catalog stays a flat list. Empty groups never
 * appear.
 */
export function groupRoles(
  roles: Entry[],
): { name: string; roles: Entry[] }[] | null {
  if (!roles.some((role) => role.category)) return null;
  const groups = new Map<string, Entry[]>(
    roleCategories.map((name) => [name, []]),
  );
  for (const role of roles) {
    const name = role.category || uncategorized;
    if (name !== uncategorized && !groups.has(name)) groups.set(name, []);
    groups.get(name)?.push(role);
  }
  const rest = roles.filter((role) => !role.category);
  return [...groups, [uncategorized, rest] as const]
    .filter(([, members]) => members.length)
    .map(([name, members]) => ({ name, roles: members }));
}
