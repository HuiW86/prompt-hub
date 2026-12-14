import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "./catalog";
import {
  catalogMaxAgeMs,
  evaluateSkill,
  invocationName,
  localProof,
  type ProofContext,
  type SkillInventory,
  type SkillMeta,
} from "./skill-policy";

vi.mock("./ipc", () => ({
  readCatalog: vi.fn(),
  readSkillInventory: vi.fn(),
}));
const ipc = await import("./ipc");
const { useCatalog, decideSkill } = await import("./useCatalog");

const REV = "0123456789abcdef0123456789abcdef01234567";
const NOW = Date.parse("2026-12-13T10:00:00Z");

const meta: SkillMeta = {
  id: "skill",
  version: "V1",
  status: "可用",
  enablement: "已启用",
  tier: "高阶核心",
  origin: "自建",
  canonical: "github.com/HuiW86/skills/review",
  invocation: "/review 这个方案",
  dependencies: ["无"],
  verifiedVersion: "V1",
  evidence: ["https://example.invalid/evidence"],
};

const inventory = (over: Partial<SkillInventory> = {}): SkillInventory => ({
  configured: true,
  rootsReadable: true,
  installs: [{ name: "review", version: "V1", catalogId: null }],
  unreadable: [],
  scope: "this-device:macos",
  checkedAtMs: NOW,
  catalogSync: { revision: REV, syncedAtMs: NOW - 60_000 },
  ...over,
});

const context = (over: Partial<ProofContext> = {}): ProofContext => ({
  inventory: inventory(),
  catalogRevision: REV,
  catalogOk: true,
  ...over,
});

const decide = (m: SkillMeta, c: ProofContext) =>
  evaluateSkill(m, localProof(m, c));

