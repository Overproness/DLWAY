import { describe, it, expect } from "vitest";
import { compilePandasSteps, isTransformPandasFoldable } from "../../../lib/dataHub/transform/codegen/pandas";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";

function step(transformId: string, params: Record<string, unknown>, overrides: Partial<PipelineStep> = {}): PipelineStep {
  return { id: transformId, transformId, params, enabled: true, ...overrides };
}

describe("isTransformPandasFoldable", () => {
  it("reports true for every generated transform, including titlecase, false for others", () => {
    expect(isTransformPandasFoldable("column-select")).toBe(true);
    expect(isTransformPandasFoldable("cast-type")).toBe(true);
    expect(isTransformPandasFoldable("aggregate-group-by")).toBe(true);
    expect(isTransformPandasFoldable("deduplicate-rows")).toBe(true);
    expect(isTransformPandasFoldable("reorder-columns")).toBe(true);
    expect(isTransformPandasFoldable("standardize-values")).toBe(true);
    expect(isTransformPandasFoldable("normalize-case")).toBe(true);
    expect(isTransformPandasFoldable("join")).toBe(false);
    expect(isTransformPandasFoldable("union")).toBe(false);
  });
});

describe("compilePandasSteps", () => {
  it("returns null code and foldedCount 0 for an empty pipeline", () => {
    const result = compilePandasSteps([]);
    expect(result).toEqual({ code: null, foldedCount: 0, blockedAtStepId: null });
  });

  it("skips disabled steps without blocking generation", () => {
    const steps = [
      step("column-select", { action: "keep", columns: ["a"] }),
      step("cast-type", { columns: {} }, { enabled: false }),
      step("sort-rows", { columns: [{ column: "a", direction: "asc" }] }),
    ];
    const result = compilePandasSteps(steps);
    expect(result.foldedCount).toBe(2);
    expect(result.blockedAtStepId).toBeNull();
  });

  it("stops at the first ungeneratable step and reports its id", () => {
    const steps = [
      step("column-select", { action: "keep", columns: ["a"] }),
      step("not-a-real-transform", {}),
      step("sort-rows", { columns: [{ column: "a", direction: "asc" }] }),
    ];
    const result = compilePandasSteps(steps);
    expect(result.foldedCount).toBe(1);
    expect(result.blockedAtStepId).toBe("not-a-real-transform");
  });

  it("generates titlecase (unlike the SQL folder, which can't)", () => {
    const result = compilePandasSteps([step("normalize-case", { columns: ["notes"], to: "titlecase" })]);
    expect(result.foldedCount).toBe(1);
    expect(result.code).toContain("import re");
    expect(result.code).toContain('re.sub(r"(?:^|\\s|-)\\S"');
  });

  it("generates column-select keep/remove", () => {
    expect(compilePandasSteps([step("column-select", { action: "keep", columns: ["a", "b"] })]).code)
      .toContain('df = df[["a", "b"]]');
    expect(compilePandasSteps([step("column-select", { action: "remove", columns: ["c"] })]).code)
      .toContain('df = df.drop(columns=["c"])');
  });

  it("does not generate column-select with an empty column list", () => {
    expect(compilePandasSteps([step("column-select", { action: "keep", columns: [] })]).code).toBeNull();
  });

  it("generates deduplicate-rows with subset=None for an empty column list (pandas needs no live schema, unlike SQL)", () => {
    const result = compilePandasSteps([step("deduplicate-rows", { columns: [], keepFirst: true })]);
    expect(result.foldedCount).toBe(1);
    expect(result.code).toContain("df.drop_duplicates(subset=None, keep=\"first\")");
  });

  it("does not generate deduplicate-rows with fuzzy matching", () => {
    expect(compilePandasSteps([step("deduplicate-rows", { columns: ["a"], fuzzy: true })]).code).toBeNull();
  });

  it("does not generate cast-type with onFailure other than null, or a datetime target", () => {
    expect(compilePandasSteps([step("cast-type", { columns: { a: { targetType: "float64", onFailure: "keep_original" } } })]).code).toBeNull();
    expect(compilePandasSteps([step("cast-type", { columns: { a: { targetType: "datetime", onFailure: "null" } } })]).code).toBeNull();
  });

  it("includes the shared helper prelude only when a step needs it", () => {
    const withFilter = compilePandasSteps([step("filter-rows", { conditions: [{ column: "a", operator: "eq", value: "1" }], logic: "AND" })]);
    expect(withFilter.code).toContain("def _dh_eq(");
    const withoutHelpers = compilePandasSteps([step("column-select", { action: "keep", columns: ["a"] })]);
    expect(withoutHelpers.code).not.toContain("def _dh_eq(");
  });

  it("uses the supplied sourceExpr for the base DataFrame", () => {
    const result = compilePandasSteps([step("column-select", { action: "keep", columns: ["a"] })], "pd.DataFrame(records)");
    expect(result.code).toContain("df = pd.DataFrame(records)");
  });
});
