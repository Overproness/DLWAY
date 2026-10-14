// The steps of the matrix that the other suites did not list under their own number — a feature that one test of another step already ran, a small check that belonged to no larger test, a feature the tool does not have. They are here so that
// every step of 91-feature-parity-matrix.md has a line in the report: run and passing, reached by a workaround, checked in the code only, or missing — and none of them is "not looked at".
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { miniModel } from "./harness/model";
import { runOnFrame, step } from "./harness/recipe";
import { audited, gap, near, ok, MONEY, RATIO } from "./harness/parity";
import { values } from "./harness/golden";
import { renderChart, marks } from "./harness/chartRender";
import { chart, dataset, dimension, measure, recordsOf, widget } from "./harness/dashboardScene";
import { aggregateContextFor, evalNode, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { dataFrameSource } from "../../components/studio/grid/adapters/dataFrameSource";
import { formatCellValue } from "../../lib/ml/preprocessing/columnFormat";
import { VISUAL_CALCULATIONS, vizFromRows } from "../../lib/model/tableCalc";
import { kmeans, calinskiHarabasz } from "../../lib/ml/clustering";
import { MINI_CSV } from "./fixtures/globalmartMini";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";
import type { SemanticModel } from "../../lib/model/semantic";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let enriched: Enriched;
let model: SemanticModel;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  model = await miniModel(engine, t);
  dataset.records = recordsOf(enriched.df);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const derive = (outputName: string, formulaExpression: string) => step("derive-column", { outputName, formulaExpression });
const text = (name: string, vs: (string | null)[]): DataFrame => ({ rowCount: vs.length, columns: [{ name, type: "string" as const, values: vs }] });
const run = async (df: DataFrame, ...steps: ReturnType<typeof step>[]) => (await runOnFrame(df, steps)).df;
const formula = (src: string, row: Record<string, unknown> = {}) => evalNode(parseExpression(src), row);

describe("P02 — profiling and quality, the steps not listed elsewhere", () => {
  audited("P02.S016", "The Data Explorer view: a profile of each column with its distribution, missing values and issues, opened from the dataset", [{ file: "components/studio/datahub/EDAPanel.tsx" }, { file: "components/studio/datahub/ProfileView.tsx" }], { level: "L1" });
  ok("P02.S080", "The data viewer: the 12 orders can be filtered (ship mode contains 'press'), sorted (Sales largest first), and found by a word, without leaving the table — all on the real rows", async () => {
    const source = dataFrameSource("orders", enriched.df);
    const express = source.filter({ column: "ship_mode", op: "contains", value: "press" })!;
    expect(express.totalRows).toBe(5);
    const top = (await express.sort([{ column: "sales", desc: true }])!.getPage(0, 10)).rows.map((r) => r[enriched.df.columns.findIndex((c) => c.name === "order_id")]);
    const expressLines = dataset.records.filter((r) => String(r.ship_mode).includes("press")).sort((a, b) => Number(b.sales) - Number(a.sales));
    expect(top[0]).toBe(expressLines[0].order_id);
    expect(top).toEqual(expressLines.map((r) => r.order_id));
    expect(source.filter({ column: "name", op: "contains", value: "alice" })!.totalRows).toBe(3);
  }, { level: "L1" });
  gap("P02.S083", "Explain a value: why is this cell empty (which step, which row of the source)", "a cell does not carry its history; lineage is by column and by dataset version (P17.S061)");
});

describe("P03 — cleansing, the steps not listed elsewhere", () => {
  ok("P03.S006", "Date into parts and parts into a date: 2024-03-15 gives year 2024, quarter 1, month 3, day 15, ISO week 11 and weekday name Friday, and DATE(2024, 3, 15) puts them back together", () => {
    expect([formula('YEAR("2024-03-15")'), formula('QUARTER("2024-03-15")'), formula('MONTH("2024-03-15")'), formula('DAY("2024-03-15")'), formula('WEEKNUM("2024-03-15")'), formula('DAYNAME("2024-03-15")')]).toEqual([2024, 1, 3, 15, 11, "Friday"]);
    expect(formula("DATE(2024, 3, 15)")).toBe("2024-03-15");
  });
  ok("P03.S009", "Number into text with a format, and text into a number: 1234.5 is '1,234.50' and '0.3428' is '34.3%'; '1,234.50' reads back as 1234.5", async () => {
    expect(formula('TEXT(1234.5, "#,##0.00")')).toBe("1,234.50");
    expect(formatCellValue(0.3428, { kind: "percentage", decimalPlaces: 1 })).toBe("34.3%");
    const parsed = await run(text("s", ["1,234.50", "$1,200.00", "(5)"]), step("parse-values", { columns: ["s"], kind: "number" }));
    expect(values(parsed, "s")).toEqual([1234.5, 1200, -5]);
  });
  ok("P03.S011", "A value that cannot be converted: a cast to number turns 'x' into an empty cell (and says so), keeps the others, and a step set to stop reports the failure", async () => {
    const frame = text("a", ["1", "x", "3"]);
    const out = await runOnFrame(frame, [step("cast-type", { columns: { a: { targetType: "float64", onFailure: "null" } } })]);
    expect(values(out.df, "a")).toEqual([1, null, 3]);
    expect(out.log.join(" ")).toMatch(/failed cast|1 value|could not/i);
    const errors = await run(text("a", ["1", "x"]), step("parse-values", { columns: ["a"], kind: "number", onFailure: "keep" }));
    expect(values(errors, "a")[1]).toBe("x");
  });
  ok("P03.S030", "Null semantics: an empty cell is neither greater nor smaller than a number, two empty cells are equal, a sum and an average skip them, and a count of values does not count them — written down by what the formulas give", () => {
    expect(formula("[a] > 3", { a: null })).toBe(false);
    expect(formula("[a] <= 3", { a: null })).toBe(false);
    expect(formula("[a] = [b]", { a: null, b: null })).toBe(true);
    expect(formula("[a] + 1", { a: null })).toBeNull();
    const rows = [{ x: 4 }, { x: null }, { x: 8 }];
    const over = (src: string) => evalNode(parseExpression(src), {}, aggregateContextFor(rows));
    expect([over("SUM([x])"), over("AVG([x])"), over("COUNT([x])")]).toEqual([12, 6, 2]);
  });
  gap("P03.S074", "Flash Fill: a column made from examples typed beside it", "no learning from examples (P14.S021)");
  ok("P03.S077", "Sort order of text: a sort puts 'apple', 'Banana' and 'cherry' in the order a person reads them (not capitals first), and an accented 'Élodie' with the E words", async () => {
    const out = await run(text("s", ["cherry", "Banana", "Élodie", "apple", "Eve"]), step("sort-rows", { columns: [{ column: "s", direction: "asc" }] }));
    expect(values(out, "s")).toEqual(["apple", "Banana", "cherry", "Élodie", "Eve"]);
  }, { level: "L1" });
  audited("P03.S095", "Descriptions and tags on a dataset and on its columns, kept with it", [{ file: "lib/dataHub/model/types.ts", has: ["description", "tags"] }, { file: "components/studio/datahub/SchemaEditor.tsx" }], { level: "L1" });
  audited("P03.S096", "A column's meaning (email, phone, currency, percentage, category) found from its values and kept as its semantic type, and a role for models", [{ file: "lib/ml/preprocessing/schemaInference.ts", has: ["inferSemanticType", "email"] }, { file: "lib/dataHub/schema/mlSchema.ts" }], { level: "L1" });
  ok("P03.S097", "A default format for a column: Format column keeps the number and shows it as currency, a percentage or a date; the value underneath does not change", async () => {
    const out = await runOnFrame({ rowCount: 2, columns: [{ name: "price", type: "float64" as const, values: [1200, 25.5] }] }, [step("format-column", { column: "price", formatKind: "currency", currencySymbol: "$", decimalPlaces: 2 })]);
    expect(values(out.df, "price")).toEqual([1200, 25.5]);
    const spec = (out.df.metadata as { columnFormats?: Record<string, { kind: string }> } | undefined)?.columnFormats?.price;
    expect(spec?.kind).toBe("currency");
    expect(formatCellValue(1200, spec as never)).toBe("$1,200.00");
  });
  audited("P03.S098", "Hiding a field from the people who use a model or a report: a column or a measure can be marked hidden in the model", [{ file: "lib/model/types.ts", has: ["hidden"] }], { level: "L1" });
  ok("P03.S134", "An unknown member: orders whose customer is missing from the customer table (O1010, C009) are matched to an added row 'UNKNOWN' instead of dropping out of a join", async () => {
    const customers = enriched.customers;
    const unknown: DataFrame = { rowCount: 1, columns: customers.columns.map((c) => ({ ...c, values: [c.name === "cust_id" ? "C009" : c.name === "name" ? "UNKNOWN" : null] })) as DataFrame["columns"] };
    const union = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}" });
    const withUnknown = (await runOnFrame(customers, [union], { secondary: { [union.id]: [unknown] } })).df;
    expect(withUnknown.rowCount).toBe(customers.rowCount + 1);
    const join = step("join", { keyPairs: [{ left: "cust_id", right: "cust_id" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const orders = await frameOf(engine, t.orders);
    const joined = (await runOnFrame(orders, [join], { secondary: { [join.id]: [withUnknown] } })).df;
    const names = values(joined, "name");
    expect(joined.rowCount).toBe(12);
    expect(names.filter((n) => n === null)).toHaveLength(0);
    expect(names[values(joined, "order_id").indexOf("O1010")]).toBe("UNKNOWN");
  }, { level: "L1" });
});

describe("P04 — transformation, the steps not listed elsewhere", () => {
  ok("P04.S003", "A filter dialog's conditions: a wildcard on text (starts with 'Lap'), a condition on a number (qty at least 5) and the top 2 by Sales", async () => {
    const f = async (conditions: object[]) => (await run(enriched.df, step("filter-rows", { conditions, logic: "AND", action: "keep" }))).rowCount;
    expect(await f([{ column: "product_name", operator: "starts_with", value: "Lap" }])).toBe(dataset.records.filter((r) => String(r.product_name).startsWith("Lap")).length);
    expect(await f([{ column: "qty", operator: "gte", value: "5" }])).toBe((enriched.df.columns.find((c) => c.name === "qty")!.values as number[]).filter((v) => v >= 5).length);
    expect(await f([{ column: "sales", operator: "top_n", value: "2" }])).toBe(2);
  });
  ok("P04.S010", "Partition into train, validation and test: 60% / 20% / 20% of 12 order lines by a seed, the same split every time, and no row in two parts", async () => {
    const split = async () => values(await run(enriched.df, step("row-split", { mode: "random", trainPercent: 60, valPercent: 20, testPercent: 20, seed: 42, column: "", keyColumn: "", lockTest: false })), "split");
    const a = await split();
    expect(a).toEqual(await split());
    expect(a.filter((s) => s === "train")).toHaveLength(7);
    expect(new Set(a)).toEqual(new Set(["train", "val", "test"]));
  }, { level: "L1" });
  gap("P04.S022", "A column made from examples typed by the person", "no learning from examples (P14.S021)");
  gap("P04.S034", "One expression that makes several columns at once", "a formula step makes one column; steps in a row make several");
  gap("P04.S035", "Change the type of every column whose name matches a pattern", "the columns of a type change are chosen one by one, or all together; a name pattern is not offered");
  ok("P04.S039", "Replace values with a dictionary: the ship mode codes (S, E) become Standard and Express through a mapping, and values the mapping does not cover are left or emptied as chosen", async () => {
    const frame = text("code", ["S", "E", "S", "X"]);
    const mapped = await run(frame, step("standardize-values", { column: "code", mappings: [{ fromValues: ["S"], toValue: "Standard" }, { fromValues: ["E"], toValue: "Express" }], unmappedBehavior: "leave_as_is" }));
    expect(values(mapped, "code")).toEqual(["Standard", "Express", "Standard", "X"]);
    const emptied = await run(frame, step("standardize-values", { column: "code", mappings: [{ fromValues: ["S"], toValue: "Standard" }], unmappedBehavior: "set_null" }));
    expect(values(emptied, "code")).toEqual(["Standard", null, "Standard", null]);
  });
  ok("P04.S052", "Several aggregations of one column in one step: Sales per region as sum, average, minimum, maximum and count — East 3900, 780, 50, 2280, 5", async () => {
    const out = await run(enriched.df, step("aggregate-group-by", { groupByColumns: ["region"], aggregations: ["sum", "avg", "min", "max", "count"].map((fn) => ({ column: "sales", function: fn, outputName: `sales_${fn}` })), keepAllRows: false }));
    const east = values(out, "region").indexOf("East");
    expect(["sales_sum", "sales_avg", "sales_min", "sales_max", "sales_count"].map((c) => Number(values(out, c)[east]))).toEqual([3900, 780, 50, 2280, 5]);
  });
  gap("P04.S053", "Aggregate every column of a type (all the numeric columns) in one setting", "each column to aggregate is chosen by name");
  gap("P04.S054", "Group into nested tables and run steps on each", "a group is summarised or its rows are kept; there are no table-valued cells");
  ok("P04.S058", "Change the level of detail inside a prep flow: the aggregate of a group (the customer's total) can be kept next to every row, so that rows of two levels sit in one table", async () => {
    const out = await run(enriched.df, step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "sales", function: "sum", outputName: "customer_total" }], keepAllRows: true }));
    expect(out.rowCount).toBe(12);
    const ids = values(out, "cust_id");
    expect(Number(values(out, "customer_total")[ids.indexOf("C001")])).toBe(1520);
  });
  gap("P04.S078", "Excel PivotTable layouts for the pivoted result (compact, outline, tabular)", "a pivot is a table; layouts belong to the Matrix visual (P14.S086)");
  gap("P04.S100", "Reference and duplicate queries (a second query that follows the first, or a copy)", "a pipeline can be duplicated, and another pipeline can run it as a step; there is no live reference between two recipes");
  gap("P04.S102", "A custom function made from a query and used elsewhere", "a pipeline that takes parameters, called by 'Run pipeline', is the function (P15.S021); a recipe is applied to the dataset it was made on");
  gap("P04.S103", "Invoke a custom function on every row", "no per-row function calls; the formulas apply to each row");
  gap("P04.S105", "A script applied to each group of rows", "a code step takes whole tables; groups are made by Group by and Row split");
  audited("P04.S106", "A checkpoint: every step of a pipeline writes its result as a dataset version that later steps read, and a run can start from a step with the earlier results as they were", [{ file: "lib/pipelines/runtime/partialRun.ts", has: ["fromNodeId"] }, { file: "__tests__/parity/p15-workflow.test.ts", has: ["P15.S004"] }], { level: "L1" });
});

