import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

/**
 * Wiring of the withdrawal-only path in .github/workflows/org-catalog.yml.
 * The workflow is never run here: each step's shell script is lifted from the
 * file and run under bash with `pnpm`, `node` and `git` replaced by stubs that
 * only record their arguments, in a throwaway RUNNER_TEMP.
 */
const workflowPath = join(
  __dirname,
  "..",
  "..",
  ".github",
  "workflows",
  "org-catalog.yml",
);
const workflow = readFileSync(workflowPath, "utf8");
const switchName = "ORG_CATALOG_WITHDRAWAL_PLAN";

type Step = {
  name: string;
  id?: string;
  uses?: string;
  env: Record<string, string>;
  run?: string;
  text: string;
};

/** The sync job's steps; only the shapes this workflow uses are understood. */
function steps(): Step[] {
  const lines = workflow.split("\n");
  const start = lines.indexOf("    steps:");
  expect(start).toBeGreaterThan(0);
  const blocks: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("      - ")) blocks.push([]);
    else if (line.trim() && !line.startsWith("        ")) {
      if (!line.startsWith("      #")) break;
    }
    if (blocks.length && !line.startsWith("      #"))
      blocks.at(-1)!.push(line.replace(/^ {6}- /, "        "));
  }
  return blocks.map((block) => {
    const step: Step = { name: "", env: {}, text: block.join("\n") };
    for (let i = 0; i < block.length; i++) {
      const top = /^ {8}([a-z-]+):\s?(.*)$/.exec(block[i]);
      if (!top) continue;
      const [, key, value] = top;
      if (key === "name") step.name = value;
      if (key === "id") step.id = value;
      if (key === "uses") step.uses = value;
      if (key === "env")
        while (/^ {10}\S/.test(block[i + 1] ?? "")) {
          const [name, ...rest] = block[++i].trim().split(": ");
          step.env[name] = rest.join(": ");
        }
      if (key === "run") {
        if (value !== "|") step.run = value;
        else {
          const body: string[] = [];
          while (i + 1 < block.length && /^( {10}|$)/.test(block[i + 1]))
            body.push(block[++i].slice(10));
          step.run = body.join("\n");
        }
      }
    }
    if (!step.name && step.run) step.name = step.run;
    return step;
  });
}

const step = (name: string) => {
  const found = steps().filter((candidate) => candidate.name === name);
  expect(found).toHaveLength(1);
  return found[0];
};

const originalGenerate = [
  "pnpm",
  "org:catalog",
  "--org-repo",
  "org-output",
  "--commit-message",
  "<temp>/org-catalog-message",
];
const originalPublish = [
  "node",
  "scripts/org-catalog/publish.ts",
  "--org-repo",
  "org-output",
  "--commit-message",
  "<temp>/org-catalog-message",
];

