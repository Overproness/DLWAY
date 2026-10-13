import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { filterRows, isColumnCondition, matchesCondition, resolveCondition } from "../../lib/ml/preprocessing/transforms/row/filterRows";
import { dayInPrefixes, dayOfCell, dayOfIso, isoOfDay, parseDatePrefix, relativeRange } from "../../lib/ml/preprocessing/transforms/row/filterDates";
import { foldStep } from "../../lib/dataHub/transform/compileSql";
import { compilePandasSteps } from "../../lib/dataHub/transform/codegen/pandas";
import { stepTitle } from "../../lib/dataHub/transform/stepNames";
import { clearColumnFilterEdits, filterConditionEdit, filteredColumns, type StepEdit } from "../../lib/dataHub/transform/columnActions";
import { buildDateTree, loadDayCounts, prefixesForTicked } from "../../lib/dataHub/transform/dateTree";
import type { CellValue, ColumnType, DataFrame, FilterCondition, PipelineStep } from "../../lib/ml/preprocessing/types";

const frame = (values: CellValue[], type: ColumnType = "float64"): DataFrame => ({ rowCount: values.length, columns: [{ name: "v", type, values }] });
const kept = (values: CellValue[], condition: Partial<FilterCondition>, type: ColumnType = "float64"): CellValue[] =>
  filterRows.fitTransform(frame(values, type), { conditions: [{ column: "v", operator: "eq", ...condition }], logic: "AND" } as never).result.df.columns[0].values;
const ms = (iso: string) => Date.parse(`${iso}Z`);

describe("does not contain", () => {
  it("is the opposite of contains for every cell, and an empty cell is one that does not contain anything", () => {
    const values = ["50%", "abc", "", null, "ABC"];
    expect(kept(values, { operator: "contains", value: "ab" }, "string")).toEqual(["abc", "ABC"]);
    expect(kept(values, { operator: "not_contains", value: "ab" }, "string")).toEqual(["50%", "", null]);
    expect(kept(values, { operator: "not_contains", value: "" }, "string")).toEqual([]);
  });
});

describe("top and bottom n", () => {
  const values = [5, 1, 9, 9, 3, null, 7, "abc", 9];
  it("keeps the n biggest numbers, and every tie with the n-th, in the original order", () => {
    expect(kept(values, { operator: "top_n", value: "1" })).toEqual([9, 9, 9]);
    expect(kept(values, { operator: "top_n", value: "2" })).toEqual([9, 9, 9]);
    expect(kept(values, { operator: "top_n", value: "4" })).toEqual([9, 9, 7, 9]);
    expect(kept(values, { operator: "bottom_n", value: "2" })).toEqual([1, 3]);
  });
  it("keeps all the numbers when there are fewer than n, and nothing for a n that is not a whole number of at least 1", () => {
    expect(kept([4, 2, null], { operator: "top_n", value: "10" })).toEqual([4, 2]);
    expect(kept(values, { operator: "top_n", value: "0" })).toEqual([]);
    expect(kept(values, { operator: "top_n", value: "" })).toEqual([]);
    expect(kept(values, { operator: "bottom_n", value: "abc" })).toEqual([]);
    expect(kept(values, { operator: "top_n", value: "2.9" })).toEqual([9, 9, 9]);
  });
  it("reads a number written as text, and leaves out infinity", () => {
    expect(kept(["3", " 8 ", "x", "Infinity", "1e1"], { operator: "top_n", value: "2" }, "string")).toEqual([" 8 ", "1e1"]);
  });
  it("counts over the rows the step receives, not the table the person sees later", () => {
    const test = resolveCondition({ column: "v", operator: "top_n", value: "1" }, [1, 2, 3]);
    expect(test(3)).toBe(true);
    expect(test(2)).toBe(false);
  });
});

describe("above and below average", () => {
  it("keeps the cells beyond the average of the column, and leaves out an empty or unreadable one", () => {
    const values = [1, 2, 3, 10, null, "abc"];
    expect(kept(values, { operator: "above_average" })).toEqual([10]);
    expect(kept(values, { operator: "below_average" })).toEqual([1, 2, 3]);
  });
  it("has no cell above or below the average of a column of equal numbers, whatever the last digit of the sum is", () => {
    const equal = Array.from({ length: 3000 }, () => 0.1);
    expect(kept(equal, { operator: "above_average" })).toEqual([]);
    expect(kept(equal, { operator: "below_average" })).toEqual([]);
  });
  it("matches nothing in a column with no numbers", () => {
    expect(kept(["a", null], { operator: "above_average" }, "string")).toEqual([]);
  });
  it("is a test about the whole column, which matchesCondition alone cannot answer", () => {
    expect(isColumnCondition({ column: "v", operator: "above_average" })).toBe(true);
    expect(isColumnCondition({ column: "v", operator: "gt" })).toBe(false);
    expect(matchesCondition(10, { column: "v", operator: "above_average" })).toBe(false);
  });
});

