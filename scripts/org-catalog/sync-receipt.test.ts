import { spawnSync } from "node:child_process";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { writeCatalog } from "./generate";
import {
  git,
  markerFile,
  markerJson,
  parseMarker,
  publisher,
  signMarker,
  type PublishMarker,
} from "./marker";
import { publishCatalog } from "./publish";
import { pullCatalog, type PullResult } from "./pull";
import fixture from "./fixtures/snapshot.json";

const T0 = 1_765_600_000_000;
const minute = 60_000;
const here = __dirname;

const keyPair = () => generateKeyPairSync("ed25519");
const pem = (key: KeyObject) =>
  key.export({ type: key.type === "public" ? "spki" : "pkcs8", format: "pem" });

/** Commit as the publisher identity at `ms`, the way a forger with push access would. */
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
const withoutSignature = (marker: PublishMarker) => ({
  schemaVersion: marker.schemaVersion,
  generation: marker.generation,
  parent: marker.parent,
  publishedAtMs: marker.publishedAtMs,
  contentSha256: marker.contentSha256,
});
const humanEnv = {
  GIT_AUTHOR_NAME: "Someone",
  GIT_AUTHOR_EMAIL: "someone@example.com",
  GIT_COMMITTER_NAME: "Someone",
  GIT_COMMITTER_EMAIL: "someone@example.com",
};

/**
 * Every case here runs several real Git subprocesses (clone, fetch, push,
 * cat-file); their I/O time varies enough on slower machines to pass the 5s
 * default, so this suite alone allows 20s per case.
 */
const gitSuite = { timeout: 20_000 };

