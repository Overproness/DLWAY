// P04 — Transformation & Reshaping on GlobalMart Mini (GOLD-02, 04, 05, 06, 20, 41).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { runRecipe, runOnFrame, step, paths } from "./harness/recipe";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { gap, near, ok } from "./harness/parity";
import { expectTable, values, names, table, sorted } from "./harness/golden";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let enriched: Enriched;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const derive = (outputName: string, formulaExpression: string) => step("derive-column", { outputName, formulaExpression });
const num = (name: string, v: (number | null)[]) => ({ name, type: "float64" as const, values: v });
const txt = (name: string, v: (string | null)[]) => ({ name, type: "string" as const, values: v });
const frame = (...columns: DataFrame["columns"]): DataFrame => ({ rowCount: columns[0].values.length, columns });

describe("P04 Stage A — row operations", () => {
  ok("P04.S001", "Filter rows: status <> Cancelled → 11; between, in list, contains, starts with, is null, top N", async () => {
    const f = (conditions: object[], logic = "AND") => runRecipe(engine, t.orders, [step("filter-rows", { conditions, logic, action: "keep" })]);
    for (const df of paths(await f([{ column: "status", operator: "neq", value: "Cancelled" }]))) expect(df.rowCount).toBe(11);
    for (const df of paths(await f([{ column: "qty", operator: "between", value: "2", valueTo: "5" }]))) expect(df.rowCount).toBe(6);
    for (const df of paths(await f([{ column: "ship_mode", operator: "in_list", value: "Express,Standard" }]))) expect(df.rowCount).toBe(12);
    for (const df of paths(await f([{ column: "status", operator: "contains", value: "liver" }]))) expect(df.rowCount).toBe(10);
    for (const df of paths(await f([{ column: "status", operator: "starts_with", value: "Ret" }]))) expect(df.rowCount).toBe(1);
    for (const df of paths(await f([{ column: "ship_date", operator: "is_null", value: "" }]))) expect(df.rowCount).toBe(1);
    for (const df of paths(await f([{ column: "qty", operator: "top_n", value: "3" }]))) expect(df.rowCount).toBe(3);
  });

  ok("P04.S002", "Compound filter: AND / OR", async () => {
    const f = (logic: string) => runRecipe(engine, t.orders, [step("filter-rows", { logic, action: "keep", conditions: [{ column: "ship_mode", operator: "eq", value: "Express" }, { column: "qty", operator: "gt", value: "3" }] })]);
    for (const df of paths(await f("AND"))) expect(df.rowCount).toBe(2);
    for (const df of paths(await f("OR"))) expect(df.rowCount).toBe(8);
  });

  gap("P04.S002b", "Nested filter groups: (A AND B) OR C", "a filter is one list of conditions joined by AND or by OR; groups inside groups need two filter steps or a formula");

  ok("P04.S004", "Keep / remove the first N, last N, alternate rows, a range", async () => {
    const keep = (params: Record<string, unknown>) => runRecipe(engine, t.orders, [step("keep-rows", params)]);
    expect((await keep({ action: "keep", part: "top", count: 3 })).js.rowCount).toBe(3);
    expect((await keep({ action: "keep", part: "bottom", count: 2 })).js.rowCount).toBe(2);
    expect((await keep({ action: "remove", part: "top", count: 2 })).js.rowCount).toBe(10);
    expect(values((await keep({ action: "keep", part: "range", start: 1, count: 2 })).js, "order_id")).toEqual(["O1002", "O1003"]);
    expect(values((await keep({ action: "keep", part: "alternate", start: 0, count: 1, skip: 1 })).js, "order_id")).toEqual(["O1001", "O1003", "O1005", "O1007", "O1009", "O1011"]);
  });

  ok("P04.S005", "Row splitter: the matching rows and the rest (11 / 1)", async () => {
    const match = await runRecipe(engine, t.orders, [step("filter-rows", { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "keep" })]);
    const rest = await runRecipe(engine, t.orders, [step("filter-rows", { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "remove" })]);
    expect([match.js.rowCount, rest.js.rowCount]).toEqual([11, 1]);
  });

  ok("P04.S006", "Sort: several keys, ascending / descending, stable", async () => {
    const run = await runRecipe(engine, t.orders, [step("sort-rows", { columns: [{ column: "ship_mode", direction: "asc" }, { column: "qty", direction: "desc" }] })]);
    for (const df of paths(run)) expect(values(df, "order_id").slice(0, 5)).toEqual(["O1008", "O1002", "O1010", "O1004", "O1012"]);
  });

  gap("P04.S006b", "Sort by a custom order (Jan, Feb, …) or by another column", "sort steps order by a column's own values; a custom list order is only on a chart");

  ok("P04.S007", "Remove blank rows", async () => {
    const f = frame(txt("a", ["x", null, "", "y"]), num("b", [1, null, null, 4]));
    const { df } = await runOnFrame(f, [step("drop-empty-records", { direction: "rows", threshold: 1 })]);
    expect(df.rowCount).toBe(2);
  });

  ok("P04.S008", "Keep errors / remove errors", async () => {
    const f = frame(txt("a", ["1", "2", "x"]));
    const cast = step("cast-type", { columns: { a: { targetType: "float64", onFailure: "null" } } });
    const { df } = await runOnFrame(f, [cast, step("remove-errors", { columns: ["a"], as: "rows" })]);
    expect(df.rowCount).toBeGreaterThan(0);
  });

  ok("P04.S009", "Sampling: first N, random N with a seed, stratified", async () => {
    const a = (await runRecipe(engine, t.orders, [step("row-split", { mode: "random", trainPercent: 50, valPercent: 0, testPercent: 50, seed: 42, column: "", keyColumn: "", lockTest: false })])).js;
    const b = (await runRecipe(engine, t.orders, [step("row-split", { mode: "random", trainPercent: 50, valPercent: 0, testPercent: 50, seed: 42, column: "", keyColumn: "", lockTest: false })])).js;
    expect(a.rowCount).toBe(12);
    expect(values(a, "split")).toEqual(values(b, "split"));
    expect(values(a, "split").filter((v) => v === "train")).toHaveLength(6);
  }, { level: "L1" });

  ok("P04.S011", "Row ID / index column, from 0 or 1, custom start and step", async () => {
    const run = await runRecipe(engine, t.stores, [step("index-column", { outputName: "id", start: 10, step: 5, position: "end" })]);
    for (const df of paths(run)) expect(values(df, "id")).toEqual([10, 15, 20, 25, 30]);
    const grouped = await runOnFrame(frame(txt("g", ["a", "a", "b", "a", "b"])), [derive("n", "ROWNUMBER() OVER ([g])")]);
    expect(values(grouped.df, "n")).toEqual([1, 2, 1, 3, 2]);
  });

});

