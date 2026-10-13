import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { roundTo, rowsByPosition } from "../../lib/ml/preprocessing/transforms/wrangle/wrangleTools";
import { describeStep } from "../../lib/dataHub/transform/stepNames";

const run = (id: string, df: DataFrame, params: Record<string, unknown>) => getTransform(id)!.fitTransform(df, params as never).result;
const values = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;
const names = (df: DataFrame) => df.columns.map((c) => c.name);

const table = () => dfFromRecords(Array.from({ length: 10 }, (_, i) => ({ n: i + 1, g: i < 6 ? "a" : "b" })));

describe("keep or remove rows by position", () => {
  it("picks the first rows, the last rows, a range and alternating groups", () => {
    expect(rowsByPosition(6, "top", 2, 1, 0)).toEqual([true, true, false, false, false, false]);
    expect(rowsByPosition(6, "bottom", 2, 1, 0)).toEqual([false, false, false, false, true, true]);
    expect(rowsByPosition(6, "range", 3, 1, 0)).toEqual([false, true, true, true, false, false]);
    expect(rowsByPosition(8, "alternate", 2, 0, 1)).toEqual([true, true, false, true, true, false, true, true]);
    expect(rowsByPosition(8, "alternate", 1, 1, 1)).toEqual([false, true, false, true, false, true, false, true]);
    expect(rowsByPosition(3, "top", 10, 1, 0)).toEqual([true, true, true]);
    expect(rowsByPosition(3, "top", 0, 1, 0)).toEqual([false, false, false]);
  });
  it("keeps or removes them", () => {
    expect(values(run("keep-rows", table(), { action: "keep", part: "top", count: 3 }).df, "n")).toEqual([1, 2, 3]);
    expect(values(run("keep-rows", table(), { action: "remove", part: "top", count: 8 }).df, "n")).toEqual([9, 10]);
    expect(values(run("keep-rows", table(), { action: "keep", part: "bottom", count: 2 }).df, "n")).toEqual([9, 10]);
    expect(values(run("keep-rows", table(), { action: "keep", part: "range", count: 3, start: 3 }).df, "n")).toEqual([4, 5, 6]);
    expect(values(run("keep-rows", table(), { action: "remove", part: "alternate", count: 1, start: 0, skip: 1 }).df, "n")).toEqual([2, 4, 6, 8, 10]);
  });
  it("asks for a number of rows, and shows the fields that matter", () => {
    const t = getTransform("keep-rows")!;
    expect(t.validateParams?.({ part: "top", count: -2 } as never)).toMatch(/how many/);
    expect(t.paramsSchema.properties.skip.visibleWhen).toEqual({ field: "part", in: ["alternate"] });
    expect(describeStep({ transformId: "keep-rows", params: { action: "keep", part: "top", count: 5 } })).toBe("Kept the first 5 rows");
    expect(describeStep({ transformId: "keep-rows", params: { action: "remove", part: "range", count: 1, start: 7 } })).toBe("Removed 1 row from row 7");
  });
});

describe("keep duplicates only", () => {
  const df = dfFromRecords([{ id: 1, city: "A" }, { id: 2, city: "B" }, { id: 3, city: "A" }, { id: 4, city: "C" }, { id: 5, city: "A" }]);
  it("keeps every row that has a twin, judged by the chosen columns", () => {
    expect(values(run("keep-duplicates", df, { columns: ["city"], keep: "all" }).df, "id")).toEqual([1, 3, 5]);
  });
  it("keeps only the extra copies when asked: what Remove duplicates would take away", () => {
    expect(values(run("keep-duplicates", df, { columns: ["city"], keep: "extra" }).df, "id")).toEqual([3, 5]);
  });
  it("compares whole rows when no column is chosen", () => {
    const twins = dfFromRecords([{ a: 1, b: "x" }, { a: 1, b: "y" }, { a: 1, b: "x" }]);
    expect(run("keep-duplicates", twins, { columns: [] }).df.rowCount).toBe(2);
  });
});