describe("org-catalog workflow: withdrawal-only wiring", () => {
  let temp: string;
  let stubs: string;
  let calls: string;

  beforeEach(async () => {
    const base = await mkdtemp(join(tmpdir(), "org-workflow-"));
    temp = join(base, "runner-temp");
    stubs = join(base, "bin");
    calls = join(base, "calls.log");
    await mkdir(temp);
    await mkdir(stubs);
    for (const tool of ["pnpm", "node", "git"]) {
      const stub = join(stubs, tool);
      await writeFile(
        stub,
        `#!/bin/bash\nprintf '%s\\n' "${tool} $*" >> "${calls}"\n`,
      );
      await chmod(stub, 0o755);
    }
    return () => rm(base, { recursive: true, force: true });
  });

  /** Runs one step as Actions would, with `vars` and the plan step's output. */
  async function run(
    name: string,
    vars: Record<string, string> = {},
    planOutput = "",
  ) {
    const target = step(name);
    const output = join(temp, "..", "github-output");
    await writeFile(output, "");
    const env: Record<string, string> = {
      PATH: `${stubs}:/usr/bin:/bin`,
      RUNNER_TEMP: temp,
      GITHUB_OUTPUT: output,
      GITHUB_RUN_ID: "4242",
      GITHUB_RUN_ATTEMPT: "1",
    };
    for (const [key, value] of Object.entries(target.env))
      env[key] = value
        .replace(/\$\{\{ vars\.(\w+) \}\}/g, (_, v: string) => vars[v] ?? "")
        .replace(/\$\{\{ steps\.plan\.outputs\.path \}\}/g, planOutput)
        .replace(/\$\{\{ secrets\.\w+ \}\}/g, "stub-secret");
    expect(target.run).toBeTruthy();
    const result = spawnSync(
      "/bin/bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", target.run!],
      { env, encoding: "utf8" },
    );
    const log = await readFile(calls, "utf8").catch(() => "");
    await rm(calls, { force: true });
    return {
      status: result.status,
      out: result.stdout + result.stderr,
      outputs: await readFile(output, "utf8"),
      calls: log
        .split("\n")
        .filter(Boolean)
        .map((line) => line.replaceAll(temp, "<temp>").split(" ")),
    };
  }

  /** Plan step with the switch on; returns the path it handed out. */
  async function choosePlan() {
    const chosen = await run("Choose the withdrawal plan", {
      [switchName]: "enabled",
    });
    expect(chosen.status).toBe(0);
    const match = /^path=(.+)$/m.exec(chosen.outputs);
    expect(match).not.toBeNull();
    return match![1];
  }

  describe("unchanged guards", () => {
    it("keeps triggers, permissions, the main-only job and concurrency", () => {
      expect(workflow).toMatch(
        /^on:\n {2}schedule:\n {4}- cron: "7,37 \* \* \* \*"\n {2}workflow_dispatch:\n\n/m,
      );
      expect(workflow.match(/permissions:/g)).toHaveLength(1);
      expect(workflow).toMatch(/^permissions:\n {2}contents: read\n\n/m);
      expect(workflow).toContain("    if: github.ref == 'refs/heads/main'\n");
      expect(workflow).toMatch(/cancel-in-progress: false/);
    });

    it("gives the signing key only to the prerequisite check and the publish step", () => {
      const holders = steps()
        .filter((s) => s.text.includes("secrets.ORG_CATALOG_SIGNING_KEY"))
        .map((s) => s.name);
      expect(holders).toEqual(["Check sync prerequisites", "Publish changes"]);
      expect(step("Check sync prerequisites").run).toBe(
        "node scripts/org-catalog/preflight.ts --env",
      );
    });

    it("uses no secrets beyond the three it had", () => {
      const secrets = new Set(workflow.match(/secrets\.\w+/g));
      expect([...secrets].sort()).toEqual([
        "secrets.NOTION_TOKEN",
        "secrets.ORG_CATALOG_SIGNING_KEY",
        "secrets.ORG_REPO_TOKEN",
      ]);
    });

    it("decides the switch before any install or network step and keeps the private check before the org checkout", () => {
      const names = steps().map((s) => s.uses ?? s.name);
      const at = (name: string) => names.indexOf(name);
      expect(at("Choose the withdrawal plan")).toBe(
        at("Check sync prerequisites") + 1,
      );
      expect(at("Choose the withdrawal plan")).toBeLessThan(
        at("pnpm install --frozen-lockfile"),
      );
      const orgCheckout = steps().findIndex((s) =>
        s.text.includes("repository: HuiW86/prompt-hub-org"),
      );
      expect(at("Verify the destination repository is private")).toBeLessThan(
        orgCheckout,
      );
      expect(orgCheckout).toBeLessThan(at("Generate the catalog"));
      expect(at("Generate the catalog")).toBeLessThan(
        at("Verify the generated catalog"),
      );
      expect(at("Verify the generated catalog")).toBeLessThan(
        at("Publish changes"),
      );
    });

    it("reads the switch only as the plain repository variable, with no default", () => {
      const uses = workflow.match(/\$\{\{[^}]*WITHDRAWAL[^}]*\}\}/g) ?? [];
      expect(uses).toEqual(Array(3).fill(`\${{ vars.${switchName} }}`));
    });
  });

  describe("switch off (default)", () => {
    it.each([[{}], [{ [switchName]: "" }], [{ [switchName]: "disabled" }]])(
      "runs the original commands with %j",
      async (vars) => {
        const chosen = await run("Choose the withdrawal plan", vars);
        expect(chosen.status).toBe(0);
        expect(chosen.outputs).toBe("");
        const generated = await run("Generate the catalog", vars);
        expect(generated.status).toBe(0);
        expect(generated.calls).toEqual([originalGenerate]);
        const published = await run("Publish changes", vars);
        expect(published.status).toBe(0);
        expect(published.calls).toEqual([
          originalPublish,
          ["git", "-C", "org-output", "push"],
        ]);
      },
    );

    it("refuses to generate or publish when a plan path is set anyway", async () => {
      for (const name of ["Generate the catalog", "Publish changes"]) {
        const result = await run(name, {}, join(temp, "plan.json"));
        expect(result.status).toBe(1);
        expect(result.out).toMatch(/off but a plan path is set/);
        expect(result.calls).toEqual([]);
      }
    });
  });

  describe("unknown switch values", () => {
    it.each(["true", "Enabled", " enabled", "on", "1"])(
      "fails on %j before anything else and does not echo it",
      async (value) => {
        const chosen = await run("Choose the withdrawal plan", {
          [switchName]: value,
        });
        expect(chosen.status).toBe(1);
        expect(chosen.outputs).toBe("");
        expect(chosen.out).toMatch(/must be unset, disabled or enabled/);
        expect(chosen.out).toBe(
          `::error::${switchName} must be unset, disabled or enabled\n`,
        );
        expect(chosen.calls).toEqual([]);
      },
    );
  });

  describe("switch on", () => {
    const on = { [switchName]: "enabled" };

    it("hands generate and publish the same new plan file under RUNNER_TEMP", async () => {
      const plan = await choosePlan();
      expect(plan).toBe(join(temp, "org-catalog-plan-4242-1.json"));
      const generated = await run("Generate the catalog", on, plan);
      expect(generated.status).toBe(0);
      expect(generated.calls).toEqual([
        [
          ...originalGenerate,
          "--withdrawal-plan",
          "<temp>/org-catalog-plan-4242-1.json",
        ],
      ]);
      // Stands in for the generator writing its plan.
      await writeFile(plan, "{}");
      const published = await run("Publish changes", on, plan);
      expect(published.status).toBe(0);
      expect(published.calls).toEqual([
        [
          ...originalPublish,
          "--withdrawal-plan",
          "<temp>/org-catalog-plan-4242-1.json",
        ],
        ["git", "-C", "org-output", "push"],
      ]);
    });

    it("refuses a plan path that already exists, file or dangling link", async () => {
      const plan = join(temp, "org-catalog-plan-4242-1.json");
      await writeFile(plan, "{}");
      let chosen = await run("Choose the withdrawal plan", on);
      expect(chosen.status).toBe(1);
      expect(chosen.outputs).toBe("");
      await rm(plan);
      await symlink(join(temp, "nowhere"), plan);
      chosen = await run("Choose the withdrawal plan", on);
      expect(chosen.status).toBe(1);
      expect(chosen.out).toMatch(/already exists/);
    });

    it("refuses to generate or publish when the plan step gave no path", async () => {
      for (const name of ["Generate the catalog", "Publish changes"]) {
        const result = await run(name, on, "");
        expect(result.status).toBe(1);
        expect(result.out).toMatch(/on but has no plan path/);
        expect(result.calls).toEqual([]);
      }
    });

    it("does not publish or push when the generator wrote no plan (e.g. a generator without --withdrawal-plan)", async () => {
      const plan = await choosePlan();
      const published = await run("Publish changes", on, plan);
      expect(published.status).toBe(1);
      expect(published.out).toMatch(/wrote no withdrawal plan/);
      expect(published.calls).toEqual([]);
    });

    it("does not follow a plan that is a symbolic link", async () => {
      const plan = await choosePlan();
      const real = join(temp, "elsewhere.json");
      await writeFile(real, "{}");
      await symlink(real, plan);
      const published = await run("Publish changes", on, plan);
      expect(published.status).toBe(1);
      expect(published.calls).toEqual([]);
    });
  });

  it("publish.ts itself fails closed on a missing plan file", async () => {
    const repo = join(temp, "org-output");
    await mkdir(repo);
    const { privateKey } = generateKeyPairSync("ed25519");
    const result = spawnSync(
      process.execPath,
      [
        join(__dirname, "publish.ts"),
        "--org-repo",
        repo,
        "--withdrawal-plan",
        join(temp, "missing-plan.json"),
      ],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          ORG_CATALOG_SIGNING_KEY: privateKey
            .export({ type: "pkcs8", format: "pem" })
            .toString(),
        },
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/The catalog was not published/);
  });
});