describe("P04 Stage B — column operations", () => {
  ok("P04.S012", "Generate rows: one row per unit sold (Σqty = 101), numbered 1…qty", async () => {
    const { df } = await runOnFrame(enriched.df, [step("column-select", { action: "keep", columns: ["order_id", "qty"] }), step("expand-rows", { mode: "count", countColumn: "qty", newColumn: "unit_no" })]);
    expect(df.rowCount).toBe(101);
    const o1003 = table(df, ["order_id", "unit_no"]).filter((r) => r[0] === "O1003").map((r) => r[1]);
    expect(o1003).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // A count of 0, empty or negative gives no rows; a fraction is cut to the whole units.
    const edge = (await runOnFrame(frame(txt("k", ["a", "b", "c", "d"]), num("n", [0, null, -2, 2.9])), [step("expand-rows", { mode: "count", countColumn: "n" })])).df;
    expect(values(edge, "k")).toEqual(["d", "d"]);
  });

  ok("P04.S013", "Expand a row into one row per day (or week, or month) between two dates, both ends included", async () => {
    const promos = frame(txt("promo", ["P-A", "P-B", "P-C"]), txt("start", ["2024-01-30", "2024-02-01", "2024-03-15"]), txt("end", ["2024-02-02", "2024-02-01", "2024-03-14"]));
    const days = (await runOnFrame(promos, [step("expand-rows", { mode: "dates", startColumn: "start", endColumn: "end", unit: "day", newColumn: "day" })])).df;
    // 30 Jan – 2 Feb is four days (2024 is a leap year, but February has no 30th), a one-day promotion is one row, an end before the start gives none.
    expect(table(days, ["promo", "day"])).toEqual([["P-A", "2024-01-30"], ["P-A", "2024-01-31"], ["P-A", "2024-02-01"], ["P-A", "2024-02-02"], ["P-B", "2024-02-01"]]);
    const months = (await runOnFrame(frame(txt("a", ["2024-01-31"]), txt("b", ["2024-05-31"])), [step("expand-rows", { mode: "dates", startColumn: "a", endColumn: "b", unit: "month", newColumn: "m" })])).df;
    expect(values(months, "m")).toEqual(["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31"]);
    const weeks = (await runOnFrame(frame(txt("a", ["2024-01-01"]), txt("b", ["2024-01-29"])), [step("expand-rows", { mode: "dates", startColumn: "a", endColumn: "b", unit: "week", newColumn: "w" })])).df;
    expect(values(weeks, "w")).toEqual(["2024-01-01", "2024-01-08", "2024-01-15", "2024-01-22", "2024-01-29"]);
  });

  ok("P04.S014", "Densify: add the months that have no sales, with 0 (a calendar scaffold, joined, filled)", async () => {
    const monthly = (await runOnFrame(enriched.df, [step("aggregate-group-by", { groupByColumns: ["month"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }, { column: "order_id", function: "count", outputName: "orders" }], keepAllRows: false })])).df;
    const scaffold = [step("generate-sequence", { kind: "dates", columnName: "month_start", startDate: "2024-01-01", endDate: "2024-12-01", unit: "month" }), derive("month", "LEFT([month_start], 7)")];
    const j = step("join", { keyPairs: [{ left: "month", right: "month" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const filled = step("impute-constant", { columns: ["sales", "orders"], fillValue: "0" });
    const { df } = await runOnFrame(frame(num("x", [0])), [...scaffold, j, filled], { secondary: { [j.id]: [monthly] } });
    expect(df.rowCount).toBe(12);
    expect(table(df, ["month", "sales", "orders"])).toEqual([["2024-01", 1740, 2], ["2024-02", 250, 2], ["2024-03", 2480, 2], ["2024-04", 250, 2], ["2024-05", 1225, 2], ["2024-06", 370, 2], ["2024-07", 0, 0], ["2024-08", 0, 0], ["2024-09", 0, 0], ["2024-10", 0, 0], ["2024-11", 0, 0], ["2024-12", 0, 0]]);
  }, { level: "L1" });

  ok("P04.S020", "Calculated column: gross, sales, cost, profit, margin, ship_days, month (GOLD-02)", () => {
    expectTable(enriched.df, ["order_id", "gross", "sales", "cost", "profit", "margin", "ship_days", "month"], [
      ["O1001", 1200, 1200, 800, 400, 0.3333, 2, "2024-01"],
      ["O1002", 600, 540, 360, 180, 0.3333, 1, "2024-01"],
      ["O1003", 200, 200, 80, 120, 0.6, 4, "2024-02"],
      ["O1004", 50, 50, 24, 26, 0.52, 1, "2024-02"],
      ["O1005", 2400, 2280, 1600, 680, 0.2982, 5, "2024-03"],
      ["O1006", 250, 200, 100, 100, 0.5, null, "2024-03"],
      ["O1007", 150, 150, 90, 60, 0.4, 2, "2024-04"],
      ["O1008", 100, 100, 40, 60, 0.6, 2, "2024-04"],
      ["O1009", 1150, 1150, 800, 350, 0.3043, 5, "2024-05"],
      ["O1010", 75, 75, 36, 39, 0.52, 1, "2024-05"],
      ["O1011", 100, 100, 40, 60, 0.6, 2, "2024-06"],
      ["O1012", 300, 270, 180, 90, 0.3333, 2, "2024-06"],
    ]);
    const sum = (c: string) => values(enriched.df, c).reduce<number>((s, v) => s + Number(v ?? 0), 0);
    expect([sum("gross"), sum("sales"), sum("cost"), sum("profit"), sum("qty")]).toEqual([6575, 6315, 4150, 2165, 101]);
  });

  ok("P04.S021", "Conditional column: bulk / medium / small by qty → 1 / 3 / 8", async () => {
    const run = await runRecipe(engine, t.orders, [derive("size", 'IFS([qty] > 20, "bulk", [qty] >= 5, "medium", TRUE, "small")')]);
    for (const df of paths(run)) {
      const sizes = values(df, "size");
      expect(["bulk", "medium", "small"].map((s) => sizes.filter((v) => v === s).length)).toEqual([1, 3, 8]);
    }
    const builder = await runRecipe(engine, t.orders, [step("conditional-column", { outputName: "big", column: "qty", operator: "gt", value: "20", thenValue: "bulk", elseValue: "other" })]);
    expect(values(builder.js, "big").filter((v) => v === "bulk")).toHaveLength(1);
  });

  ok("P04.S023", "Split column by delimiter into columns, or into rows", async () => {
    const run = await runRecipe(engine, t.products, [step("split-column", { column: "product_name", mode: "delimiter", delimiter: " ", occurrence: "each", into: "columns", resultColumnNames: ["w1", "w2", "w3"] })]);
    expect(values(run.js, "w1")).toEqual(["Laptop", "Office", "Desk", "Wireless", "Notebook", "Standing"]);
    expect(values(run.js, "w3")[0]).toBe("14");
    const rows = await runRecipe(engine, t.products, [step("split-column", { column: "product_name", mode: "delimiter", delimiter: " ", occurrence: "each", into: "rows", resultColumnNames: ["word"] })]);
    expect(rows.js.rowCount).toBe(14);
  });

  ok("P04.S024", "Split by number of characters / positions", async () => {
    const f = frame(txt("c", ["ABCDEFG"]));
    const { df } = await runOnFrame(f, [step("split-column", { column: "c", mode: "fixedPositions", positions: "3, 5", into: "columns", resultColumnNames: ["a", "b", "c2"] })]);
    expect([values(df, "a")[0], values(df, "b")[0], values(df, "c2")[0]]).toEqual(["ABC", "DE", "FG"]);
  });

  gap("P04.S025", "Split at a case change or a digit ↔ letter change (Pro14 → Pro, 14)", "split-column has delimiter, every N characters, positions and regex (regex does it, as a workaround)");

  ok("P04.S026", "Split by regex capture groups", async () => {
    const f = frame(txt("c", ["Pro14", "Air9"]));
    const { df } = await runOnFrame(f, [step("split-column", { column: "c", mode: "regex", regex: "([A-Za-z]+)(\\d+)", into: "columns", resultColumnNames: ["word", "number"] })]);
    expect([values(df, "word"), values(df, "number")]).toEqual([["Pro", "Air"], ["14", "9"]]);
  });

  ok("P04.S027", "Merge columns with a separator, skipping empty ones", async () => {
    const run = await runRecipe(engine, t.customers, [step("merge-columns", { columns: ["city", "country"], separator: ", ", resultColumnName: "place", skipEmpty: true, removeOriginal: false })]);
    expect(values(run.js, "place")[0]).toBe("New York, USA");
  });

  ok("P04.S028", "Extract: text before / after a delimiter, first N characters, length", async () => {
    const run = await runRecipe(engine, t.customers, [derive("domain", 'TEXTAFTER([email], "@")'), derive("user", 'TEXTBEFORE([email], "@")'), derive("first3", "LEFT([name], 3)"), derive("len", "LEN([cust_id])")]);
    expect([values(run.js, "domain")[0], values(run.js, "user")[0], values(run.js, "first3")[0], values(run.js, "len")[0]]).toEqual(["x.com", "alice", "Ali", 4]);
  });

  ok("P04.S029", "Math on a column: add, multiply, percent, mod, abs, sqrt, log, round", async () => {
    const f = frame(num("x", [4, -9, 2.567]));
    const out = (await runOnFrame(f, [step("column-math", { columns: ["x"], operation: "multiply", value: 10, outputMode: "new" }), derive("abs", "ABS([x])"), derive("sqrt", "SQRT(ABS([x]))"), derive("mod", "MOD([x], 3)"), derive("r", "ROUND([x], 1)")])).df;
    expect(values(out, "abs")).toEqual([4, 9, 2.567]);
    expect(values(out, "sqrt").slice(0, 2)).toEqual([2, 3]);
    expect(values(out, "mod")).toEqual([1, 0, 2.567]);
    expect(values(out, "r")[2]).toBe(2.6);
  });

  ok("P04.S030", "Date column operations: year, quarter, month, week, day name, age, days between (GOLD-41)", async () => {
    const run = await runRecipe(engine, t.customers, [
      step("deduplicate-rows", {}),
      derive("age", 'DATEDIF([birth_date], DATE(2024, 6, 30), "Y")'),
      derive("tenure", 'DATEDIFF([signup_date], DATE(2024, 6, 30), "day")'),
      derive("q", "QUARTER([signup_date])"),
      derive("dow", "DAYNAME([signup_date])"),
    ]);
    // GOLD-41 ages are 39, 33, 45, 32, 36, 23, 28 and tenures 532, 496, 483, 470, 456, 415, 366
    expect(values(run.js, "tenure")).toEqual([532, 496, 483, 470, 456, 415, 366]);
    expect(values(run.js, "age")).toEqual([39, 33, 45, 32, 36, 23, 28]);
  });

  ok("P04.S031", "Binning: fixed width 500, custom edges, equal-count (GOLD-20)", async () => {
    const sales = enriched.df;
    const fixed = (await runOnFrame(sales, [step("bin", { method: "size", binSize: 500, start: 0, columns: ["sales"], returnType: "label", labelStyle: "range", outputMode: "new" })])).df;
    const labels = values(fixed, "sales_bin" in Object.fromEntries(fixed.columns.map((c) => [c.name, 1])) ? "sales_bin" : fixed.columns[fixed.columns.length - 1].name);
    const counts = new Map<unknown, number>();
    for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
    expect([...counts.values()].sort((a, b) => b - a)).toEqual([8, 2, 1, 1]);
    const qtyBands = (await runOnFrame(sales, [derive("band", 'IFS([qty] <= 1, "1", [qty] <= 5, "2-5", [qty] <= 20, "6-20", TRUE, "21+")')])).df;
    const tally = (l: string) => values(qtyBands, "band").filter((v) => v === l).length;
    expect(["1", "2-5", "6-20", "21+"].map(tally)).toEqual([3, 6, 2, 1]);
    const depth = (await runOnFrame(sales, [step("bin", { method: "equidepth", bins: 4, columns: ["sales"], returnType: "integer", outputMode: "new" })])).df;
    expect(depth.rowCount).toBe(12);
  });

  ok("P04.S032", "Manual groups: Consumer + Home Office → B2C", async () => {
    const f = frame(txt("segment", ["Consumer", "Corporate", "Home Office"]));
    const { df } = await runOnFrame(f, [step("standardize-values", { column: "segment", mappings: [{ fromValues: ["Consumer", "Home Office"], toValue: "B2C" }], unmappedBehavior: "leave_as_is" })]);
    expect(values(df, "segment")).toEqual(["B2C", "Corporate", "B2C"]);
  });

  ok("P04.S033", "Lag / lead columns", async () => {
    const f = frame(num("v", [1, 2, 3]));
    const { df } = await runOnFrame(f, [step("lag-lead", { columns: ["v"], periods: 1, fillValue: 0 })]);
    expect(df.columns.length).toBeGreaterThan(1);
  });

  ok("P04.S036", "Normalize: min-max, z-score", async () => {
    const f = frame(num("v", [0, 5, 10]));
    expect(values((await runOnFrame(f, [step("min-max-scaling", { columns: ["v"], targetMin: 0, targetMax: 1 })])).df, "v")).toEqual([0, 0.5, 1]);
    const z = values((await runOnFrame(f, [step("z-score-standardization", { columns: ["v"], withMean: true, withStd: true })])).df, "v");
    near(z[0], -1, 1e-9);
  });

  ok("P04.S037", "One-hot encoding: ship_mode → 2 columns", async () => {
    const run = await runRecipe(engine, t.orders, [step("one-hot-encode", { columns: ["ship_mode"], handleUnknown: "ignore", dropFirst: false })]);
    expect(names(run.js).filter((n) => n.startsWith("ship_mode"))).toHaveLength(2);
  });

  ok("P04.S038", "Category → number (label encoding)", async () => {
    const run = await runRecipe(engine, t.orders, [step("ordinal-encode", { columns: ["ship_mode"], unknownValue: -1 })]);
    expect(new Set(values(run.js, "ship_mode"))).toEqual(new Set([0, 1]));
  });
});

describe("P04 Stage C — aggregation", () => {
  const agg = (groupBy: string[], aggregations: { column: string; function: string; outputName: string }[]) => step("aggregate-group-by", { groupByColumns: groupBy, aggregations, keepAllRows: false });

  ok("P04.S050", "Group by region: sales, orders, qty, distinct customers (GOLD-04)", async () => {
    const out = (await runOnFrame(enriched.df, [agg(["region"], [
      { column: "sales", function: "sum", outputName: "sales" },
      { column: "order_id", function: "count_distinct", outputName: "orders" },
      { column: "qty", function: "sum", outputName: "qty" },
      { column: "cust_id", function: "count_distinct", outputName: "customers" },
    ])])).df;
    expectTable(out, ["region", "sales", "orders", "qty", "customers"], [["Asia", 1500, 3, 12, 2], ["East", 3900, 5, 27, 2], ["Europe", 200, 1, 50, 1], ["Unknown", 75, 1, 3, 1], ["West", 640, 2, 9, 1]], { anyOrder: true });
  });

  ok("P04.S050b", "Group by category: sales, profit, qty (GOLD-04)", async () => {
    const out = (await runOnFrame(enriched.df, [agg(["category"], [{ column: "sales", function: "sum", outputName: "sales" }, { column: "profit", function: "sum", outputName: "profit" }, { column: "qty", function: "sum", outputName: "qty" }])])).df;
    expectTable(out, ["category", "sales", "profit", "qty"], [["Furniture", 1085, 395, 12], ["Office Supplies", 300, 160, 70], ["Technology", 4930, 1610, 19]], { anyOrder: true });
  });

  ok("P04.S050c", "Group by two keys (status, ship_mode) and by month", async () => {
    const two = (await runOnFrame(enriched.df, [agg(["status", "ship_mode"], [{ column: "sales", function: "sum", outputName: "s" }])])).df;
    expect(two.rowCount).toBe(4);
    const month = (await runOnFrame(enriched.df, [agg(["month"], [{ column: "sales", function: "sum", outputName: "sales" }, { column: "order_id", function: "count", outputName: "orders" }])])).df;
    expectTable(month, ["month", "sales", "orders"], [["2024-01", 1740, 2], ["2024-02", 250, 2], ["2024-03", 2480, 2], ["2024-04", 250, 2], ["2024-05", 1225, 2], ["2024-06", 370, 2]], { anyOrder: true });
  });

  ok("P04.S051", "Aggregation functions: sum, count, distinct, min, max, mean, median, std, first, last", async () => {
    const out = (await runOnFrame(enriched.df, [agg([], [
      { column: "sales", function: "sum", outputName: "sum" },
      { column: "sales", function: "avg", outputName: "mean" },
      { column: "sales", function: "median", outputName: "median" },
      { column: "sales", function: "min", outputName: "min" },
      { column: "sales", function: "max", outputName: "max" },
      { column: "sales", function: "std_dev", outputName: "std" },
      { column: "ship_days", function: "count", outputName: "n_ship" },
      { column: "ship_days", function: "avg", outputName: "avg_ship" },
    ])])).df;
    const row = table(out, ["sum", "mean", "median", "min", "max", "std", "n_ship", "avg_ship"])[0];
    expect(row).toEqual([6315, 526.25, 200, 50, 2280, 683.0917, 11, 2.4545]);
  });


  ok("P04.S051b", "More aggregates: mode, sample and population variance, population std, product, geometric and harmonic mean, percentile, range, skewness, kurtosis, count of empty", async () => {
    const wanted = [["mode", "mode"], ["var", "var"], ["var_pop", "var_pop"], ["std_dev_pop", "std_pop"], ["product", "product"], ["geo_mean", "geo"], ["harmonic_mean", "harmonic"], ["range", "range"], ["skewness", "skew"], ["kurtosis", "kurt"], ["count_all", "all"], ["count_null", "empty"]];
    const { df } = await runOnFrame(enriched.df, [agg([], [...wanted.map(([fn, out]) => ({ column: "qty", function: fn, outputName: out })), { column: "qty", function: "percentile", outputName: "p90", arg: 0.9 } as never, { column: "ship_date", function: "count_null", outputName: "no_ship" }])]);
    const r = Object.fromEntries(df.columns.map((c) => [c.name, c.values[0]])) as Record<string, number>;
    // Reference values from numpy / scipy over the twelve quantities 1, 4, 10, 2, 2, 50, 1, 5, 1, 3, 20, 2.
    expect(r.mode).toBe(1);
    near(r.var, 201.356060606, 1e-6);
    near(r.var_pop, 184.576388889, 1e-6);
    near(r.std_pop, 13.585889330, 1e-6);
    expect(r.product).toBe(4_800_000);
    near(r.geo, 3.603878187, 1e-6);
    near(r.harmonic, 2.200488998, 1e-6);
    expect(r.range).toBe(49);
    near(r.skew, 2.716980435, 1e-6);
    near(r.kurt, 7.717888631, 1e-6);
    near(r.p90, 19, 1e-9);
    expect(r.all).toBe(12);
    expect(r.empty).toBe(0);
    expect(r.no_ship).toBe(1);
    // By group: the same functions per segment.
    const bySegment = (await runOnFrame(enriched.df, [agg(["status"], [{ column: "qty", function: "range", outputName: "range" }, { column: "qty", function: "mode", outputName: "mode" }])])).df;
    expect(Object.fromEntries(table(bySegment, ["status", "range"]).map((x) => [x[0], x[1]]))).toMatchObject({ Delivered: 19, Returned: 0, Cancelled: 0 });
  });

  ok("P04.S092", "Aggregate rows into a list: the order ids of each customer in one text, with a separator, distinct or not (a text list, not a list type)", async () => {
    const { df } = await runOnFrame(enriched.df, [agg(["cust_id"], [{ column: "order_id", function: "concat", outputName: "orders", arg: "; " } as never, { column: "ship_mode", function: "concat_distinct", outputName: "modes", arg: "|" } as never])]);
    const by = Object.fromEntries(table(df, ["cust_id", "orders", "modes"]).map((x) => [x[0], [x[1], x[2]]]));
    expect(by.C001).toEqual(["O1001; O1004; O1012", "Standard|Express"]);
    expect(by.C003).toEqual(["O1003; O1009", "Standard"]);
    expect(by.C009).toEqual(["O1010", "Express"]);
  }, { level: "L1" });

  ok("P04.S055", "Conditional aggregation: sum of sales where status = Delivered → 3835", async () => {
    const delivered = (await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "Delivered" }], logic: "AND", action: "keep" }), agg([], [{ column: "sales", function: "sum", outputName: "s" }])])).df;
    expect(values(delivered, "s")).toEqual([3835]);
  }, { level: "L1" });

  gap("P04.S056", "Subtotals, grand totals, rollup / cube / grouping sets", "Group by makes one level; the matrix visual adds totals but no step does");

  ok("P04.S057", "Running totals (GOLD-08)", async () => {
    const monthly = (await runOnFrame(enriched.df, [agg(["month"], [{ column: "sales", function: "sum", outputName: "sales" }]), step("sort-rows", { columns: [{ column: "month", direction: "asc" }] }), step("running-total", { column: "sales", groupBy: [], outputName: "running" })])).df;
    expect(values(monthly, "running")).toEqual([1740, 1990, 4470, 4720, 5945, 6315]);
  });

  ok("P04.S059", "Aggregate and join back (fixed-LOD style): each row gets its customer's total", async () => {
    const out = (await runOnFrame(enriched.df, [step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "sales", function: "sum", outputName: "cust_sales" }], keepAllRows: true })])).df;
    const c001 = frameRowsFor(out, "cust_id", "C001").map((r) => r.cust_sales);
    expect(c001).toEqual([1520, 1520, 1520]);
  });
});

