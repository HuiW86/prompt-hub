import { execFile } from "node:child_process";
import { createHash, sign, verify, type KeyObject } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  catalogLibraries,
  schemaVersion as catalogSchemaVersion,
} from "../../src/org/catalog-contract.ts";
import { inspectCatalog, verifyOutput } from "./preflight.ts";

/**
 * Publish marker committed next to the catalog in the private organization
 * repository. The sync workflow rewrites it on every successful run, so a new
 * upstream success is visible even when the catalog itself did not change.
 * Sample: `{"schemaVersion":1,"generation":"<64 hex>","parent":"<40 hex>",
 * "publishedAtMs":1765600000000,"contentSha256":"<64 hex>","signature":"<base64>"}`.
 * The signature is Ed25519 over every other field; the private key lives only
 * in the workflow's Actions secret and the public key only in local
 * configuration outside the checkout, so neither a committer name nor anything
 * pulled from the repository can vouch for a marker.
 */
export const markerFile = "catalog-published.json";

/** Paths a publish commit may touch: the eight catalog files and the marker. */
export const publishPaths = [
  ...catalogLibraries.map((library) => `catalog/${library}.json`),
  markerFile,
];

/** Identity of publish commits; the local pull accepts no other committer. */
export const publisher = {
  name: "github-actions[bot]",
  email: "41898282+github-actions[bot]@users.noreply.github.com",
};

/** How long an upstream success vouches for the catalog; matches the app's check. */
export const maxAgeMs = 60 * 60 * 1000;

/** Actions secret holding the PKCS#8 PEM Ed25519 private key. */
export const signingKeyVariable = "ORG_CATALOG_SIGNING_KEY";

export type PublishMarker = {
  schemaVersion: 1;
  generation: string;
  parent: string;
  publishedAtMs: number;
  /** SHA-256 over the eight catalog files' bytes, see contentDigest. */
  contentSha256: string;
  /** Base64 Ed25519 signature over signedPayload(marker). */
  signature: string;
};

/** Bytes the signature covers; the domain tag keeps it from meaning anything else. */
export const signedPayload = (marker: Omit<PublishMarker, "signature">) =>
  Buffer.from(
    [
      "prompt-hub org catalog publish v1",
      marker.schemaVersion,
      marker.generation,
      marker.parent,
      marker.publishedAtMs,
      marker.contentSha256,
    ].join("\n"),
  );

