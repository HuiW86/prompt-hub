import { describe, expect, it } from "vitest";
import {
  blockedSkills,
  evaluateSkill,
  isWithdrawn,
  legacyId,
  lines,
  visibleSkill,
  type LocalProof,
  type SkillMeta,
} from "./skill-policy";

const meta: SkillMeta = {
  id: "skill",
  version: "V1",
  status: "可用",
  enablement: "已启用",
  tier: "高阶核心",
  origin: "自建",
  canonical: "github.com/HuiW86/skills/review",
  aliases: ["需求编译", "Requirement Compilation"],
  invocation: "/review 这个方案",
  dependencies: ["无"],
  verifiedVersion: "V1",
  evidence: ["https://example.invalid/evidence"],
  legacyIds: ["0123456789abcdef0123456789abcdef"],
};
const proof: LocalProof = {
  scope: "this-mac",
  installed: true,
  version: "V1",
  dependenciesMet: true,
  checkedAt: "2026-12-13T00:00:00Z",
  catalogFresh: true,
};

describe("evaluateSkill (ADR-044)", () => {
  it("lets an enabled, available, verified and installed skill be shown, shipped and copied", () => {
    expect(evaluateSkill(meta, proof)).toEqual({
      display: "full",
      distributable: true,
      copyable: true,
      enabled: true,
      verified: true,
      installed: true,
      reasons: [],
    });
  });

  it("keeps distribution and copying apart: without local proof it ships but does not copy", () => {
    const decision = evaluateSkill(meta, null);
    expect(decision).toMatchObject({
      display: "full",
      distributable: true,
      copyable: false,
      installed: false,
    });
    expect(decision.reasons).toEqual(["no-local-proof"]);
  });

  it("lets nothing through for a registration with only an id (legacy row, missing fields)", () => {
    const decision = evaluateSkill({ id: "old" }, proof);
    expect(decision).toMatchObject({
      display: "summary",
      distributable: false,
      copyable: false,
      enabled: false,
      verified: false,
    });
    expect(decision.reasons).toEqual(
      expect.arrayContaining([
        "not-enabled",
        "status-unavailable",
        "unverified",
        "canonical-unknown",
        "dependencies-unknown",
        "no-invocation",
        "version-drift",
      ]),
    );
  });

  it.each(["已撤回", "暂不启用", "已停用", "已退役"])(
    "hides a skill withdrawn as %s, in either field",
    (value) => {
      for (const withdrawn of [
        { ...meta, enablement: value },
        { ...meta, status: value },
      ]) {
        const decision = evaluateSkill(withdrawn, proof);
        expect(decision).toMatchObject({
          display: "hidden",
          distributable: false,
          copyable: false,
          reasons: ["withdrawn"],
        });
        expect(visibleSkill(withdrawn, decision)).toBeNull();
      }
    },
  );

  it("shows only the approved summary of a 待过滤 skill", () => {
    const pending = { ...meta, enablement: "待过滤", status: "待开发" };
    const decision = evaluateSkill(pending, proof);
    expect(decision).toMatchObject({
      display: "summary",
      distributable: false,
      copyable: false,
    });
    expect(visibleSkill(pending, decision)).toEqual({
      id: "skill",
      version: "V1",
      status: "待开发",
      enablement: "待过滤",
      tier: "高阶核心",
      origin: "自建",
      aliases: ["需求编译", "Requirement Compilation"],
    });
  });

  it("invalidates verification when 版本 changes", () => {
    const upgraded = { ...meta, version: "V2" };
    const decision = evaluateSkill(upgraded, { ...proof, version: "V2" });
    expect(decision).toMatchObject({
      verified: false,
      distributable: false,
      copyable: false,
    });
    expect(decision.reasons).toEqual(["unverified"]);
  });

  it.each([
    [{ evidence: undefined }, "unverified"],
    [{ verifiedVersion: undefined }, "unverified"],
    [{ status: "待验证" }, "status-unavailable"],
    [{ status: undefined }, "status-unavailable"],
    [{ enablement: "待过滤" }, "not-enabled"],
    [{ enablement: "未知值" }, "not-enabled"],
    [{ canonical: " " }, "canonical-unknown"],
    [{ canonical: "plugins/role/skills/x" }, "canonical-generated"],
    [{ canonical: "./.claude-plugin/marketplace.json" }, "canonical-generated"],
    [{ dependencies: undefined }, "dependencies-unknown"],
  ] as const)("refuses distribution when %o (%s)", (change, reason) => {
    const decision = evaluateSkill({ ...meta, ...change }, proof);
    expect(decision.distributable).toBe(false);
    expect(decision.copyable).toBe(false);
    expect(decision.reasons).toContain(reason);
  });

  it("accepts a 依赖资源 relation as known dependencies", () => {
    expect(
      evaluateSkill(
        { ...meta, dependencies: undefined, dependencyIds: ["resource"] },
        proof,
      ).distributable,
    ).toBe(true);
  });

  it.each([
    [{ installed: false }, "not-installed"],
    [{ version: "V0" }, "version-drift"],
    [{ version: undefined }, "version-drift"],
    [{ dependenciesMet: false }, "dependencies-missing"],
    [{ catalogFresh: false }, "catalog-stale"],
  ] as const)(
    "does not copy when local proof says %o (%s)",
    (change, reason) => {
      const decision = evaluateSkill(meta, { ...proof, ...change });
      expect(decision.copyable).toBe(false);
      expect(decision.distributable).toBe(true);
      expect(decision.reasons).toEqual([reason]);
    },
  );

  it("does not copy without a 调用句", () => {
    const decision = evaluateSkill({ ...meta, invocation: "" }, proof);
    expect(decision.copyable).toBe(false);
    expect(decision.reasons).toEqual(["no-invocation"]);
  });

  it("never infers one state from another", () => {
    // Installed but not enabled: still not enabled, not copyable.
    const installedOnly = evaluateSkill({ ...meta, enablement: "" }, proof);
    expect(installedOnly).toMatchObject({
      installed: true,
      enabled: false,
      verified: true,
      copyable: false,
    });
    // Enabled but unverified: enabled stays true, verified false.
    expect(
      evaluateSkill({ ...meta, verifiedVersion: "V0" }, proof),
    ).toMatchObject({ enabled: true, verified: false, installed: true });
  });
});

describe("helpers", () => {
  it("splits multi-value fields by line, trimmed and deduplicated in order", () => {
    expect(lines(" a \n\nb\r\na\n ")).toEqual(["a", "b"]);
  });

  it("normalizes legacy IDs and rejects anything else", () => {
    expect(legacyId("01234567-89AB-CDEF-0123-456789ABCDEF")).toBe(
      "0123456789abcdef0123456789abcdef",
    );
    expect(legacyId("EDL")).toBeNull();
    expect(legacyId("0123456789abcdef0123456789abcde")).toBeNull();
  });

  it("detects withdrawal in either field and ignores unknown values", () => {
    expect(isWithdrawn("已撤回", undefined)).toBe(true);
    expect(isWithdrawn(undefined, " 暂不启用 ")).toBe(true);
    expect(isWithdrawn("待开发", "待过滤")).toBe(false);
  });

  it("blocks skills whose references are withdrawn or missing", () => {
    expect(
      blockedSkills(
        [
          { id: "ok", refs: ["p1"] },
          { id: "gone", refs: ["p1", "p2"] },
          { id: "none", refs: [] },
        ],
        new Set(["p1"]),
      ),
    ).toEqual(new Set(["gone"]));
  });
});
