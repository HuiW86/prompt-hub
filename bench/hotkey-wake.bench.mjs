#!/usr/bin/env node
// Hotkey-wake benchmark — measure fit_to_active_monitor + show() + focus + wake emit (Rust wake path) latency.
//
// Builds src-tauri with `--features bench`, spawns the resulting binary
// which auto-cycles show/hide N times and emits JSON-line samples to
// stdout. Parses samples and reports P50/P95/P99 in milliseconds.
//
// Scope caveat: this measures the Rust window API call path. It does NOT
// include OS global-shortcut event dispatch (~10ms per M0-3 manual vs
// automated delta). Real ⌥Space P95 = this number + ~10ms overhead.
//
// Run: pnpm bench:hotkey-wake

import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { C1_BUDGET_MS, evaluateWakeBench } from "./hotkey-wake-gate.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, "..");
const SRC_TAURI = resolve(REPO, "src-tauri");
const BINARY = resolve(SRC_TAURI, "target/debug/prompt-hub");
const BUILD_TIMEOUT_MS = 300_000;
const RUN_TIMEOUT_MS = 60_000;

// The binary resolves its database through Tauri's app_data_dir(), which on
// macOS is $HOME/Library/Application Support/<identifier> — so a bench run
// under the real HOME opens, migrates and writes the developer's own library.
// A worktree binary can therefore silently migrate the live database to a
// schema the installed build does not understand. Every spawn below gets a
// throwaway HOME instead; the DB is created from scratch inside it (db.rs
// create_dir_all) and deleted when the run ends. The cargo build keeps the
// real HOME — it needs ~/.cargo.
function makeSandboxHome() {
  return mkdtempSync(join(tmpdir(), "ph-bench-"));
}

function build() {
  console.log("cargo build --features bench …");
  const res = spawnSync(
    "cargo",
    ["build", "--manifest-path", "src-tauri/Cargo.toml", "--features", "bench"],
    {
      cwd: REPO,
      stdio: "inherit",
      timeout: BUILD_TIMEOUT_MS,
    },
  );
  if (res.status !== 0) {
    console.error("cargo build failed");
    process.exit(res.status ?? 1);
  }
  if (!existsSync(BINARY)) {
    console.error(`Missing binary after build: ${BINARY}`);
    process.exit(1);
  }
}

function runAndCollect(home) {
  return new Promise((resolveP, rejectP) => {
    const proc = spawn(BINARY, [], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, HOME: home },
    });
    const samples = [];
    let buf = "";
    let stderrText = "";
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        try {
          proc.kill("SIGKILL");
        } catch {}
        rejectP(new Error(`bench did not finish within ${RUN_TIMEOUT_MS}ms`));
      }
    }, RUN_TIMEOUT_MS);

    proc.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const obj = JSON.parse(trimmed);
          if (typeof obj.show_us === "number") {
            samples.push(obj.show_us);
          } else if (obj.done === true) {
            done = true;
          } else if (obj.error) {
            rejectP(new Error(obj.error));
          }
        } catch {
          // non-JSON line — ignore
        }
      }
    });
    proc.stderr.on("data", (chunk) => {
      stderrText += chunk.toString("utf8");
      process.stderr.write(chunk);
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      if (samples.length === 0) {
        rejectP(new Error(`no samples collected (exit code ${code})`));
        return;
      }
      resolveP({ samples, stderrText });
    });
  });
}

async function main() {
  build();
  const home = makeSandboxHome();
  console.log(`spawn ${BINARY} (auto-cycle bench mode, HOME=${home}) …`);
  let run;
  try {
    run = await runAndCollect(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  const result = evaluateWakeBench({
    samplesUs: run.samples,
    stderrText: run.stderrText,
    budgetMs: C1_BUDGET_MS,
  });
  const verdict = result.overBudget
    ? "✗ OVER BUDGET"
    : "✓ within constitution C1 200ms budget";
  const swizzleVerdict =
    result.swizzleDegradations.length > 0
      ? "✗ NSPanel isa-swizzle degraded (fallback triggered)"
      : "✓ NSPanel isa-swizzle active (no degradation detected)";
  console.log("");
  console.log(
    "hotkey-wake results (fit_to_active_monitor + show() + focus + wake emit (Rust wake path)):",
  );
  console.log(`  n      = ${result.n}`);
  console.log(`  mean   = ${result.mean.toFixed(3)} ms`);
  console.log(`  p50    = ${result.p50.toFixed(3)} ms`);
  console.log(`  p95    = ${result.p95.toFixed(3)} ms`);
  console.log(`  p99    = ${result.p99.toFixed(3)} ms`);
  console.log(`  ${verdict}`);
  console.log(`  ${swizzleVerdict}`);
  console.log(
    "  caveat: excludes OS global-shortcut dispatch (~10ms per M0-3 baseline).",
  );
  if (result.overBudget) {
    console.error(
      `hotkey-wake P95 ${result.p95.toFixed(3)} ms exceeds the C1 budget of ${C1_BUDGET_MS} ms`,
    );
  }
  if (result.swizzleDegradations.length > 0) {
    console.error(
      `macOS NSPanel isa-swizzle degraded (${result.swizzleDegradations.length} occurrence(s)):`,
    );
    for (const line of result.swizzleDegradations) {
      console.error(`  ${line}`);
    }
  }
  if (!result.ok) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
