// Naming and recording convention for the parity suites. Every test's title starts with the step it exercises, `[P03.S040]`, exactly as the step is numbered in
// feature-parity-pipelines/P03-*.md, so `scripts/parity-report.mjs` can read a vitest JSON report and fill in the Status column of 91-feature-parity-matrix.md:
//   - a passing `ok` test is L2 (the tool does it, first-class, and gives the incumbents' result); an `ok(..., { level: "L1" })` test passes through a workaround only;
//   - `outOfScope` is an `it.skip`: the tool cannot have it by design (a server, accounts, a third party's service); the report counts it apart from `gap`;
//   - `gap` is an `it.todo`: the step is L0 — the tool has no such feature. It is written down here rather than skipped silently, and replaced by an `ok` when the feature lands.
// L3 (preview, undo, lineage, parameters, the speed budget) and L4 are properties of the interface and are marked by hand in the matrix.
import { expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

/** A step this tool cannot have, by design, not for want of work: it needs a server of the tool's own, accounts and permissions, a third party's service or private file format, or a native device. `reason` says which, in a sentence. It is
 *  skipped (never counted as passing) and the report lists it apart from the missing features that could still be built. */
export function outOfScope(id: string, title: string, reason: string): void {
  it.skip(`[${id}] ${title} — OUT OF SCOPE: ${reason}`);
}

/** Where a feature lives in the code: files (relative to the repository root) and the words each must hold. */
export interface Evidence {
  file: string;
  has?: (string | RegExp)[];
}

/** A step this suite cannot run (it needs a server, a browser, a service or a person) but whose code is there: the test checks that the files exist and hold what the step needs, so a removed or renamed feature fails here. It
 *  is NOT a test of the behaviour; the title says so ("[audited]") and the report lists these apart from steps that were run. */
export function audited(id: string, title: string, evidence: Evidence[], options: StepOptions = {}): void {
  const tag = options.level === "L1" ? " [audited, L1]" : " [audited]";
  it(`[${id}] ${title}${tag}`, () => {
    for (const e of evidence) {
      const path = join(process.cwd(), e.file);
      expect(existsSync(path), `${e.file} exists`).toBe(true);
      const text = readFileSync(path, "utf8");
      for (const needle of e.has ?? []) {
        const hit = typeof needle === "string" ? text.includes(needle) : needle.test(text);
        expect(hit, `${e.file} mentions ${String(needle)}`).toBe(true);
      }
    }
  });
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
