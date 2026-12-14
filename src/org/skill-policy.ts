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
  /** Dependencies with no local evidence, by catalog ID or registered text. */
  missingDependencies?: string[];
  /**
   * False when a configured skill root, or the entry this skill would be
   * installed in, could not be read: absence there proves nothing.
   */
  accessible?: boolean;
  /** Another skill installed under the same name would answer the 调用句. */
  conflict?: boolean;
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
  | "no-permission"
  | "install-conflict"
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
    if (proof.accessible === false) reasons.push("no-permission");
    if (proof.conflict) reasons.push("install-conflict");
    if (!proof.installed) reasons.push("not-installed");
    // Drift compares an installed version; nothing installed is not-installed.
    if (
      proof.installed &&
      (!meta.version?.trim() || proof.version?.trim() !== meta.version.trim())
    )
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

/**
 * What the app read from the configured skill roots (src-tauri/src/skill_proof.rs).
 * Names and versions only: no filesystem path leaves the native side.
 */
export type SkillInventory = {
  /** At least one skill root is configured; otherwise nothing can be proven. */
  configured: boolean;
  /** Every configured root was found and read. */
  rootsReadable: boolean;
  installs: {
    /** Frontmatter name, or the directory name when it has none. */
    name: string;
    version: string | null;
    /** Optional `prompt-hub-id` frontmatter: the Skills page it installs. */
    catalogId: string | null;
  }[];
  /** Entry names that exist but could not be read or left their root. */
  unreadable: string[];
  /** Device scope of the check, e.g. "this-device:macos". */
  scope: string;
  checkedAtMs: number;
  /**
   * The sync side's success receipt, already matched to the catalog
   * generation on disk; null when there is none or it does not match.
   */
  catalogSync: { revision: string; syncedAtMs: number } | null;
};

/** A catalog sync older than this is stale (the pull runs every five minutes). */
export const catalogMaxAgeMs = 60 * 60 * 1000;

/** The skill name a 调用句 calls: `/review 这个方案` → `review`, `/plugin:x` → `x`. */
export function invocationName(invocation?: string) {
  const match = /^\/([^\s/]+)/u.exec(invocation?.trim() ?? "");
  const name = match?.[1].split(":").pop();
  return name || null;
}

/** 依赖 text that states there is no dependency. */
export const noDependency = "无";

export type ProofContext = {
  inventory: SkillInventory | null;
  /** Revision the catalog on screen was read at; null without a checkout. */
  catalogRevision: string | null;
  /** The last catalog read succeeded. */
  catalogOk: boolean;
};

/**
 * Builds the local proof for one skill from the inventory. Returns null when
 * nothing on this machine can speak for it (no roots configured, no 调用句 to
 * match): unknown is never treated as installed.
 *
 * Dependencies: nothing on this machine can vouch for a 依赖资源 (a resource
 * page, not an installed skill) or for free 依赖 text, so either keeps the
 * skill closed; only an explicit 「无」 counts as met.
 */
export function localProof(
  meta: SkillMeta,
  context: ProofContext,
): LocalProof | null {
  const { inventory } = context;
  const name = invocationName(meta.invocation);
  if (!inventory?.configured || !name) return null;
  const sameName = inventory.installs.filter(
    (install) => install.name === name,
  );
  const matches = sameName.filter(
    (install) => install.catalogId === null || install.catalogId === meta.id,
  );
  const versions = new Set(
    matches.map((install) => install.version?.trim() ?? ""),
  );
  const version = versions.size === 1 ? [...versions][0] : "";
  const missingDependencies = [
    ...(meta.dependencyIds ?? []),
    ...(meta.dependencies ?? [])
      .map((text) => text.trim())
      .filter((text) => text !== noDependency),
  ];
  const known =
    (meta.dependencyIds?.length ?? 0) + (meta.dependencies?.length ?? 0) > 0;
  const sync = inventory.catalogSync;
  return {
    scope: inventory.scope,
    installed: matches.length > 0,
    ...(version ? { version } : {}),
    dependenciesMet: known && missingDependencies.length === 0,
    missingDependencies,
    accessible: inventory.rootsReadable && !inventory.unreadable.includes(name),
    conflict: sameName.length > matches.length,
    checkedAt: new Date(inventory.checkedAtMs).toISOString(),
    catalogFresh:
      context.catalogOk &&
      sync !== null &&
      context.catalogRevision !== null &&
      sync.revision === context.catalogRevision.toLowerCase() &&
      sync.syncedAtMs <= inventory.checkedAtMs &&
      inventory.checkedAtMs - sync.syncedAtMs <= catalogMaxAgeMs,
  };
}