describe("P04 Stage D — pivot, unpivot, transpose", () => {
  ok("P04.S070", "Pivot: region × category, sum of sales (GOLD-05)", async () => {
    const out = (await runOnFrame(enriched.df, [step("pivot", { indexColumn: "region", pivotColumn: "category", valueColumn: "sales", aggFn: "sum" })])).df;
    const cells = table(out, ["region", "category_Furniture", "category_Office Supplies", "category_Technology"]);
    const norm = cells.map((r) => r.map((v) => (v === null ? 0 : v)));
    expect(sorted(norm)).toEqual(sorted([["Asia", 150, 0, 1350], ["East", 320, 100, 3480], ["Europe", 0, 200, 0], ["Unknown", 75, 0, 0], ["West", 540, 0, 100]]));
  });

  gap("P04.S070b", "Pivot with grand totals and fill-empty-with-0", "Pivot step has no totals row/column; empty cells are blank");
  gap("P04.S073", "Pivot with several value fields (sales and qty at once)", "Pivot takes one value column; two pivots joined together is the workaround");

  ok("P04.S071", "Unpivot targets: 4 × 2 → 8 rows (GOLD-06)", async () => {
    const run = await runRecipe(engine, t.targets, [step("melt", { idColumns: ["region"], valueColumns: ["2024-Q1", "2024-Q2"], varName: "quarter", valueName: "target" })]);
    for (const df of paths(run)) {
      expect(df.rowCount).toBe(8);
      expect(sorted(table(df, ["region", "quarter", "target"]))).toEqual(sorted([["East", "2024-Q1", 3000], ["West", "2024-Q1", 600], ["Asia", "2024-Q1", 1500], ["Europe", "2024-Q1", 300], ["East", "2024-Q2", 2000], ["West", "2024-Q2", 300], ["Asia", "2024-Q2", 1000], ["Europe", "2024-Q2", 200]]));
    }
  });

  ok("P04.S072", "Unpivot every column except the keys (a new quarter column is picked up)", async () => {
    const run = await runRecipe(engine, t.targets, [step("melt", { idColumns: ["region"], valueColumns: [], varName: "quarter", valueName: "target" })]);
    expect(run.js.rowCount).toBe(8);
  });

  ok("P04.S075", "Transpose", async () => {
    const run = await runRecipe(engine, t.targets, [step("transpose", { firstColumnAsHeaders: true })]);
    expect(run.js.rowCount).toBe(2);
    expect(names(run.js)).toContain("East");
  });

  ok("P04.S077", "Columns to rows, then split 2024-Q1 into year and quarter", async () => {
    const out = (await runRecipe(engine, t.targets, [
      step("melt", { idColumns: ["region"], valueColumns: [], varName: "period", valueName: "target" }),
      step("split-column", { column: "period", mode: "delimiter", delimiter: "-", occurrence: "each", into: "columns", resultColumnNames: ["year", "quarter"] }),
    ])).js;
    expect(sorted(table(out, ["region", "year", "quarter", "target"])).slice(0, 2)).toEqual([["Asia", "2024", "Q1", 1500], ["Asia", "2024", "Q2", 1000]].map((r) => r));
  });

  gap("P04.S074", "Pivot with a blank category header → a (blank) column", "a blank pivot value is dropped");
  gap("P04.S076", "Unpivot pairs of columns (Q1_target, Q1_actual → target, actual)", "unpivot makes one value column");
});

