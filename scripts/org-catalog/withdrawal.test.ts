import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { catalogLibraries } from "../../src/org/catalog-contract";
import { writeCatalog } from "./generate";
import {
  contentDigest,
  git,
  markerFile,
  markerJson,
  parseMarker,
  parseWithdrawal,
  publisher,
  sha256,
  signMarker,
  signWithdrawal,
  withdrawalJson,
  type WithdrawalMarker,
} from "./marker";
import {
  parsePlan,
  publishCatalog,
  readPlan,
  type PublishPlan,
} from "./publish";
import { pullCatalog, type PullResult } from "./pull";
import fixture from "./fixtures/snapshot.json";

const T0 = 1_765_600_000_000;
const minute = 60_000;
const here = __dirname;

const pem = (key: KeyObject) =>
  key.export({ type: key.type === "public" ? "spki" : "pkcs8", format: "pem" });
const botEnv = (ms: number) => {
  const date = `@${Math.floor(ms / 1000)} +0000`;
  return {
    GIT_AUTHOR_NAME: publisher.name,
    GIT_AUTHOR_EMAIL: publisher.email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: publisher.name,
    GIT_COMMITTER_EMAIL: publisher.email,
    GIT_COMMITTER_DATE: date,
  };
};
const humanEnv = {
  GIT_AUTHOR_NAME: "Someone",
  GIT_AUTHOR_EMAIL: "someone@example.com",
  GIT_COMMITTER_NAME: "Someone",
  GIT_COMMITTER_EMAIL: "someone@example.com",
};

type CatalogFile = {
  schemaVersion: number;
  library: string;
  generation: string;
  rows: { id: string; properties: Record<string, unknown> }[];
};

