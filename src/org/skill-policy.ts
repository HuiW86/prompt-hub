/**
 * ADR-044 skill policy: one rule set for the app, the plugin generator and
 * (mirrored in repo-core) the MCP server. Missing or unknown values never make
 * a skill more available; installed, enabled and verified are judged
 * separately and never inferred from one another (ADR-044 §5.2).
 */

export type SkillTier = "高阶核心" | "专业" | "基础";
export type SkillOrigin = "自建" | "Anthropic" | "社区" | "其他";
export const skillTiers: readonly SkillTier[] = ["高阶核心", "专业", "基础"];
export const skillOrigins: readonly SkillOrigin[] = [
  "自建",
  "Anthropic",
  "社区",
  "其他",
];

export type SkillMeta = {
  /** Skills page ID; same as the catalog row id. The only required field. */
  id: string;
  version?: string;
  status?: string;
  enablement?: string;
  tier?: SkillTier;
  origin?: SkillOrigin;
  canonical?: string;
  aliases?: string[];
  invocation?: string;
  dependencyIds?: string[];
  dependencies?: string[];
  verifiedVersion?: string;
  evidence?: string[];
  legacyIds?: string[];
};

/** Evidence from this machine (owned by M-02 I-04); null when unchecked. */
export type LocalProof = {
  /** Device scope the proof was taken on. */
  scope: string;
  installed: boolean;
  /** Installed version; must equal the registered 版本. */
  version?: string;
  dependenciesMet: boolean;
  /** ISO time of the local check. */
  checkedAt: string;
  /** The catalog the check ran against is the latest successful sync. */
  catalogFresh: boolean;
};

export type SkillReason =
  | "withdrawn"
  | "not-enabled"
  | "status-unavailable"
  | "unverified"
  | "canonical-unknown"
  | "canonical-generated"
  | "dependencies-unknown"
  | "no-invocation"
  | "no-local-proof"
  | "not-installed"
  | "version-drift"
  | "dependencies-missing"
  | "catalog-stale";

export type SkillDecision = {
  /** full: every field; summary: only {@link summaryKeys}; hidden: not output. */
  display: "full" | "summary" | "hidden";
  /** May ship inside a generated role plugin (and its 调用句 may leave via MCP). */
  distributable: boolean;
  /** The 调用句 may be copied to the clipboard on this machine. */
  copyable: boolean;
  enabled: boolean;
  verified: boolean;
  installed: boolean;
  reasons: SkillReason[];
};

/** 启用状态 that opens a skill; every other value, or none, keeps it closed. */
export const enabledValue = "已启用";
/** 状态 that allows distribution and copying. */
export const availableStatus = "可用";
/** Values of 启用状态 or 状态 that withdraw a row: it is not output at all. */
export const withdrawnValues: readonly string[] = [
  "已撤回",
  "暂不启用",
  "已停用",
  "已退役",
];
/** SkillMeta keys a not-enabled (e.g. 待过滤) skill may still show. */
export const summaryKeys = [
  "id",
  "version",
  "status",
  "enablement",
  "tier",
  "origin",
  "aliases",
] as const satisfies readonly (keyof SkillMeta)[];

export const isWithdrawn = (status?: string, enablement?: string) =>
  withdrawnValues.includes(status?.trim() ?? "") ||
  withdrawnValues.includes(enablement?.trim() ?? "");

/** 正本 must point outside the generated plugin tree, or it would be its own copy. */
export const generatedCanonical = (canonical: string) =>
  /^(\.\/)?(plugins|\.claude-plugin)(\/|$)/u.test(canonical.trim());

export function dependenciesKnown(meta: SkillMeta) {
  return (
    (meta.dependencyIds?.length ?? 0) > 0 ||
    (meta.dependencies?.length ?? 0) > 0
  );
}

export function isVerified(meta: SkillMeta) {
  const version = meta.version?.trim();
  return (
    !!version &&
    meta.verifiedVersion?.trim() === version &&
    (meta.evidence?.length ?? 0) > 0
  );
}

export function evaluateSkill(
  meta: SkillMeta,
  proof: LocalProof | null,
): SkillDecision {
  if (isWithdrawn(meta.status, meta.enablement))
    return {
      display: "hidden",
      distributable: false,
      copyable: false,
      enabled: false,
      verified: false,
      installed: false,
      reasons: ["withdrawn"],
    };
  const reasons: SkillReason[] = [];
  const enabled = meta.enablement?.trim() === enabledValue;
  const verified = isVerified(meta);
  const canonical = meta.canonical?.trim() ?? "";
  if (!enabled) reasons.push("not-enabled");
  if (meta.status?.trim() !== availableStatus)
    reasons.push("status-unavailable");
  if (!verified) reasons.push("unverified");
  if (!canonical) reasons.push("canonical-unknown");
  else if (generatedCanonical(canonical)) reasons.push("canonical-generated");
  if (!dependenciesKnown(meta)) reasons.push("dependencies-unknown");
  const distributable = reasons.length === 0;
  if (!meta.invocation?.trim()) reasons.push("no-invocation");
  const installed = !!proof?.installed;
  if (!proof) reasons.push("no-local-proof");
  else {
    if (!proof.installed) reasons.push("not-installed");
    if (!meta.version?.trim() || proof.version?.trim() !== meta.version.trim())
      reasons.push("version-drift");
    if (!proof.dependenciesMet) reasons.push("dependencies-missing");
    if (!proof.catalogFresh) reasons.push("catalog-stale");
  }
  return {
    display: enabled ? "full" : "summary",
    distributable,
    copyable: reasons.length === 0,
    enabled,
    verified,
    installed,
    reasons,
  };
}

/** The part of a skill a viewer may see under {@link SkillDecision.display}. */
export function visibleSkill(meta: SkillMeta, decision: SkillDecision) {
  if (decision.display === "hidden") return null;
  if (decision.display === "full") return meta;
  const visible: SkillMeta = { id: meta.id };
  for (const key of summaryKeys)
    if (meta[key] !== undefined) Object.assign(visible, { [key]: meta[key] });
  return visible;
}

/** ADR-044 §5.2 rule 4: one item per line, trimmed, blank lines dropped, first occurrence kept. */
export function lines(value: string) {
  return [
    ...new Set(
      value
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

/** ADR-044 §5.2 rule 5: 32 hex digits, hyphens optional; returned lowercased without hyphens. */
export function legacyId(value: string) {
  const id = value.replace(/-/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/u.test(id) ? id : null;
}

/**
 * Skills to drop because a reference (来源提示词 or 依赖资源) reaches a row that
 * is withdrawn or missing: withdrawn content must not come back indirectly.
 * `available` holds the IDs of every row that survives.
 */
export function blockedSkills(
  skills: Iterable<{ id: string; refs: readonly string[] }>,
  available: ReadonlySet<string>,
) {
  const blocked = new Set<string>();
  for (const skill of skills)
    if (skill.refs.some((id) => !available.has(id))) blocked.add(skill.id);
  return blocked;
}