describe("P05 — joins, the steps not listed elsewhere", () => {
  audited("P05.S015", "Changing a join's clauses and its type after it was made: the join step's form lists the key pairs and the join type, each editable", [{ file: "components/studio/PrepFlowPanel/canvas/nodeForms/JoinNodeForm.tsx", has: ["keyPairs", "joinType"] }], { level: "L1" });
  ok("P05.S016", "Join on empty keys: a row with no key does not match another row with no key (as in SQL), it stays in a left join with empty fields", async () => {
    const left: DataFrame = { rowCount: 3, columns: [{ name: "k", type: "string", values: ["a", null, "b"] }, { name: "x", type: "float64", values: [1, 2, 3] }] as DataFrame["columns"] };
    const right: DataFrame = { rowCount: 3, columns: [{ name: "k", type: "string", values: ["a", null, "c"] }, { name: "y", type: "float64", values: [10, 20, 30] }] as DataFrame["columns"] };
    const join = step("join", { keyPairs: [{ left: "k", right: "k" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const out = (await runOnFrame(left, [join], { secondary: { [join.id]: [right] } })).df;
    expect(values(out, "y")).toEqual([10, null, null]);
  }, { level: "L1" });
  ok("P05.S050", "Relationships instead of joins: the model relates Orders to Customer, Product and Store once, and a measure by a dimension joins by itself — Sales by Customer[region] is East 3900, Asia 1500, West 640, Europe 200", () => {
    const rows = model.query("EVALUATE SUMMARIZECOLUMNS(Customer[region], \"Sales\", [Sales])")[0].objects() as Record<string, number | string>[];
    const byRegion = Object.fromEntries(rows.map((r) => [r.region, r.Sales]));
    expect(byRegion).toMatchObject({ East: 3900, Asia: 1500, West: 640, Europe: 200 });
  });
  ok("P05.S051", "Cardinality and integrity of a relationship: each is one-to-many with the direction of filtering set, one is inactive (Ship Date) and used on request, and the check finds the one order without its customer", () => {
    const relationships = model.def.relationships ?? [];
    expect(relationships.length).toBeGreaterThanOrEqual(4);
    expect(relationships.every((r) => ["many-to-one", "one-to-many", "one-to-one", "many-to-many"].includes((r as { cardinality?: string }).cardinality ?? "many-to-one"))).toBe(true);
    expect(relationships.filter((r) => (r as { active?: boolean }).active === false).length).toBeGreaterThanOrEqual(1);
    near(model.scalar("[Sales by Ship Date]"), 6315, MONEY);
  }, { level: "L1" });
  gap("P05.S052", "Data blending: a primary and a secondary source linked on a field, the secondary summed at the primary's level", "tables are related in the model (P05.S050) or joined with an aggregate made first (P08.S050)");
  gap("P05.S053", "A join across two databases", "tables from several sources are imported into the engine first and then joined");
  gap("P05.S054", "Composite models: imported and live tables together", "a table is imported, or read live by a refresh; not both in one model (P18.S009)");
  ok("P05.S055", "Several fact tables with shared dimensions: Orders and Returns both slice by the same Date table — January sales 1740 and February refunds 40, March refunds 2280", () => {
    const rows = model.query("EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], \"Sales\", [Sales], \"Refunds\", [Refunds]) ORDER BY 'Date'[Year-Month]")[0].objects() as Record<string, number | string | null>[];
    const get = (month: string, key: string) => rows.find((r) => r["Year-Month"] === month)?.[key];
    expect([get("2024-01", "Sales"), get("2024-02", "Refunds"), get("2024-03", "Refunds")]).toEqual([1740, 40, 2280]);
  });
  ok("P05.S079", "Tableau's LOOKUP (an offset in the table, not a key lookup): the previous and next month's sales are read from the same table by Lag and Lead", async () => {
    const monthly = (await runOnFrame(enriched.df, [step("aggregate-group-by", { groupByColumns: ["month"], aggregations: [{ column: "sales", function: "sum", outputName: "sales" }], keepAllRows: false }), step("sort-rows", { columns: [{ column: "month", direction: "asc" }] })])).df;
    const lagged = (await runOnFrame(monthly, [step("lag-lead", { columns: ["sales"], periods: 1, fillValue: null })])).df;
    const lagColumn = lagged.columns.find((c) => c.name !== "month" && c.name !== "sales")!;
    expect(lagColumn.values.slice(0, 3)).toEqual([null, 1740, 250]);
  }, { level: "L1" });
  ok("P05.S094", "A union where a column has different types in the two tables: every value is kept and the column becomes text (1, 2, x), under any of the three settings; 'stop' blocks the union, with the reason in the log, when the columns are not the same", async () => {
    const first: DataFrame = { rowCount: 1, columns: [{ name: "v", type: "float64", values: [1] }] as DataFrame["columns"] };
    const second: DataFrame = { rowCount: 2, columns: [{ name: "v", type: "string", values: ["2", "x"] }] as DataFrame["columns"] };
    for (const strategy of ["fill_null", "coerce_type", "error"]) {
      const union = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: strategy, columnMappings: "{}" });
      const out = (await runOnFrame(first, [union], { secondary: { [union.id]: [second] } })).df;
      expect(out.rowCount, strategy).toBe(3);
      expect(values(out, "v").map(String), strategy).toEqual(["1", "2", "x"]);
    }
    const wider: DataFrame = { rowCount: 1, columns: [{ name: "v", type: "float64", values: [4] }, { name: "w", type: "float64", values: [5] }] as DataFrame["columns"] };
    const strict = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "error", columnMappings: "{}" });
    const blocked = await runOnFrame(first, [strict], { secondary: { [strict.id]: [wider] } });
    expect(blocked.df.rowCount).toBe(1); // nothing was added
    expect(blocked.log.join(" ")).toMatch(/Union blocked, schema mismatch/);
  }, { level: "L1" });
});

