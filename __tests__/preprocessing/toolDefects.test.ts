import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { parsePositions } from "../../lib/ml/preprocessing/transforms/structural/splitColumn";
import { compileSteps } from "../../lib/dataHub/transform/compileSql";
import { stepTitle } from "../../lib/dataHub/transform/stepNames";

const run = (id: string, df: DataFrame, params: Record<string, unknown>) => getTransform(id)!.fitTransform(df, params as never).result;
const column = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;

describe("Filter rows: an empty cell is neither greater nor smaller than anything", () => {
  const df = dfFromRecords([{ x: 5 }, { x: null }, { x: "" }, { x: -3 }, { x: 0 }, { x: "abc" }]);
  const keep = (operator: string, value: string, valueTo?: string) => column(run("filter-rows", df, { conditions: [{ column: "x", operator, value, ...(valueTo ? { valueTo } : {}) }], logic: "AND" }).df, "x");

  it("drops empty cells from greater than, less than and between, as the saved (SQL) result does", () => {
    // The column holds text as well as numbers, so its cells are read as text and compared as numbers.
    expect(keep("gt", "-5")).toEqual(["5", "-3", "0"]);
    expect(keep("lt", "10")).toEqual(["5", "-3", "0"]);
    expect(keep("gte", "0")).toEqual(["5", "0"]);
    expect(keep("lte", "0")).toEqual(["-3", "0"]);
    expect(keep("between", "-4", "1")).toEqual(["-3", "0"]);
  });
  it("drops every row when the value to compare with is empty, as SQL does", () => {
    expect(keep("gt", "")).toEqual([]);
  });
  it("still keeps empty cells for is-empty and for the not-in-list tests", () => {
    expect(keep("is_null", "")).toEqual([null, ""]);
  });
  it("is the same SQL: an empty cell is a NULL, which fails the comparison", () => {
    const sql = compileSteps([{ id: "s", transformId: "filter-rows", enabled: true, params: { conditions: [{ column: "x", operator: "gt", value: "-5" }], logic: "AND" } }], "t").sql!;
    expect(sql).toContain("TRY_CAST(CAST(\"x\" AS VARCHAR) AS DOUBLE) > TRY_CAST('-5' AS DOUBLE)");
  });
});

