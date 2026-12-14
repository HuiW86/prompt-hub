import { createPrivateKey, type KeyObject } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
  type PublishMarker,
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
 * Commits freshly generated output together with a new publish marker. Runs
 * after the generator and the output preflight; refuses (and commits nothing)
 * when the output is incomplete or mixed, or anything outside the catalog and
 * the marker changed. The marker time is this run's clock, which also becomes
 * the commit time, so the local pull can bind the two.
 */
export async function publishCatalog(options: {
  root: string;
  nowMs: number;
  /** Ed25519 private key from the workflow's Actions secret. */
  signingKey: KeyObject;
  message?: string;
}): Promise<{ revision: string; marker: PublishMarker }> {
  const { root, nowMs, signingKey } = options;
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
  const stray = (await changedPaths(root)).filter(
    (path) => !publishPaths.includes(path),
  );
  if (stray.length)
    throw Error("Files outside the catalog changed; refusing to publish");
  const parent = await git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!hex(parent, 40)) throw Error("Destination HEAD is not a SHA-1 commit");
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0)
    throw Error("Invalid publish time");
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
  await git(root, ["add", "--", ...publishPaths]);
  const date = `@${Math.floor(nowMs / 1000)} +0000`;
  await git(
    root,
    [
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--cleanup=verbatim",
      "-m",
      options.message ?? "chore(catalog): sync Notion\n",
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
  return { revision: await git(root, ["rev-parse", "HEAD"]), marker };
}

async function main() {
  const { values } = parseArgs({
    options: {
      "org-repo": { type: "string" },
      "commit-message": { type: "string" },
    },
  });
  if (!values["org-repo"]) {
    console.error(
      "Usage: node scripts/org-catalog/publish.ts --org-repo <path> [--commit-message <file>]",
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
    const { revision, marker } = await publishCatalog({
      root: values["org-repo"],
      nowMs: Date.now(),
      signingKey,
      message,
    });
    console.log(
      `Committed ${revision} for generation ${marker.generation} at ${new Date(marker.publishedAtMs).toISOString()}`,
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