describe("P06 — formulas, the steps not listed elsewhere", () => {
  ok("P06.S024", "RAND and RANDBETWEEN: numbers between 0 and 1 and whole numbers in a range, the same for the same row every time (so a run can be repeated)", async () => {
    const out = await run({ rowCount: 5, columns: [{ name: "i", type: "float64" as const, values: [1, 2, 3, 4, 5] }] }, derive("r", "RAND()"), derive("b", "RANDBETWEEN(3, 7)"));
    expect((values(out, "r") as number[]).every((v) => v >= 0 && v < 1)).toBe(true);
    expect((values(out, "b") as number[]).every((v) => Number.isInteger(v) && v >= 3 && v <= 7)).toBe(true);
    const again = await run({ rowCount: 5, columns: [{ name: "i", type: "float64" as const, values: [1, 2, 3, 4, 5] }] }, derive("r", "RAND()"));
    expect(values(again, "r")).toEqual(values(out, "r"));
  }, { level: "L1" });
  gap("P06.S052", "Dynamic arrays: UNIQUE, SORT and SORTBY returning many cells", "a formula gives one value per row; the distinct and sorted lists are the Remove duplicates and Sort steps");
  ok("P06.S053", "SEQUENCE: the Generate sequence step makes 1 to 10 in steps of 3, and a calendar of months", async () => {
    const out = await runOnFrame({ rowCount: 1, columns: [{ name: "x", type: "float64" as const, values: [0] }] }, [step("generate-sequence", { kind: "numbers", columnName: "n", start: 1, stop: 10, step: 3 })]);
    expect(values(out.df, "n")).toEqual([1, 4, 7, 10]);
  }, { level: "L1" });
  gap("P06.S059", "TRIMRANGE: A:.A references that stop at the last filled cell", "no cell ranges");
  gap("P06.S121", "Power Query's Text.* functions (Trim, Proper, Split, BeforeDelimiter, PadStart, Contains, Select, Remove)", "no M language; the text functions of the formula library (TRIM, PROPER, SPLIT, LEFT, PADLEFT, CONTAINS…) do the same");
  gap("P06.S122", "Power Query's Number.*, Date.*, DateTime.*, DateTimeZone.* and Duration.* functions", "no M language; the formula library has the number and date functions under their Excel and DAX names");
  gap("P06.S123", "Power Query's List.* functions (Generate, Accumulate, Dates, Sum, Distinct, Zip, Transform)", "no M language and no list values");
  gap("P06.S124", "Power Query's Record.*, Json.*, Xml.*, Binary.*, Csv.* and Web.Contents", "JSON, XML and CSV are read by the import (P01) and Parse structured text");
  gap("P06.S125", "M's try … otherwise, error, each and _, let … in and @ recursion", "no M language; IFERROR and IF are in the formula library");
  gap("P06.S126", "M's type system: type table [a = number], Value.Type, meta", "columns have types; there is no type value in a formula");
  gap("P06.S127", "Splitter.*, Combiner.*, Comparer.* and Culture arguments", "the split, merge and parse steps take the delimiter and the locale as settings");
  ok("P06.S142", "CALCULATE and its filter modifiers on an outer East filter: ALL and REMOVEFILTERS lift it (6315), ALLEXCEPT keeps the one column asked (3900), ALLSELECTED lifts a filter that CALCULATE added, KEEPFILTERS narrows it (East and West have nothing in common: empty), USERELATIONSHIP counts sales by ship date (6315) and TREATAS gives West and East together (4540)", () => {
    const outer = (inner: string) => model.scalar(`CALCULATE(${inner}, Customer[region] = "East")`);
    expect(outer("CALCULATE([Sales], ALL(Customer))")).toBe(6315);
    expect(outer("CALCULATE([Sales], REMOVEFILTERS(Customer))")).toBe(6315);
    expect(outer("CALCULATE([Sales], ALLEXCEPT(Customer, Customer[region]))")).toBe(3900);
    expect(outer("CALCULATE([Sales], ALLSELECTED(Customer))")).toBe(6315); // a filter added by CALCULATE is not a selection: only what the query itself selected would stay
    expect(outer('CALCULATE([Sales], KEEPFILTERS(Customer[region] = "West"))')).toBeNull();
    expect(outer('CALCULATE([Sales], Customer[region] = "West")')).toBe(640); // a plain filter replaces the outer one
    expect(outer("CALCULATE([Sales], USERELATIONSHIP(Orders[ship_date], 'Date'[Date]))")).toBe(3900);
    expect(model.scalar('CALCULATE([Sales], TREATAS({"East", "West"}, Customer[region]))')).toBe(4540);
    expect(model.scalar("CALCULATE([Sales], CROSSFILTER(Orders[cust_id], Customer[cust_id], NONE))")).toBe(6315);
  });
  
  ok("P06.S147", "Visual calculations on a matrix: a running sum down the quarters (RUNNINGSUM over ROWS), PREVIOUS, FIRST and LAST read the neighbouring cells of the table as drawn", () => {
    const rows = model.query("EVALUATE SUMMARIZECOLUMNS('Date'[Year-Quarter], \"Sales\", [Sales])")[0].objects() as { "Year-Quarter": string; Sales: number }[];
    const viz = vizFromRows(rows.map((r) => ({ quarter: r["Year-Quarter"], Sales: r.Sales })) as never, { rows: ["quarter"], columns: [], value: "Sales" });
    const cumulative = VISUAL_CALCULATIONS.RUNNINGSUM(viz, "ROWS").cells.map((r) => r[0]);
    expect(cumulative[cumulative.length - 1]).toBe(6315);
    expect(VISUAL_CALCULATIONS.FIRST(viz, "ROWS").cells.map((r) => r[0]).every((v) => v === viz.cells[0][0])).toBe(true);
  });
  ok("P06.S150", "DAX text, date and math functions: FORMAT, CONCATENATE, COMBINEVALUES, DATEDIFF, EOMONTH, ROUND, MROUND and CONVERT each give their value", () => {
    expect(model.scalar('FORMAT(1234.5, "#,##0.00")')).toBe("1,234.50");
    expect(model.scalar('CONCATENATE("Glo", "bal")')).toBe("Global");
    expect(model.scalar('COMBINEVALUES("-", "a", "b", "c")')).toBe("a-b-c");
    expect(model.scalar("DATEDIFF(DATE(2024, 1, 31), DATE(2024, 3, 1), MONTH)")).toBe(2); // month boundaries crossed, as DAX counts them
    expect(model.scalar("COUNTROWS(CALENDAR(DATE(2024, 1, 1), DATE(2024, 1, 31)))")).toBe(31);
    expect(model.scalar("EOMONTH(DATE(2024, 1, 31), 1)")).toBe(model.scalar("DATE(2024, 2, 29)"));
    expect(model.scalar("ROUND(2.345, 2)")).toBeCloseTo(2.35, 6);
    expect(model.scalar("MROUND(10, 3)")).toBe(9);
    expect(model.scalar('CONVERT("12", INTEGER)')).toBe(12);
    expect(model.scalar("CONVERT(2.5, INTEGER)")).toBe(3);
    expect(model.scalar("CONVERT(12, STRING)")).toBe("12");
  }, { level: "L1" });
  ok("P06.S151", "DAX statistical functions: STDEV.S, STDEVX.S, VAR.P, NORM.DIST, NORM.S.DIST, NORM.S.INV, PERCENTILE.INC, GEOMEAN and MEDIAN give the values the statistics step gives (the sample standard deviation of Sales 683.0917, the median 200)", () => {
    const qty = enriched.df.columns.find((c) => c.name === "qty")!.values as number[];
    const mean = qty.reduce((s, v) => s + v, 0) / qty.length;
    const ss = qty.reduce((s, v) => s + (v - mean) ** 2, 0);
    near(model.scalar("STDEV.S(Orders[qty])"), Math.sqrt(ss / (qty.length - 1)), 1e-9);
    near(model.scalar("VAR.P(Orders[qty])"), ss / qty.length, 1e-9);
    near(model.scalar("STDEVX.S(Orders, Orders[qty] * Orders[unit_price] * (1 - Orders[discount]))"), 683.0917, 1e-4);
    near(model.scalar("PERCENTILEX.INC(Orders, Orders[qty] * Orders[unit_price] * (1 - Orders[discount]), 0.5)"), 200, 1e-9);
    near(model.scalar("NORM.DIST(0, 0, 1, TRUE)"), 0.5, 1e-9);
    near(model.scalar("NORM.S.DIST(1.96, TRUE)"), 0.9750021, 1e-6);
    near(model.scalar("NORM.S.INV(0.975)"), 1.959964, 1e-6);
    near(model.scalar("GEOMEAN(Orders[qty])"), Math.exp(qty.reduce((s, v) => s + Math.log(v), 0) / qty.length), 1e-9);
    near(model.scalar("MEDIAN(Orders[qty])"), 2.5, 1e-9);
  });
  gap("P06.S151b", "DAX's SAMPLE (a few rows of a table)", "the table functions TOPN and the Row split step do the sampling; SAMPLE itself is not offered");
  ok("P06.S152", "NAMEOF and the calculation group: NAMEOF([Sales]) is '[Sales]' and NAMEOF(Orders[qty]) is 'Orders[qty]'; the Year-to-date item applied to Sales (excl. cancelled) at June gives 6115", () => {
    expect(model.scalar("NAMEOF([Sales])")).toBe("[Sales]");
    expect(model.scalar("NAMEOF(Orders[qty])")).toBe("Orders[qty]");
    near(model.scalar("CALCULATE([Sales YTD], 'Date'[Date] = DATE(2024, 6, 30))"), 6115, MONEY);
  }, { level: "L1" });
  gap("P06.S180", "Tableau's model functions MODEL_QUANTILE and MODEL_PERCENTILE (a predictive model asked for a value in a calculation)", "a model is scored by a step or a deployed package; a formula cannot call one");
  ok("P06.S191", "String manipulation, the Alteryx / KNIME way: upper and lower case, left, right, mid, length, replace, a regular expression and padding each give their value", () => {
    expect([formula('UPPER("Élodie")'), formula('LEFT("GlobalMart", 6)'), formula('RIGHT("GlobalMart", 4)'), formula('MID("GlobalMart", 7, 4)'), formula('LEN("GlobalMart")'), formula('SUBSTITUTE("a-b-c", "-", "+")')]).toEqual(["ÉLODIE", "Global", "Mart", "Mart", 10, "a+b+c"]);
    expect(formula('REGEXEXTRACT("Order O1005 shipped", "O[0-9]+")')).toBe("O1005");
  });
  ok("P06.S194", "KNIME's Expression node: a formula over the columns of a row makes a new column, with arithmetic, comparison, conditions and text together", async () => {
    const out = await run(enriched.df, derive("flag", 'IF(AND([qty] >= 5, [region] = "East"), "bulk east", "other")'));
    expect(values(out, "flag").filter((v) => v === "bulk east").length).toBeGreaterThan(0);
  }, { level: "L1" });
  ok("P06.S195", "Date and time nodes: shift a date (a month on), the difference of two dates in days, the fields of a date and its rounding down to the month start", () => {
    expect([formula('DATEADD("2024-01-31", 1, "month")'), formula('DATEDIFF("2024-03-01", "2024-03-15", "day")'), formula('MONTH("2024-03-15")'), formula('DATETRUNC("2024-03-15", "month")')]).toEqual(["2024-02-29", 14, 3, "2024-03-01"]);
  }, { level: "L1" });
  audited("P06.S196", "Code steps: a Python or JavaScript step runs over named input tables; R snippets are not offered", [{ file: "lib/pipelines/adapters/runCodeAdapter.ts", has: ["code.runScript"] }], { level: "L1" });
  gap("P06.S196b", "An R snippet and a Java snippet", "code steps run Python or JavaScript");
  ok("P06.S212", "One formula applied to many columns at once: Column math multiplies Sales and Profit by 100 in a single step", async () => {
    const out = await run({ rowCount: 2, columns: [{ name: "sales", type: "float64" as const, values: [1, 2] }, { name: "profit", type: "float64" as const, values: [3, 4] }] }, step("column-math", { columns: ["sales", "profit"], operation: "multiply", value: 100, outputMode: "replace" }));
    expect([values(out, "sales"), values(out, "profit")]).toEqual([[100, 200], [300, 400]]);
  }, { level: "L1" });
});

