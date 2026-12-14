import { createPublicKey, randomBytes, type KeyObject } from "node:crypto";
import {
  mkdtemp,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  contentDigest,
  git,
  hex,
  anySigned,
  markerFile,
  maxAgeMs,
  parseAnyMarker,
  publishPaths,
  publisher,
  stageCommit,
  trustedPublish,
  withdrawalProblems,
} from "./marker.ts";
import { inspectCatalog, verifyOutput } from "./preflight.ts";
import { changedPaths } from "./publish.ts";

/**
 * Success receipt the app reads (src-tauri/src/skill_proof.rs, RECEIPT_FILE):
 * exactly these four fields. `syncedAtMs` is the upstream publish time from the
 * marker, never the time of this pull or a file time.
 */
export type SyncReceipt = {
  schemaVersion: 1;
  revision: string;
  generation: string;
  syncedAtMs: number;
};

const receiptKeys = ["generation", "revision", "schemaVersion", "syncedAtMs"];

export function parseReceipt(text: string): SyncReceipt | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).sort().join() !== receiptKeys.join()
  )
    return null;
  const receipt = value as Record<string, unknown>;
  return receipt.schemaVersion === 1 &&
    hex(receipt.revision, 40) &&
    hex(receipt.generation, 64) &&
    Number.isSafeInteger(receipt.syncedAtMs)
    ? (receipt as SyncReceipt)
    : null;
}

export const receiptJson = (receipt: SyncReceipt) =>
  `${JSON.stringify({
    schemaVersion: receipt.schemaVersion,
    revision: receipt.revision,
    generation: receipt.generation,
    syncedAtMs: receipt.syncedAtMs,
  })}\n`;

/** A rejected pull; the message names the failed check and never file contents. */
class SyncRefused extends Error {}
const refuse = (message: string): never => {
  throw new SyncRefused(message);
};

async function attempt<T>(message: string, action: () => Promise<T>) {
  try {
    return await action();
  } catch {
    return refuse(message);
  }
}

