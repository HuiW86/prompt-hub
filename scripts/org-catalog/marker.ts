import { execFile } from "node:child_process";
import { createHash, sign, verify, type KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { catalogLibraries } from "../../src/org/catalog-contract.ts";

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

/** True only for an Ed25519 public key whose signature over the marker checks out. */
export function markerSigned(marker: PublishMarker, key: KeyObject) {
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519")
    return false;
  const signature = Buffer.from(marker.signature, "base64");
  if (
    signature.length !== 64 ||
    signature.toString("base64") !== marker.signature
  )
    return false;
  return verify(null, signedPayload(marker), key, signature);
}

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