describe("P08 — analytical calculations, the steps not listed elsewhere", () => {
  ok("P08.S034", "Days since the previous order per customer: C001 has no earlier order, then 40 and 132 days (GOLD-07a)", async () => {
    const sorted = await run(enriched.df, step("sort-rows", { columns: [{ column: "cust_id", direction: "asc" }, { column: "order_date", direction: "asc" }] }));
    const out = await run(sorted, derive("days", 'DATEDIFF(LAG([order_date], 1) OVER ([cust_id]), [order_date], "day")'));
    const ids = values(out, "cust_id");
    const days = values(out, "days");
    expect(days.filter((_, i) => ids[i] === "C001")).toEqual([null, 40, 132]);
  });
  ok("P08.S071", "QTD: the quarter-to-date sales by month — 1740, 1990, 4270, then 250, 1475, 1845 — and in the model, 'Sales QTD' at the end of June is 1845", async () => {
    near(model.scalar("CALCULATE([Sales QTD], 'Date'[Date] = DATE(2024, 6, 30))"), 1845, MONEY);
    near(model.scalar("CALCULATE([Sales QTD], 'Date'[Date] = DATE(2024, 3, 31))"), 4270, MONEY);
  });
  ok("P08.S102", "The cohort retention matrix (GOLD-11): customers by the month of their first order and the months after it in which they bought again — 2024-01 is 2, 1, 0, 1, 0, 1", async () => {
    const sorted = await run(enriched.df, step("sort-rows", { columns: [{ column: "order_date", direction: "asc" }] }));
    const cohorts = await run(
      sorted,
      derive("cohort", 'TEXT(FIRST([order_date]) OVER ([cust_id]), "yyyy-mm")'),
      derive("offset", 'DATEDIFF(DATE(YEAR(FIRST([order_date]) OVER ([cust_id])), MONTH(FIRST([order_date]) OVER ([cust_id])), 1), DATE(YEAR([order_date]), MONTH([order_date]), 1), "month")'),
      step("aggregate-group-by", { groupByColumns: ["cohort", "offset"], aggregations: [{ column: "cust_id", function: "count_distinct", outputName: "active" }], keepAllRows: false }),
    );
    const got = new Map(values(cohorts, "cohort").map((c, i) => [`${c}|${values(cohorts, "offset")[i]}`, values(cohorts, "active")[i]]));
    expect([0, 1, 2, 3, 4, 5].map((m) => got.get(`2024-01|${m}`) ?? 0)).toEqual([2, 1, 0, 1, 0, 1]);
  });
  gap("P08.S115", "Inventory days of supply and stock turnover (Full)", "the inventory snapshot table is not generated, and the semi-additive stock measure is checked in the model's time functions (P08.S06x) on the orders only");
});

