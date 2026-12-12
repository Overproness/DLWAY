// Opt-in: a dashboard widget must draw the same numbers whether the page works them out from rows it holds (chartData.ts, the JavaScript) or the data engine
// does from a table too big to hold (dashboard/engine/engineChart.ts, SQL). Run on a REAL DuckDB (DLWAY_LIVE_DUCKDB=wasm, the browser's engine) over a table full of
// awkward values: empty and blank text, padded text, Yes/No words, numbers written as text, NaN and -0, NULL in every kind of column, dates, timestamps and decimals.
//
// Each case is one widget (every chart family, every calculation, every filter) on a scene of filters and slicers; both paths draw it and the results must be the same,
// the last digits of sums of decimals aside (the database adds them in its own order). A case the engine refuses must say so (a notice) and is listed: that is its
// documented right, and the refusals are checked to be exactly the ones expected.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { computeWidgetChartData, effectiveConditionsFor, type WidgetChartContext, type WidgetChartResult } from "../../components/studio/dashboard/chartData";
import { buildEngineTable, NotInPageForm } from "../../components/studio/dashboard/engine/engineTable";
import { ENGINE_MAX_GROUPS, EngineQueryFailed, engineSlicerRecords, type DashboardEngineView, type EngineTable } from "../../components/studio/dashboard/engine/engineChart";
import { applyRowFilters, getDistinctValues } from "../../components/studio/dashboard/filterEngine";
import { createShelfState, DEFAULT_MARKS, type AggFn, type CalculatedField, type DashboardParameter, type DashboardWidget, type Field, type FilterCondition } from "../../components/studio/dashboard/types";
import { ROWS_FIELD_ID } from "../../components/studio/dashboard/aggFns";
import { CHART_REGISTRY } from "../../components/studio/chart-registry";

// More rows (DLWAY_DASHBOARD_ROWS=300000) make a native DuckDB read and add up in several threads, which must not change the order of the rows or the numbers.
const N = Number(process.env.DLWAY_DASHBOARD_ROWS) || 4000;
const NOW = new Date(Date.UTC(2024, 5, 15, 12));

const dim = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
const mea = (id: string, agg: AggFn = "sum"): Field => ({ id, name: id, type: "measure", agg }) as Field;
const widget = (chartType: string, shelves: Partial<DashboardWidget["shelves"]>, extra: Partial<DashboardWidget> = {}): DashboardWidget =>
  ({ id: `w-${Math.random().toString(36).slice(2)}`, chartType, shelves: { ...createShelfState(), ...shelves }, marks: { ...DEFAULT_MARKS }, datasetId: "d1", x: 0, y: 0, width: 400, height: 300, ...extra }) as DashboardWidget;
let seq = 0;
const cond = (patch: Partial<FilterCondition> & Pick<FilterCondition, "field" | "op">): FilterCondition => ({ id: `f${seq++}`, fieldType: "dimension", scope: "page", ...patch });

interface Case {
  name: string;
  widget: DashboardWidget;
  page?: FilterCondition[];
  slicers?: DashboardWidget[];
  /** The engine refuses it: a part of the reason it gives. */
  refused?: string;
  /** Nothing passes the filters (on both paths). */
  empty?: true;
  /** Calculated fields of the dataset and the dashboard's parameters. */
  calcs?: CalculatedField[];
  parameters?: DashboardParameter[];
}

const AGGS: AggFn[] = ["sum", "avg", "count", "distinct", "min", "max", "median", "countNumbers", "stdev", "stdevp", "var", "varp", "countYes", "countNo", "percentYes"];