describe("dates", () => {
  const days = ["2023-12-31T23:59:59", "2024-01-01T00:00:00", "2024-03-05T12:00:00", "1969-12-31T23:00:00"].map(ms);

  it("reads the day a cell holds: a moment in a date column, text anywhere", () => {
    expect(isoOfDay(dayOfCell(ms("2024-03-05T23:59:59"), true)!)).toBe("2024-03-05");
    expect(isoOfDay(dayOfCell(ms("1969-12-31T23:00:00"), true)!)).toBe("1969-12-31");
    expect(dayOfCell(ms("2024-03-05T00:00:00"), false)).toBeNull(); // a number in a number column is only a number
    expect(isoOfDay(dayOfCell("March 5, 2024", false)!)).toBe("2024-03-05");
    expect(dayOfCell("2024-02-30", false)).toBeNull();
    expect(dayOfCell("", true)).toBeNull();
  });

  it("before and after count by day: after 5 March starts on the 6th, between includes the last day", () => {
    expect(kept(days, { operator: "date_before", value: "2024-01-01" }, "datetime")).toEqual([days[0], days[3]]);
    expect(kept(days, { operator: "date_after", value: "2024-03-04" }, "datetime")).toEqual([days[2]]);
    expect(kept(days, { operator: "date_after", value: "2024-03-05" }, "datetime")).toEqual([]);
    expect(kept(days, { operator: "date_between", value: "2024-01-01", valueTo: "2024-03-05" }, "datetime")).toEqual([days[1], days[2]]);
    expect(kept(days, { operator: "date_between", value: "2024-03-05", valueTo: "2024-01-01" }, "datetime")).toEqual([]);
  });

  it("a bound that is not a real date matches nothing", () => {
    expect(kept(days, { operator: "date_before", value: "2024-02-30" }, "datetime")).toEqual([]);
    expect(kept(days, { operator: "date_after", value: "" }, "datetime")).toEqual([]);
    expect(kept(days, { operator: "date_between", value: "2024-01-01" }, "datetime")).toEqual([]);
  });

  it("the ticked years, months and days keep the cells inside them, and blanks only when asked", () => {
    const values: CellValue[] = [...days, null, "", "not a date"];
    expect(kept(values, { operator: "date_in", values: ["2024"] }, "datetime")).toEqual([days[1], days[2]]);
    expect(kept(values, { operator: "date_in", values: ["2024-03", "1969-12-31"] }, "datetime")).toEqual([days[2], days[3]]);
    expect(kept(values, { operator: "date_in", values: ["2023-12-31", "nope", "2024-13"] }, "datetime")).toEqual([days[0]]);
    expect(kept(values, { operator: "date_in", values: [], includeBlank: true }, "datetime")).toEqual([null, ""]);
  });

  it("reads dates out of text columns too", () => {
    expect(kept(["2024-03-05", "March 5, 2024", "5/3/2024", "2023-01-01", null], { operator: "date_in", values: ["2024-03-05"] }, "string")).toEqual(["2024-03-05", "March 5, 2024"]);
  });

  it("parses days and branches strictly", () => {
    expect(dayOfIso("2024-02-29")).toBe(19782);
    expect(dayOfIso("2023-02-29")).toBeNull();
    expect(dayOfIso("2024-3-5")).toBeNull();
    expect(dayOfIso(undefined)).toBeNull();
    expect(isoOfDay(0)).toBe("1970-01-01");
    expect(isoOfDay(Number.NaN)).toBeNull();
    expect(parseDatePrefix("2024")).toEqual({ kind: "year", year: 2024 });
    expect(parseDatePrefix("2024-03")).toEqual({ kind: "month", year: 2024, month: 3 });
    expect(parseDatePrefix("2024-13")).toBeNull();
    expect(parseDatePrefix("2024-02-30")).toBeNull();
    expect(dayInPrefixes(19782, ["2024-02"])).toBe(true);
    expect(dayInPrefixes(19782, ["2024-03"])).toBe(false);
  });

  it("turns a named range into fixed days counted from today", () => {
    const today = { year: 2026, month: 10, date: 12 };
    expect(relativeRange("today", today)).toEqual({ from: "2026-10-12", to: "2026-10-12" });
    expect(relativeRange("yesterday", today)).toEqual({ from: "2026-10-11", to: "2026-10-11" });
    expect(relativeRange("last-7-days", today)).toEqual({ from: "2026-10-06", to: "2026-10-12" });
    expect(relativeRange("last-30-days", today)).toEqual({ from: "2026-09-13", to: "2026-10-12" });
    expect(relativeRange("this-month", today)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(relativeRange("last-month", today)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(relativeRange("this-year", today)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(relativeRange("last-year", today)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    // across a month, a leap day and a year
    expect(relativeRange("yesterday", { year: 2024, month: 3, date: 1 }).from).toBe("2024-02-29");
    expect(relativeRange("last-month", { year: 2025, month: 1, date: 15 })).toEqual({ from: "2024-12-01", to: "2024-12-31" });
    expect(relativeRange("this-month", { year: 2024, month: 2, date: 10 }).to).toBe("2024-02-29");
  });
});

describe("what the other twins write", () => {
  const step = (conditions: FilterCondition[], logic: "AND" | "OR" = "AND"): PipelineStep => ({ id: "f", transformId: "filter-rows", enabled: true, params: { conditions, logic } });

  it("the SQL folder writes contains, not LIKE, so a % typed into the value is only a %", () => {
    const sql = foldStep("SELECT * FROM t", step([{ column: "v", operator: "contains", value: "50%" }]))!.sql;
    expect(sql).toContain("contains(LOWER(");
    expect(sql).not.toContain("LIKE");
    expect(foldStep("SELECT * FROM t", step([{ column: "v", operator: "not_contains", value: "x" }]))!.sql).toContain("NOT contains(");
  });

  it("top n and average become scalar subqueries over the rows the step receives", () => {
    const top = foldStep("SELECT * FROM t", step([{ column: "v", operator: "top_n", value: "3" }]))!.sql;
    expect(top).toContain("LIMIT 3");
    expect(top).toContain("FROM (SELECT * FROM t)");
    expect(foldStep("SELECT * FROM t", step([{ column: "v", operator: "above_average" }]))!.sql).toContain("AVG(x)");
    expect(foldStep("SELECT * FROM t", step([{ column: "v", operator: "top_n", value: "0" }]))!.sql).toContain("WHERE FALSE");
    expect(foldStep("SELECT * FROM t", step([{ column: "v", operator: "top_n", value: "1e300" }]))).toBeNull();
  });

  it("date conditions need to know the column type, so the string-only folder leaves them to the typed one", () => {
    expect(foldStep("SELECT * FROM t", step([{ column: "v", operator: "date_after", value: "2024-01-01" }]))).toBeNull();
  });

  it("the pandas code view writes them, with the helpers they call", () => {
    const code = compilePandasSteps([step([{ column: "v", operator: "top_n", value: "3" }, { column: "w", operator: "not_contains", value: "x" }])]);
    expect(code.blockedAtStepId).toBeNull();
    expect(code.code).toContain("def _dh_filter_top(");
    expect(code.code).toContain("_dh_filter_top(df[\"v\"], 3, True)");
    expect(code.code).toContain(" & ");
    const dates = compilePandasSteps([step([{ column: "d", operator: "date_between", value: "2024-01-01", valueTo: "2024-03-05" }, { column: "d", operator: "date_in", values: ["2024-03", "bad"], includeBlank: true }], "OR")]);
    expect(dates.blockedAtStepId).toBeNull();
    expect(dates.code).toContain("def _dh_filter_dates(");
    expect(dates.code).toContain("def _dh_read_date(");
    expect(dates.code).toContain('"between", 19723, 19787, []');
    expect(dates.code).toContain('["2024-03"], True');
    expect(dates.code).toContain(" | ");
  });

  it("an applied step reads in words", () => {
    const title = (c: FilterCondition) => stepTitle(step([c]), "Filter Rows");
    expect(title({ column: "age", operator: "top_n", value: "10" })).toBe("Filtered rows: age is in the top 10");
    expect(title({ column: "age", operator: "above_average" })).toBe("Filtered rows: age is above average");
    expect(title({ column: "name", operator: "not_contains", value: "x" })).toBe("Filtered rows: name does not contain x");
    expect(title({ column: "d", operator: "date_between", value: "2024-01-01", valueTo: "2024-02-01" })).toBe("Filtered rows: d is between 2024-01-01 and 2024-02-01");
    expect(title({ column: "d", operator: "date_in", values: ["2024", "2025-03"] })).toBe("Filtered rows: d is in 2024, 2025-03");
  });
});

describe("filters from the column menu", () => {
  const filterStep = (id: string, conditions: FilterCondition[], logic = "AND"): PipelineStep => ({ id, transformId: "filter-rows", enabled: true, params: { conditions, logic } });
  const applied = (steps: PipelineStep[], edit: StepEdit): PipelineStep[] => (edit.kind === "add" ? [...steps, { id: "new", transformId: edit.transformId, params: edit.params, enabled: true }] : steps.map((s) => (s.id === edit.stepId ? { ...s, params: edit.params } : s)));

  it("a second pick of the same kind on a column replaces the first; a range adds up", () => {
    let steps = applied([], filterConditionEdit([], { column: "age", operator: "top_n", value: "10" }));
    steps = applied(steps, filterConditionEdit(steps, { column: "age", operator: "above_average" }));
    steps = applied(steps, filterConditionEdit(steps, { column: "age", operator: "gt", value: "5" }));
    steps = applied(steps, filterConditionEdit(steps, { column: "age", operator: "lt", value: "50" }));
    steps = applied(steps, filterConditionEdit(steps, { column: "when", operator: "date_in", values: ["2024"] }));
    steps = applied(steps, filterConditionEdit(steps, { column: "when", operator: "date_in", values: ["2025"] }));
    expect(steps).toHaveLength(1);
    // "top 10" was replaced by "above average" (one pick of that kind per column); the two range conditions then added up beside it.
    expect((steps[0].params.conditions as FilterCondition[]).map((c) => `${c.column}:${c.operator}`)).toEqual(["age:above_average", "age:gt", "age:lt", "when:date_in"]);
    expect((steps[0].params.conditions as FilterCondition[])[3].values).toEqual(["2025"]);
  });

  it("knows which columns are filtered, ignoring disabled steps", () => {
    const steps = [filterStep("a", [{ column: "x", operator: "eq", value: "1" }, { column: "y", operator: "gt", value: "2" }]), { ...filterStep("b", [{ column: "z", operator: "eq", value: "1" }]), enabled: false }];
    expect([...filteredColumns(steps)].sort()).toEqual(["x", "y"]);
  });

  it("clearing a column's filter takes its conditions out of every step, and removes a step left with none", () => {
    const steps = [filterStep("a", [{ column: "x", operator: "eq", value: "1" }, { column: "y", operator: "gt", value: "2" }]), filterStep("b", [{ column: "x", operator: "lt", value: "9" }]), { id: "s", transformId: "sort-rows", enabled: true, params: {} }];
    const edits = clearColumnFilterEdits(steps, "x");
    expect(edits).toEqual([
      { kind: "update", stepId: "a", params: { conditions: [{ column: "y", operator: "gt", value: "2" }], logic: "AND" } },
      { kind: "remove", stepId: "b" },
    ]);
    expect(clearColumnFilterEdits(steps, "nope")).toEqual([]);
  });
});

describe("the year, month and day tree", () => {
  const days = [
    { day: "2023-12-30", count: 2 },
    { day: "2023-12-31", count: 3 },
    { day: "2024-01-01", count: 1 },
    { day: "2024-01-02", count: 4 },
    { day: "2024-02-10", count: 5 },
  ];
  const tree = buildDateTree(days);

  it("groups days into months and years with how many rows are under each", () => {
    expect(tree.map((y) => [y.key, y.count, y.children.map((m) => [m.key, m.count])])).toEqual([
      ["2023", 5, [["2023-12", 5]]],
      ["2024", 10, [["2024-01", 5], ["2024-02", 5]]],
    ]);
  });

  it("names a ticked choice by the shortest list of years, months and days", () => {
    expect(prefixesForTicked(tree, new Set(days.map((d) => d.day)))).toEqual(["2023", "2024"]);
    expect(prefixesForTicked(tree, new Set(["2023-12-30", "2023-12-31", "2024-01-01", "2024-01-02"]))).toEqual(["2023", "2024-01"]);
    expect(prefixesForTicked(tree, new Set(["2023-12-31", "2024-02-10"]))).toEqual(["2023-12-31", "2024-02"]);
    expect(prefixesForTicked(tree, new Set())).toEqual([]);
  });

  it("counts the days of the preview's rows, with the empty and unreadable ones as blanks", async () => {
    const df = frame([ms("2024-03-05T10:00:00"), ms("2024-03-05T23:00:00"), ms("2024-03-06T00:00:00"), null, ""], "datetime");
    const found = await loadDayCounts({ engine: {} as never, selectSql: null, df, column: "v", columnIsDateTime: true });
    expect(found).toMatchObject({ days: [{ day: "2024-03-05", count: 2 }, { day: "2024-03-06", count: 1 }], blanks: 2, rows: 5, limitHit: false, source: "preview" });
    const text = await loadDayCounts({ engine: {} as never, selectSql: null, df: frame(["2024-03-05", "bad", "March 6, 2024"], "string"), column: "v", columnIsDateTime: false });
    expect(text.days.map((d) => d.day)).toEqual(["2024-03-05", "2024-03-06"]);
    expect(text.blanks).toBe(1);
  });
});