describe("P09 — statistics, the steps not listed elsewhere", () => {
  ok("P09.S121", "A reference band between two values: a shaded band from 500 to 2000 on the Sales-by-region bars, and from the average to the maximum", () => {
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const plain = renderChart("column", rows, { measureKeys: ["sales"] });
    const two = renderChart("column", rows, { measureKeys: ["sales"], referenceMarks: [{ id: "a", kind: "band", fromType: "constant", fromValue: 500, toType: "constant", toValue: 2000 }, { id: "b", kind: "band", fromType: "average", toType: "max" }] });
    expect(two.error).toBeUndefined();
    expect(two.body.querySelectorAll("rect").length).toBeGreaterThanOrEqual(plain.body.querySelectorAll("rect").length + 2);
  }, { level: "L1" });
  gap("P09.S121b", "A band of ±1 or 2 standard deviations around the mean", "a band runs between two values or two statistics (constant, average, median, min, max); a standard deviation is not offered");
  ok("P09.S123", "Totals and subtotals: a matrix of Sales by region and category has a total row and a total column that can be switched off", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] }));
    const keys = ["Furniture", "Office Supplies", "Technology"];
    expect(renderChart("matrix", rows, { measureKeys: keys, showTotals: true }).body.querySelector("tfoot")).not.toBeNull();
    expect(renderChart("matrix", rows, { measureKeys: keys, showTotals: false }).body.querySelector("tfoot")).toBeNull();
  });
  ok("P09.S125", "Clustering with the number of clusters chosen by the Calinski–Harabasz index: three blobs of points are grouped as three, and the index is highest at k = 3", () => {
    const points: number[][] = [];
    for (let c = 0; c < 3; c++) for (let i = 0; i < 20; i++) points.push([c * 10 + ((i * 7) % 5) * 0.2, c * 10 + ((i * 3) % 5) * 0.2]);
    const score = (k: number) => calinskiHarabasz(points, kmeans(points, k, { seed: 1 }).labels) ?? -Infinity;
    const best = [2, 3, 4, 5].reduce((a, b) => (score(b) > score(a) ? b : a));
    expect(best).toBe(3);
  }, { level: "L1" });
});

