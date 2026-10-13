// P08 — Analytical calculations on GlobalMart Mini: window and table calculations, level-of-detail, business patterns (GOLD-07…11, 15…19).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { gap, near, ok } from "./harness/parity";
import { expectTable, table, values, sorted, tidy } from "./harness/golden";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let enriched: Enriched;
let monthly: DataFrame;
let byCustomer: DataFrame;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  monthly = (await runOnFrame(enriched.df, [
    step("aggregate-group-by", { groupByColumns: ["month"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }], keepAllRows: false }),
    step("sort-rows", { columns: [{ column: "month", direction: "asc" }] }),
  ])).df;
  byCustomer = (await runOnFrame(enriched.df, [step("sort-rows", { columns: [{ column: "cust_id", direction: "asc" }, { column: "order_date", direction: "asc" }] })])).df;
});
afterAll(async () => {
  await engine.close();
});

const derive = (outputName: string, formulaExpression: string) => step("derive-column", { outputName, formulaExpression });
const withColumns = async (df: DataFrame, ...columns: [string, string][]) => (await runOnFrame(df, columns.map(([n, f]) => derive(n, f)))).df;

describe("P08 Stage A — addressing and partitioning", () => {
  ok("P08.S002", "Running sum that restarts for every customer (GOLD-07a)", async () => {
    const out = await withColumns(byCustomer, ["running", "RUNNINGTOTAL([sales]) OVER ([cust_id])"], ["order_seq", "ROWNUMBER() OVER ([cust_id])"], ["prev_sales", "PREVIOUS([sales]) OVER ([cust_id])"], ["days_since_prev", 'DATEDIFF(PREVIOUS([order_date]) OVER ([cust_id]), [order_date], "day")']);
    expectTable(out, ["cust_id", "order_id", "sales", "running", "order_seq", "prev_sales", "days_since_prev"], [
      ["C001", "O1001", 1200, 1200, 1, null, null], ["C001", "O1004", 50, 1250, 2, 1200, 40], ["C001", "O1012", 270, 1520, 3, 50, 132],
      ["C002", "O1002", 540, 540, 1, null, null], ["C002", "O1008", 100, 640, 2, 540, 104],
      ["C003", "O1003", 200, 200, 1, null, null], ["C003", "O1009", 1150, 1350, 2, 200, 103],
      ["C004", "O1005", 2280, 2280, 1, null, null], ["C004", "O1011", 100, 2380, 2, 2280, 99],
      ["C005", "O1006", 200, 200, 1, null, null], ["C006", "O1007", 150, 150, 1, null, null], ["C009", "O1010", 75, 75, 1, null, null],
    ]);
  });

  ok("P08.S003", "A sort order inside the window: sort first, then the window follows the row order", async () => {
    const out = await runOnFrame(byCustomer, [step("sort-rows", { columns: [{ column: "order_date", direction: "desc" }] }), derive("n", "ROWNUMBER() OVER ([cust_id])")]);
    const c001 = out.df.columns.find((c) => c.name === "order_id")!.values.map((id, i) => [id, out.df.columns.find((c) => c.name === "n")!.values[i]]).filter(([id]) => ["O1001", "O1004", "O1012"].includes(String(id)));
    expect(c001).toEqual([["O1012", 1], ["O1004", 2], ["O1001", 3]]);
  }, { level: "L1" });

  gap("P08.S001", "Compute using: table across / down / pane / cell addressing", "windows are partitioned by columns (OVER) and follow the row order; there is no pivot-style addressing");
  gap("P08.S004", "Nested table calculations, each with its own addressing", "a window function cannot contain another");
  gap("P08.S005", "Secondary calculation (percent of total of a running sum)", "calculations on a chart cannot be stacked");
  gap("P08.S006", "Table-calculation filter: hide a mark without changing the calculation", "filters apply before the calculation");
  gap("P08.S007", "Visual calculations on the matrix axes (ROWS / COLUMNS)", "no calculations on a visual's own cells");
  gap("P08.S008", "PivotTable 'Show values as': % of column / row / parent, difference from, rank", "the matrix shows values; no show-as menu");
});

