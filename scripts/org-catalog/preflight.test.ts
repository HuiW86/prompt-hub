import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCatalog } from "./generate";
import { inspectCatalog, preflight, requiredVariables } from "./preflight";
import fixture from "./fixtures/snapshot.json";

const script = join(__dirname, "preflight.ts");
const libraries = [
  "roles",
  "prompts",
  "stages",
  "gates",
  "deliverables",
  "flows",
  "skills",
  "resources",
];

/** Fake values only; each is unique so a leak into output is detectable. */
const completeEnv = () =>
  Object.fromEntries(
    requiredVariables.map((name, index) => [
      name,
      `fake-credential-${index}-do-not-print`,
    ]),
  );

/** Runs the CLI without inheriting this machine's real credentials. */
function run(args: string[], env: Record<string, string>) {
  const result = spawnSync(process.execPath, [script, ...args], {
    env: { PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
  };
}

async function snapshotTree(root: string) {
  const entries: Record<string, string> = {};
  for (const name of await readdir(root, { recursive: true })) {
    const path = join(root, name);
    try {
      entries[name] = await readFile(path, "utf8");
    } catch {
      entries[name] = "<dir>";
    }
  }
  return entries;
}

describe("org catalog preflight", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "org-preflight-"));
    // Pre-contract repository: flat arrays holding the fixture's row IDs.
    const seed = join(root, ".seed");
    await writeCatalog(fixture, seed);
    await mkdir(join(root, "catalog"));
    for (const library of libraries) {
      const { rows } = JSON.parse(
        await readFile(join(seed, "catalog", `${library}.json`), "utf8"),
      ) as { rows: { id: string }[] };
      await writeFile(
        join(root, "catalog", `${library}.json`),
        JSON.stringify(rows.map(({ id }) => ({ id, title: "旧条目" }))),
      );
    }
    await rm(seed, { recursive: true });
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("lists the tokens, the signing key and all eight data source IDs as required", () => {
    expect(requiredVariables).toEqual([
      "ORG_REPO_TOKEN",
      "ORG_CATALOG_SIGNING_KEY",
      "NOTION_TOKEN",
      ...[
        "ROLES",
        "PROMPTS",
        "STAGES",
        "DELIVERABLES",
        "FLOWS",
        "SKILLS",
        "RESOURCES",
        "RACI",
      ].map((library) => `NOTION_${library}_DATA_SOURCE_ID`),
    ]);
  });

  it("passes a complete configuration against a private target and legacy arrays without printing values", async () => {
    const env = completeEnv();
    const before = await snapshotTree(root);
    const result = run(
      ["--env", "--visibility", "private", "--org-repo", root],
      env,
    );
    expect(result.status).toBe(0);
    expect(result.output).toContain("Preflight passed");
    expect(result.output).toContain("Legacy arrays will be replaced");
    for (const value of Object.values(env))
      expect(result.output).not.toContain(value);
    expect(await snapshotTree(root)).toEqual(before);
  });

  it.each([
    ["a missing org repo token", "ORG_REPO_TOKEN"],
    ["a missing signing key", "ORG_CATALOG_SIGNING_KEY"],
    ["a missing Notion token", "NOTION_TOKEN"],
    ["one missing library", "NOTION_RACI_DATA_SOURCE_ID"],
  ])("fails on %s, naming only the variable", async (_, name) => {
    const env = completeEnv();
    delete env[name];
    const before = await snapshotTree(root);
    const result = run(["--env", "--org-repo", root], env);
    expect(result.status).toBe(1);
    expect(result.output).toContain(`Missing: ${name}\n`);
    expect(result.output).toContain("was not published");
    for (const value of Object.values(env))
      expect(result.output).not.toContain(value);
    expect(await snapshotTree(root)).toEqual(before);
  });

  it("treats blank values as missing, as GitHub passes unset secrets", async () => {
    const env = completeEnv();
    env.NOTION_SKILLS_DATA_SOURCE_ID = "";
    env.NOTION_TOKEN = "  ";
    const result = run(["--env"], env);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "Missing: NOTION_TOKEN, NOTION_SKILLS_DATA_SOURCE_ID",
    );
  });

  it.each(["public", "internal", ""])(
    "fails when the destination visibility is %j",
    async (visibility) => {
      const before = await snapshotTree(root);
      const result = run(
        ["--env", "--visibility", visibility, "--org-repo", root],
        completeEnv(),
      );
      expect(result.status).toBe(1);
      expect(result.output).toContain("Destination repository is not private");
      expect(await snapshotTree(root)).toEqual(before);
    },
  );

  it("fails on an unrecognized existing catalog file", async () => {
    await writeFile(
      join(root, "catalog", "skills.json"),
      JSON.stringify({ schemaVersion: 2, library: "skills", rows: [] }),
    );
    const result = run(["--org-repo", root], {});
    expect(result.status).toBe(1);
    expect(result.output).toContain("catalog/skills.json matches neither");
  });

  it("refuses to run with no checks requested", () => {
    expect(run([], completeEnv()).status).toBe(2);
  });

  it("generates eight files of one generation from legacy arrays, and a second run changes nothing", async () => {
    expect(
      (
        await preflight({
          env: completeEnv(),
          visibility: "private",
          orgRepo: root,
        })
      ).problems,
    ).toEqual([]);
    await writeCatalog(fixture, root);
    const first = await snapshotTree(root);
    const catalog = await inspectCatalog(root);
    expect(catalog.problems).toEqual([]);
    expect(catalog.mixedGenerations).toBe(false);
    expect(catalog.states.map((state) => state.format)).toEqual(
      libraries.map(() => "current"),
    );

    await writeCatalog(fixture, root);
    expect(await snapshotTree(root)).toEqual(first);
  });

  it("notes a mixed-generation catalog without blocking the repair run", async () => {
    await writeCatalog(fixture, root);
    const path = join(root, "catalog", "skills.json");
    const file = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...file, generation: "older" }));
    const result = await preflight({ orgRepo: root });
    expect(result.problems).toEqual([]);
    expect(result.notes).toContain(
      "Existing catalog mixes generations; the next run rewrites all eight files",
    );
    await writeCatalog(fixture, root);
    expect((await inspectCatalog(root)).mixedGenerations).toBe(false);
  });

  describe("generated output before publishing", () => {
    beforeEach(() => writeCatalog(fixture, root));
    const edit = async (
      library: string,
      change: (file: Record<string, unknown>) => unknown,
    ) => {
      const path = join(root, "catalog", `${library}.json`);
      await writeFile(
        path,
        JSON.stringify(change(JSON.parse(await readFile(path, "utf8")))),
      );
    };

    it("passes eight current files of one generation", () => {
      expect(run(["--output", root], {}).status).toBe(0);
    });

    it.each([
      [
        "a missing library",
        () => rm(join(root, "catalog", "flows.json")),
        "Generated catalog lacks: flows",
      ],
      [
        "a legacy array",
        () => edit("skills", () => [{ id: "a", title: "旧" }]),
        "Generated catalog still has legacy arrays: skills",
      ],
      [
        "an empty generation",
        () =>
          Promise.all(
            libraries.map((library) =>
              edit(library, (file) => ({ ...file, generation: "" })),
            ),
          ),
        "Generated catalog has a generation that is not a SHA-256 hex digest",
      ],
      [
        "one shared malformed generation",
        () =>
          Promise.all(
            libraries.map((library) =>
              edit(library, (file) => ({ ...file, generation: "not-a-hash" })),
            ),
          ),
        "Generated catalog has a generation that is not a SHA-256 hex digest",
      ],
      [
        "mixed generations",
        () => edit("gates", (file) => ({ ...file, generation: "older" })),
        "Generated catalog mixes generations",
      ],
      [
        "a row that breaks the contract",
        () =>
          edit("roles", (file) => ({
            ...file,
            rows: [{ id: "x", url: "http://example", properties: {} }],
          })),
        "catalog/roles.json has a row that breaks the catalog contract",
      ],
    ])("fails on %s", async (_, corrupt, message) => {
      await corrupt();
      const result = run(["--output", root], {});
      expect(result.status).toBe(1);
      expect(result.output).toContain(message);
      expect(result.output).toContain("was not published");
    });
  });
});
