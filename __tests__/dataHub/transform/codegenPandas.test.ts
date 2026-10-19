import { describe, it, expect } from "vitest";
import { compilePandasSteps, isTransformPandasFoldable } from "../../../lib/dataHub/transform/codegen/pandas";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";
import { DATA_HUB_TRANSFORMS } from "../../../lib/ml/preprocessing/surfaces";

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
    expect(isTransformPandasFoldable("join")).toBe(true);
    expect(isTransformPandasFoldable("union")).toBe(true);
    expect(isTransformPandasFoldable("an-unknown-tool")).toBe(false);
  });

  // The statistical tests, regression, forecast, what-if and solver tools have the JavaScript tool and the tests against scipy / statsmodels in __tests__/stats; their Python view is not written yet, so the Code
  // drawer stops at them and says so rather than showing code that gives other numbers (the forecast's smoothing constants come from this tool's own search).
  const NO_PYTHON_VIEW_YET = new Set(["normalize-delimited-tokens", "schema-discovery", "ip-convert", "url-parse", "explode-to-rows", "statistical-test", "regression-analysis", "forecast-series", "adjust-p-values", "bootstrap-interval", "sample-size-calculator", "goal-seek", "what-if-table", "linear-solver", "generate-date-table", "parse-values", "parse-structured", "select-features", "cluster-rows", "cluster-quality", "detect-anomalies", "association-rules", "geo-calculate", "graph-analysis", "shortest-paths", "rolling-window", "difference-series", "decompose-series", "detect-changepoints", "resample-series", "autocorrelation", "event-paths", "text-tokens", "detect-language", "score-sentiment", "topic-model", "text-similarity", "extract-keywords", "merge-duplicates", "scd-merge", "record-linkage", "dictionary-replace", "impute-model", "build-structured", "compare-tables", "sample-rows", "add-row-origin", "fit-distribution", "project-rows", "learn-rules", "geocode-places", "tag-text", "fill-series", "advanced-filter", "consolidate", "add-rows", "generate-random-data", "create-table", "event-windows", "apply-per-group", "use-recipe", "blend-data"]);

  it("covers every tool the Transform window offers, except the ones listed with the reason", () => {
    const missing = DATA_HUB_TRANSFORMS.map((entry) => entry.transformId).filter((id) => !isTransformPandasFoldable(id) && !NO_PYTHON_VIEW_YET.has(id));
    expect(missing).toEqual([]);
    for (const id of NO_PYTHON_VIEW_YET) expect(isTransformPandasFoldable(id), `${id} has a view now: take it off the list`).toBe(false);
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

describe("Custom column in the code view", () => {
  const derive = (outputName: string, formulaExpression: string): PipelineStep => ({ id: `d-${outputName}`, transformId: "derive-column", enabled: true, params: { outputName, formulaExpression } });

  it("generates the formula helpers once, then the column, so the view no longer ends at a Custom column", () => {
    const result = compilePandasSteps([derive("total", "[price] * [qty]"), derive("share", "[total] / SUM([total])")]);
    expect(result.blockedAtStepId).toBeNull();
    expect(result.foldedCount).toBe(2);
    const code = result.code!;
    expect(code.match(/def _f_arith\(/g)).toHaveLength(1);
    expect(code).toContain('_value = _f_finish(_f_arith("*", _f_col(df, "price"), _f_col(df, "qty")), df)');
    expect(code).toContain('df = df.drop(columns=["total"], errors="ignore")');
    expect(code).toContain('_f_agg("SUM", df, "total")');
    // helpers above the data, the steps below it
    expect(code.indexOf("def _f_arith")).toBeLessThan(code.indexOf("df = pd.read_csv"));
  });

  it("includes the parts of the runtime a formula calls, and only those", () => {
    const plain = compilePandasSteps([derive("a", "[x] * 2")]).code!;
    expect(plain).not.toContain("def _f_across(");
    expect(plain).not.toContain("def _f_fn_PROPER(");
    expect(plain).not.toContain("def _f_fn_YEAR(");
    const rows = compilePandasSteps([derive("r", "RANK([x]) + RUNNINGTOTAL([y])")]).code!;
    expect(rows).toContain("def _f_across(");
    expect(rows).toContain('_f_across("RANK", df, "x", True)');
    expect(rows.match(/def _f_across\(/g)).toHaveLength(1);
    expect(rows).not.toContain("def _f_fn_PROPER(");
    const text = compilePandasSteps([derive("t", "PROPER([name])")]).code!;
    expect(text).toContain("def _f_fn_PROPER(");
    expect(text).not.toContain("def _f_across(");
    // TEXT also formats dates, so it brings the date reader
    const format = compilePandasSteps([derive("f", 'TEXT([when], "yyyy-mm-dd")')]).code!;
    expect(format).toContain("def _f_fn_TEXT(");
    expect(format).toContain("def _f_to_moment(");
    // a group of rows is a function of the group's table
    const grouped = compilePandasSteps([derive("g", "AVG([x]) OVER ([region])")]).code!;
    expect(grouped).toContain('_f_over(df, ["region"], lambda df: _f_agg("AVG", df, "x"))');
  });

  it("stops at a formula the Python runtime does not have yet, keeping what came before", () => {
    const result = compilePandasSteps([derive("a", "[x] + 1"), derive("b", 'REGEXMATCH([x], "(?<=a)b")'), derive("c", "[a] + 1")]);
    expect(result.foldedCount).toBe(1);
    expect(result.blockedAtStepId).toBe("d-b");
  });
});