function cases(): Case[] {
  const out: Case[] = [];
  // every calculation on every kind of column, by a text category with blanks and padding
  for (const column of ["qty", "price", "cost", "flag", "answer", "day", ROWS_FIELD_ID]) {
    for (const agg of AGGS) out.push({ name: `bar region ${agg}(${column})`, widget: widget("bar", { columns: [dim("region")], rows: [mea(column, agg)] }) });
  }
  out.push({ name: "product of answer by segment", widget: widget("bar", { columns: [dim("segment")], rows: [mea("answer", "product")] }) });
  out.push({ name: "product of small by region", widget: widget("bar", { columns: [dim("region")], rows: [mea("small", "product")] }) });
  // categories of every kind
  for (const category of ["segment", "qty", "price", "flag", "answer", "day", "ts", "cost"]) {
    out.push({ name: `bar by ${category}`, widget: widget("bar", { columns: [dim(category)], rows: [mea("qty"), mea("price", "avg")] }) });
  }
  // the same column twice (an average and a median of price)
  out.push({ name: "same column twice", widget: widget("bar", { columns: [dim("region")], rows: [mea("price", "avg"), { ...mea("price", "median"), uid: "x2" } as Field] }) });
  // Color pivots
  out.push({ name: "stacked by region", widget: widget("bar", { columns: [dim("segment")], color: [dim("region")], rows: [mea("price")] }) });
  out.push({ name: "line with gaps", widget: widget("line", { columns: [dim("day")], color: [dim("segment")], rows: [mea("qty", "avg")] }, { marks: { ...DEFAULT_MARKS, missingValues: "gap" } }) });
  out.push({ name: "line gaps no color", widget: widget("line", { columns: [dim("segment")], rows: [mea("answer", "sum")] }, { marks: { ...DEFAULT_MARKS, missingValues: "gap" } }) });
  out.push({ name: "matrix pivot", widget: widget("matrix", { columns: [dim("segment")], color: [dim("region")], rows: [mea("qty", "avg")] }) });
  out.push({ name: "sankey (40 colours)", widget: widget("sankey", { columns: [dim("region")], color: [dim("customer")], rows: [mea("cost")] }) });
  out.push({ name: "pivot by many colours, count", widget: widget("bar", { columns: [dim("segment")], color: [dim("customer")], rows: [mea("answer", "count")] }) });
  // matrix totals, drill-down
  out.push({ name: "matrix totals", widget: widget("matrix", { columns: [dim("region")], rows: [mea("qty"), mea("price", "avg"), mea("flag", "percentYes")] }) });
  out.push({ name: "treemap drill", widget: widget("treemap", { columns: [dim("region"), dim("segment")], rows: [mea("qty")] }, { drillPath: ["North"] }) });
  out.push({ name: "matrix expanded", widget: widget("matrix", { columns: [dim("segment"), dim("region")], rows: [mea("qty")] }, { expandedRows: "all" } as Partial<DashboardWidget>) });
  // not summarized
  out.push({ name: "table raw price", widget: widget("table", { columns: [dim("segment")], rows: [mea("price", "none"), mea("qty")] }) });
  out.push({ name: "bar raw answer", widget: widget("bar", { columns: [dim("segment")], rows: [mea("answer", "none")] }) });
  // one number
  out.push({ name: "card", widget: widget("card", { rows: [mea("qty"), mea("price", "avg"), mea("answer", "countYes"), mea(ROWS_FIELD_ID, "count")] }) });
  out.push({ name: "kpi median", widget: widget("kpi", { rows: [mea("cost", "median")] }) });
  // marks per row
  out.push({ name: "scatter rows", widget: widget("scatter", { rows: [mea("price"), mea("qty")], tooltip: [dim("region"), dim("day")] }) });
  out.push({ name: "scatter by region", widget: widget("scatter", { rows: [mea("price"), mea("qty", "avg")], color: [dim("region")], size: [mea("cost")], tooltip: [dim("segment")] }) });
  out.push({ name: "bubbles by customer and segment", widget: widget("packed-bubble", { rows: [mea("qty")], detail: [dim("customer")], shape: [dim("segment")] }) });
  out.push({ name: "correlation", widget: widget("heatmap", { rows: [mea("price"), mea("qty"), mea("cost"), mea("answer"), mea("flag"), mea("small"), mea("segment"), mea(ROWS_FIELD_ID, "count")] }) });
  out.push({ name: "correlation filtered", widget: widget("heatmap", { rows: [mea("price"), mea("qty", "avg"), mea("cost")] }), page: [cond({ field: "region", op: "in", values: ["East"] })] });
  out.push({ name: "histogram", widget: widget("histogram", { rows: [mea("cost")] }) });
  // count plots
  out.push({ name: "count plot", widget: widget("count-plot", { columns: [dim("region")] }) });
  out.push({ name: "count plot split", widget: widget("count-plot", { columns: [dim("answer")], color: [dim("segment")] }) });
  out.push({ name: "count plot of numbers", widget: widget("count-plot", { columns: [dim("qty")] }) });
  // empty categories (dates put in date order), top N
  out.push({ name: "empty categories", widget: widget("bar", { columns: [dim("day")], rows: [mea("qty")] }, { marks: { ...DEFAULT_MARKS, showEmptyCategories: true } }), page: [cond({ field: "segment", op: "in", values: ["A"] })] });
  out.push({ name: "top 5 customers", widget: widget("bar", { columns: [dim("customer")], rows: [mea("cost")] }), page: [cond({ field: "customer", op: "top_n", topN: 5, topNMeasure: "cost" })] });
  out.push({ name: "bottom 3 with others", widget: widget("bar", { columns: [dim("customer")], rows: [mea("qty")] }), page: [cond({ field: "customer", op: "top_n", topN: 3, topNDirection: "bottom", topNOther: "Others" })] });
  out.push({ name: "top N first", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "segment", op: "top_n", topN: 3, topNFirst: true }), cond({ field: "region", op: "in", values: ["East"], context: true }), cond({ field: "flag", op: "in", values: ["true"] })] });
  // a filter on the value each bar shows
  out.push({ name: "measure filter", widget: widget("bar", { columns: [dim("customer")], rows: [mea("qty")] }), page: [cond({ field: "qty", op: "gt", numValue: 500, fieldType: "measure" })] });
  // every row filter, on a bar and a card
  const filters: FilterCondition[][] = [
    [cond({ field: "region", op: "in", values: ["North", "null", ""] })],
    [cond({ field: "region", op: "not_in", values: ["South", " North"] })],
    [cond({ field: "answer", op: "contains", values: ["E"] })],
    [cond({ field: "region", op: "starts_with", values: [" n"] })],
    [cond({ field: "customer", op: "ends_with", values: ["7"] })],
    [cond({ field: "qty", op: "contains", values: ["-1"] })],
    [cond({ field: "flag", op: "contains", values: ["ru"] })],
    [cond({ field: "region", op: "is_blank" })],
    [cond({ field: "price", op: "not_blank" })],
    [cond({ field: "answer", op: "is_blank" })],
    [cond({ field: "qty", op: "gt", numValue: 100 })],
    [cond({ field: "price", op: "lte", numValue: 250 })],
    [cond({ field: "flag", op: "gte", numValue: 1 })],
    [cond({ field: "qty", op: "between", numValue: 300, numValue2: -100 })],
    [cond({ field: "price", op: "between", numValue: 0, numValue2: 500 })],
    [cond({ field: "day", op: "date_range", numValue: 19400, numValue2: 19600 })],
    [cond({ field: "ts", op: "date_range", numValue: 19730, numValue2: 19800 })],
    [cond({ field: "day", op: "relative_date", relative: { unit: "month", amount: 6, mode: "last" } })],
    [cond({ field: "day", op: "relative_date", relative: { unit: "year", amount: 1, mode: "to_date" } })],
    [cond({ field: "flag", op: "in", values: ["true"] })],
    [cond({ field: "flag", op: "not_in", values: ["false", "null"] })],
    [cond({ field: "qty", op: "in", values: [-300, "12", "700"] })],
    [cond({ field: "price", op: "in", values: ["NaN", "0", "12.5"] })],
    [cond({ field: "day", op: "in", values: ["2023-01-04", "2023-02-01"] })],
  ];
  for (const f of filters) {
    out.push({ name: `filter ${f[0].op} ${f[0].field} ${JSON.stringify(f[0].values ?? f[0].numValue ?? f[0].relative ?? "")}`, widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty"), mea("price", "avg")] }), page: f });
    out.push({ name: `card filter ${f[0].op} ${f[0].field}`, widget: widget("card", { rows: [mea("cost")] }), page: f });
  }
  // a slicer on the page
  const slicer = widget("slicer", { columns: [dim("region")] }, { sliceSelection: ["North", "East"] });
  out.push({ name: "slicer", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), slicers: [slicer] });
  // every chart type of the palette, with a category, with a category and a Color split, and with values only
  for (const { key } of CHART_REGISTRY) {
    out.push({ name: `${key}: category`, widget: widget(key, { columns: [dim("region")], rows: [mea("qty"), mea("price", "avg")] }), empty: true });
    out.push({ name: `${key}: category and colour`, widget: widget(key, { columns: [dim("segment")], color: [dim("region")], rows: [mea("cost")], size: [mea("small", "max")] }), empty: true });
    out.push({ name: `${key}: values only`, widget: widget(key, { rows: [mea("price"), mea("qty", "median")], detail: [dim("customer")] }), empty: true });
  }
  // calculated fields worked out in SQL, measures per bar (lib/formula/sql.ts in its grouped form)
  const cf = (id: string, name: string, expression: string, resultType: "measure" | "dimension"): CalculatedField => ({ id, name, expression, resultType, datasetId: "d1" });
  const calcs = [
    cf("dbl", "Double price", "[price] * 2", "dimension"),
    cf("sign", "Sign", 'IF([qty] > 0, "pos", "neg")', "dimension"),
    cf("big", "Big flag", "[flag] AND [qty] > 10", "dimension"),
    cf("ref", "Ref", "[Double price] + [qty]", "dimension"),
    cf("rate", "Rated", "[qty] * [Rate]", "dimension"),
    cf("ratio", "Ratio", "SUM([qty]) / COUNT([price])", "measure"),
    cf("div", "Div", "DIVIDE(SUM([cost]), SUM([qty]))", "measure"),
    cf("calc", "OnlyA", 'CALCULATE(SUM([qty]), [segment] == "A")', "measure"),
    cf("share", "Share", "SUM([qty]) / CALCULATE(SUM([qty]), ALL())", "measure"),
    cf("refm", "RatioPct", "[Ratio] * 100", "measure"),
    cf("param", "Scaled", "SUM([qty]) * [Rate]", "measure"),
    cf("ofcalc", "SumDouble", "SUM([Double price]) + COUNTIF([Sign] == \"pos\")", "measure"),
    cf("upper", "Upper", 'COUNTIF(UPPER([region]) == "NORTH")', "measure"),
  ];
  const parameters = [{ id: "p1", name: "Rate", kind: "number", currentValue: 0.5 } as DashboardParameter];
  const m = (id: string, name: string): Field => ({ id: `__calc_${id}`, name, type: "measure", calc: true, formulaMeasure: true }) as Field;
  const c = (id: string, name: string, agg: AggFn = "sum", type: "measure" | "dimension" = "measure"): Field => ({ id: `__calc_${id}`, name, type, agg, calc: true }) as Field;
  const measuresOf = [m("ratio", "Ratio"), m("div", "Div"), m("calc", "OnlyA"), m("share", "Share"), m("refm", "RatioPct"), m("param", "Scaled"), m("ofcalc", "SumDouble")];
  const withCalcs = (x: Case): Case => ({ ...x, calcs, parameters });
  out.push(withCalcs({ name: "measures by segment, filtered", widget: widget("bar", { columns: [dim("segment")], rows: measuresOf }), page: [cond({ field: "region", op: "in", values: ["North", "East"] })] }));
  out.push(withCalcs({ name: "measures on a card", widget: widget("card", { rows: measuresOf }), page: [cond({ field: "flag", op: "in", values: ["true"] })] }));
  out.push(withCalcs({ name: "measure split by colour", widget: widget("bar", { columns: [dim("segment")], color: [dim("region")], rows: [m("ratio", "Ratio")] }) }));
  out.push(withCalcs({ name: "share split by colour", widget: widget("bar", { columns: [dim("segment")], color: [dim("region")], rows: [m("share", "Share")] }) }));
  out.push(withCalcs({ name: "measure matrix", widget: widget("matrix", { columns: [dim("segment")], rows: [m("ratio", "Ratio"), mea("qty")] }) }));
  out.push(withCalcs({ name: "measure scatter by region", widget: widget("scatter", { rows: [m("ratio", "Ratio")], color: [dim("region")], size: [mea("qty")] }) }));
  out.push(withCalcs({ name: "measure line with gaps", widget: widget("line", { columns: [dim("segment")], rows: [m("div", "Div")] }, { marks: { ...DEFAULT_MARKS, missingValues: "gap" } }) }));
  out.push(withCalcs({ name: "by a calculated category", widget: widget("bar", { columns: [c("sign", "Sign", "sum", "dimension")], rows: [m("ratio", "Ratio"), mea("qty")] }) }));
  out.push(withCalcs({ name: "calculated columns summed", widget: widget("bar", { columns: [dim("segment")], rows: [c("dbl", "Double price"), c("ref", "Ref", "avg"), c("rate", "Rated"), c("big", "Big flag", "countYes")] }) }));
  out.push(withCalcs({ name: "filter on a calculated field", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "__calc_sign", op: "in", values: ["pos"] })] }));
  out.push(withCalcs({ name: "upper of non-ASCII refused", widget: widget("bar", { columns: [dim("segment")], rows: [m("upper", "Upper")] }), refused: "past ASCII" }));
  // refused, with the reason
  out.push({ name: "wildcard refused", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "region", op: "wildcard", values: ["N*"] })], refused: "wildcard" });
  out.push({ name: "text compare refused", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "answer", op: "gt", numValue: 1 })], refused: "comparison with a number on a text column" });
  out.push({ name: "non-ASCII search refused", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "region", op: "contains", values: ["é"] })], refused: "ASCII" });
  out.push({ name: "nothing picked", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "region", op: "in", values: [] })], empty: true });
  out.push({ name: "search in decimals refused", widget: widget("bar", { columns: [dim("segment")], rows: [mea("qty")] }), page: [cond({ field: "price", op: "contains", values: ["5"] })], refused: "decimal" });
  out.push({ name: "scientific refused", widget: widget("line", { columns: [dim("segment")], rows: [mea("qty")] }, { marks: { ...DEFAULT_MARKS, scientific: { numericX: true } } }), refused: "scientific" });
  return out;
}

