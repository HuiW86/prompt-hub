import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  contentDigest,
  git,
  gitBytes,
  hex,
  markerFile,
  markerJson,
  publishPaths,
  publisher,
  signingKeyVariable,
  signMarker,
  signWithdrawal,
  trustedPublish,
  withdrawalJson,
  withdrawalProblems,
  type PublishMarker,
  type WithdrawalMarker,
} from "./marker.ts";
import { inspectCatalog, verifyOutput } from "./preflight.ts";

/** Paths `git status --porcelain=v1 -z` reports as changed, untracked included. */
export async function changedPaths(root: string) {
  // Raw output: each entry starts with a two-letter status that may be a space.
  const status = (
    await gitBytes(root, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ])
  ).toString("utf8");
  const paths: string[] = [];
  const entries = status.split("\0").filter(Boolean);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    paths.push(entry.slice(3));
    // A rename or copy is followed by its source path.
    if (entry[0] === "R" || entry[0] === "C") paths.push(entries[++index]);
  }
  return paths;
}

/**
 * Generator result passed with `--withdrawal-plan` (written outside the
 * organization repository): `{schemaVersion:1,mode:"normal",generation}` or
 * `{schemaVersion:1,mode:"withdrawal-only",previousGeneration,generation}`.
 */
export type PublishPlan =
  | { schemaVersion: 1; mode: "normal"; generation: string }
  | {
      schemaVersion: 1;
      mode: "withdrawal-only";
      previousGeneration: string;
      generation: string;
    };

/** The plan when it has exactly the fields of one of its two forms, else null. */
export function parsePlan(text: string): PublishPlan | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const plan = value as Record<string, unknown>;
  const keys = Object.keys(plan).sort().join();
  if (plan.schemaVersion !== 1 || !hex(plan.generation, 64)) return null;
  if (plan.mode === "normal" && keys === "generation,mode,schemaVersion")
    return plan as PublishPlan;
  if (
    plan.mode === "withdrawal-only" &&
    keys === "generation,mode,previousGeneration,schemaVersion" &&
    hex(plan.previousGeneration, 64) &&
    plan.previousGeneration !== plan.generation
  )
    return plan as PublishPlan;
  return null;
}

/** Commits the staged catalog paths as the publisher at `ms`. */
async function commitAsPublisher(root: string, ms: number, message?: string) {
  await git(root, ["add", "--", ...publishPaths]);
  const date = `@${Math.floor(ms / 1000)} +0000`;
  await git(
    root,
    [
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--cleanup=verbatim",
      "-m",
      message ?? "chore(catalog): sync Notion\n",
    ],
    {
      GIT_AUTHOR_NAME: publisher.name,
      GIT_AUTHOR_EMAIL: publisher.email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: publisher.name,
      GIT_COMMITTER_EMAIL: publisher.email,
      GIT_COMMITTER_DATE: date,
    },
  );
  return git(root, ["rev-parse", "HEAD"]);
}

/**
 * Commits freshly generated output together with a new publish marker. Runs
 * after the generator and the output preflight; refuses (and commits nothing)
 * when the output is incomplete or mixed, or anything outside the catalog and
 * the marker changed. The marker time is this run's clock, which also becomes
 * the commit time, so the local pull can bind the two.
 *
 * With a withdrawal-only plan the run instead signs a withdrawal marker: HEAD
 * must be a trusted publish of `previousGeneration`, the output must be its
 * strict subset, and the marker and commit carry HEAD's publish time, so a
 * withdrawal never extends how long the catalog is trusted.
 */