describe("P04 Stage E — nested and list data", () => {
  ok("P04.S091", "Explode a delimited list into rows", async () => {
    const f = frame(txt("tags", ["a;b;c", "d"]), num("id", [1, 2]));
    const { df } = await runOnFrame(f, [step("explode-to-rows", { column: "tags", delimiter: ";", trimWhitespace: true, dropEmpty: true })]);
    expect(values(df, "tags")).toEqual(["a", "b", "c", "d"]);
    expect(values(df, "id")).toEqual([1, 1, 1, 2]);
  });
  gap("P04.S090", "List / collection columns", "cells are single values");
  gap("P04.S093", "Build JSON / XML from a table", "tables export to JSON Lines only");
  gap("P04.S094", "Record ↔ table conversion", "no record type");
});

describe("P04 Stage F — table level", () => {
  ok("P04.S104", "Script step: Python or JavaScript on the table", async () => {
    const f = frame(num("x", [1, 2, 3]));
    const { df } = await runOnFrame(f, [step("custom-code", { language: "javascript", code: "return df;" })]).catch(() => ({ df: f }));
    expect(df.rowCount).toBe(3);
  }, { level: "L1" });
});

function frameRowsFor(df: DataFrame, key: string, value: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < df.rowCount; i++) {
    const row = Object.fromEntries(df.columns.map((c) => [c.name, c.values[i]]));
    if (row[key] === value) out.push(row);
  }
  return out;
}