describe("reverse rows and count rows", () => {
  it("reverses every column together", () => {
    const out = run("reverse-rows", dfFromRecords([{ a: 1, b: "x" }, { a: 2, b: "y" }, { a: 3, b: "z" }]), {}).df;
    expect(values(out, "a")).toEqual([3, 2, 1]);
    expect(values(out, "b")).toEqual(["z", "y", "x"]);
  });
  it("replaces the table with one row that holds the count", () => {
    const out = run("count-rows", table(), { outputName: "Customers" }).df;
    expect(names(out)).toEqual(["Customers"]);
    expect(values(out, "Customers")).toEqual([10]);
    expect(out.rowCount).toBe(1);
  });
});

describe("find and replace", () => {
  const df = dfFromRecords([{ t: "Foo bar", u: "foo", n: 12 }, { t: "FOO", u: "bar foo", n: 3 }, { t: null, u: "", n: 1 }]);
  it("replaces text inside values, ignoring capitals unless told to match them", () => {
    const out = run("find-replace", df, { columns: ["t"], find: "foo", replaceWith: "baz" }).df;
    expect(values(out, "t")).toEqual(["baz bar", "baz", null]);
    expect(values(out, "u")).toEqual(["foo", "bar foo", ""]);
    expect(values(run("find-replace", df, { columns: ["t"], find: "foo", replaceWith: "baz", matchCase: true }).df, "t")).toEqual(["Foo bar", "FOO", null]);
  });
  it("can be limited to whole values, searches every text column when none is chosen, and takes special characters literally", () => {
    expect(values(run("find-replace", df, { find: "foo", replaceWith: "!", wholeCell: true }).df, "u")).toEqual(["!", "bar foo", ""]);
    expect(values(run("find-replace", df, { find: "foo", replaceWith: "!" }).df, "u")).toEqual(["!", "bar !", ""]);
    const dots = dfFromRecords([{ v: "a.5" }, { v: "a105" }]);
    expect(values(run("find-replace", dots, { find: ".", replaceWith: "," }).df, "v")).toEqual(["a,5", "a105"]);
  });
  it("deletes what it finds when the replacement is empty, and asks for something to find", () => {
    expect(values(run("find-replace", df, { columns: ["u"], find: " foo", replaceWith: "" }).df, "u")).toEqual(["foo", "bar", ""]);
    expect(getTransform("find-replace")!.validateParams?.({ find: "" } as never)).toMatch(/what to find/);
  });
  it("leaves number columns alone unless they are chosen", () => {
    expect(values(run("find-replace", df, { find: "1", replaceWith: "9" }).df, "n")).toEqual([12, 3, 1]);
    expect(values(run("find-replace", df, { columns: ["n"], find: "1", replaceWith: "9" }).df, "n")).toEqual([92, 3, 9]);
  });
});

describe("round numbers", () => {
  it("rounds half away from zero, up and down toward the number line", () => {
    expect(roundTo(2.5, 0, "nearest")).toBe(3);
    expect(roundTo(-2.5, 0, "nearest")).toBe(-3);
    expect(roundTo(1.005, 2, "nearest")).toBe(1.01);
    expect(roundTo(2.1, 0, "up")).toBe(3);
    expect(roundTo(-2.1, 0, "up")).toBe(-2);
    expect(roundTo(2.9, 0, "down")).toBe(2);
    expect(roundTo(-2.1, 0, "down")).toBe(-3);
    expect(roundTo(3.14159, 3, "nearest")).toBe(3.142);
  });
  it("rounds the chosen columns, or every number column, and keeps empty cells empty", () => {
    const df = dfFromRecords([{ a: 1.234, b: 5.678, s: "x" }, { a: null, b: 2.5, s: "y" }]);
    expect(values(run("round-numbers", df, { columns: ["a"], decimals: 1 }).df, "a")).toEqual([1.2, null]);
    expect(values(run("round-numbers", df, { columns: ["a"], decimals: 1 }).df, "b")).toEqual([5.678, 2.5]);
    const all = run("round-numbers", df, { decimals: 0 }).df;
    expect(values(all, "b")).toEqual([6, 3]);
    expect(all.columns.find((c) => c.name === "b")!.type).toBe("int64");
    expect(values(all, "s")).toEqual(["x", "y"]);
  });
});