describe("localProof (M-02 I-04)", () => {
  it("reads the skill name a 调用句 calls", () => {
    expect(invocationName("/review 这个方案")).toBe("review");
    expect(invocationName("  /org-plugin:review x")).toBe("review");
    expect(invocationName("review")).toBeNull();
    expect(invocationName("")).toBeNull();
    expect(invocationName(undefined)).toBeNull();
  });

  it("lets a skill be copied only when every condition holds", () => {
    const proof = localProof(meta, context());
    expect(proof).toEqual({
      scope: "this-device:macos",
      installed: true,
      version: "V1",
      dependenciesMet: true,
      missingDependencies: [],
      accessible: true,
      conflict: false,
      checkedAt: "2026-12-13T10:00:00.000Z",
      catalogFresh: true,
    });
    expect(evaluateSkill(meta, proof)).toMatchObject({
      copyable: true,
      installed: true,
      verified: true,
      reasons: [],
    });
  });

  it("proves nothing without configured roots or a 调用句", () => {
    expect(
      localProof(
        meta,
        context({ inventory: inventory({ configured: false }) }),
      ),
    ).toBeNull();
    expect(localProof(meta, context({ inventory: null }))).toBeNull();
    expect(
      localProof({ ...meta, invocation: "说一句话" }, context()),
    ).toBeNull();
    expect(decide(meta, context({ inventory: null })).reasons).toEqual([
      "no-local-proof",
    ]);
  });

  it("keeps installed and verified apart: installed but unverified is not copyable", () => {
    const decision = decide({ ...meta, verifiedVersion: "V0" }, context());
    expect(decision).toMatchObject({
      installed: true,
      verified: false,
      copyable: false,
    });
    expect(decision.reasons).toEqual(["unverified"]);
  });

  it("names each failure with its own reason", () => {
    const cases: [string, SkillMeta, ProofContext, string][] = [
      [
        "not installed",
        meta,
        context({ inventory: inventory({ installs: [] }) }),
        "not-installed",
      ],
      [
        "root unreadable",
        meta,
        context({ inventory: inventory({ rootsReadable: false }) }),
        "no-permission",
      ],
      [
        "entry unreadable",
        meta,
        context({ inventory: inventory({ unreadable: ["review"] }) }),
        "no-permission",
      ],
      [
        "dependency text",
        { ...meta, dependencies: ["Node 22"] },
        context(),
        "dependencies-missing",
      ],
      [
        "version drift",
        meta,
        context({
          inventory: inventory({
            installs: [{ name: "review", version: "V2", catalogId: null }],
          }),
        }),
        "version-drift",
      ],
      [
        "installed without a version",
        meta,
        context({
          inventory: inventory({
            installs: [{ name: "review", version: null, catalogId: null }],
          }),
        }),
        "version-drift",
      ],
      [
        "two installs disagree",
        meta,
        context({
          inventory: inventory({
            installs: [
              { name: "review", version: "V1", catalogId: null },
              { name: "review", version: "V2", catalogId: "skill" },
            ],
          }),
        }),
        "version-drift",
      ],
      [
        "same name, another skill",
        meta,
        context({
          inventory: inventory({
            installs: [
              { name: "review", version: "V1", catalogId: null },
              { name: "review", version: "V1", catalogId: "other" },
            ],
          }),
        }),
        "install-conflict",
      ],
      [
        "catalog read failed",
        meta,
        context({ catalogOk: false }),
        "catalog-stale",
      ],
      [
        "no sync receipt",
        meta,
        context({ inventory: inventory({ catalogSync: null }) }),
        "catalog-stale",
      ],
      [
        "receipt for another revision",
        meta,
        context({ catalogRevision: "f".repeat(40) }),
        "catalog-stale",
      ],
      [
        "no checkout revision",
        meta,
        context({ catalogRevision: null }),
        "catalog-stale",
      ],
      [
        "sync too old",
        meta,
        context({
          inventory: inventory({
            catalogSync: {
              revision: REV,
              syncedAtMs: NOW - catalogMaxAgeMs - 1,
            },
          }),
        }),
        "catalog-stale",
      ],
      [
        "sync from the future",
        meta,
        context({
          inventory: inventory({
            catalogSync: { revision: REV, syncedAtMs: NOW + 1 },
          }),
        }),
        "catalog-stale",
      ],
    ];
    for (const [label, m, c, reason] of cases) {
      const decision = decide(m, c);
      expect(decision.copyable, label).toBe(false);
      expect(decision.reasons, label).toEqual([reason]);
    }
  });

  it("never proves a 依赖资源 locally, even when a skill with that ID is installed", () => {
    const proof = localProof(
      { ...meta, dependencyIds: ["resource-1"], dependencies: [] },
      context({
        inventory: inventory({
          installs: [
            { name: "review", version: "V1", catalogId: null },
            { name: "resource-1", version: "V1", catalogId: "resource-1" },
          ],
        }),
      }),
    );
    expect(proof).toMatchObject({
      dependenciesMet: false,
      missingDependencies: ["resource-1"],
    });
  });

  it("does not treat unknown dependencies as met", () => {
    const proof = localProof(
      { ...meta, dependencies: [], dependencyIds: [] },
      context(),
    );
    expect(proof?.dependenciesMet).toBe(false);
  });

  it("does not match an install declaring another catalog ID", () => {
    const proof = localProof(
      meta,
      context({
        inventory: inventory({
          installs: [{ name: "review", version: "V1", catalogId: "other" }],
        }),
      }),
    );
    expect(proof).toMatchObject({ installed: false, conflict: true });
  });
});

const entry = (skill: SkillMeta): Entry => ({
  id: skill.id,
  title: "评审",
  localId: "",
  kind: "skills",
  body: "",
  summary: "",
  roleIds: [],
  stageId: "",
  phase: "",
  raci: {},
  stageIds: [],
  url: "",
  category: "",
  skill,
});

describe("decideSkill", () => {
  it("ignores evidence read against another catalog revision", () => {
    const proofs = { inventory: inventory(), revision: "old" };
    expect(decideSkill(entry(meta), proofs, REV, true)?.reasons).toEqual([
      "no-local-proof",
    ]);
    expect(
      decideSkill(entry(meta), { ...proofs, revision: REV }, REV, true)
        ?.copyable,
    ).toBe(true);
  });

  it("returns null for entries that are not skills", () => {
    expect(
      decideSkill({ ...entry(meta), kind: "prompts" }, null, REV, true),
    ).toBeNull();
  });
});