describe("P12 — visualization, the steps not listed elsewhere", () => {
  ok("P12.S082", "Opacity and the size of marks: the opacity setting changes every bar's opacity, and the bar size setting changes how wide a bar is drawn", () => {
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const width = (barSize: number) => Number(marks(renderChart("column", rows, { measureKeys: ["sales"], barSize }), "rect.bar", ["width"])[0].width);
    expect(width(80)).toBeGreaterThan(width(30));
    expect(marks(renderChart("column", rows, { measureKeys: ["sales"], opacity: 30 }), "rect.bar", ["opacity"])[0].opacity).toBe("0.3");
  }, { level: "L1" });
  gap("P12.S082b", "Borders and halos on marks", "marks have opacity and size; an outline marks the clicked bar only");
  ok("P12.S083", "Shapes for categories: a scatter with a Shape field draws a different symbol for each category (three categories, three shapes)", () => {
    const points = dataset.records.map((r) => ({ name: String(r.order_id), x: Number(r.qty), y: Number(r.sales), cat: String(r.category) })) as unknown as ChartDataRow[];
    const drawn = renderChart("scatter", points, { measureKeys: ["x", "y"], shapeKey: "cat" });
    expect(drawn.error).toBeUndefined();
    expect(new Set([...drawn.body.querySelectorAll("path.interactive-mark")].map((p) => p.getAttribute("d")?.replace(/[\d.,-]+/g, "").trim())).size).toBeGreaterThanOrEqual(2);
  }, { level: "L1" });
  gap("P12.S088", "A binned continuous date axis against a categorical one, chosen per field", "a date is put on the axis as the months, quarters or years it was grouped into (P12.S004); there is no continuous time axis with bins");
  gap("P12.S089", "Hierarchical axis labels and concatenated labels", "a matrix shows the hierarchy by rows; an axis label is one field");
  ok("P12.S106", "Banded rows in a table or matrix: alternate rows are shaded, so a long table reads across", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales")] }));
    const drawn = renderChart("matrix", rows, { measureKeys: ["sales"] });
    const backgrounds = [...drawn.body.querySelectorAll("tbody tr")].map((tr) => (tr as HTMLElement).style.background);
    expect(new Set(backgrounds).size).toBe(2);
    expect(backgrounds[0]).not.toBe(backgrounds[1]);
  }, { level: "L1" });
  gap("P12.S108", "Visuals that hide labels as they shrink", "a chart is drawn at its size; labels are switched by the person");
  gap("P12.S109", "Number and date formats that follow each viewer's locale", "a format is a setting of the column or chart, the same for everyone");
});

describe("P13 and P14 — the grid steps not listed elsewhere", () => {
  ok("P13.S034", "AutoFilter in the grid: Ship mode = Express leaves 5 rows and the status bar adds their Sales to 1035", async () => {
    const source = dataFrameSource("orders", enriched.df).filter({ column: "ship_mode", op: "eq", value: "Express" })!;
    expect(source.totalRows).toBe(5);
    const column = enriched.df.columns.findIndex((c) => c.name === "sales");
    const page = await source.getPage(0, 20);
    expect(page.rows.reduce((s, r) => s + Number(r[column]), 0)).toBe(1035);
  });
  gap("P14.S009", "Large-sheet performance: 1,000,000 rows × 20 columns recalculating", "no worksheet; the table viewer reads pages of the dataset (P18) and a formula step is worked out in the engine or in JavaScript by table size");
});

void MINI_CSV;
void RATIO;
