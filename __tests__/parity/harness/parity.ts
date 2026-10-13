// Naming and recording convention for the parity suites. Every test's title starts with the step it exercises, `[P03.S040]`, exactly as the step is numbered in
// feature-parity-pipelines/P03-*.md, so `scripts/parity-report.mjs` can read a vitest JSON report and fill in the Status column of 91-feature-parity-matrix.md:
//   - a passing `ok` test is L2 (the tool does it, first-class, and gives the incumbents' result); an `ok(..., { level: "L1" })` test passes through a workaround only;
//   - `gap` is an `it.todo`: the step is L0 — the tool has no such feature. It is written down here rather than skipped silently, and replaced by an `ok` when the feature lands.
// L3 (preview, undo, lineage, parameters, the speed budget) and L4 are properties of the interface and are marked by hand in the matrix.
import { expect, it } from "vitest";

export type Level = "L1" | "L2";

export interface StepOptions {
  /** L1 when the feature is reached only through a workaround (code, or several unrelated steps). */
  level?: Level;
  timeout?: number;
}

/** A step the tool does. */
export function ok(id: string, title: string, fn: () => void | Promise<void>, options: StepOptions = {}): void {
  const tag = options.level === "L1" ? " [L1 workaround]" : "";
  it(`[${id}] ${title}${tag}`, fn, options.timeout ?? 60_000);
}

/** A step the tool cannot do yet (L0). `reason` says what is missing, in a sentence. */
export function gap(id: string, title: string, reason: string): void {
  it.todo(`[${id}] ${title} — MISSING: ${reason}`);
}

/** Two numbers equal within a tolerance (money ±0.005, ratios ±0.00005, statistics ±0.0001 — the tolerances of 90-golden-test-cases.md). */
export function near(actual: unknown, expected: number, tolerance = 0.005, label = ""): void {
  expect(typeof actual === "number" || typeof actual === "bigint", `${label || "value"} is a number, got ${JSON.stringify(actual)}`).toBe(true);
  const a = Number(actual);
  expect(Math.abs(a - expected), `${label || "value"}: ${a} vs ${expected} (±${tolerance})`).toBeLessThanOrEqual(tolerance);
}
export const MONEY = 0.005;
export const RATIO = 0.00005;
export const STAT = 0.0001;