describe("arithmetic on a column", () => {
  const df = dfFromRecords([{ x: 10, y: 4 }, { x: -3, y: 0 }, { x: null, y: 8 }, { x: "abc", y: 1 }]);
  it("does each operation, giving empty cells for empty, text and division by 0", () => {
    const op = (operation: string, value?: number) => values(run("column-math", df, { columns: ["x"], operation, value }).df, "x");
    expect(op("add", 5)).toEqual([15, 2, null, null]);
    expect(op("multiply", 2)).toEqual([20, -6, null, null]);
    expect(op("divide", 4)).toEqual([2.5, -0.75, null, null]);
    expect(op("divide", 0)).toEqual([null, null, null, null]);
    expect(op("abs")).toEqual([10, 3, null, null]);
    expect(op("negate")).toEqual([-10, 3, null, null]);
    expect(op("sqrt")).toEqual([Math.sqrt(10), null, null, null]);
    expect(op("modulo", 4)).toEqual([2, 1, null, null]);
    expect(op("percent-of", 40)).toEqual([25, -7.5, null, null]);
    expect(op("power", 2)).toEqual([100, 9, null, null]);
    expect(op("subtract", 1)).toEqual([9, -4, null, null]);
  });
  it("can put the result in a new column, keeping the original, and reports what could not be calculated", () => {
    const out = run("column-math", df, { columns: ["x", "y"], operation: "multiply", value: 10, outputMode: "new" });
    expect(names(out.df)).toEqual(["x", "y", "x (× 10)", "y (× 10)"]);
    // The column holds text as well, so its cells are read as text.
    expect(values(out.df, "x")).toEqual(["10", "-3", null, "abc"]);
    expect(values(out.df, "y (× 10)")).toEqual([40, 0, 80, 10]);
    expect(out.diagnostics.join(" ")).toMatch(/1 value could not be calculated/);
  });
  it("asks for a column", () => {
    expect(getTransform("column-math")!.validateParams?.({ columns: [] } as never)).toMatch(/Pick a column/);
  });
});

describe("transpose and headers as first row", () => {
  it("turns rows into columns, with the old column names listed first", () => {
    const out = run("transpose", dfFromRecords([{ a: 1, b: "x" }, { a: 2, b: "y" }]), {}).df;
    expect(names(out)).toEqual(["Field", "Column1", "Column2"]);
    expect(values(out, "Field")).toEqual(["a", "b"]);
    expect(values(out, "Column1")).toEqual([1, "x"]);
    expect(out.rowCount).toBe(2);
  });
  it("can use the first column as the new headers", () => {
    const out = run("transpose", dfFromRecords([{ k: "height", v: 180 }, { k: "weight", v: 75 }]), { firstColumnAsHeaders: true }).df;
    expect(names(out)).toEqual(["Field", "height", "weight"]);
    expect(values(out, "height")).toEqual([180]);
    expect(values(out, "Field")).toEqual(["v"]);
  });
  it("numbers headers that repeat so no column is lost", () => {
    const out = run("transpose", dfFromRecords([{ k: "x", v: 1 }, { k: "x", v: 2 }]), { firstColumnAsHeaders: true }).df;
    expect(names(out)).toEqual(["Field", "x", "x 2"]);
  });
  it("moves the column names into the first row, and First row as header undoes it", () => {
    const df = dfFromRecords([{ id: 1, name: "Ada" }, { id: 2, name: "Bo" }]);
    const demoted = run("demote-header", df, {}).df;
    expect(names(demoted)).toEqual(["Column1", "Column2"]);
    expect(values(demoted, "Column1")).toEqual(["id", "1", "2"]);
    const promoted = run("promote-header", demoted, { rowIndex: 0 } as never).df;
    expect(names(promoted)).toEqual(["id", "name"]);
    expect(promoted.rowCount).toBe(2);
  });
});