/** Writes via a sibling temp file and rename, so readers see the old or new receipt, never half. */
async function writeAtomically(path: string, text: string) {
  const temp = join(
    dirname(path),
    `.${randomBytes(6).toString("hex")}.org-sync.tmp`,
  );
  const handle = await open(temp, "wx", 0o644);
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** A lock older than this is left over from a crashed pull and is replaced. */
const staleLockMs = 10 * 60 * 1000;

/** The lock's age is wall-clock time; the injected check time is unrelated. */
async function acquireLock(path: string) {
  const nowMs = Date.now();
  for (let tries = 0; tries < 2; tries++) {
    try {
      const handle = await open(path, "wx", 0o600);
      await handle.close();
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const lock = await stat(path).catch(() => null);
      if (lock && nowMs - lock.mtimeMs < staleLockMs) return false;
      await rm(path, { force: true });
    }
  }
  return false;
}

export type PullOptions = {
  /** Local clone of the private organization repository. */
  checkout: string;
  /** Receipt path, `<app data dir>/org-sync.json`. */
  receipt: string;
  /** Trusted upstream URL; origin must resolve to exactly this. */
  upstream: string;
  /** Branch the sync workflow publishes to. */
  branch: string;
  /** Ed25519 public key (SPKI PEM) kept outside the checkout. */
  publicKey: string;
  nowMs: number;
};

export type PullResult =
  | { status: "synced"; receipt: SyncReceipt }
  | { status: "refused"; reason: string }
  | { status: "busy" };

/**
 * Refuses local changes, including edits hidden from status by skip-worktree
 * or assume-unchanged. Catalog paths HEAD lacks (a checkout from before the
 * marker existed) are skipped; status already reports them if they exist.
 */
async function refuseLocalEdits(checkout: string) {
  if ((await changedPaths(checkout)).length)
    refuse("Checkout has local changes");
  const hidden = (await git(checkout, ["ls-files", "-v", "-z"]))
    .split("\0")
    .filter((entry) => entry[0] === "S" || /^[a-z]/.test(entry));
  if (hidden.length) refuse("Checkout hides local edits from Git");
  for (const path of publishPaths) {
    let committed: string;
    try {
      committed = await git(checkout, [
        "rev-parse",
        "--verify",
        `HEAD:${path}`,
      ]);
    } catch {
      continue;
    }
    const onDisk = await attempt(`${path} is missing from the checkout`, () =>
      git(checkout, ["hash-object", "--", path]),
    );
    if (committed !== onDisk) refuse(`${path} differs from HEAD`);
  }
}

const candidateRef = "refs/prompt-hub/org-candidate";

/**
 * Checks the fetched candidate commit entirely from Git objects, staged outside
 * the checkout. Nothing here moves HEAD or touches the work tree.
 */
async function checkCandidate(
  options: PullOptions,
  key: KeyObject,
  revision: string,
  staged: string,
) {
  const { checkout, nowMs } = options;
  if (!hex(revision, 40)) refuse("Upstream head is not a SHA-1 commit");
  const [parents, committer, committedAt] = (
    await git(checkout, ["log", "-1", "--format=%P%n%ce%n%ct", revision])
  ).split("\n");
  const parentList = parents.split(" ").filter(Boolean);
  if (parentList.length !== 1)
    refuse("Upstream head is not a single-parent commit");
  if (committer !== publisher.email)
    refuse("Upstream head was not committed by the publisher");
  const touched = (
    await git(checkout, [
      "diff-tree",
      "--no-commit-id",
      "--name-only",
      "-r",
      "-z",
      revision,
    ])
  )
    .split("\0")
    .filter(Boolean);
  if (!touched.includes(markerFile))
    refuse("Upstream head does not carry a new publish marker");
  if (touched.some((path) => !publishPaths.includes(path)))
    refuse("Upstream head changes files outside the catalog");

  const candidate = join(staged, "candidate");
  await attempt("The candidate lacks a catalog file or the marker", () =>
    stageCommit(checkout, revision, candidate),
  );
  const parsed = parseAnyMarker(
    await readFile(join(candidate, markerFile), "utf8"),
  );
  if (!parsed) return refuse("Publish marker is malformed");
  if (!anySigned(parsed, key)) refuse("Publish marker signature is invalid");
  const { marker } = parsed;
  if (marker.parent !== parentList[0])
    refuse("Publish marker belongs to another commit");
  if (Math.floor(marker.publishedAtMs / 1000) !== Number(committedAt))
    refuse("Publish marker time does not match its commit");
  if ((await contentDigest(candidate)) !== marker.contentSha256)
    refuse("Catalog content does not match the signed digest");
  const problems = await verifyOutput(candidate);
  if (problems.length) refuse(problems.join("; "));
  const { states } = await inspectCatalog(candidate);
  const generation = states.find((state) => state.format === "current")!
    .generation as string;
  if (generation !== marker.generation)
    refuse("Publish marker names another generation");
  if (parsed.kind === "withdrawal-only") {
    // Re-check the parent publish this withdrawal claims to shrink, from Git
    // objects: its exact signed marker, its time, and a pure row subset.
    const previous = join(staged, "previous");
    const trusted = await trustedPublish(
      checkout,
      parentList[0],
      key,
      previous,
    ).catch((error: Error) => refuse(`Withdrawal base: ${error.message}`));
    if (trusted.markerSha256 !== parsed.marker.previousMarkerSha256)
      refuse("Withdrawal names another previous marker");
    if (trusted.parsed.marker.generation !== parsed.marker.previousGeneration)
      refuse("Withdrawal names another previous generation");
    if (trusted.parsed.marker.publishedAtMs !== marker.publishedAtMs)
      refuse("Withdrawal does not carry the previous publish time");
    const shrink = await withdrawalProblems(previous, candidate);
    if (shrink.length) refuse(`Withdrawal is not a pure removal: ${shrink[0]}`);
  }
  if (marker.publishedAtMs > nowMs) refuse("Publish marker is from the future");
  if (nowMs - marker.publishedAtMs > maxAgeMs)
    refuse("Publish marker is older than 60 minutes");
  return { marker, generation, withdrawal: parsed.kind === "withdrawal-only" };
}

/** Every check of one pull; throws SyncRefused on the first that fails. */
async function pullAndCheck(
  options: PullOptions,
  staged: string,
): Promise<SyncReceipt> {
  const { checkout, upstream, branch } = options;
  const key = await attempt("Publish public key is unavailable", async () => {
    const path = await realpath(options.publicKey);
    const root = await realpath(checkout);
    if (path === root || path.startsWith(`${root}${sep}`))
      throw Error("inside checkout");
    return createPublicKey(await readFile(path));
  });
  if (key.asymmetricKeyType !== "ed25519")
    refuse("Publish public key is not Ed25519");
  const top = await attempt("Checkout is not a Git work tree", () =>
    git(checkout, ["rev-parse", "--show-toplevel"]),
  );
  if ((await realpath(top)) !== (await realpath(checkout)))
    refuse("Checkout is not the root of its Git work tree");
  const origin = await attempt("Checkout has no origin remote", () =>
    git(checkout, ["ls-remote", "--get-url", "origin"]),
  );
  if (origin !== upstream) refuse("Origin is not the trusted upstream");
  const head = await attempt("Checkout is not on a branch", () =>
    git(checkout, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
  );
  if (head !== branch) refuse(`Checkout is not on ${branch}`);
  // Before anything moves: a dirty or hidden edit keeps HEAD where it is.
  await refuseLocalEdits(checkout);
  const before = await git(checkout, ["rev-parse", "HEAD"]);

  // Fetch exactly the published branch into a private ref; a deleted branch
  // fails here instead of falling back to a stale tracking ref.
  await attempt("Fetch failed", () =>
    git(checkout, [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      "origin",
      `+refs/heads/${branch}:${candidateRef}`,
    ]),
  );
  const revision = await git(checkout, [
    "rev-parse",
    "--verify",
    `${candidateRef}^{commit}`,
  ]);
  await attempt("Upstream moved backwards", () =>
    git(checkout, ["merge-base", "--is-ancestor", before, revision]),
  );
  const previous = parseReceipt(
    await readFile(options.receipt, "utf8").catch(() => ""),
  );
  if (previous)
    await attempt("Upstream rewound past the last receipt", () =>
      git(checkout, [
        "merge-base",
        "--is-ancestor",
        previous.revision,
        revision,
      ]),
    );
  const { marker, generation, withdrawal } = await checkCandidate(
    options,
    key,
    revision,
    staged,
  );
  // A withdrawal keeps its parent's time, so it may equal the last receipt's
  // time (and the receipt keeps that deadline); it may never be older.
  if (
    previous &&
    previous.revision !== revision &&
    (withdrawal
      ? marker.publishedAtMs < previous.syncedAtMs
      : marker.publishedAtMs <= previous.syncedAtMs)
  )
    refuse("Publish marker is not newer than the last receipt");

  // Only a verified commit reaches the work tree, by its exact SHA.
  await attempt("Fast-forward failed", () =>
    git(checkout, ["merge", "--ff-only", "--quiet", revision]),
  );
  if ((await git(checkout, ["rev-parse", "HEAD"])) !== revision)
    refuse("HEAD does not match the verified commit");
  await refuseLocalEdits(checkout);
  return {
    schemaVersion: 1,
    revision,
    generation,
    syncedAtMs: marker.publishedAtMs,
  };
}

/**
 * Fast-forwards the local checkout from the trusted upstream and, only when
 * every check passes, atomically writes the receipt. Any failure removes the
 * receipt, so an earlier success can never be extended by a failed pull.
 * Concurrent pulls are serialised by `<receipt>.lock`; a busy pull changes nothing.
 */
export async function pullCatalog(options: PullOptions): Promise<PullResult> {
  const lock = `${options.receipt}.lock`;
  if (!(await acquireLock(lock))) return { status: "busy" };
  try {
    const staged = await mkdtemp(join(tmpdir(), "org-pull-"));
    let receipt: SyncReceipt;
    try {
      receipt = await pullAndCheck(options, staged);
    } finally {
      await rm(staged, { recursive: true, force: true });
    }
    await writeAtomically(options.receipt, receiptJson(receipt));
    return { status: "synced", receipt };
  } catch (error) {
    await rm(options.receipt, { force: true });
    return {
      status: "refused",
      reason:
        error instanceof SyncRefused ? error.message : "Unexpected sync error",
    };
  } finally {
    await rm(lock, { force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      checkout: { type: "string" },
      receipt: { type: "string" },
      upstream: { type: "string" },
      branch: { type: "string", default: "main" },
      "public-key": { type: "string" },
    },
  });
  if (
    !values.checkout ||
    !values.receipt ||
    !values.upstream ||
    !values["public-key"]
  ) {
    console.error(
      "Usage: node scripts/org-catalog/pull.ts --checkout <dir> --receipt <file> --upstream <url> --public-key <pem> [--branch main]",
    );
    return 2;
  }
  const result = await pullCatalog({
    checkout: values.checkout,
    receipt: values.receipt,
    upstream: values.upstream,
    branch: values.branch,
    publicKey: values["public-key"],
    nowMs: Date.now(),
  });
  if (result.status === "busy") {
    console.error("Another pull is running; nothing changed");
    return 1;
  }
  if (result.status === "refused") {
    console.error(`Sync refused: ${result.reason}. The receipt was removed.`);
    return 1;
  }
  console.log(
    `Synced ${result.receipt.revision} (generation ${result.receipt.generation})`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main();
