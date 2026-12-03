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
  kind: Kind;
  body: string;
  summary: string;
  roleId: string;
  stageId: string;
  phase: string;
  raci: Record<string, string>;
  stageIds: string[];
  url: string;
};
export const phases = ["规划", "执行", "检查", "改进"];
export function parseCatalog(data: unknown): Entry[] {
  if (!Array.isArray(data)) throw Error("目录应为列表");
  const ids = new Set<string>();
  return data.map((row) => {
    if (
      !row ||
      typeof row !== "object" ||
      typeof row.id !== "string" ||
      !row.id ||
      ids.has(row.id) ||
      typeof row.title !== "string" ||
      !row.title.trim() ||
      !Object.prototype.hasOwnProperty.call(labels, row.kind)
    )
      throw Error("目录条目的名称、类型或唯一标识无效");
    ids.add(row.id);
    const field = (key: string) =>
      typeof row[key] === "string" ? row[key] : "";
    const raci: Record<string, string> = {};
    if (row.raci && typeof row.raci === "object")
      for (const [key, mark] of Object.entries(row.raci)) {
        if (typeof mark === "string" && ["R", "A", "C", "I"].includes(mark))
          raci[key] = mark;
      }
    return {
      id: row.id,
      title: row.title,
      kind: row.kind,
      summary: field("summary"),
      body: field("body"),
      roleId: field("roleId"),
      stageId: field("stageId"),
      phase: field("phase"),
      raci,
      stageIds: Array.isArray(row.stageIds)
        ? row.stageIds.filter((id: unknown) => typeof id === "string")
        : [],
      url: field("url"),
    };
  });
}
export function matches(entry: Entry, query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return [
    entry.title,
    entry.summary,
    entry.body,
    entry.phase,
    labels[entry.kind],
  ].some((s) => s.toLocaleLowerCase().includes(needle));
}
