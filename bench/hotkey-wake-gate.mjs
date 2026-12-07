// Pure evaluation helpers for bench/hotkey-wake.bench.mjs.
//
// Keeps the C1 latency budget check and the macOS NSPanel isa-swizzle
// degradation gate testable without spawning a Tauri binary.

export const C1_BUDGET_MS = 200;
export const SWIZZLE_SKIPPED_MARKER = "isa-swizzle skipped";

export function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

export function findSwizzleDegradations(stderrText) {
  if (!stderrText) return [];
  return stderrText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes(SWIZZLE_SKIPPED_MARKER));
}

export function evaluateWakeBench({
  samplesUs,
  stderrText = "",
  budgetMs = C1_BUDGET_MS,
}) {
  const ms = samplesUs.map((us) => us / 1000);
  const sorted = [...ms].sort((a, b) => a - b);
  const mean =
    ms.length === 0 ? NaN : ms.reduce((sum, x) => sum + x, 0) / ms.length;
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);
  const overBudget = !(p95 <= budgetMs);
  const swizzleDegradations = findSwizzleDegradations(stderrText);
  const ok = ms.length > 0 && !overBudget && swizzleDegradations.length === 0;
  return {
    ok,
    n: ms.length,
    mean,
    p50,
    p95,
    p99,
    budgetMs,
    overBudget,
    swizzleDegradations,
  };
}