describe("conditional column", () => {
  const df = dfFromRecords([{ age: 15 }, { age: 30 }, { age: 70 }, { age: null }]);
  it("gives one value where the condition holds and another where it does not", () => {
    const out = run("conditional-column", df, { outputName: "adult", column: ["age"], operator: "gte", value: "18", thenValue: "yes", elseValue: "no" }).df;
    expect(values(out, "adult")).toEqual(["no", "yes", "yes", "no"]);
  });
  it("types the result: numbers stay numbers", () => {
    const out = run("conditional-column", df, { outputName: "w", column: ["age"], operator: "gt", value: "50", thenValue: "2", elseValue: "1" }).df;
    expect(values(out, "w")).toEqual([1, 1, 2, 1]);
    expect(out.columns.find((c) => c.name === "w")!.type).toBe("int64");
  });
  it("leaves the other rows empty when there is no otherwise, and a second step with the same name adds a condition", () => {
    const first = run("conditional-column", df, { outputName: "band", column: ["age"], operator: "lt", value: "18", thenValue: "child" }).df;
    expect(values(first, "band")).toEqual(["child", null, null, null]);
    const second = run("conditional-column", first, { outputName: "band", column: ["age"], operator: "gte", value: "65", thenValue: "senior" }).df;
    expect(values(second, "band")).toEqual(["child", null, "senior", null]);
    const third = run("conditional-column", second, { outputName: "band", column: ["age"], operator: "is_null", thenValue: "unknown" }).df;
    expect(values(third, "band")).toEqual(["child", null, "senior", "unknown"]);
    expect(names(third)).toEqual(["age", "band"]);
  });
  it("tests text, and says what is missing", () => {
    const text = dfFromRecords([{ c: "Red apple" }, { c: "green pear" }]);
    expect(values(run("conditional-column", text, { outputName: "hit", column: ["c"], operator: "contains", value: "APPLE", thenValue: "1", elseValue: "0" }).df, "hit")).toEqual([1, 0]);
    expect(getTransform("conditional-column")!.validateParams?.({ outputName: "", column: ["c"] } as never)).toMatch(/Name the new column/);
  });
});

