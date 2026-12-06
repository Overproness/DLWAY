import { afterEach, describe, expect, it } from "vitest";
import { GUARD_FROM_ROWS, StepTooBigError, assertStepFits, estimateStepBytes, memoryGuard } from "@/lib/ml/preprocessing/memoryGuard";
import { getTransform } from "@/lib/ml/preprocessing/registry";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import "@/lib/ml/preprocessing/transforms/analysis/textTools";

const GB = 1024 ** 3;
const original = { heap: memoryGuard.heap, skip: memoryGuard.skip };
afterEach(() => Object.assign(memoryGuard, original));

/** A column of `rows` texts of `length` characters, all the same string (so the table costs the test almost nothing). */
const frame = (rows: number, length: number): DataFrame => {
  const text = "a".repeat(length);
  return { rowCount: rows, columns: [{ name: "review", type: "string", values: new Array<string>(rows).fill(text) }] };
};
const heap = (limitGb: number, usedGb: number) => {
  memoryGuard.heap = () => ({ limit: limitGb * GB, used: usedGb * GB });
};

describe("the memory guard of the text steps", () => {
  it("estimates from the characters of the text column, with a floor of a few numbers a row", () => {
    expect(estimateStepBytes("text-tokens", frame(1_000_000, 95), { column: "review" })).toBe(95_000_000 * 8);
    expect(estimateStepBytes("extract-keywords", frame(1000, 100), { column: "review", method: "chi2" })).toBe(100_000 * 6);
    expect(estimateStepBytes("extract-keywords", frame(1000, 100), { column: "review", method: "ngrams" })).toBe(100_000 * 4);
    // No such column, or empty texts: the floor.
    expect(estimateStepBytes("text-tokens", frame(500, 0), { column: "review" })).toBe(500 * 16);
    expect(estimateStepBytes("text-tokens", frame(500, 10), { column: "missing" })).toBe(500 * 16);
  });

  it("lets a step that fits run, and stops one that does not with a sentence", () => {
    const big = frame(1_000_000, 95);
    heap(4, 1);
    expect(() => assertStepFits("text-tokens", big, { column: "review" })).not.toThrow();
    heap(4, 3.6);
    expect(() => assertStepFits("text-tokens", big, { column: "review" })).toThrow(StepTooBigError);
    try {
      assertStepFits("text-tokens", big, { column: "review" });
    } catch (error) {
      expect((error as Error).message).toBe("This step needs about 0.7 GB, and the page has 0.4 GB left. Run it on a sample, or on fewer rows.");
    }
  });

  it("asks nothing of a small table, a step under 256 MB, a page that cannot tell, or a step whose answers are held elsewhere", () => {
    heap(4, 3.99);
    expect(() => assertStepFits("text-tokens", frame(GUARD_FROM_ROWS, 5000), { column: "review" })).not.toThrow();
    // 150,000 rows of 100 characters: about 120 MB.
    expect(() => assertStepFits("text-tokens", frame(150_000, 100), { column: "review" })).not.toThrow();
    memoryGuard.heap = () => null;
    expect(() => assertStepFits("text-tokens", frame(1_000_000, 500), { column: "review" })).not.toThrow();
    heap(4, 3.99);
    memoryGuard.skip = () => true;
    expect(() => assertStepFits("text-tokens", frame(1_000_000, 500), { column: "review" })).not.toThrow();
  });

  it("is what the step itself raises, before it does any work", () => {
    heap(4, 3.99);
    const step = getTransform("text-tokens")!;
    expect(() => step.fitTransform(frame(1_000_000, 200), { column: "review" })).toThrow(/This step needs about/);
    // A table that fits is processed as before.
    heap(4, 0.1);
    const small = step.fitTransform(frame(3, 20), { column: "review" });
    expect(small.result.df.columns.length).toBeGreaterThan(1);
  });
});