// ---- the two paths -----------------------------------------------------------------------------------------------------------------------------

function engineView(engine: EngineHandle, table: EngineTable): { view: DashboardEngineView; settle: () => Promise<number> } {
  const answers = new Map<string, unknown[][] | { error: string }>();
  const wanted = new Set<string>();
  const view: DashboardEngineView = {
    tableFor: () => table,
    rows: (sql) => {
      const answer = answers.get(sql);
      if (answer) {
        if (!Array.isArray(answer)) throw new EngineQueryFailed(answer.error);
        return answer;
      }
      wanted.add(sql);
      return undefined;
    },
  };
  const settle = async () => {
    const asked = [...wanted];
    wanted.clear();
    for (const sql of asked) {
      try {
        answers.set(sql, (await engine.query(sql)).rows);
      } catch (error) {
        answers.set(sql, { error: error instanceof Error ? error.message : String(error) });
      }
    }
    return asked.length;
  };
  return { view, settle };
}

const close = (a: unknown, b: unknown): boolean => {
  if (typeof a === "number" && typeof b === "number") {
    if (Object.is(a, b) || a === b) return true;
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object);
    const kb = Object.keys(b as object);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
};

/** Where two results first differ, for the message. */
function firstDifference(a: WidgetChartResult, b: WidgetChartResult): string {
  for (const key of ["hasConfig", "notice", "measureKeys", "totals"] as const) if (!close(a[key], b[key])) return `${key}: js ${JSON.stringify(a[key])} engine ${JSON.stringify(b[key])}`;
  if (a.chartData.length !== b.chartData.length) return `rows: js ${a.chartData.length} engine ${b.chartData.length}; js first ${JSON.stringify(a.chartData.slice(0, 3))} engine first ${JSON.stringify(b.chartData.slice(0, 3))}`;
  const i = a.chartData.findIndex((row, j) => !close(row, b.chartData[j]));
  return `row ${i}: js ${JSON.stringify(a.chartData[i])} engine ${JSON.stringify(b.chartData[i])}`;
}

