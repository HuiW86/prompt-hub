#!/usr/bin/env node
// Cold-start benchmark — measure spawn → first window visible.
//
// Each iteration spawns a fresh debug binary, polls CGWindowList via Swift
// inline until the new process has a visible window, records elapsed ms, then
// kills the process. Reports P50/P95/P99 across N rounds.
//
// Scope: measures process spawn + Tauri runtime init + first window creation.
// Excludes manual ⌥Space wake (see bench/hotkey-wake.bench.mjs).
//
// Run: pnpm bench:cold-start

import { spawn, spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, "..");
const BINARY = resolve(REPO, "src-tauri/target/debug/prompt-hub");
const CACHE_DIR = resolve(__dirname, ".cache");
const PROBE_SRC = resolve(CACHE_DIR, "probe.swift");
const PROBE_BIN = resolve(CACHE_DIR, "probe");
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 20);
const POLL_INTERVAL_MS = 5;
const TIMEOUT_MS = 10_000;

if (!existsSync(BINARY)) {
  console.error(`Missing binary: ${BINARY}`);
  console.error(
    "Run `pnpm tauri build --debug` or `pnpm tauri dev` once first.",
  );
  process.exit(1);
}

const SWIFT_PROBE_SRC = `import CoreGraphics
guard let pid = Int32(CommandLine.arguments.last ?? "") else { exit(2) }
if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] {
  for w in list {
    let owner = w[kCGWindowOwnerPID as String] as? Int32
    let bounds = w[kCGWindowBounds as String] as? [String: Double]
    if owner == pid && bounds?["Width"] == 1060 { exit(0) }
  }
}
exit(1)
`;

function ensureProbe() {
  mkdirSync(CACHE_DIR, { recursive: true });
  const needsBuild =
    !existsSync(PROBE_BIN) ||
    !existsSync(PROBE_SRC) ||
    statSync(PROBE_BIN).mtimeMs < statSync(PROBE_SRC).mtimeMs;
  if (existsSync(PROBE_SRC)) {
    // Rewrite only if source content drifted (avoids needless rebuild).
    const cur = spawnSync("cat", [PROBE_SRC], { encoding: "utf8" }).stdout;
    if (cur !== SWIFT_PROBE_SRC) writeFileSync(PROBE_SRC, SWIFT_PROBE_SRC);
  } else {
    writeFileSync(PROBE_SRC, SWIFT_PROBE_SRC);
  }
  if (needsBuild) {
    console.log("compiling probe…");
    const r = spawnSync("swiftc", ["-O", PROBE_SRC, "-o", PROBE_BIN], {
      stdio: "inherit",
    });
    if (r.status !== 0) {
      console.error("swiftc failed");
      process.exit(1);
    }
  }
}

function probeWindow(pid) {
  const res = spawnSync(PROBE_BIN, [String(pid)], { encoding: "utf8" });
  return res.status === 0;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function killTree(pid) {
  // SIGTERM first, give it 200ms, then SIGKILL fallback.
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
  await sleep(200);
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

// The binary resolves its database through Tauri's app_data_dir(), which on
// macOS is $HOME/Library/Application Support/<identifier> — so a bench run
// under the real HOME opens, migrates and writes the developer's own library.
// A worktree binary can therefore silently migrate the live database to a
// schema the installed build does not understand. Every round spawns under a
// throwaway HOME instead: the DB is created from scratch inside it (db.rs
// create_dir_all), which also makes the timing reproducible rather than a
// function of whatever happens to be in the developer's library. The warm-up
// round absorbs the one-time creation + migration cost.
function makeSandboxHome() {
  return mkdtempSync(join(tmpdir(), "ph-bench-"));
}

async function runOnce(home) {
  const t0 = performance.now();
  const proc = spawn(BINARY, [], {
    stdio: "ignore",
    detached: false,
    env: { ...process.env, HOME: home },
  });
  let elapsed = null;
  const deadline = t0 + TIMEOUT_MS;
  while (performance.now() < deadline) {
    if (probeWindow(proc.pid)) {
      elapsed = performance.now() - t0;
      break;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  await killTree(proc.pid);
  if (elapsed == null)
    throw new Error(`Window did not appear within ${TIMEOUT_MS}ms`);
  return elapsed;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

async function main() {
  ensureProbe();
  console.log(`cold-start bench — ${ROUNDS} rounds, binary=${BINARY}`);
  const home = makeSandboxHome();
  console.log(`sandbox HOME=${home}`);
  const samples = [];
  try {
    // Warm-up round (often slower due to disk cache miss, and pays the
    // one-time DB creation in the sandbox HOME); discarded.
    console.log("warm-up…");
    await runOnce(home);
    for (let i = 0; i < ROUNDS; i++) {
      const ms = await runOnce(home);
      samples.push(ms);
      console.log(
        `  round ${String(i + 1).padStart(2, "0")}: ${ms.toFixed(2)} ms`,
      );
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((s, x) => s + x, 0) / samples.length;
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);
  console.log("");
  console.log("cold-start results (spawn → visible organization library):");
  console.log(`  n      = ${samples.length}`);
  console.log(`  mean   = ${mean.toFixed(2)} ms`);
  console.log(`  p50    = ${p50.toFixed(2)} ms`);
  console.log(`  p95    = ${p95.toFixed(2)} ms`);
  console.log(`  p99    = ${p99.toFixed(2)} ms`);
  console.log(
    "  note: constitution C1 200ms applies to ⌥Space wake, NOT cold-start.",
  );
  console.log(
    "        cold-start budget undefined; tracked here as regression baseline.",
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