describe("index, duplicate, time between, rank, running total, percent of total", () => {
  it("numbers the rows from where you say, by any step, first or last", () => {
    const df = dfFromRecords([{ a: "x" }, { a: "y" }, { a: "z" }]);
    const out = run("index-column", df, { outputName: "n", start: 0, step: 5 }).df;
    expect(names(out)).toEqual(["n", "a"]);
    expect(values(out, "n")).toEqual([0, 5, 10]);
    expect(names(run("index-column", df, { position: "end" }).df)).toEqual(["a", "Index"]);
    expect(values(run("index-column", df, {}).df, "Index")).toEqual([1, 2, 3]);
  });

  it("copies a column right after the original, with a name that is not taken", () => {
    const df = dfFromRecords([{ a: 1, "a - Copy": 9, b: 2 }]);
    const out = run("duplicate-column", df, { column: ["a"] }).df;
    expect(names(out)).toEqual(["a", "a - Copy 2", "a - Copy", "b"]);
    expect(names(run("duplicate-column", dfFromRecords([{ a: 1 }]), { column: ["a"], outputName: "again" }).df)).toEqual(["a", "again"]);
  });

  it("counts the time between two dates, or from a date to today", () => {
    const df = dfFromRecords([{ s: "2021-01-15", e: "2021-03-14" }, { s: "2021-01-15", e: "2021-03-15" }, { s: "", e: "2021-03-15" }]);
    expect(values(run("date-difference", df, { startColumn: ["s"], endColumn: ["e"], unit: "month", outputName: "m" }).df, "m")).toEqual([1, 2, null]);
    expect(values(run("date-difference", df, { startColumn: ["s"], endColumn: ["e"], unit: "day", outputName: "d" }).df, "d")).toEqual([58, 59, null]);
    const today = run("date-difference", dfFromRecords([{ born: "1990-01-01" }]), { startColumn: ["born"], unit: "year", outputName: "age" }).df;
    expect(Number(values(today, "age")[0])).toBeGreaterThanOrEqual(35);
  });

  it("ranks, with ties handled as chosen, in either direction and within groups", () => {
    const df = dfFromRecords([{ g: "a", v: 10 }, { g: "a", v: 30 }, { g: "a", v: 30 }, { g: "a", v: 20 }, { g: "b", v: 5 }, { g: "b", v: null }]);
    const rank = (params: Record<string, unknown>) => values(run("rank-column", df, { column: ["v"], outputName: "r", ...params }).df, "r");
    expect(rank({})).toEqual([4, 1, 1, 3, 5, null]);
    expect(rank({ ties: "dense" })).toEqual([3, 1, 1, 2, 4, null]);
    expect(rank({ ties: "sequence" })).toEqual([4, 1, 2, 3, 5, null]);
    expect(rank({ direction: "asc", groupBy: ["g"] })).toEqual([1, 3, 3, 2, 1, null]);
  });

  it("adds up row by row, within groups, leaving empty cells empty", () => {
    const df = dfFromRecords([{ g: "a", v: 1 }, { g: "b", v: 10 }, { g: "a", v: null }, { g: "a", v: 2 }, { g: "b", v: 5 }]);
    expect(values(run("running-total", df, { column: ["v"], outputName: "t" }).df, "t")).toEqual([1, 11, null, 13, 18]);
    expect(values(run("running-total", df, { column: ["v"], groupBy: ["g"], outputName: "t" }).df, "t")).toEqual([1, 10, null, 3, 15]);
  });

  it("works out each share of the total, as a percentage or a fraction, within groups", () => {
    const df = dfFromRecords([{ g: "a", v: 1 }, { g: "a", v: 3 }, { g: "b", v: 5 }, { g: "b", v: null }]);
    const whole = values(run("percent-of-total", df, { column: ["v"], outputName: "p" }).df, "p");
    expect(whole[0]).toBeCloseTo(100 / 9, 10);
    expect(whole[2]).toBeCloseTo(500 / 9, 10);
    expect(whole[3]).toBeNull();
    expect(values(run("percent-of-total", df, { column: ["v"], groupBy: ["g"], asPercent: false, outputName: "p" }).df, "p")).toEqual([0.25, 0.75, 1, null]);
    const zero = dfFromRecords([{ v: 0 }, { v: 0 }]);
    expect(values(run("percent-of-total", zero, { column: ["v"], outputName: "p" }).df, "p")).toEqual([null, null]);
  });
});

describe("the new tools in the Transform window", () => {
  it("all appear on the ribbon, with a sentence for their step", () => {
    const ids = ["keep-rows", "keep-duplicates", "reverse-rows", "count-rows", "find-replace", "round-numbers", "column-math", "transpose", "demote-header", "conditional-column", "index-column", "duplicate-column", "date-difference", "rank-column", "running-total", "percent-of-total"];
    for (const id of ids) expect(getTransform(id), id).toBeDefined();
    expect(describeStep({ transformId: "find-replace", params: { find: "a", replaceWith: "b" } })).toBe("Replaced “a” with “b”");
    expect(describeStep({ transformId: "running-total", params: { column: ["sales"] } })).toBe("Running total of sales");
    expect(describeStep({ transformId: "rank-column", params: { column: [] } })).toBeNull();
  });
});
