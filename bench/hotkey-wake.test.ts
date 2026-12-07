import { describe, expect, it } from "vitest";
import {
  C1_BUDGET_MS,
  evaluateWakeBench,
  findSwizzleDegradations,
} from "./hotkey-wake-gate.mjs";

describe("hotkey-wake gate", () => {
  it("passes when P95 is within C1 budget and stderr has no swizzle fallback", () => {
    const res = evaluateWakeBench({
      samplesUs: [10_000, 12_000, 15_000, 18_000],
      stderrText: "normal debug output\n",
    });
    expect(res.ok).toBe(true);
    expect(res.overBudget).toBe(false);
    expect(res.p95).toBe(18);
    expect(res.swizzleDegradations).toEqual([]);
  });

  it("fails when P95 exceeds C1 budget", () => {
    const res = evaluateWakeBench({
      samplesUs: [10_000, 250_000],
      stderrText: "",
    });
    expect(res.ok).toBe(false);
    expect(res.overBudget).toBe(true);
    expect(res.p95).toBeGreaterThan(C1_BUDGET_MS);
  });

  it("fails when macOS NSPanel isa-swizzle degrades even if latency is fast", () => {
    const stderr =
      '"TaoWindow" -> "PromptHubKeyablePanel" isa-swizzle skipped (instance size 536 != 528); window will not be a non-activating panel\n';
    const res = evaluateWakeBench({
      samplesUs: [5_000, 6_000, 7_000],
      stderrText: stderr,
    });
    expect(res.overBudget).toBe(false);
    expect(res.swizzleDegradations).toHaveLength(1);
    expect(res.ok).toBe(false);
  });

  it("extracts every isa-swizzle skipped line from stderr", () => {
    const lines = findSwizzleDegradations(
      "line 1\nfirst isa-swizzle skipped (reason a)\nline 3\nsecond isa-swizzle skipped (reason b)\n",
    );
    expect(lines).toEqual([
      "first isa-swizzle skipped (reason a)",
      "second isa-swizzle skipped (reason b)",
    ]);
  });
});