describe("signed publish marker and local sync receipt", gitSuite, () => {
  let base: string;
  let upstream: string;
  let work: string;
  let checkout: string;
  let receipt: string;
  let publicKey: string;
  let signingKey: KeyObject;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    // Keep the developer's git config (signing, hooks, templates) out of the tests.
    const empty = join(tmpdir(), `org-sync-gitconfig-${process.pid}`);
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

  async function publish(
    ms: number,
    key = signingKey,
    snapshot: unknown = fixture,
  ) {
    const message = join(base, "message");
    await writeCatalog(snapshot, work, message);
    const result = await publishCatalog({
      root: work,
      nowMs: ms,
      signingKey: key,
      message: await readFile(message, "utf8"),
    });
    await git(work, ["push", "--quiet", "origin", "main"]);
    return result;
  }

  const pull = (ms: number, overrides: Record<string, string> = {}) =>
    pullCatalog({
      checkout,
      receipt,
      upstream,
      branch: "main",
      publicKey,
      nowMs: ms,
      ...overrides,
    });

  const head = () => git(checkout, ["rev-parse", "HEAD"]);
  const receiptText = () => readFile(receipt, "utf8").catch(() => null);

  /** Pushes a commit made in `work` by `env`, after `change` edits the tree. */
  async function pushCommit(
    env: Record<string, string>,
    change: () => Promise<void>,
  ) {
    await change();
    await git(work, ["add", "-A"]);
    await git(
      work,
      ["-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "manual"],
      env,
    );
    await git(work, ["push", "--quiet", "origin", "main"]);
  }

  function expectRefused(result: PullResult, reason: RegExp) {
    expect(result.status).toBe("refused");
    if (result.status === "refused") expect(result.reason).toMatch(reason);
  }

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), "org-sync-"));
    upstream = join(base, "upstream.git");
    work = join(base, "work");
    checkout = join(base, "data", "org");
    receipt = join(base, "data", "org-sync.json");
    await mkdir(join(base, "data"));
    await git(base, ["init", "--quiet", "--bare", "-b", "main", upstream]);
    await git(base, ["clone", "--quiet", upstream, work]);
    await writeFile(join(work, "README.md"), "organization catalog\n");
    await pushCommit(humanEnv, async () => {});
    const keys = keyPair();
    signingKey = keys.privateKey;
    publicKey = join(base, "publish-public.pem");
    await writeFile(publicKey, pem(keys.publicKey));
    await publish(T0);
    await git(base, ["clone", "--quiet", upstream, checkout]);
    return () => rm(base, { recursive: true, force: true });
  });

  it("writes exactly the four-field receipt the app reads, bound to the upstream time", async () => {
    const result = await pull(T0 + minute);
    expect(result.status).toBe("synced");
    const text = (await receiptText())!;
    expect(Object.keys(JSON.parse(text))).toEqual([
      "schemaVersion",
      "revision",
      "generation",
      "syncedAtMs",
    ]);
    const { generation } = JSON.parse(
      await readFile(join(checkout, "catalog", "skills.json"), "utf8"),
    );
    expect(JSON.parse(text)).toEqual({
      schemaVersion: 1,
      revision: await git(upstream, ["rev-parse", "main"]),
      generation,
      syncedAtMs: T0,
    });
    // Same shape skill_proof.rs accepts.
    expect(text).toMatch(
      /^\{"schemaVersion":1,"revision":"[0-9a-f]{40}","generation":"[0-9a-f]{64}","syncedAtMs":\d+\}\n$/,
    );
    expect((await readdir(join(base, "data"))).sort()).toEqual([
      "org",
      "org-sync.json",
    ]);
  });

  it("does not renew the receipt when nothing new was published", async () => {
    await pull(T0 + minute);
    const first = await receiptText();
    expect((await pull(T0 + 30 * minute)).status).toBe("synced");
    expect(await receiptText()).toBe(first);
    expectRefused(await pull(T0 + 61 * minute), /older than 60 minutes/);
    expect(await receiptText()).toBeNull();
  });

  it("advances on a new upstream success even when the catalog is unchanged", async () => {
    await pull(T0 + minute);
    const before = JSON.parse((await receiptText())!);
    const { revision } = await publish(T0 + 30 * minute);
    const result = await pull(T0 + 31 * minute);
    expect(result).toEqual({
      status: "synced",
      receipt: {
        ...before,
        revision,
        syncedAtMs: T0 + 30 * minute,
      },
    });
    expect(await head()).toBe(revision);
  });

  it("publishes and syncs a change to an existing catalog file", async () => {
    await pull(T0 + minute);
    const changed = structuredClone(fixture) as typeof fixture;
    changed.libraries.skills.pages[0].properties[
      "版本"
    ].rich_text[0].plain_text = "V0.2";
    const { revision, marker } = await publish(
      T0 + 10 * minute,
      signingKey,
      changed,
    );
    const result = await pull(T0 + 11 * minute);
    expect(result).toMatchObject({
      status: "synced",
      receipt: { revision, generation: marker.generation },
    });
    expect(
      await readFile(join(checkout, "catalog", "skills.json"), "utf8"),
    ).toContain("V0.2");
  });

  it("rejects a marker from the future", async () => {
    expectRefused(await pull(T0 - 1), /from the future/);
    expect(await receiptText()).toBeNull();
  });

  it("rejects a plain manual commit riding on the old marker without moving HEAD", async () => {
    await pull(T0 + minute);
    const before = await head();
    await pushCommit(humanEnv, () =>
      writeFile(join(work, "README.md"), "edited\n"),
    );
    expectRefused(
      await pull(T0 + 2 * minute),
      /not committed by the publisher/,
    );
    expect(await head()).toBe(before);
    expect(await receiptText()).toBeNull();
  });

  it("rejects a forged publisher commit that replays the old marker", async () => {
    await pull(T0 + minute);
    const before = await head();
    const old = parseMarker(await readFile(join(work, markerFile), "utf8"))!;
    await pushCommit(botEnv(T0), async () => {
      const path = join(work, "catalog", "roles.json");
      const roles = JSON.parse(await readFile(path, "utf8"));
      roles.rows[0].properties["名称"] = "篡改";
      await writeFile(path, `${JSON.stringify(roles, null, 2)}\n`);
      // Same signed fields, reformatted so the commit touches the marker.
      await writeFile(join(work, markerFile), JSON.stringify(old));
    });
    expectRefused(await pull(T0 + 2 * minute), /another commit/);
    expect(await head()).toBe(before);
  });

  it("rejects a marker whose signed fields were edited", async () => {
    const old = parseMarker(await readFile(join(work, markerFile), "utf8"))!;
    const parent = await git(work, ["rev-parse", "HEAD"]);
    await pushCommit(botEnv(T0 + minute), () =>
      writeFile(
        join(work, markerFile),
        markerJson({ ...old, parent, publishedAtMs: T0 + minute }),
      ),
    );
    expectRefused(await pull(T0 + 2 * minute), /signature is invalid/);
  });

  it("rejects catalog content that differs from the signed digest", async () => {
    const parent = await git(work, ["rev-parse", "HEAD"]);
    const old = parseMarker(await readFile(join(work, markerFile), "utf8"))!;
    await pushCommit(botEnv(T0 + minute), async () => {
      const path = join(work, "catalog", "prompts.json");
      await writeFile(
        path,
        (await readFile(path, "utf8")).replace("\n", " \n"),
      );
      const fields = withoutSignature(old);
      await writeFile(
        join(work, markerFile),
        markerJson(
          signMarker(
            { ...fields, parent, publishedAtMs: T0 + minute },
            signingKey,
          ),
        ),
      );
    });
    expectRefused(await pull(T0 + 2 * minute), /signed digest/);
  });

  it("rejects a publish signed with another key", async () => {
    await publish(T0 + minute, keyPair().privateKey);
    expectRefused(await pull(T0 + 2 * minute), /signature is invalid/);
  });

  it("fails closed without a usable public key", async () => {
    const theirs = join(checkout, "key.pem");
    await writeFile(theirs, await readFile(publicKey));
    for (const key of [join(base, "absent.pem"), theirs]) {
      expectRefused(await pull(T0 + minute, { publicKey: key }), /public key/);
    }
    const notEd = join(base, "rsa.pem");
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    await writeFile(notEd, pem(rsa.publicKey));
    expectRefused(await pull(T0 + minute, { publicKey: notEd }), /Ed25519/);
  });

  it("rejects an upstream that rewound and keeps HEAD", async () => {
    const first = await git(work, ["rev-parse", "HEAD"]);
    await publish(T0 + 10 * minute);
    await pull(T0 + 11 * minute);
    const before = await head();
    await git(work, ["push", "--quiet", "--force", "origin", `${first}:main`]);
    expectRefused(await pull(T0 + 12 * minute), /moved backwards/);
    expect(await head()).toBe(before);
    expect(await receiptText()).toBeNull();
  });

  it("rejects a rewind past the last receipt even after local history was reset", async () => {
    const first = await git(work, ["rev-parse", "HEAD"]);
    await publish(T0 + 10 * minute);
    await pull(T0 + 11 * minute);
    const kept = await receiptText();
    await git(work, ["push", "--quiet", "--force", "origin", `${first}:main`]);
    await git(checkout, ["reset", "--quiet", "--hard", first]);
    await writeFile(receipt, kept!);
    expectRefused(
      await pull(T0 + 12 * minute),
      /rewound past the last receipt/,
    );
  });

  it.each([
    [
      "a modified catalog file",
      (dir: string) =>
        writeFile(join(dir, "catalog", "skills.json"), "tampered\n"),
    ],
    ["an untracked file", (dir: string) => writeFile(join(dir, "extra"), "x")],
  ])("rejects a checkout with %s", async (_, dirty) => {
    await pull(T0 + minute);
    await dirty(checkout);
    expectRefused(await pull(T0 + 2 * minute), /local changes/);
    expect(await receiptText()).toBeNull();
  });

  it.each([["--skip-worktree"], ["--assume-unchanged"]])(
    "rejects an edit hidden behind %s before fast-forwarding",
    async (flag) => {
      await pull(T0 + minute);
      const before = await head();
      await publish(T0 + 10 * minute);
      await git(checkout, ["update-index", flag, "catalog/skills.json"]);
      await writeFile(join(checkout, "catalog", "skills.json"), "tampered\n");
      expectRefused(await pull(T0 + 11 * minute), /hides local edits/);
      expect(await head()).toBe(before);
      expect(await receiptText()).toBeNull();
    },
  );

  it("syncs a first upgrade from a checkout that has no marker yet", async () => {
    // Clone the pre-marker history (README only), then let the publish land.
    await rm(checkout, { recursive: true });
    const legacy = await git(work, ["rev-parse", "HEAD~1"]);
    await git(base, ["clone", "--quiet", upstream, checkout]);
    await git(checkout, ["reset", "--quiet", "--hard", legacy]);
    expect(
      await readdir(checkout).then((names) => names.includes(markerFile)),
    ).toBe(false);
    const result = await pull(T0 + minute);
    expect(result.status).toBe("synced");
    expect(await head()).toBe(await git(work, ["rev-parse", "HEAD"]));
  });

  it("invalidates the receipt when the fetch fails", async () => {
    await pull(T0 + minute);
    await rename(upstream, `${upstream}.gone`);
    expectRefused(await pull(T0 + 2 * minute), /Fetch failed/);
    expect(await receiptText()).toBeNull();
  });

  it("refuses when the published branch was deleted instead of using a stale ref", async () => {
    await pull(T0 + minute);
    await git(upstream, ["branch", "-m", "main", "other"]);
    expectRefused(await pull(T0 + 2 * minute), /Fetch failed/);
  });

  it("refuses an origin that is not the trusted upstream", async () => {
    expectRefused(
      await pull(T0 + minute, { upstream: "https://example.com/other.git" }),
      /trusted upstream/,
    );
    await git(checkout, ["config", `url.${upstream}.insteadOf`, "evil:"]);
    await git(checkout, ["remote", "set-url", "origin", "evil:"]);
    expect((await pull(T0 + minute)).status).toBe("synced");
  });

  it("rejects a mixed-generation catalog even when the publisher signed it", async () => {
    const parent = await git(work, ["rev-parse", "HEAD"]);
    await pushCommit(botEnv(T0 + minute), async () => {
      const path = join(work, "catalog", "flows.json");
      const flows = JSON.parse(await readFile(path, "utf8"));
      flows.generation = "f".repeat(64);
      await writeFile(path, `${JSON.stringify(flows, null, 2)}\n`);
      const { contentDigest } = await import("./marker");
      const old = parseMarker(await readFile(join(work, markerFile), "utf8"))!;
      const fields = withoutSignature(old);
      await writeFile(
        join(work, markerFile),
        markerJson(
          signMarker(
            {
              ...fields,
              parent,
              publishedAtMs: T0 + minute,
              contentSha256: await contentDigest(work),
            },
            signingKey,
          ),
        ),
      );
    });
    expectRefused(await pull(T0 + 2 * minute), /mixes generations/);
  });

  it("leaves everything alone while another pull holds the lock", async () => {
    await pull(T0 + minute);
    const kept = await receiptText();
    const lock = `${receipt}.lock`;
    await writeFile(lock, "");
    const now = Date.now();
    await utimes(lock, now / 1000, now / 1000);
    expect(await pull(T0 + 2 * minute)).toEqual({ status: "busy" });
    expect(await receiptText()).toBe(kept);
    // A lock left by a crash is replaced after ten minutes.
    await utimes(lock, (now - 11 * minute) / 1000, (now - 11 * minute) / 1000);
    expect((await pull(T0 + 2 * minute)).status).toBe("synced");
  });

  it("does not publish incomplete output", async () => {
    const before = await git(work, ["rev-parse", "HEAD"]);
    await writeCatalog(fixture, work);
    await rm(join(work, "catalog", "flows.json"));
    await expect(
      publishCatalog({ root: work, nowMs: T0 + minute, signingKey }),
    ).rejects.toThrow(/lacks: flows/);
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(before);
  });

  it("does not publish when files outside the catalog changed", async () => {
    await writeCatalog(fixture, work);
    await writeFile(join(work, "README.md"), "changed\n");
    await expect(
      publishCatalog({ root: work, nowMs: T0 + minute, signingKey }),
    ).rejects.toThrow(/outside the catalog/);
  });

  it("publish CLI fails closed without the signing key and prints no key material", async () => {
    const before = await git(work, ["rev-parse", "HEAD"]);
    const env = { ...process.env };
    delete env.ORG_CATALOG_SIGNING_KEY;
    const cli = (extra: Record<string, string>) =>
      spawnSync(
        process.execPath,
        [join(here, "publish.ts"), "--org-repo", work],
        { env: { ...env, ...extra }, encoding: "utf8" },
      );
    const missing = cli({});
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Missing: ORG_CATALOG_SIGNING_KEY");
    const garbage = "not-a-key-do-not-print";
    const bad = cli({ ORG_CATALOG_SIGNING_KEY: garbage });
    expect(bad.status).toBe(1);
    expect(`${bad.stdout}${bad.stderr}`).not.toContain(garbage);
    expect(await git(work, ["rev-parse", "HEAD"])).toBe(before);
  });

  it("pull CLI writes the receipt and removes it on failure", () => {
    const cli = (args: string[]) =>
      spawnSync(
        process.execPath,
        [
          join(here, "pull.ts"),
          "--checkout",
          checkout,
          "--receipt",
          receipt,
          "--public-key",
          publicKey,
          ...args,
        ],
        { encoding: "utf8" },
      );
    // The fixture marker is from 2025, so the real clock finds it expired.
    const expired = cli(["--upstream", upstream]);
    expect(expired.status).toBe(1);
    expect(expired.stderr).toContain("older than 60 minutes");
    expect(cli([]).status).toBe(2);
  });
});

describe("LaunchAgent template", () => {
  it("reuses the existing timer to run the verifying pull, not a bare git pull", async () => {
    const plist = await readFile(
      join(here, "dev.prompt-hub.org-pull.plist"),
      "utf8",
    );
    expect(plist).toContain("<string>dev.prompt-hub.org-pull</string>");
    expect(plist).toContain("<integer>300</integer>");
    expect(plist).toContain("scripts/org-catalog/pull.ts");
    expect(plist).toContain(
      "--upstream https://github.com/HuiW86/prompt-hub-org.git",
    );
    expect(plist).toContain('--public-key "__PUBLIC_KEY__"');
    expect(plist).toContain("dev.prompt-hub/org-sync.json");
    expect(plist).not.toMatch(/git[^<]*pull/);
  });
});