describe("useCatalog local evidence", () => {
  const readCatalog = vi.mocked(ipc.readCatalog);
  const readInventory = vi.mocked(ipc.readSkillInventory);
  beforeEach(() => {
    readCatalog.mockReset();
    readInventory.mockReset();
  });

  it("checks this machine after the catalog and allows copying when all holds", async () => {
    readCatalog.mockResolvedValue({ revision: REV, entries: [entry(meta)] });
    readInventory.mockResolvedValue(inventory());
    const { result } = renderHook(() => useCatalog());
    await waitFor(() =>
      expect(result.current.decide(result.current.entries[0])?.copyable).toBe(
        true,
      ),
    );
    expect(result.current.evidence).toEqual({
      checked: true,
      configured: true,
    });
  });

  it("keeps the last list on a failed read but disables copying", async () => {
    readCatalog.mockResolvedValueOnce({
      revision: REV,
      entries: [entry(meta)],
    });
    readInventory.mockResolvedValue(inventory());
    const { result } = renderHook(() => useCatalog());
    await waitFor(() =>
      expect(result.current.decide(result.current.entries[0])?.copyable).toBe(
        true,
      ),
    );
    readCatalog.mockRejectedValueOnce(new Error("broken"));
    await act(() => result.current.reload());
    expect(result.current.entries).toHaveLength(1);
    expect(result.current.error).not.toBe("");
    expect(result.current.decide(result.current.entries[0])?.copyable).toBe(
      false,
    );
  });

  it("drops evidence when the inventory read fails", async () => {
    readCatalog.mockResolvedValue({ revision: REV, entries: [entry(meta)] });
    readInventory.mockRejectedValue(new Error("skill-roots.json: invalid"));
    const { result } = renderHook(() => useCatalog());
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() =>
      expect(result.current.decide(result.current.entries[0])?.reasons).toEqual(
        ["no-local-proof"],
      ),
    );
  });

  it("clears evidence after uninstall and after a catalog generation change", async () => {
    readCatalog.mockResolvedValueOnce({
      revision: REV,
      entries: [entry(meta)],
    });
    readInventory.mockResolvedValueOnce(inventory());
    const { result } = renderHook(() => useCatalog());
    await waitFor(() =>
      expect(result.current.decide(result.current.entries[0])?.copyable).toBe(
        true,
      ),
    );
    // Uninstalled: same revision, the next read finds nothing.
    readCatalog.mockResolvedValueOnce(null);
    readInventory.mockResolvedValueOnce(inventory({ installs: [] }));
    await act(() => result.current.reload());
    expect(result.current.decide(result.current.entries[0])?.reasons).toEqual([
      "not-installed",
    ]);
    // New generation: the old receipt no longer matches the revision.
    const next = "e".repeat(40);
    readCatalog.mockResolvedValueOnce({
      revision: next,
      entries: [entry({ ...meta, version: "V2", verifiedVersion: "V2" })],
    });
    readInventory.mockResolvedValueOnce(inventory());
    await act(() => result.current.reload());
    expect(result.current.decide(result.current.entries[0])?.reasons).toEqual([
      "version-drift",
      "catalog-stale",
    ]);
  });

  it("recheck returns the 调用句 of the fresh read, and none when it may not be copied", async () => {
    readCatalog.mockResolvedValueOnce({
      revision: REV,
      entries: [entry(meta)],
    });
    readInventory.mockResolvedValue(inventory());
    const { result } = renderHook(() => useCatalog());
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    const next = "d".repeat(40);
    readCatalog.mockResolvedValueOnce({
      revision: next,
      entries: [entry({ ...meta, invocation: "/review 新的调用句" })],
    });
    readInventory.mockResolvedValueOnce(
      inventory({ catalogSync: { revision: next, syncedAtMs: NOW - 1 } }),
    );
    let fresh: Awaited<ReturnType<typeof result.current.recheck>> = null;
    await act(async () => {
      fresh = await result.current.recheck("skill");
    });
    expect(fresh).toMatchObject({ invocation: "/review 新的调用句" });

    readCatalog.mockResolvedValueOnce(null);
    readInventory.mockResolvedValueOnce(
      inventory({
        installs: [],
        catalogSync: { revision: next, syncedAtMs: NOW - 1 },
      }),
    );
    await act(async () => {
      fresh = await result.current.recheck("skill");
    });
    expect(fresh).toMatchObject({
      invocation: null,
      decision: { copyable: false, reasons: ["not-installed"] },
    });

    readCatalog.mockRejectedValueOnce(new Error("broken"));
    await act(async () => {
      fresh = await result.current.recheck("skill");
    });
    expect(fresh).toBeNull();
    await act(async () => {
      readCatalog.mockResolvedValueOnce(null);
      fresh = await result.current.recheck("missing");
    });
    expect(fresh).toBeNull();
  });
});