/** Same Git-heavy harness as sync-receipt.test.ts, so the same 20s per case. */
describe("withdrawal-only publish and pull", { timeout: 20_000 }, () => {
  let base: string;
  let upstream: string;
  let work: string;
  let checkout: string;
  let receipt: string;
  let publicKey: string;
  let signingKey: KeyObject;
  let first: { generation: string; revision: string };
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    const empty = join(tmpdir(), `org-withdraw-gitconfig-${process.pid}`);
    await writeFile(empty, "");
    Object.assign(process.env, {
      GIT_CONFIG_GLOBAL: empty,
      GIT_CONFIG_NOSYSTEM: "1",
      ...humanEnv,
    });
  });
  afterAll(() => {
    process.env = savedEnv;
  });

  const read = async (root: string, library: string) =>
    JSON.parse(
      await readFile(join(root, "catalog", `${library}.json`), "utf8"),
    ) as CatalogFile;

  /**
   * Stands in for the generator's withdrawal-only output (#103 owns it):
   * rewrites all eight files from the current ones through `edit`, under one
   * new generation, and returns the matching plan.
   */
  async function rewrite(
    edit: (library: string, file: CatalogFile) => void,
  ): Promise<Extract<PublishPlan, { mode: "withdrawal-only" }>> {
    const files = await Promise.all(
      catalogLibraries.map((library) => read(work, library)),
    );
    const previousGeneration = files[0].generation;
    files.forEach((file, index) => edit(catalogLibraries[index], file));
    const generation = createHash("sha256")
      .update(JSON.stringify(files.map((file) => file.rows)))
      .digest("hex");
    for (const file of files)
      await writeFile(
        join(work, "catalog", `${file.library}.json`),
        `${JSON.stringify({ ...file, generation }, null, 2)}\n`,
      );
    return {
      schemaVersion: 1,
      mode: "withdrawal-only",
      previousGeneration,
      generation,
    };
  }
  const dropSkill = (library: string, file: CatalogFile) => {
    if (library === "skills") file.rows = [];
  };

  async function withdraw(
    nowMs: number,
    edit: (library: string, file: CatalogFile) => void = dropSkill,
  ) {
    const plan = await rewrite(edit);
    const result = await publishCatalog({
      root: work,
      nowMs,
      signingKey,
      plan,
    });
    await git(work, ["push", "--quiet", "origin", "main"]);
    return result;
  }

  async function publish(ms: number) {
    await writeCatalog(fixture, work);
    const result = await publishCatalog({ root: work, nowMs: ms, signingKey });
    await git(work, ["push", "--quiet", "origin", "main"]);
    return result;
  }

  const pull = (ms: number) =>
    pullCatalog({
      checkout,
      receipt,
      upstream,
      branch: "main",
      publicKey,
      nowMs: ms,
    });
  const head = () => git(checkout, ["rev-parse", "HEAD"]);
  const receiptJsonValue = async () =>
    JSON.parse(await readFile(receipt, "utf8").catch(() => "null"));

  function expectRefused(result: PullResult, reason: RegExp) {
    expect(result.status).toBe("refused");
    if (result.status === "refused") expect(result.reason).toMatch(reason);
  }

  /** Pushes a hand-made publisher commit at `ms` after `change` edits `work`. */
  async function forge(ms: number, change: () => Promise<void>) {
    await change();
    await git(work, ["add", "-A"]);
    await git(
      work,
      ["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "forged"],
      botEnv(ms),
    );
    await git(work, ["push", "--quiet", "origin", "main"]);
  }

  /** A withdrawal marker for the current `work` content on top of HEAD, signed by `key`. */
  async function forgedWithdrawal(
    fields: Partial<WithdrawalMarker>,
    plan: { previousGeneration: string; generation: string },
    key = signingKey,
  ) {
    const parent = await git(work, ["rev-parse", "HEAD"]);
    const previousBytes = await readFile(join(work, markerFile));
    const previous = parseMarker(previousBytes.toString("utf8"))!;
    const unsigned = {
      schemaVersion: 1 as const,
      mode: "withdrawal-only" as const,
      generation: plan.generation,
      previousGeneration: plan.previousGeneration,
      parent,
      previousMarkerSha256: sha256(previousBytes),
      publishedAtMs: previous.publishedAtMs,
      contentSha256: await contentDigest(work),
      ...fields,
    };
    return signWithdrawal(unsigned, key);
  }

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "org-withdraw-"));
    upstream = join(base, "upstream.git");
    work = join(base, "work");
    checkout = join(base, "data", "org");
    receipt = join(base, "data", "org-sync.json");
    await mkdir(join(base, "data"));
    await git(base, ["init", "--quiet", "--bare", "-b", "main", upstream]);
    await git(base, ["clone", "--quiet", upstream, work]);
    await writeFile(join(work, "README.md"), "organization catalog\n");
    await git(work, ["add", "-A"]);
    await git(work, ["-c", "commit.gpgsign=false", "commit", "-qm", "init"]);
    await git(work, ["push", "--quiet", "origin", "main"]);
    const keys = generateKeyPairSync("ed25519");
    signingKey = keys.privateKey;
    publicKey = join(base, "publish-public.pem");
    await writeFile(publicKey, pem(keys.publicKey));
    const { revision, marker } = await publish(T0);
    first = { generation: marker.generation, revision };
    await git(base, ["clone", "--quiet", upstream, checkout]);
    return () => rm(base, { recursive: true, force: true });
  });

  it("syncs a pure withdrawal without extending the receipt deadline", async () => {
    expect((await pull(T0 + minute)).status).toBe("synced");
    const before = await receiptJsonValue();
    // Withdrawn 20 minutes later; the marker still carries T0.
    const { revision, marker } = await withdraw(T0 + 20 * minute);
    expect(marker.publishedAtMs).toBe(T0);
    expect(
      Number(await git(work, ["log", "-1", "--format=%ct", revision])),
    ).toBe(T0 / 1000);
    const result = await pull(T0 + 21 * minute);
    expect(result).toEqual({
      status: "synced",
      receipt: {
        schemaVersion: 1,
        revision,
        generation: marker.generation,
        syncedAtMs: before.syncedAtMs,
      },
    });
    expect(await head()).toBe(revision);
    expect((await read(checkout, "skills")).rows).toEqual([]);
    // Same deadline as the original publish: still 60 minutes after T0.
    expectRefused(await pull(T0 + 61 * minute), /older than 60 minutes/);
    expect(await receiptJsonValue()).toBeNull();
  });

  it("syncs the withdrawal from a checkout that never pulled its parent", async () => {
    const { revision } = await withdraw(T0 + 5 * minute);
    const result = await pull(T0 + 6 * minute);
    expect(result).toMatchObject({
      status: "synced",
      receipt: { revision, syncedAtMs: T0 },
    });
  });

  it("signs a withdrawal in a depth-1 clone, as the sync workflow checks out", async () => {
    await rm(work, { recursive: true, force: true });
    await git(base, [
      "clone",
      "--quiet",
      "--depth=1",
      `file://${upstream}`,
      work,
    ]);
    // Git hides the boundary commit's parent here.
    expect(await git(work, ["log", "-1", "--format=%P"])).toBe("");
    const { revision, marker } = await withdraw(T0 + 5 * minute);
    expect(marker.parent).toBe(first.revision);
    expect(await pull(T0 + 6 * minute)).toMatchObject({
      status: "synced",
      receipt: { revision, syncedAtMs: T0 },
    });
  });

  it("chains a second withdrawal on the first, still at the original time", async () => {
    await withdraw(T0 + 5 * minute);
    const { marker } = await withdraw(T0 + 10 * minute, (library, file) => {
      if (library === "resources") file.rows = [];
    });
    expect(marker.publishedAtMs).toBe(T0);
    expect(await pull(T0 + 11 * minute)).toMatchObject({
      status: "synced",
      receipt: { syncedAtMs: T0 },
    });
  });

  it("never moves the receipt time backwards through a withdrawal", async () => {
    await publish(T0 + 10 * minute);
    expect((await pull(T0 + 11 * minute)).status).toBe("synced");
    // A publisher run with a slow clock, then a withdrawal carrying that time.
    // The pull refuses the slow publish but the work tree has it; withdraw on it.
    await publish(T0 + 5 * minute);
    await withdraw(T0 + 12 * minute);
    expectRefused(await pull(T0 + 13 * minute), /not newer/);
  });

  it("keeps the strict check on normal publishes: an equal time is not newer", async () => {
    expect((await pull(T0 + minute)).status).toBe("synced");
    await publish(T0);
    expectRefused(await pull(T0 + 2 * minute), /not newer/);
  });

  describe("publish refuses", () => {
    it.each([
      [
        "an added row",
        (library: string, file: CatalogFile) => {
          dropSkill(library, file);
          if (library === "prompts")
            file.rows.push({ ...file.rows[0], id: "f".repeat(32) });
        },
        /adds a row/,
      ],
      [
        "an edited row",
        (library: string, file: CatalogFile) => {
          dropSkill(library, file);
          if (library === "roles") file.rows[0].properties["名称"] = "篡改";
        },
        /edits a row/,
      ],
      ["no removed row", () => {}, /removes no rows/],
    ])("%s", async (_, edit, reason) => {
      const before = await git(work, ["rev-parse", "HEAD"]);
      const plan = await rewrite(edit);
      await expect(
        publishCatalog({ root: work, nowMs: T0 + minute, signingKey, plan }),
      ).rejects.toThrow(reason);
      expect(await git(work, ["rev-parse", "HEAD"])).toBe(before);
    });

    it("a plan that names another generation", async () => {
      const plan = await rewrite(dropSkill);
      for (const wrong of [
        { ...plan, previousGeneration: "a".repeat(64) },
        { ...plan, generation: "b".repeat(64) },
        {
          schemaVersion: 1 as const,
          mode: "normal" as const,
          generation: plan.previousGeneration,
        },
      ])
        await expect(
          publishCatalog({
            root: work,
            nowMs: T0 + minute,
            signingKey,
            plan: wrong,
          }),
        ).rejects.toThrow(/previous generation|does not match the plan/);
    });

    it("on top of a HEAD that is not a trusted publish", async () => {
      // A human commit on top of the signed publish.
      await writeFile(join(work, "README.md"), "edited\n");
      await git(work, ["add", "-A"]);
      await git(work, ["-c", "commit.gpgsign=false", "commit", "-qm", "x"]);
      const plan = await rewrite(dropSkill);
      await expect(
        publishCatalog({ root: work, nowMs: T0 + minute, signingKey, plan }),
      ).rejects.toThrow(/not committed by the publisher/);
    });

    it("with a key other than the one that signed HEAD", async () => {
      const plan = await rewrite(dropSkill);
      await expect(
        publishCatalog({
          root: work,
          nowMs: T0 + minute,
          signingKey: generateKeyPairSync("ed25519").privateKey,
          plan,
        }),
      ).rejects.toThrow(/signature is invalid/);
    });
  });

  describe("pull refuses a forged withdrawal and keeps HEAD", () => {
    async function expectForgedRefused(
      fields: Partial<WithdrawalMarker>,
      reason: RegExp,
      options: {
        edit?: (l: string, f: CatalogFile) => void;
        key?: KeyObject;
      } = {},
    ) {
      expect((await pull(T0 + minute)).status).toBe("synced");
      const before = await head();
      const plan = await rewrite(options.edit ?? dropSkill);
      const marker = await forgedWithdrawal(fields, plan, options.key);
      await forge(marker.publishedAtMs, () =>
        writeFile(join(work, markerFile), withdrawalJson(marker)),
      );
      expectRefused(await pull(T0 + 2 * minute), reason);
      expect(await head()).toBe(before);
      expect(await receiptJsonValue()).toBeNull();
    }

    it("that moves the publish time forward", () =>
      expectForgedRefused(
        { publishedAtMs: T0 + minute },
        /does not carry the previous publish time/,
      ));

    it("that names another previous marker", () =>
      expectForgedRefused(
        { previousMarkerSha256: "c".repeat(64) },
        /another previous marker/,
      ));

    it("that adds a row", () =>
      expectForgedRefused({}, /not a pure removal: .*adds a row/, {
        edit: (library, file) => {
          dropSkill(library, file);
          if (library === "prompts")
            file.rows.push({ ...file.rows[0], id: "e".repeat(32) });
        },
      }));

    it("that edits a row", () =>
      expectForgedRefused({}, /not a pure removal: .*edits a row/, {
        edit: (library, file) => {
          dropSkill(library, file);
          if (library === "roles") file.rows[0].properties["名称"] = "篡改";
        },
      }));

    it("signed with another key", () =>
      expectForgedRefused({}, /signature is invalid/, {
        key: generateKeyPairSync("ed25519").privateKey,
      }));

    it("that carries a normal publish signature", async () => {
      expect((await pull(T0 + minute)).status).toBe("synced");
      const plan = await rewrite(dropSkill);
      const marker = await forgedWithdrawal({}, plan);
      // Sign the same bytes the normal way: the domain tags must not overlap.
      const normal = signMarker(
        {
          schemaVersion: 1,
          generation: marker.generation,
          parent: marker.parent,
          publishedAtMs: marker.publishedAtMs,
          contentSha256: marker.contentSha256,
        },
        signingKey,
      );
      await forge(T0, () =>
        writeFile(
          join(work, markerFile),
          withdrawalJson({ ...marker, signature: normal.signature }),
        ),
      );
      expectRefused(await pull(T0 + 2 * minute), /signature is invalid/);
    });

    it("replayed on top of a later publish", async () => {
      const { marker } = await withdraw(T0 + 5 * minute);
      const withdrawn = await Promise.all(
        catalogLibraries.map((library) => read(work, library)),
      );
      await publish(T0 + 10 * minute);
      expect((await pull(T0 + 11 * minute)).status).toBe("synced");
      const before = await head();
      await forge(T0, async () => {
        for (const file of withdrawn)
          await writeFile(
            join(work, "catalog", `${file.library}.json`),
            `${JSON.stringify(file, null, 2)}\n`,
          );
        await writeFile(
          join(work, markerFile),
          withdrawalJson(marker as WithdrawalMarker),
        );
      });
      expectRefused(await pull(T0 + 12 * minute), /another commit/);
      expect(await head()).toBe(before);
    });

    it("that skips back past a newer receipt", async () => {
      // Withdrawal of the T0 publish pushed to a side branch, then made main
      // after the client already synced a T0+10 publish.
      const side = await withdraw(T0 + 5 * minute);
      await git(work, ["reset", "--quiet", "--hard", first.revision]);
      await git(work, ["push", "--quiet", "--force", "origin", "main"]);
      await publish(T0 + 10 * minute);
      expect((await pull(T0 + 11 * minute)).status).toBe("synced");
      await git(work, [
        "push",
        "--quiet",
        "--force",
        "origin",
        `${side.revision}:main`,
      ]);
      expectRefused(await pull(T0 + 12 * minute), /moved backwards/);
    });
  });

  it("does not let a withdrawal marker pass as a normal one or the reverse", async () => {
    const plan = await rewrite(dropSkill);
    const marker = await forgedWithdrawal({}, plan);
    expect(parseMarker(withdrawalJson(marker))).toBeNull();
    expect(parseWithdrawal(withdrawalJson(marker))).toEqual(marker);
    const normal = parseMarker(await readFile(join(work, markerFile), "utf8"))!;
    expect(parseWithdrawal(markerJson(normal))).toBeNull();
    expect(
      parseWithdrawal(
        withdrawalJson({ ...marker, previousGeneration: marker.generation }),
      ),
    ).toBeNull();
  });

  describe("plan", () => {
    const g = "1".repeat(64);
    const p = "2".repeat(64);
    it.each([
      [{ schemaVersion: 1, mode: "normal", generation: g }, true],
      [
        {
          schemaVersion: 1,
          mode: "withdrawal-only",
          previousGeneration: p,
          generation: g,
        },
        true,
      ],
      [{ schemaVersion: 1, mode: "withdrawal-only", generation: g }, false],
      [
        {
          schemaVersion: 1,
          mode: "withdrawal-only",
          previousGeneration: g,
          generation: g,
        },
        false,
      ],
      [
        {
          schemaVersion: 1,
          mode: "normal",
          previousGeneration: p,
          generation: g,
        },
        false,
      ],
      [{ schemaVersion: 2, mode: "normal", generation: g }, false],
      [
        { schemaVersion: 1, mode: "normal", generation: g, publishedAtMs: T0 },
        false,
      ],
      [{ schemaVersion: 1, mode: "extend", generation: g }, false],
    ])("parses %j as valid=%s", (value, valid) => {
      expect(parsePlan(JSON.stringify(value)) !== null).toBe(valid);
    });

    it("must live outside the organization repository", async () => {
      const inside = join(work, "plan.json");
      await writeFile(
        inside,
        JSON.stringify({ schemaVersion: 1, mode: "normal", generation: g }),
      );
      await expect(readPlan(inside, work)).rejects.toThrow(/outside/);
    });
  });

  it("publish CLI signs a withdrawal from --withdrawal-plan and refuses a bad plan", async () => {
    const plan = await rewrite(dropSkill);
    const planPath = join(base, "plan.json");
    const cli = () =>
      spawnSync(
        process.execPath,
        [
          join(here, "publish.ts"),
          "--org-repo",
          work,
          "--withdrawal-plan",
          planPath,
        ],
        {
          env: {
            ...process.env,
            ORG_CATALOG_SIGNING_KEY: pem(signingKey) as string,
          },
          encoding: "utf8",
        },
      );
    await writeFile(planPath, JSON.stringify({ ...plan, extra: 1 }));
    const bad = cli();
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("withdrawal plan is malformed");
    await writeFile(planPath, JSON.stringify(plan));
    const ok = cli();
    expect(ok.stderr).toBe("");
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/withdrawal-only/);
    const marker = parseWithdrawal(
      await readFile(join(work, markerFile), "utf8"),
    )!;
    expect(marker.publishedAtMs).toBe(T0);
    expect(marker.previousGeneration).toBe(first.generation);
  });
});