/** SHA-256 over each catalog file as `<path>\0<byte length>\0<bytes>`, in contract order. */
export async function contentDigest(root: string) {
  const hash = createHash("sha256");
  for (const library of catalogLibraries) {
    const path = `catalog/${library}.json`;
    const bytes = await readFile(join(root, path));
    hash.update(`${path}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

export const signMarker = (
  marker: Omit<PublishMarker, "signature">,
  key: KeyObject,
): PublishMarker => ({
  ...marker,
  signature: sign(null, signedPayload(marker), key).toString("base64"),
});

/** True only for an Ed25519 public key whose 64-byte canonical base64 signature checks out. */
function signatureValid(payload: Buffer, encoded: string, key: KeyObject) {
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519")
    return false;
  const signature = Buffer.from(encoded, "base64");
  if (signature.length !== 64 || signature.toString("base64") !== encoded)
    return false;
  return verify(null, payload, key, signature);
}

/** True only for an Ed25519 public key whose signature over the marker checks out. */
export const markerSigned = (marker: PublishMarker, key: KeyObject) =>
  signatureValid(signedPayload(marker), marker.signature, key);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const hex = (value: unknown, length: number): value is string =>
  typeof value === "string" && new RegExp(`^[0-9a-f]{${length}}$`).test(value);

const markerKeys = [
  "contentSha256",
  "generation",
  "parent",
  "publishedAtMs",
  "schemaVersion",
  "signature",
];

/** The marker when it has exactly the six fields in their contract form, else null. */
export function parseMarker(text: string): PublishMarker | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join() !== markerKeys.join() ||
    value.schemaVersion !== 1 ||
    !hex(value.generation, 64) ||
    !hex(value.parent, 40) ||
    !hex(value.contentSha256, 64) ||
    typeof value.signature !== "string" ||
    !Number.isSafeInteger(value.publishedAtMs) ||
    (value.publishedAtMs as number) <= 0
  )
    return null;
  return value as PublishMarker;
}

export const markerJson = (marker: PublishMarker) =>
  `${JSON.stringify(
    {
      schemaVersion: marker.schemaVersion,
      generation: marker.generation,
      parent: marker.parent,
      publishedAtMs: marker.publishedAtMs,
      contentSha256: marker.contentSha256,
      signature: marker.signature,
    },
    null,
    2,
  )}\n`;

const run = promisify(execFile);

/** Runs git in `cwd` without prompting for credentials; resolves to trimmed stdout. */
export async function git(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
) {
  const { stdout } = await run("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout.trim();
}

/** Runs git and returns raw stdout bytes (blob contents). */
export async function gitBytes(cwd: string, args: string[]) {
  const { stdout } = await run("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    encoding: "buffer",
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Marker of a withdrawal-only publish: the catalog of `parent` minus rows the
 * generator withdrew, nothing added or edited. It cannot renew trust:
 * `publishedAtMs` is copied from the parent's signed marker (never this run's
 * clock), and the signature binds the parent's exact marker bytes, its
 * generation and the new content. A separate domain tag keeps a normal
 * signature from ever verifying as a withdrawal or the other way round.
 * Sample: `{"schemaVersion":1,"mode":"withdrawal-only","generation":"<64 hex>",
 * "previousGeneration":"<64 hex>","parent":"<40 hex>","previousMarkerSha256":
 * "<64 hex>","publishedAtMs":1765600000000,"contentSha256":"<64 hex>",
 * "signature":"<base64>"}`.
 */
export type WithdrawalMarker = {
  schemaVersion: 1;
  mode: "withdrawal-only";
  generation: string;
  previousGeneration: string;
  parent: string;
  /** SHA-256 of the parent commit's marker file bytes. */
  previousMarkerSha256: string;
  /** The parent marker's publish time, carried unchanged. */
  publishedAtMs: number;
  contentSha256: string;
  signature: string;
};

export const withdrawalPayload = (
  marker: Omit<WithdrawalMarker, "signature">,
) =>
  Buffer.from(
    [
      "prompt-hub org catalog withdrawal-only v1",
      marker.schemaVersion,
      marker.mode,
      marker.generation,
      marker.previousGeneration,
      marker.parent,
      marker.previousMarkerSha256,
      marker.publishedAtMs,
      marker.contentSha256,
    ].join("\n"),
  );

export const signWithdrawal = (
  marker: Omit<WithdrawalMarker, "signature">,
  key: KeyObject,
): WithdrawalMarker => ({
  ...marker,
  signature: sign(null, withdrawalPayload(marker), key).toString("base64"),
});

export const withdrawalSigned = (marker: WithdrawalMarker, key: KeyObject) =>
  signatureValid(withdrawalPayload(marker), marker.signature, key);

const withdrawalKeys = [
  "contentSha256",
  "generation",
  "mode",
  "parent",
  "previousGeneration",
  "previousMarkerSha256",
  "publishedAtMs",
  "schemaVersion",
  "signature",
];

/** The withdrawal marker when it has exactly its nine fields in contract form, else null. */
export function parseWithdrawal(text: string): WithdrawalMarker | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join() !== withdrawalKeys.join() ||
    value.schemaVersion !== 1 ||
    value.mode !== "withdrawal-only" ||
    !hex(value.generation, 64) ||
    !hex(value.previousGeneration, 64) ||
    value.generation === value.previousGeneration ||
    !hex(value.parent, 40) ||
    !hex(value.previousMarkerSha256, 64) ||
    !hex(value.contentSha256, 64) ||
    typeof value.signature !== "string" ||
    !Number.isSafeInteger(value.publishedAtMs) ||
    (value.publishedAtMs as number) <= 0
  )
    return null;
  return value as WithdrawalMarker;
}

export const withdrawalJson = (marker: WithdrawalMarker) =>
  `${JSON.stringify(
    {
      schemaVersion: marker.schemaVersion,
      mode: marker.mode,
      generation: marker.generation,
      previousGeneration: marker.previousGeneration,
      parent: marker.parent,
      previousMarkerSha256: marker.previousMarkerSha256,
      publishedAtMs: marker.publishedAtMs,
      contentSha256: marker.contentSha256,
      signature: marker.signature,
    },
    null,
    2,
  )}\n`;

export type AnyMarker =
  | { kind: "normal"; marker: PublishMarker }
  | { kind: "withdrawal-only"; marker: WithdrawalMarker };

/** Parses either marker form; anything else is null. */
export function parseAnyMarker(text: string): AnyMarker | null {
  const normal = parseMarker(text);
  if (normal) return { kind: "normal", marker: normal };
  const withdrawal = parseWithdrawal(text);
  return withdrawal ? { kind: "withdrawal-only", marker: withdrawal } : null;
}

export const anySigned = (parsed: AnyMarker, key: KeyObject) =>
  parsed.kind === "normal"
    ? markerSigned(parsed.marker, key)
    : withdrawalSigned(parsed.marker, key);

export const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

/** Writes the commit's catalog files and marker into `dir`, from Git objects only. */
export async function stageCommit(repo: string, revision: string, dir: string) {
  await mkdir(join(dir, "catalog"), { recursive: true });
  for (const path of publishPaths) {
    let bytes: Buffer;
    try {
      bytes = await gitBytes(repo, ["cat-file", "blob", `${revision}:${path}`]);
    } catch {
      throw Error(`${path} is missing from ${revision.slice(0, 12)}`);
    }
    await writeFile(join(dir, path), bytes);
  }
}

/**
 * Checks that `revision` is a trusted publish commit, staged into `dir`:
 * committed by the publisher with one parent, carrying a signed marker (either
 * form) bound to that parent and to the commit time, and complete
 * single-generation content matching the signed digest. Returns the marker and
 * the SHA-256 of its file bytes; throws with the failed check otherwise.
 */
export async function trustedPublish(
  repo: string,
  revision: string,
  key: KeyObject,
  dir: string,
) {
  const [committer, committedAt] = (
    await git(repo, ["log", "-1", "--format=%ce%n%ct", revision])
  ).split("\n");
  // Parents come from the raw commit header: in a shallow clone, such as the
  // workflow's depth-1 checkout, `git log` reports a boundary commit as
  // parentless.
  const [header] = (await git(repo, ["cat-file", "commit", revision])).split(
    "\n\n",
    1,
  );
  const parentList = [...header.matchAll(/^parent ([0-9a-f]+)$/gm)].map(
    (match) => match[1],
  );
  if (parentList.length !== 1)
    throw Error("Previous publish is not a single-parent commit");
  if (committer !== publisher.email)
    throw Error("Previous publish was not committed by the publisher");
  await stageCommit(repo, revision, dir);
  const bytes = await readFile(join(dir, markerFile));
  const parsed = parseAnyMarker(bytes.toString("utf8"));
  if (!parsed) throw Error("Previous publish marker is malformed");
  if (!anySigned(parsed, key))
    throw Error("Previous publish marker signature is invalid");
  const { marker } = parsed;
  if (marker.parent !== parentList[0])
    throw Error("Previous publish marker belongs to another commit");
  if (Math.floor(marker.publishedAtMs / 1000) !== Number(committedAt))
    throw Error("Previous publish marker time does not match its commit");
  if ((await contentDigest(dir)) !== marker.contentSha256)
    throw Error("Previous catalog does not match its signed digest");
  if ((await verifyOutput(dir)).length)
    throw Error("Previous catalog is incomplete or mixed");
  const { states } = await inspectCatalog(dir);
  if (
    states.find((state) => state.format === "current")!.generation !==
    marker.generation
  )
    throw Error("Previous publish marker names another generation");
  return { parsed, markerSha256: sha256(bytes) };
}

/** JSON with object keys sorted at every level, so row equality ignores key order. */
const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : isRecord(value)
      ? `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
          .join(",")}}`
      : JSON.stringify(value);

/**
 * Problems that keep `next` from being a pure withdrawal of `previous` (both
 * staged roots with complete current catalogs): every library keeps its
 * contract header, every row of `next` is a row of `previous` with the same
 * ID and identical content, no ID repeats, and at least one row is gone.
 */
export async function withdrawalProblems(previous: string, next: string) {
  const problems: string[] = [];
  let removed = 0;
  for (const library of catalogLibraries) {
    const path = `catalog/${library}.json`;
    const [before, after] = await Promise.all(
      [previous, next].map(
        async (root) =>
          JSON.parse(await readFile(join(root, path), "utf8")) as {
            schemaVersion: unknown;
            library: unknown;
            rows: { id: unknown }[];
          },
      ),
    );
    if (
      after.schemaVersion !== catalogSchemaVersion ||
      before.schemaVersion !== catalogSchemaVersion ||
      after.library !== library ||
      before.library !== library
    ) {
      problems.push(`${path} changed its contract header`);
      continue;
    }
    const old = new Map(before.rows.map((row) => [row.id, canonical(row)]));
    const seen = new Set<unknown>();
    for (const row of after.rows) {
      if (seen.has(row.id)) problems.push(`${path} repeats an ID`);
      seen.add(row.id);
      const was = old.get(row.id);
      if (was === undefined) problems.push(`${path} adds a row`);
      else if (was !== canonical(row)) problems.push(`${path} edits a row`);
    }
    removed += [...old.keys()].filter((id) => !seen.has(id)).length;
  }
  if (!problems.length && removed === 0)
    problems.push("Withdrawal removes no rows");
  return problems;
}