describe("Split column by positions", () => {
  it("reads the cut points from text or a list", () => {
    expect(parsePositions("3, 7")).toEqual([3, 7]);
    expect(parsePositions("7 3 3")).toEqual([3, 7]);
    expect(parsePositions([4, 2, 0, -1])).toEqual([2, 4]);
    expect(parsePositions("")).toEqual([]);
    expect(parsePositions(undefined)).toEqual([]);
    expect(parsePositions("a, 2.5")).toEqual([]);
  });
  it("cuts the text where it is told to, and a new name can be any text", () => {
    const df = dfFromRecords([{ code: "ABC1234XYZ" }, { code: "AB" }, { code: null }]);
    const out = run("split-column", df, { column: "code", mode: "fixedPositions", positions: "3, 7", resultColumnNames: ["prefix", "number", "suffix"] });
    expect(column(out.df, "prefix")).toEqual(["ABC", "AB", null]);
    expect(column(out.df, "number")).toEqual(["1234", "", null]);
    expect(column(out.df, "suffix")).toEqual(["XYZ", "", null]);
  });
  it("cuts at the first or the last delimiter only: two pieces, or one when it is not there", () => {
    const df = dfFromRecords([{ path: "a/b/c" }, { path: "plain" }, { path: "/lead" }, { path: null }, { path: "a//b" }]);
    const first = run("split-column", df, { column: "path", mode: "delimiter", delimiter: "/", occurrence: "first", resultColumnNames: ["head", "rest"] });
    expect(column(first.df, "head")).toEqual(["a", "plain", "", null, "a"]);
    expect(column(first.df, "rest")).toEqual(["b/c", null, "lead", null, "/b"]);
    const last = run("split-column", df, { column: "path", mode: "delimiter", delimiter: "/", occurrence: "last", resultColumnNames: ["head", "rest"] });
    expect(column(last.df, "head")).toEqual(["a/b", "plain", "", null, "a/"]);
    expect(column(last.df, "rest")).toEqual(["c", null, "lead", null, "b"]);
    // Every delimiter is still the default.
    const each = run("split-column", df, { column: "path", mode: "delimiter", delimiter: "/", resultColumnNames: ["a", "b", "c"] });
    expect(column(each.df, "c")).toEqual(["c", null, null, null, "b"]);
  });
  it("cuts every so many characters, the last piece shorter", () => {
    const df = dfFromRecords([{ id: "ABCDEFGH" }, { id: "AB" }, { id: "" }, { id: null }]);
    const out = run("split-column", df, { column: "id", mode: "everyN", size: 3, resultColumnNames: ["p1", "p2", "p3"] });
    expect(column(out.df, "p1")).toEqual(["ABC", "AB", "", null]);
    expect(column(out.df, "p2")).toEqual(["DEF", null, null, null]);
    expect(column(out.df, "p3")).toEqual(["GH", null, null, null]);
    const t = getTransform("split-column")!;
    expect(t.validateParams?.({ column: "id", mode: "everyN", size: 0, resultColumnNames: ["a"] } as never)).toMatch(/how many characters/);
    expect(t.validateParams?.({ column: "id", mode: "everyN", size: 2, resultColumnNames: ["a"] } as never)).toBeNull();
  });
  it("puts the pieces into rows: the other cells repeat, and a cell with nothing to split stays as one row", () => {
    const df = dfFromRecords([{ id: 1, tags: "x;y;z" }, { id: 2, tags: "solo" }, { id: 3, tags: null }, { id: 4, tags: "" }]);
    const out = run("split-column", df, { column: "tags", mode: "delimiter", delimiter: ";", into: "rows", resultColumnNames: ["tag"] });
    expect(out.df.rowCount).toBe(6);
    expect(column(out.df, "id")).toEqual([1, 1, 1, 2, 3, 4]);
    expect(column(out.df, "tag")).toEqual(["x", "y", "z", "solo", null, ""]);
    expect(column(out.df, "tags")).toEqual(["x;y;z", "x;y;z", "x;y;z", "solo", null, ""]);
    // Several names are not needed: the first one is the column of pieces.
    const named = run("split-column", df, { column: "tags", mode: "delimiter", delimiter: ";", into: "rows", resultColumnNames: ["tag", "ignored"] });
    expect(named.df.columns.map((c) => c.name)).toEqual(["id", "tags", "tag"]);
  });
  it("shows the options that belong to the mode", () => {
    const props = getTransform("split-column")!.paramsSchema.properties;
    expect(props.occurrence.visibleWhen).toEqual({ field: "mode", in: ["delimiter"] });
    expect(props.size.visibleWhen).toEqual({ field: "mode", in: ["everyN"] });
    expect(props.into.default).toBe("columns");
  });
  it("says what is missing before it runs", () => {
    const t = getTransform("split-column")!;
    expect(t.validateParams?.({ column: "c", mode: "fixedPositions", resultColumnNames: ["a"], positions: "" } as never)).toMatch(/where to cut/);
    expect(t.validateParams?.({ column: "c", mode: "regex", resultColumnNames: ["a"], regex: "" } as never)).toMatch(/pattern/);
    expect(t.validateParams?.({ column: "c", mode: "delimiter", resultColumnNames: ["a"] } as never)).toBeNull();
  });
  it("shows only the field that matches the mode", () => {
    const props = getTransform("split-column")!.paramsSchema.properties;
    expect(props.delimiter.visibleWhen).toEqual({ field: "mode", in: ["delimiter"] });
    expect(props.positions.visibleWhen).toEqual({ field: "mode", in: ["fixedPositions"] });
    expect(props.regex.visibleWhen).toEqual({ field: "mode", in: ["regex"] });
  });
});

describe("Group by, keeping every row", () => {
  const df = dfFromRecords([
    { seg: "a", spend: 10 },
    { seg: "b", spend: 4 },
    { seg: "a", spend: 30 },
    { seg: null, spend: 1 },
    { seg: "b", spend: null },
  ]);
  const params = { groupByColumns: ["seg"], aggregations: [{ column: "spend", function: "sum", outputName: "Segment total" }, { column: "spend", function: "avg", outputName: "Segment average" }], keepAllRows: true };

  it("leaves every row where it is and gives each its group's results beside it", () => {
    const out = run("aggregate-group-by", df, params);
    expect(out.df.rowCount).toBe(5);
    expect(out.df.columns.map((c) => c.name)).toEqual(["seg", "spend", "Segment total", "Segment average"]);
    expect(column(out.df, "spend")).toEqual([10, 4, 30, 1, null]);
    expect(column(out.df, "Segment total")).toEqual([40, 4, 40, 1, 4]);
    expect(column(out.df, "Segment average")).toEqual([20, 4, 20, 1, 4]);
  });

  it("a group with nothing to add up has a sum of 0 and no average, and an empty group key is a group of its own", () => {
    const only = dfFromRecords([{ g: "x", v: null }, { g: "x", v: null }, { g: null, v: 5 }]);
    const out = run("aggregate-group-by", only, { groupByColumns: ["g"], aggregations: [{ column: "v", function: "sum", outputName: "s" }, { column: "v", function: "avg", outputName: "a" }], keepAllRows: true });
    expect(column(out.df, "s")).toEqual([0, 0, 5]);
    expect(column(out.df, "a")).toEqual([null, null, 5]);
  });

  it("a result named like a column replaces it, and goes last", () => {
    const out = run("aggregate-group-by", df, { groupByColumns: ["seg"], aggregations: [{ column: "spend", function: "max", outputName: "spend" }], keepAllRows: true });
    expect(out.df.columns.map((c) => c.name)).toEqual(["seg", "spend"]);
    expect(column(out.df, "spend")).toEqual([30, 4, 30, 1, 4]);
  });

  it("is off by default: one row per group, as before", () => {
    const out = run("aggregate-group-by", df, { groupByColumns: ["seg"], aggregations: [{ column: "spend", function: "sum", outputName: "t" }] });
    expect(out.df.rowCount).toBe(3);
  });

  it("is a switch on the form, said in words, and named in the step list", () => {
    const field = getTransform("aggregate-group-by")!.paramsSchema.properties.keepAllRows;
    expect(field.label).toBe("Keep every row and add the results as new columns");
    expect(field.default).toBe(false);
    expect(stepTitle({ transformId: "aggregate-group-by", params })).toBe("Added group results by seg");
    expect(stepTitle({ transformId: "aggregate-group-by", params: { ...params, keepAllRows: false } })).toBe("Grouped by seg");
  });
});