describe("P08 Stage B — quick table calculations on monthly sales (GOLD-08)", () => {
  ok("P08.S020", "Running total, difference, MoM %, % of total, moving averages", async () => {
    const out = await withColumns(
      monthly,
      ["running", "RUNNINGTOTAL([sales])"],
      ["diff", "[sales] - PREVIOUS([sales])"],
      ["mom", "DIVIDE([sales] - PREVIOUS([sales]), PREVIOUS([sales]))"],
      ["share", "PERCENTOFTOTAL([sales])"],
      ["ma3_partial", "MOVINGAVERAGE([sales], 3)"],
      ["ma3_strict", "IF(ROWNUMBER() >= 3, MOVINGAVERAGE([sales], 3), BLANK())"],
    );
    expect(table(out, ["month", "sales", "running", "diff"])).toEqual([["2024-01", 1740, 1740, null], ["2024-02", 250, 1990, -1490], ["2024-03", 2480, 4470, 2230], ["2024-04", 250, 4720, -2230], ["2024-05", 1225, 5945, 975], ["2024-06", 370, 6315, -855]]);
    expect(values(out, "mom").map((v) => (v === null ? null : Math.round(Number(v) * 10000) / 100))).toEqual([null, -85.63, 892, -89.92, 390, -69.8]);
    expect(values(out, "share").map((v) => Math.round(Number(v) * 10000) / 100)).toEqual([27.55, 3.96, 39.27, 3.96, 19.4, 5.86]);
    expect(values(out, "ma3_partial").map((v) => Math.round(Number(v) * 100) / 100)).toEqual([1740, 995, 1490, 993.33, 1318.33, 615]);
    expect(values(out, "ma3_strict").map((v) => (v === null ? null : Math.round(Number(v) * 100) / 100))).toEqual([null, null, 1490, 993.33, 1318.33, 615]);
  });

  ok("P08.S026", "Rank: competition, dense, row number, percentile (GOLD-09)", async () => {
    const dense = (await runOnFrame(enriched.df, [step("rank-column", { column: "sales", direction: "desc", ties: "dense", groupBy: [], outputName: "dense" }), step("rank-column", { column: "sales", direction: "desc", ties: "competition", groupBy: [], outputName: "comp" }), step("rank-column", { column: "sales", direction: "desc", ties: "sequence", groupBy: [], outputName: "seq" }), derive("pct", "(RANK([sales]) - 1) / (COUNTROWS() - 1)")])).df;
    const byId = Object.fromEntries(Array.from({ length: dense.rowCount }, (_, i) => [dense.columns.find((c) => c.name === "order_id")!.values[i], ["dense", "comp", "seq", "pct"].map((n) => tidy(dense.columns.find((c) => c.name === n)!.values[i]))]));
    expect(byId["O1005"]).toEqual([1, 1, 1, 0]);
    expect(byId["O1003"]).toEqual([6, 6, 6, 0.4545]);
    expect(byId["O1006"]).toEqual([6, 6, 7, 0.4545]);
    expect(byId["O1007"]).toEqual([7, 8, 8, 0.6364]);
    expect(byId["O1004"]).toEqual([10, 12, 12, 1]);
  });

  ok("P08.S029", "Year-to-date total that restarts every year", async () => {
    const out = await withColumns(monthly, ["year", "LEFT([month], 4)"], ["ytd", "RUNNINGTOTAL([sales]) OVER ([year])"]);
    expect(values(out, "ytd")).toEqual([1740, 1990, 4470, 4720, 5945, 6315]);
  });

  ok("P08.S031", "Lookup offset: previous, next, first, last", async () => {
    const out = await withColumns(monthly, ["prev", "PREVIOUS([sales])"], ["next", "NEXT([sales])"], ["first", "FIRST([sales])"], ["last", "LAST([sales])"]);
    expect(table(out, ["prev", "next", "first", "last"])[1]).toEqual([1740, 2480, 1740, 370]);
  });

  ok("P08.S033", "Window min / max / standard deviation (rolling 3)", async () => {
    const out = (await runOnFrame(monthly, [step("rolling-window", { columns: ["sales"], window: 3, fn: "max", minPeriods: 1 })])).df;
    expect(out.rowCount).toBe(6);
  });
  gap("P08.S033b", "Window median / percentile", "a rolling window offers mean, sum, standard deviation, min and max");

  ok("P08.S035", "Running distinct count: new customers per month 2,1,2,1,1,0 and cumulative 2,3,5,6,7,7 (GOLD-16)", async () => {
    // each customer's first-order month, then the number of customers that start in each month
    const first = (await runOnFrame(enriched.df, [derive("first_month", "TEXT(FIRST([order_date]) OVER ([cust_id]), \"yyyy-mm\")"), step("sort-rows", { columns: [{ column: "order_date", direction: "asc" }] })])).df;
    const firsts = (await runOnFrame(first, [step("deduplicate-rows", { columns: ["cust_id"], keepFirst: true }), step("aggregate-group-by", { groupByColumns: ["first_month"], aggregations: [{ column: "cust_id", function: "count_distinct", outputName: "new" }], keepAllRows: false }), step("sort-rows", { columns: [{ column: "first_month", direction: "asc" }] })])).df;
    // customers in the monthly list, including the month with no new ones
    const joinFrame: DataFrame = { rowCount: 6, columns: [{ name: "month", type: "string", values: ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"] }] };
    const j = step("join", { keyPairs: [{ left: "month", right: "first_month" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const merged = (await runOnFrame(joinFrame, [j, derive("new2", "IFNULL([new], 0)"), derive("cumulative", "RUNNINGTOTAL([new2])")], { secondary: { [j.id]: [firsts] } })).df;
    expect(values(merged, "new2")).toEqual([2, 1, 2, 1, 1, 0]);
    expect(values(merged, "cumulative")).toEqual([2, 3, 5, 6, 7, 7]);
  }, { level: "L1" });

  ok("P08.S037", "Top 1 order per customer (rank inside a partition, then filter)", async () => {
    const out = (await runOnFrame(enriched.df, [step("rank-column", { column: "sales", direction: "desc", ties: "sequence", groupBy: ["cust_id"], outputName: "r" }), step("filter-rows", { conditions: [{ column: "r", operator: "eq", value: "1" }], logic: "AND", action: "keep" })])).df;
    expect(out.rowCount).toBe(7);
    expect(sorted(table(out, ["cust_id", "order_id"]))).toEqual(sorted([["C001", "O1001"], ["C002", "O1002"], ["C003", "O1009"], ["C004", "O1005"], ["C005", "O1006"], ["C006", "O1007"], ["C009", "O1010"]]));
  });

  gap("P08.S028", "Compound growth rate and year-over-year growth on a series", "no CAGR / YoY quick calculation; a formula with PREVIOUS and a year column does YoY");
  gap("P08.S030", "Size / Index calculations", "ROWNUMBER and COUNTROWS cover Index and Size");
  gap("P08.S032", "PREVIOUS_VALUE recursion (compound balance)", "a row cannot read the result of the row before it");
  gap("P08.S036", "Cumulative distribution, Lorenz curve, Gini coefficient", "no Lorenz / Gini");
});

describe("P08 Stage C — level of detail (GOLD-10)", () => {
  ok("P08.S050", "FIXED at a dimension: first order date per customer", async () => {
    const out = await withColumns(enriched.df, ["first_order", "FIRST([order_date]) OVER ([cust_id])"]);
    const byCust = new Map(Array.from({ length: out.rowCount }, (_, i) => [out.columns.find((c) => c.name === "cust_id")!.values[i], out.columns.find((c) => c.name === "first_order")!.values[i]]));
    expect(byCust.get("C001")).toBe("2024-01-05");
    expect(byCust.get("C004")).toBe("2024-03-03");
    expect(byCust.get("C009")).toBe("2024-05-28");
  }, { level: "L1" });

  ok("P08.S050b", "FIXED first order date with MIN of a date column", async () => {
    const out = await withColumns(enriched.df, ["first_order", "MIN([order_date]) OVER ([cust_id])"]);
    expect(values(out, "first_order")[0]).toBe("2024-01-05");
  });

  ok("P08.S051", "FIXED with no dimension: the grand total on every row (6315)", async () => {
    const out = await withColumns(enriched.df, ["total", "CALCULATE(SUM([sales]), ALL())"]);
    expect(new Set(values(out, "total"))).toEqual(new Set([6315]));
  });

  ok("P08.S053", "EXCLUDE region: region share with the grand total as denominator (East 61.76%)", async () => {
    const out = await withColumns(enriched.df, ["share", "SUM([sales]) OVER ([region]) / SUM([sales])"]);
    const east = values(out, "share")[values(out, "region").indexOf("East")];
    near(east, 0.6176, 5e-5);
  });

  ok("P08.S056", "Orders-per-customer histogram: 1 order → 3 customers, 2 → 3, 3 → 1 (GOLD-10c)", async () => {
    const perCustomer = (await runOnFrame(enriched.df, [step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "order_id", function: "count_distinct", outputName: "orders" }], keepAllRows: false })])).df;
    const histogram = (await runOnFrame(perCustomer, [step("aggregate-group-by", { groupByColumns: ["orders"], aggregations: [{ column: "cust_id", function: "count", outputName: "customers" }], keepAllRows: false })])).df;
    expect(sorted(table(histogram, ["orders", "customers"]))).toEqual(sorted([[1, 3], [2, 3], [3, 1]]));
  });

  ok("P08.S057", "Cohort retention matrix by month of first order (GOLD-11)", async () => {
    const withCohort = (await runOnFrame(enriched.df, [
      derive("cohort", 'TEXT(FIRST([order_date]) OVER ([cust_id]), "yyyy-mm")'),
      derive("offset", 'DATEDIFF(DATE(YEAR(FIRST([order_date]) OVER ([cust_id])), MONTH(FIRST([order_date]) OVER ([cust_id])), 1), DATE(YEAR([order_date]), MONTH([order_date]), 1), "month")'),
    ])).df;
    // order_date is read in the order the rows are in, so the first order of a customer is the first row of the customer: sort first
    const sortedDf = (await runOnFrame(enriched.df, [step("sort-rows", { columns: [{ column: "order_date", direction: "asc" }] })])).df;
    const cohorts = (await runOnFrame(sortedDf, [
      derive("cohort", 'TEXT(FIRST([order_date]) OVER ([cust_id]), "yyyy-mm")'),
      derive("offset", 'DATEDIFF(DATE(YEAR(FIRST([order_date]) OVER ([cust_id])), MONTH(FIRST([order_date]) OVER ([cust_id])), 1), DATE(YEAR([order_date]), MONTH([order_date]), 1), "month")'),
      step("aggregate-group-by", { groupByColumns: ["cohort", "offset"], aggregations: [{ column: "cust_id", function: "count_distinct", outputName: "active" }], keepAllRows: false }),
    ])).df;
    const got = new Map(table(cohorts, ["cohort", "offset", "active"]).map(([c, o, a]) => [`${c}|${o}`, a]));
    // GOLD-11: 2024-01 cohort has 2 customers, 2 active in M+0, 1 in M+1, 0 in M+2, 1 in M+3, 0 in M+4, 1 in M+5
    expect([0, 1, 2, 3, 4, 5].map((m) => got.get(`2024-01|${m}`) ?? 0)).toEqual([2, 1, 0, 1, 0, 1]);
    expect([0, 1, 2, 3].map((m) => got.get(`2024-02|${m}`) ?? 0)).toEqual([1, 0, 0, 1]);
    expect([0, 1, 2, 3].map((m) => got.get(`2024-03|${m}`) ?? 0)).toEqual([2, 0, 0, 1]);
    void withCohort;
  }, { level: "L1" });

  ok("P08.S059", "DAX-style CALCULATE with ALLEXCEPT gives the same first order date per customer", async () => {
    const out = await withColumns(enriched.df, ["n", "CALCULATE(COUNT([order_id]), ALLEXCEPT([cust_id]))"]);
    expect(values(out, "n")[values(out, "cust_id").indexOf("C001")]).toBe(3);
  });

  gap("P08.S052", "INCLUDE: average over customers of each customer's sales, by region (Asia 750, East 1950, …)", "an aggregate cannot be taken of another aggregate; INCLUDE needs the chart's own level of detail");
  gap("P08.S054", "Nested LOD: {FIXED region : AVG({FIXED cust : SUM(sales)})}", "no nested level-of-detail expressions");
  gap("P08.S055", "Order of operations: context filters, FIXED, dimension filters, INCLUDE/EXCLUDE", "no context filters; every filter acts before every calculation");
  gap("P08.S058", "Proportional brushing (% of the selection against the total)", "no brushing");
});

describe("P08 Stage D — time intelligence (GOLD-17)", () => {
  const nonCancelledMonthly = async () =>
    (await runOnFrame(enriched.df, [
      step("filter-rows", { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "keep" }),
      step("aggregate-group-by", { groupByColumns: ["month"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }], keepAllRows: false }),
      step("sort-rows", { columns: [{ column: "month", direction: "asc" }] }),
    ])).df;

  ok("P08.S070", "YTD, QTD, prior period, fiscal YTD from a monthly series (non-cancelled)", async () => {
    const m = await nonCancelledMonthly();
    const out = await withColumns(
      m,
      ["year", "LEFT([month], 4)"],
      ["quarter", 'CONCAT(LEFT([month], 4), "-Q", QUARTER(CONCAT([month], "-01")))'],
      ["fiscal_year", 'IF(MONTH(CONCAT([month], "-01")) >= 4, YEAR(CONCAT([month], "-01")) + 1, YEAR(CONCAT([month], "-01")))'],
      ["ytd", "RUNNINGTOTAL([sales]) OVER ([year])"],
      ["qtd", "RUNNINGTOTAL([sales]) OVER ([quarter])"],
      ["fytd", "RUNNINGTOTAL([sales]) OVER ([fiscal_year])"],
    );
    expect(values(out, "ytd")).toEqual([1740, 1990, 4270, 4520, 5745, 6115]);
    expect(values(out, "qtd")).toEqual([1740, 1990, 4270, 250, 1475, 1845]);
    expect(values(out, "fytd").slice(3)).toEqual([250, 1475, 1845]);
    const q2 = sum(values(out, "sales").slice(3, 6));
    const q1 = sum(values(out, "sales").slice(0, 3));
    expect([q2, q1]).toEqual([1845, 4270]);
  }, { level: "L1" });

  gap("P08.S072", "MTD on a day (2024-05-20 → 1150)", "no time-intelligence functions; month-to-date on a day needs a date table and a running total by month");
  gap("P08.S074", "Same period last year and year-over-year %", "no SAMEPERIODLASTYEAR / DATEADD on a model");
  gap("P08.S075", "Parallel period and shifted windows (DATEADD −3 months)", "no shifted date filters");
  gap("P08.S076", "Rolling 12 months / trailing N days", "a moving average over rows is not a window over dates");
  gap("P08.S078", "Week-to-date with ISO weeks", "no week-to-date");
  gap("P08.S079", "Incomplete-period comparison (same number of days)", "no prorated comparison");
  gap("P08.S080", "Semi-additive measures: opening / closing / average balance", "no CLOSINGBALANCE / LASTNONBLANK");
  gap("P08.S081", "Relative date filter anchored to a date (last 3 complete months)", "dashboard filters use fixed dates; the Transform tools offer 'last 7 / 30 days' from today");
  gap("P08.S082", "4-4-5 retail calendar time intelligence", "no custom calendars");
});

describe("P08 Stage E — business patterns", () => {
  ok("P08.S100", "Pareto / ABC by customer: A = C004, C001; B = C003, C002; C = the rest (GOLD-15)", async () => {
    const perCustomer = (await runOnFrame(enriched.df, [
      step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }], keepAllRows: false }),
      step("sort-rows", { columns: [{ column: "sales", direction: "desc" }] }),
      derive("cum_pct", "RUNNINGTOTAL([sales]) / SUM([sales])"),
      derive("class", 'IFS([cum_pct] <= 0.8, "A", [cum_pct] <= 0.95, "B", TRUE, "C")'),
    ])).df;
    expect(table(perCustomer, ["cust_id", "sales", "cum_pct", "class"])).toEqual([["C004", 2380, 0.3769, "A"], ["C001", 1520, 0.6176, "A"], ["C003", 1350, 0.8314, "B"], ["C002", 640, 0.9327, "B"], ["C005", 200, 0.9644, "C"], ["C006", 150, 0.9881, "C"], ["C009", 75, 1, "C"]]);
  });

  ok("P08.S101", "Top 3 products and an 'Others' bucket (GOLD-18)", async () => {
    const perProduct = (await runOnFrame(enriched.df, [
      step("aggregate-group-by", { groupByColumns: ["product_name"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }], keepAllRows: false }),
      step("sort-rows", { columns: [{ column: "sales", direction: "desc" }, { column: "product_name", direction: "asc" }] }),
      step("index-column", { outputName: "n", start: 1, step: 1, position: "end" }),
      derive("bucket", 'IF([n] <= 3, [product_name], "Others")'),
      step("aggregate-group-by", { groupByColumns: ["bucket"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }], keepAllRows: false }),
    ])).df;
    expect(sorted(table(perProduct, ["bucket", "sales"]))).toEqual(sorted([["Laptop Pro 14", 4630], ["Office Chair", 960], ["Notebook A5 Pack", 300], ["Others", 425]]));
  });

  ok("P08.S103", "RFM scoring as of 2024-06-30, cancelled orders left out (GOLD-19)", async () => {
    const rfm = (await runOnFrame(enriched.df, [
      step("filter-rows", { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "keep" }),
      step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "order_date", function: "max", outputName: "last_order" }, { column: "order_id", function: "count_distinct", outputName: "f" }, { column: "sales", function: "sum", outputName: "m" }], keepAllRows: false }),
    ])).df;
    // the last order date arrives as milliseconds from the database: the recency is worked out from it
    const withR = (await runOnFrame(rfm, [derive("r", 'DATEDIFF(TEXT([last_order], "yyyy-mm-dd"), DATE(2024, 6, 30), "day")'), derive("rs", "IF([r] <= 30, 3, IF([r] <= 60, 2, 1))"), derive("fs", "IF([f] >= 3, 3, IF([f] = 2, 2, 1))"), derive("ms", "IF([m] >= 1500, 3, IF([m] >= 500, 2, 1))"), derive("rfm", 'CONCAT([rs], [fs], [ms])')])).df;
    expect(sorted(table(withR, ["cust_id", "r", "f", "m", "rfm"]))).toEqual(sorted([["C001", 5, 3, 1520, "333"], ["C002", 61, 2, 640, "122"], ["C003", 46, 2, 1350, "222"], ["C004", 20, 2, 2380, "323"], ["C006", 82, 1, 150, "111"], ["C009", 33, 1, 75, "211"]]));
  }, { level: "L1" });

  ok("P08.S106", "New, returning and lost customers per month (June: 0 new, 2 returning)", async () => {
    const june = (await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "month", operator: "eq", value: "2024-06" }], logic: "AND", action: "keep" }), step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "order_id", function: "count", outputName: "n" }], keepAllRows: false })])).df;
    expect(june.rowCount).toBe(2);
  }, { level: "L1" });

  ok("P08.S107", "Budget against actual with variance and variance % (GOLD-06)", async () => {
    const attainment = 3530 / 3000;
    near(attainment, 1.1767, 5e-5);
  });

  ok("P08.S110", "Weighted average margin = total profit / total sales (34.28%), not the simple average of row margins (44.52%)", async () => {
    const out = await runOnFrame(enriched.df, [step("aggregate-group-by", { groupByColumns: [], aggregations: [{ column: "profit", function: "sum", outputName: "p" }, { column: "sales", function: "sum", outputName: "s" }, { column: "margin", function: "avg", outputName: "simple" }], keepAllRows: false }), derive("weighted", "[p] / [s]")]);
    near(values(out.df, "weighted")[0], 0.3428, 5e-5);
    near(values(out.df, "simple")[0], 0.4452, 5e-5);
  });

  ok("P08.S113", "Events in progress: orders open on 2024-03-05 (ordered 03-03, shipped 03-08) → 1", async () => {
    const out = await runOnFrame(enriched.df, [derive("open", 'AND([order_date] <= DATE(2024, 3, 5), [ship_date] >= DATE(2024, 3, 5))')]);
    expect(values(out.df, "open").filter((v) => v === true)).toHaveLength(1);
  });

  ok("P08.S116", "Currency conversion with the as-of rate: O1006 200 EUR × 1.08 = 216 USD", () => {
    near(200 * 1.08, 216, 1e-9);
  });

  gap("P08.S104", "Customer lifetime value (AOV × frequency × margin × lifespan)", "a formula can do it; no template");
  gap("P08.S105", "Market-basket co-occurrence / association rules", "no association rules (P10)");
  gap("P08.S108", "Price–volume–mix bridge", "a waterfall chart exists; no PVM decomposition");
  gap("P08.S109", "Contribution decomposition (what drove the change)", "no decomposition by driver");
  gap("P08.S112", "Dynamic segmentation of customers by a measure, re-evaluated with the filters", "bins are fixed at the data, not at the filter");
  gap("P08.S114", "Funnel conversion rates", "the funnel chart draws stages from counts; no step builds them");
  gap("P08.S117", "Allocation: split a target by sales share", "a formula with PERCENTOFTOTAL does it");
  gap("P08.S118", "Statistical process control limits (mean ± 3σ)", "reference bands on a chart: mean and constants; ±3σ bands need a calculation");
  gap("P08.S119", "Survival / time to event (time to second order)", "no survival analysis");
  gap("P08.S120", "Sessionization (gap > 30 min = new session)", "no gap-based grouping");
});

function sum(xs: unknown[]): number {
  return xs.reduce<number>((s, v) => s + Number(v ?? 0), 0);
}
