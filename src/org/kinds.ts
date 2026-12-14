import {
  DoorOpen,
  Layers,
  Link2,
  MessageSquareText,
  Package,
  ShieldCheck,
  Users,
  Workflow,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { labels, type Entry, type Kind } from "./catalog";
import type { SkillDecision, SkillReason } from "./skill-policy";
import type { SkillRecheck } from "./useCatalog";

export const kindIcons: Record<Kind, LucideIcon> = {
  roles: Users,
  stages: Layers,
  prompts: MessageSquareText,
  skills: Wrench,
  resources: Link2,
  standards: ShieldCheck,
  gates: DoorOpen,
  deliverables: Package,
  flows: Workflow,
};

/** Kinds whose primary action opens the library instead of copying the body. */
const openKinds: Kind[] = ["roles", "stages", "gates", "flows", "deliverables"];
/**
 * Enter copies the body of these. A skill's body is its 用途, which is never
 * copied: a skill copies its 调用句 only (see {@link copiesSkill}).
 */
export const copiesBody = (entry: Entry) =>
  !!entry.body && entry.kind !== "skills" && !openKinds.includes(entry.kind);

/** A skill whose 调用句 the last check allows copying on this machine. */
export const copiesSkill = (entry: Entry, decision: SkillDecision | null) =>
  entry.kind === "skills" && !!decision?.copyable;

/** Enter, double-click and the row's copy button. */
export const rowCopies = (entry: Entry, decision: SkillDecision | null) =>
  copiesBody(entry) || copiesSkill(entry, decision);

/** The reader's 复制 button: any body, except a skill copies only its 调用句. */
export const readerCopies = (entry: Entry, decision: SkillDecision | null) =>
  entry.kind === "skills" ? copiesSkill(entry, decision) : !!entry.body;

export const copyName = (entry: Entry) =>
  entry.kind === "skills" ? "复制调用句" : "复制";

/** Why a skill cannot be copied, in the order evaluateSkill found them. */
export const reasonText: Record<SkillReason, string> = {
  withdrawn: "已撤回",
  "not-enabled": "未启用",
  "status-unavailable": "状态不是「可用」",
  unverified: "当前版本未核验",
  "canonical-unknown": "未登记正本",
  "canonical-generated": "正本指向生成的插件",
  "dependencies-unknown": "依赖未登记",
  "no-invocation": "没有调用句",
  "no-local-proof": "缺少本机证据",
  "no-permission": "无权读取本机技能目录",
  "install-conflict": "本机有同名的其他技能",
  "not-installed": "本机未安装",
  "version-drift": "本机版本与登记版本不一致",
  "dependencies-missing": "依赖未满足",
  "catalog-stale": "缺少同步证据或目录已过期",
};
/** Reasons a summary-only skill can state: the rest is unseen, not absent. */
const summaryReasons: readonly SkillReason[] = [
  "withdrawn",
  "not-enabled",
  "status-unavailable",
];
/**
 * Why a skill cannot be copied, readable. A not-enabled skill shows only its
 * approved summary, so 正本, 调用句 or 依赖 missing from it proves nothing:
 * those reasons are folded into 「其余信息未公开」.
 */
export function reasonsLine(decision: SkillDecision) {
  const summary = decision.display !== "full";
  const shown = summary
    ? decision.reasons.filter((reason) => summaryReasons.includes(reason))
    : decision.reasons;
  return [
    ...shown.map((reason) => reasonText[reason]),
    ...(summary ? ["其余信息未公开"] : []),
  ].join("；");
}

/**
 * The text to put on the clipboard. A skill is judged again from a fresh read
 * of the catalog and this machine, and its 调用句 comes from that read, never
 * from the row on screen: keyboard, buttons and the role view all pass here.
 */
export async function copyText(
  entry: Entry,
  recheck: (id: string) => Promise<SkillRecheck | null>,
): Promise<{ text: string } | { blocked: string }> {
  if (entry.kind !== "skills") return { text: entry.body };
  const fresh = await recheck(entry.id).catch(() => null);
  if (!fresh) return { blocked: "这项技能已不在目录中或无法重新核验，未复制" };
  if (!fresh.invocation)
    return {
      blocked: `不能复制调用句：${reasonsLine(fresh.decision) || "未通过核验"}`,
    };
  return { text: fresh.invocation };
}

/**
 * A skill's row line: 层级 (never guessed), 启用状态 unless enabled, then its
 * approved summary (版本 · 状态 for registered rows).
 */
export function skillLine(entry: Entry) {
  const meta = entry.skill;
  if (entry.kind !== "skills" || !meta) return entry.summary;
  return [
    meta.tier ?? "未分类",
    meta.enablement !== "已启用" && (meta.enablement ?? "未启用"),
    entry.summary,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** One quiet line of context: kind, roles, phase, usage. */
export function metaLine(
  entry: Entry,
  roles: Map<string, string>,
  count?: number,
  withKind = false,
) {
  return [
    withKind && labels[entry.kind],
    entry.kind === "skills" && (entry.skill?.tier ?? "未分类"),
    ...entry.roleIds.map((id) => roles.get(id)),
    entry.phase,
    count && `已使用 ${count} 次`,
  ]
    .filter(Boolean)
    .join(" · ");
}