describe("Pivot", () => {
  const long = dfFromRecords([
    { id: 1, metric: "height", value: "180 cm" },
    { id: 1, metric: "colour", value: "red" },
    { id: 2, metric: "height", value: "175 cm" },
    { id: 3, metric: "colour", value: "blue" },
  ]);

  it("pivots text, keeping each value as it is", () => {
    const out = run("pivot", long, { indexColumn: "id", pivotColumn: "metric", valueColumn: "value", aggFn: "first" });
    expect(column(out.df, "metric_colour")).toEqual(["red", null, "blue"]);
    expect(column(out.df, "metric_height")).toEqual(["180 cm", "175 cm", null]);
  });

  it("keeps a number column's row labels as numbers", () => {
    const out = run("pivot", long, { indexColumn: "id", pivotColumn: "metric", valueColumn: "value", aggFn: "first" });
    expect(column(out.df, "id")).toEqual([1, 2, 3]);
    expect(out.df.columns.find((c) => c.name === "id")!.type).toBe(long.columns.find((c) => c.name === "id")!.type);
  });

  it("sums, averages, counts and finds extremes; a text value is left out of a sum and reported", () => {
    const df = dfFromRecords([
      { k: "a", p: "x", v: 1 },
      { k: "a", p: "x", v: 3 },
      { k: "a", p: "y", v: "n/a" },
      { k: "b", p: "x", v: null },
      { k: "b", p: "y", v: 5 },
    ]);
    const base = { indexColumn: "k", pivotColumn: "p", valueColumn: "v" };
    expect(column(run("pivot", df, { ...base, aggFn: "sum" }).df, "p_x")).toEqual([4, null]);
    expect(column(run("pivot", df, { ...base, aggFn: "mean" }).df, "p_x")).toEqual([2, null]);
    expect(column(run("pivot", df, { ...base, aggFn: "count" }).df, "p_x")).toEqual([2, 0]);
    expect(column(run("pivot", df, { ...base, aggFn: "min" }).df, "p_x")).toEqual([1, null]);
    expect(column(run("pivot", df, { ...base, aggFn: "max" }).df, "p_x")).toEqual([3, null]);
    const summed = run("pivot", df, { ...base, aggFn: "sum" });
    expect(column(summed.df, "p_y")).toEqual([null, 5]);
    expect(summed.diagnostics?.join(" ")).toMatch(/1 value is not a number/);
  });

  it("does not turn an empty cell into 0", () => {
    const df = dfFromRecords([{ k: "a", p: "x", v: null }]);
    expect(column(run("pivot", df, { indexColumn: "k", pivotColumn: "p", valueColumn: "v", aggFn: "sum" }).df, "p_x")).toEqual([null]);
  });
});

describe("Remove duplicates", () => {
  it("names the fuzzy setting in plain words and shows the distance only when it is on", () => {
    const props = getTransform("deduplicate-rows")!.paramsSchema.properties;
    expect(props.fuzzy.label).toMatch(/near-identical/);
    expect(props.fuzzyThreshold.visibleWhen).toEqual({ field: "fuzzy", in: [true] });
  });
});

describe("Remove empty rows and columns", () => {
  const df = dfFromRecords([
    { a: "x", b: null, c: "" },
    { a: null, b: null, c: "" },
    { a: "y", b: null, c: "z" },
  ]);

  it("takes only what is completely empty when no fraction is given (it used to take everything)", () => {
    const rows = run("drop-empty-records", df, { direction: "rows" }).df;
    expect(rows.rowCount).toBe(2);
    const columns = run("drop-empty-records", df, { direction: "columns" }).df;
    expect(columns.columns.map((c) => c.name)).toEqual(["a", "c"]);
    const both = run("drop-empty-records", df, { direction: "both" }).df;
    expect(both.columns.map((c) => c.name)).toEqual(["a", "c"]);
    expect(both.rowCount).toBe(2);
  });

  it("means the same with the fraction written out", () => {
    expect(run("drop-empty-records", df, { direction: "both", threshold: 1 }).df.rowCount).toBe(2);
  });
});