/** The table the cases run on; `dates`: with its date and timestamp columns (an inline table has none: see the second suite). */
const srcSql = (dates: boolean, name = "src"): string =>
  `CREATE TABLE ${name} AS SELECT
        CAST(i AS INTEGER) AS id,
        (['North', 'South', 'East', 'West', ' North', NULL, '', '  ', 'north', 'İstanbul'])[1 + (i * 7) % 10] AS region,
        (['A', 'B', 'C', 'D', 'E', 'F', 'G'])[1 + (i * 13) % 7] AS segment,
        CASE WHEN i % 11 = 0 THEN NULL ELSE CAST((i * 37) % 1000 - 300 AS BIGINT) END AS qty,
        CASE WHEN i % 17 = 0 THEN NULL WHEN i % 23 = 0 THEN CAST('nan' AS DOUBLE) WHEN i % 29 = 0 THEN CAST('-0.0' AS DOUBLE) WHEN i % 31 = 0 THEN CAST(0 AS DOUBLE) ELSE ((i * 7919) % 100000) / 100.0 + 0.1 END AS price,
        CAST(((i * 31) % 10000) / 100.0 AS DECIMAL(10, 2)) AS cost,
        CASE WHEN i % 5 = 0 THEN NULL ELSE i % 3 = 0 END AS flag,
        (['Yes', 'no', 'TRUE', '0', 'maybe', NULL, ' 12 ', '1e3', '3.5', '-7', '', 'N'])[1 + (i * 5) % 12] AS answer,
        CAST(1 + (i % 3) * 0.5 AS DOUBLE) AS small,
${dates ? `        DATE '2023-01-01' + CAST((i * 3) % 700 AS INTEGER) AS day,
        TIMESTAMP '2024-01-01 00:00:00' + INTERVAL (i * 3607) SECOND AS ts,