export async function publishCatalog(options: {
  root: string;
  nowMs: number;
  /** Ed25519 private key from the workflow's Actions secret. */
  signingKey: KeyObject;
  message?: string;
  /** Parsed `--withdrawal-plan`; omitted means the normal publish. */
  plan?: PublishPlan;
}): Promise<{ revision: string; marker: PublishMarker | WithdrawalMarker }> {
  const { root, nowMs, signingKey, plan } = options;
  if (
    signingKey.type !== "private" ||
    signingKey.asymmetricKeyType !== "ed25519"
  )
    throw Error("Signing key is not an Ed25519 private key");
  const problems = await verifyOutput(root);
  if (problems.length) throw Error(problems.join("; "));
  const { states } = await inspectCatalog(root);
  const generation = states.find((state) => state.format === "current")!
    .generation as string;
  if (plan && plan.generation !== generation)
    throw Error("Output generation does not match the plan");
  const stray = (await changedPaths(root)).filter(
    (path) => !publishPaths.includes(path),
  );
  if (stray.length)
    throw Error("Files outside the catalog changed; refusing to publish");
  const parent = await git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!hex(parent, 40)) throw Error("Destination HEAD is not a SHA-1 commit");
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0)
    throw Error("Invalid publish time");
  if (plan?.mode === "withdrawal-only")
    return publishWithdrawal(options, plan, generation, parent);
  const marker: PublishMarker = signMarker(
    {
      schemaVersion: 1,
      generation,
      parent,
      publishedAtMs: nowMs,
      contentSha256: await contentDigest(root),
    },
    signingKey,
  );
  await writeFile(join(root, markerFile), markerJson(marker));
  return {
    revision: await commitAsPublisher(root, nowMs, options.message),
    marker,
  };
}

async function publishWithdrawal(
  options: {
    root: string;
    nowMs: number;
    signingKey: KeyObject;
    message?: string;
  },
  plan: Extract<PublishPlan, { mode: "withdrawal-only" }>,
  generation: string,
  parent: string,
) {
  const { root, nowMs, signingKey } = options;
  const previous = await mkdtemp(join(tmpdir(), "org-withdraw-"));
  try {
    const { parsed, markerSha256 } = await trustedPublish(
      root,
      parent,
      createPublicKey(signingKey),
      previous,
    );
    if (parsed.marker.generation !== plan.previousGeneration)
      throw Error("HEAD is not the plan's previous generation");
    const problems = await withdrawalProblems(previous, root);
    if (problems.length) throw Error(problems.join("; "));
    const publishedAtMs = parsed.marker.publishedAtMs;
    if (nowMs < publishedAtMs)
      throw Error("Previous publish is from the future");
    const marker = signWithdrawal(
      {
        schemaVersion: 1,
        mode: "withdrawal-only",
        generation,
        previousGeneration: plan.previousGeneration,
        parent,
        previousMarkerSha256: markerSha256,
        publishedAtMs,
        contentSha256: await contentDigest(root),
      },
      signingKey,
    );
    await writeFile(join(root, markerFile), withdrawalJson(marker));
    return {
      revision: await commitAsPublisher(root, publishedAtMs, options.message),
      marker,
    };
  } finally {
    await rm(previous, { recursive: true, force: true });
  }
}

/** Reads the plan from a path that must lie outside the organization repository. */
export async function readPlan(path: string, root: string) {
  const [file, repo] = await Promise.all([realpath(path), realpath(root)]);
  if (file === repo || file.startsWith(`${repo}${sep}`))
    throw Error(
      "The withdrawal plan must live outside the organization repository",
    );
  const plan = parsePlan(await readFile(file, "utf8"));
  if (!plan) throw Error("The withdrawal plan is malformed");
  return plan;
}

async function main() {
  const { values } = parseArgs({
    options: {
      "org-repo": { type: "string" },
      "commit-message": { type: "string" },
      "withdrawal-plan": { type: "string" },
    },
  });
  if (!values["org-repo"]) {
    console.error(
      "Usage: node scripts/org-catalog/publish.ts --org-repo <path> [--commit-message <file>] [--withdrawal-plan <file>]",
    );
    return 2;
  }
  try {
    const pem = process.env[signingKeyVariable]?.trim();
    if (!pem) throw Error(`Missing: ${signingKeyVariable}`);
    let signingKey: KeyObject;
    try {
      signingKey = createPrivateKey(pem);
    } catch {
      throw Error(`${signingKeyVariable} is not a readable private key`);
    }
    const message = values["commit-message"]
      ? await readFile(values["commit-message"], "utf8")
      : undefined;
    const plan = values["withdrawal-plan"]
      ? await readPlan(values["withdrawal-plan"], values["org-repo"])
      : undefined;
    const { revision, marker } = await publishCatalog({
      root: values["org-repo"],
      nowMs: Date.now(),
      signingKey,
      message,
      plan,
    });
    const kind = "mode" in marker ? "withdrawal-only " : "";
    console.log(
      `Committed ${kind}${revision} for generation ${marker.generation} at ${new Date(marker.publishedAtMs).toISOString()}`,
    );
    return 0;
  } catch (error) {
    console.error(`Publish failed: ${(error as Error).message}`);
    console.error("The catalog was not published.");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main();