` : ""}        'c' || CAST((i * 101) % 400 AS VARCHAR) AS customer
      FROM range(0, ${N}) AS t(i)`;

describe.skipIf(!DUCKDB_ENABLED)("a dashboard widget gives the same numbers from the data engine as from rows in the page", () => {
  let engine: EngineHandle;
  let table: EngineTable;
  let records: Record<string, unknown>[];
  let headers: string[];

  beforeAll(async () => {
    engine = await realEngine();
    await engine.query(srcSql(true));
    const built = await buildEngineTable(engine, "src", "dash_t");
    table = built.table;
    headers = built.headers;
    const all = await engine.query(`SELECT * FROM ${table.from} ORDER BY ${table.order}`);
    records = all.rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
  }, 600_000);

  afterAll(async () => {
    await engine?.close();
  });

  it("reads every column in the form the dashboard's SQL expects", () => {
    expect(table.kinds).toEqual({ id: "integer", region: "text", segment: "text", qty: "integer", price: "number", cost: "number", flag: "boolean", answer: "text", small: "number", day: "dateText", ts: "dateText", customer: "text" });
    expect(records[3].day).toBe("2023-01-10");
    expect(records[0].price).toBeNull();
    expect(Number.isNaN(records[23].price)).toBe(true);
  });

  it("offers a slicer the values of the whole table, ranked as the page ranks them", async () => {
    const problems: string[] = [];
    for (const field of ["region", "segment", "qty", "price", "flag", "answer", "day", "customer"]) {
      for (const conditions of [[], [cond({ field: "segment", op: "in", values: ["A", "C"] })], [cond({ field: "qty", op: "gt", numValue: 0 })]]) {
        const { view, settle } = engineView(engine, table);
        let offered = engineSlicerRecords(table, field, field === "segment" ? undefined : "segment", conditions, NOW, view.rows);
        if (offered === undefined) {
          await settle();
          offered = engineSlicerRecords(table, field, field === "segment" ? undefined : "segment", conditions, NOW, view.rows);
        }
        const expected = getDistinctValues(applyRowFilters(records, conditions, NOW), field, 500);
        const got = offered ? getDistinctValues(offered, field, 500) : null;
        if (!close(expected, got)) problems.push(`${field} ${JSON.stringify(conditions.map((c) => c.op))}: page ${JSON.stringify(expected.slice(0, 8))} engine ${JSON.stringify(got?.slice(0, 8))}`);
        // a hierarchy's parent: the value of the outer field on the value's first row
        if (offered && field !== "segment") {
          const rows = applyRowFilters(records, conditions, NOW);
          for (const r of offered.slice(0, 20)) {
            const first = rows.find((row) => (typeof row[field] === "number" ? row[field] : String(row[field] ?? "")) === (typeof r[field] === "number" ? r[field] : String(r[field] ?? "")) || (Number.isNaN(row[field]) && Number.isNaN(r[field])));
            if (first && first.segment !== r.segment) problems.push(`${field} parent of ${String(r[field])}: page ${String(first.segment)} engine ${String(r.segment)}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  }, 300_000);

  it("draws every case the same, or refuses it with the reason", async () => {
    const differences: string[] = [];
    const refusals: string[] = [];
    let queries = 0;
    for (const c of cases()) {
      const scene = { page: c.page ?? [], slicers: c.slicers ?? [] };
      const conditionsFor = (w: DashboardWidget) =>
        effectiveConditionsFor(w, { page: { filterConditions: scene.page, crossFilter: null }, globalFilters: [], widgets: [c.widget, ...scene.slicers], datasetCache: { d1: { headers } } });
      const base: Omit<WidgetChartContext, "sources" | "datasetCache"> = { parameters: c.parameters ?? [], aggregateCache: {}, calculatedFields: c.calcs ?? [], conditionsFor, now: NOW };
      const js = computeWidgetChartData(c.widget, { ...base, sources: [], datasetCache: { d1: { name: "d1", headers, rows: [], records } as never } });
      const { view, settle } = engineView(engine, table);
      let viaEngine = computeWidgetChartData(c.widget, { ...base, sources: [{ id: "d1", access: "cursor" } as never], datasetCache: {}, engine: view });
      for (let round = 0; viaEngine.pending && round < 20; round++) {
        queries += await settle();
        viaEngine = computeWidgetChartData(c.widget, { ...base, sources: [{ id: "d1", access: "cursor" } as never], datasetCache: {}, engine: view });
      }
      if (viaEngine.pending) {
        differences.push(`${c.name}: still pending`);
        continue;
      }
      if (c.refused) {
        if (!viaEngine.notice?.includes(c.refused)) differences.push(`${c.name}: expected a refusal naming "${c.refused}", got ${viaEngine.notice ?? `${viaEngine.chartData.length} rows`}`);
        else refusals.push(`${c.name}: ${viaEngine.notice}`);
        continue;
      }
      // more categories than a chart shows: the engine says so instead of bringing them all to the page (a documented limit)
      if (viaEngine.notice?.includes("more than a chart can show") && js.chartData.length > ENGINE_MAX_GROUPS) {
        refusals.push(`${c.name}: ${js.chartData.length} categories: ${viaEngine.notice}`);
        continue;
      }
      if (viaEngine.notice && !js.notice) {
        differences.push(`${c.name}: refused: ${viaEngine.notice}`);
        continue;
      }
      const { pending: _p, ...engineResult } = viaEngine;
      void _p;
      if (!close(js.chartData, engineResult.chartData) || !close(js.measureKeys, engineResult.measureKeys) || !close(js.totals, engineResult.totals) || js.hasConfig !== engineResult.hasConfig || js.notice !== engineResult.notice) {
        differences.push(`${c.name}: ${firstDifference(js, engineResult)}`);
      }
      // a case must draw something on the JavaScript side, or it proves nothing
      if (js.chartData.length === 0 && !js.notice && !c.empty) differences.push(`${c.name}: draws nothing (a test that proves nothing)`);
    }
    console.log(`[dashboardEngine] ${cases().length} cases, ${queries} queries, ${refusals.length} refused as expected:\n  ${refusals.join("\n  ")}`);
    expect(differences).toEqual([]);
  }, 900_000);
});

// ---- a table the page holds too ----------------------------------------------------------------------------------------------------------------
// The desktop has the engine work out the charts of a large inline dataset (DashboardEngine.takesInline): the page keeps every row, read as the page reads them
// (toLegacyDataSource: engine.query's cells), and each chart must come out the same as the page's own arithmetic draws it, or be drawn by it where the engine refuses.

for (const withDates of [false, true]) describe.skipIf(!DUCKDB_ENABLED)(`a dashboard widget on an inline dataset ${withDates ? "with date and timestamp columns " : ""}is drawn the same by the engine and by the page`, () => {
  let engine: EngineHandle;
  let table: EngineTable;
  let records: Record<string, unknown>[];
  let headers: string[];

  beforeAll(async () => {
    engine = await realEngine();
    const source = withDates ? "src_inline_d" : "src_inline";
    await engine.query(srcSql(withDates, source));
    // the rows as the page has them from the engine (a date or a timestamp is a number of milliseconds there, and so it is in the engine's view of an inline table)
    const page = await engine.query(`SELECT * FROM ${source}`);
    headers = page.columns.map((c) => c.name);
    records = page.rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
    table = (await buildEngineTable(engine, source, `dash_${source}`, false, true)).table;
  }, 600_000);

  afterAll(async () => {
    await engine?.close();
  });

  it.runIf(withDates)("reads a date as the page holds it, and not a list or a date the page would read as another number", async () => {
    await engine.query("CREATE TABLE with_day AS SELECT 1 AS id, DATE '2024-03-05' AS day, TIMESTAMP '2024-03-05 10:20:30.789123' AS ts, TIMESTAMPTZ '2024-03-05 10:20:30.5+00' AS tz, CAST(NULL AS DATE) AS gap");
    const day = await buildEngineTable(engine, "with_day", "dash_day", false, true);
    expect(day.table.dates).toEqual({ day: true, ts: true, tz: true, gap: true });
    expect(day.table.kinds.day).toBe("integer");
    expect(day.table.kinds.ts).toBe("number");
    // the cells as the page has them (toLegacyDataSource: engine.query's cells) and as the view has them are the same numbers
    const page = (await engine.query("SELECT day, ts, tz, gap FROM with_day")).rows[0];
    const view = (await engine.query(`SELECT day, ts, tz, gap FROM ${day.table.from}`)).rows[0];
    expect(view.map((v) => (v === null ? null : Number(v)))).toEqual(page.map((v) => (v === null ? null : Number(v))));
    await engine.query("CREATE TABLE with_list AS SELECT 1 AS id, [1, 2] AS xs");
    await expect(buildEngineTable(engine, "with_list", "dash_list", false, true)).rejects.toBeInstanceOf(NotInPageForm);
    await engine.query("CREATE TABLE with_old AS SELECT 1 AS id, DATE '1969-12-31' AS day");
    await expect(buildEngineTable(engine, "with_old", "dash_old", false, true)).rejects.toBeInstanceOf(NotInPageForm);
    await engine.query("CREATE TABLE with_inf AS SELECT 1 AS id, DATE '2024-01-01' AS day UNION ALL SELECT 2, DATE 'infinity'");
    const inf = await buildEngineTable(engine, "with_inf", "dash_inf", false, true);
    expect(Number((await engine.query(`SELECT count(*) FROM ${inf.table.from} WHERE day IS NULL`)).rows[0][0])).toBe(1);
    // the same tables are read for a cursor source, which the page does not hold, with dates as text
    const cursor = await buildEngineTable(engine, "with_day", "dash_day2");
    expect(cursor.table.kinds.day).toBe("dateText");
    expect(cursor.table.dates).toBeUndefined();
  });

  it("draws every case as the page does", async () => {
    const differences: string[] = [];
    let drawnByEngine = 0;
    let compared = 0;
    let onDatesByEngine = 0;
    for (const c of cases()) {
      // a case on a date column has nothing to compare on a table without one
      if (!withDates && (/"(day|ts)"|__calc_(sign|dbl)/.test(JSON.stringify([c.widget, c.page, c.slicers])) || ((c.calcs ?? []).length > 0 && /\[(day|ts)\]/.test(JSON.stringify(c.calcs))))) continue;
      const scene = { page: c.page ?? [], slicers: c.slicers ?? [] };
      const conditionsFor = (w: DashboardWidget) =>
        effectiveConditionsFor(w, { page: { filterConditions: scene.page, crossFilter: null }, globalFilters: [], widgets: [c.widget, ...scene.slicers], datasetCache: { d1: { headers } } });
      const shared = { name: "d1", headers, rows: [], records } as never;
      const base = { parameters: c.parameters ?? [], aggregateCache: {}, calculatedFields: c.calcs ?? [], conditionsFor, now: NOW, sources: [{ id: "d1", access: "inline" } as never], datasetCache: { d1: shared } };
      const js = computeWidgetChartData(c.widget, base);
      const { view, settle } = engineView(engine, table);
      let viaEngine = computeWidgetChartData(c.widget, { ...base, engine: view });
      let asked = 0;
      for (let round = 0; viaEngine.pending && round < 20; round++) {
        asked += await settle();
        viaEngine = computeWidgetChartData(c.widget, { ...base, engine: view });
      }
      if (viaEngine.pending) {
        differences.push(`${c.name}: still pending`);
        continue;
      }
      compared++;
      // the engine drew it when it was asked for queries; where it refused (or the chart is the page's alone) the page's rows drew it, and the answer must be the same
      if (asked > 0) drawnByEngine++;
      if (asked > 0 && /"(day|ts)"/.test(JSON.stringify([c.widget, c.page, c.slicers]))) onDatesByEngine++;
      if (!close(js.chartData, viaEngine.chartData) || !close(js.measureKeys, viaEngine.measureKeys) || !close(js.totals, viaEngine.totals) || js.hasConfig !== viaEngine.hasConfig || js.notice !== viaEngine.notice) {
        differences.push(`${c.name}: ${firstDifference(js, viaEngine)}`);
      }
    }
    console.log(`[dashboardEngine inline] ${compared} cases compared, ${drawnByEngine} drawn by the engine, ${compared - drawnByEngine} by the page after the engine refused`);
    expect(differences).toEqual([]);
    expect(compared).toBeGreaterThan(80);
    expect(drawnByEngine).toBeGreaterThan(compared / 2);
    // with date columns, the cases that name one (a category, a measure, a filter on days, a slicer) are drawn by the engine, not only by the page
    if (withDates) expect(onDatesByEngine, "cases on a date column drawn by the engine").toBeGreaterThan(20);
  }, 900_000);

  it("falls back to the page's rows when the engine refuses the table or the chart", () => {
    const w = widget("bar", { columns: [dim("segment")], rows: [mea("qty")] });
    const conditionsFor = () => [] as FilterCondition[];
    const shared = { name: "d1", headers, rows: [], records } as never;
    const base = { parameters: [], aggregateCache: {}, calculatedFields: [], conditionsFor, now: NOW, sources: [{ id: "d1", access: "inline" } as never], datasetCache: { d1: shared } };
    const js = computeWidgetChartData(w, base);
    expect(js.chartData.length).toBeGreaterThan(0);
    const refusedTable: DashboardEngineView = { tableFor: () => ({ refused: "the data engine could not read the dataset (x)" }), rows: () => undefined };
    expect(computeWidgetChartData(w, { ...base, engine: refusedTable })).toEqual(js);
    // a cursor source says so instead
    const cursor = computeWidgetChartData(w, { ...base, sources: [{ id: "d1", access: "cursor" } as never], engine: refusedTable });
    expect(cursor.notice).toContain("cannot work this chart out");
    // a chart the engine refuses (a wildcard filter) is the page's too
    const wild = computeWidgetChartData(w, { ...base, conditionsFor: () => [cond({ field: "region", op: "wildcard", values: ["N*"] })] });
    const { view } = engineView(engine, table);
    expect(computeWidgetChartData(w, { ...base, conditionsFor: () => [cond({ field: "region", op: "wildcard", values: ["N*"] })], engine: view })).toEqual(wild);
  });
});
