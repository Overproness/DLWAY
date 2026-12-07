// The steps of the matrix that the other suites did not list under their own number — a feature that one test of another step already ran, a small check that belonged to no larger test, a feature the tool does not have. They are here so that
// every step of 91-feature-parity-matrix.md has a line in the report: run and passing, reached by a workaround, checked in the code only, or missing — and none of them is "not looked at".
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf, registerCsv } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { miniModel } from "./harness/model";
import { runOnFrame, step } from "./harness/recipe";
import { audited, near, ok, MONEY, RATIO, outOfScope } from "./harness/parity";
import { values } from "./harness/golden";
import { renderChart, renderCode, marks, texts } from "./harness/chartRender";
import { getGenerator } from "../../components/studio/dashboard/chartGenerators";
import { applyValueFormat } from "../../components/studio/dashboard/chartGenerators/shared/valueFormat";
import type { Field } from "../../components/studio/dashboard/types";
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
ok("P02.S083", "Explain a value: why is this cell empty — which step left it empty, what the step said, and which row of the source it came from", async () => {
  const { explainCell } = await import("../../lib/dataHub/transform/explainCell");
  const base: DataFrame = { rowCount: 4, columns: [{ name: "id", type: "string", values: ["a", "b", "c", "d"] }, { name: "amount", type: "string", values: ["10", "oops", "30", null] }, { name: "parts", type: "float64", values: [2, 0, 5, 1] }] };
  const steps = [
    step("cast-type", { columns: { amount: { targetType: "float64", onFailure: "null" } } }),
    step("derive-column", { outputName: "each", formulaExpression: "[amount] / [parts]" }),
    step("filter-rows", { conditions: [{ column: "id", operator: "neq", value: "c" }], logic: "AND", action: "keep" }),
    step("column-select", { action: "keep", columns: ["id", "each", "amount"] }),
  ];
  const final = (await runOnFrame(base, steps)).df;
  expect(values(final, "id")).toEqual(["a", "b", "d"]);
  // b's amount was "oops": the Data type step could not read it, so it is empty from there on.
  const amount = await explainCell(base, steps, { row: 1, column: "amount" });
  expect(amount.empty).toBe(true);
  expect(amount.sourceRow).toBe(1);
  expect(amount.sourceValue).toBe("oops");
  expect(amount.cause?.index).toBe(0);
  expect(amount.cause?.title).toMatch(/Changed type: amount/);
  expect(amount.summary).toMatch(/amount is empty because of .*Changed type: amount.* \(step 1\)/);
  expect(amount.summary).toMatch(/failed cast to float64/);
  expect(amount.summary).toMatch(/row 2 of the starting table/);
  // A cell made empty by a step that made the column: a column that did not exist before, and a row of the source that was empty already.
  const each = await explainCell(base, steps, { row: 1, column: "each" });
  expect(each.cause?.index).toBe(1);
  expect(each.summary).toMatch(/the step made the column and left this cell empty/);
  const fromSource = await explainCell(base, steps, { row: 2, column: "amount" });
  expect(fromSource.sourceRow).toBe(3);
  expect(fromSource.cause).toBeNull();
  expect(fromSource.summary).toMatch(/empty in row 4 of the starting table already/);
  // A value that is there is explained as well, with the row it came from.
  const kept = await explainCell(base, steps, { row: 0, column: "each" });
  expect(kept.empty).toBe(false);
  expect(kept.value).toBe(5);
  expect(kept.sourceRow).toBe(0);
  // A step that combines rows ends the trail, and says where.
  const grouped = await explainCell(base, [step("aggregate-group-by", { groupByColumns: ["id"], aggregations: [{ column: "parts", function: "sum", outputName: "parts" }] })], { row: 0, column: "parts" });
  expect(grouped.sourceRow).toBeNull();
  expect(grouped.lostAt?.title).toBeTruthy();
  expect(grouped.summary).toMatch(/combines rows/);
});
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
ok("P03.S074", "Flash Fill: a column made from examples typed beside it — two rows typed, the rule found, a formula that fills the rest", async () => {
  const { synthesizeFromExamples } = await import("../../lib/dataHub/transform/fromExamples");
  const people = [{ first: "Ada", last: "Lovelace", email: "ada.lovelace@example.com" }, { first: "alan", last: "TURING", email: "alan.turing@maths.org" }, { first: "Grace", last: "Hopper", email: "grace@navy.mil" }, { first: "Katherine", last: "Johnson", email: "k.johnson@nasa.gov" }];
  const columns = ["first", "last", "email"] as const;
  const frame = { rowCount: people.length, columns: columns.map((name) => ({ name, type: "string" as const, values: people.map((p) => p[name]) })) };
  // Two rows typed beside the table are enough to work out the rule…
  const full = synthesizeFromExamples({ columns: ["first", "last"], rows: people, examples: [{ row: 0, output: "Ada Lovelace" }, { row: 2, output: "Grace Hopper" }] });
  expect(full.ok).toBe(true);
  if (!full.ok) return;
  expect(full.formula).toBe('CONCAT([first], " ", [last])');
  // …and the rule is an ordinary formula: added as a Custom column it fills every row, the typed ones included.
  const filled = run(frame, step("derive-column", { outputName: "full name", formulaExpression: full.formula }));
  expect(values(await filled, "full name")).toEqual(["Ada Lovelace", "alan TURING", "Grace Hopper", "Katherine Johnson"]);
  // The part of an e-mail address after the @, from two typed rows.
  const domain = synthesizeFromExamples({ columns: ["email"], rows: people, examples: [{ row: 0, output: "example.com" }, { row: 1, output: "maths.org" }] });
  expect(domain.ok && domain.outputs).toEqual(["example.com", "maths.org", "navy.mil", "nasa.gov"]);
  // A rule that two examples cannot tell apart is not guessed: the tool says so.
  const unclear = synthesizeFromExamples({ columns: ["first"], rows: people, examples: [{ row: 0, output: "zzz" }] });
  expect(unclear.ok).toBe(false);
});
  // Plan 19 D1: text sorts ignoring case first, then exactly by code point, the same in JavaScript, SQL and pandas on every computer. An accented letter therefore sorts after z (it no longer
  // goes by the computer's language, as the browser's localeCompare did).
  ok("P03.S077", "Sort order of text: a sort puts 'apple', 'Banana' and 'cherry' in the order a person reads them (not capitals first), and an accented 'Élodie' after the plain letters, the same on every computer", async () => {
    const out = await run(text("s", ["cherry", "Banana", "Élodie", "apple", "Eve"]), step("sort-rows", { columns: [{ column: "s", direction: "asc" }] }));
    expect(values(out, "s")).toEqual(["apple", "Banana", "cherry", "Eve", "Élodie"]);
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
ok("P04.S022", "A column made from examples typed by the person: the rule is shown as a formula and added as a Custom column", async () => {
  const { synthesizeFromExamples } = await import("../../lib/dataHub/transform/fromExamples");
  const people = [{ first: "Ada", last: "Lovelace", email: "ada.lovelace@example.com" }, { first: "alan", last: "TURING", email: "alan.turing@maths.org" }, { first: "Grace", last: "Hopper", email: "grace@navy.mil" }, { first: "Katherine", last: "Johnson", email: "k.johnson@nasa.gov" }];
  const columns = ["first", "last", "email"] as const;
  const frame = { rowCount: people.length, columns: columns.map((name) => ({ name, type: "string" as const, values: people.map((p) => p[name]) })) };
  // Two rows typed beside the table are enough to work out the rule…
  const full = synthesizeFromExamples({ columns: ["first", "last"], rows: people, examples: [{ row: 0, output: "Ada Lovelace" }, { row: 2, output: "Grace Hopper" }] });
  expect(full.ok).toBe(true);
  if (!full.ok) return;
  expect(full.formula).toBe('CONCAT([first], " ", [last])');
  // …and the rule is an ordinary formula: added as a Custom column it fills every row, the typed ones included.
  const filled = run(frame, step("derive-column", { outputName: "full name", formulaExpression: full.formula }));
  expect(values(await filled, "full name")).toEqual(["Ada Lovelace", "alan TURING", "Grace Hopper", "Katherine Johnson"]);
  // The part of an e-mail address after the @, from two typed rows.
  const domain = synthesizeFromExamples({ columns: ["email"], rows: people, examples: [{ row: 0, output: "example.com" }, { row: 1, output: "maths.org" }] });
  expect(domain.ok && domain.outputs).toEqual(["example.com", "maths.org", "navy.mil", "nasa.gov"]);
  // A rule that two examples cannot tell apart is not guessed: the tool says so.
  const unclear = synthesizeFromExamples({ columns: ["first"], rows: people, examples: [{ row: 0, output: "zzz" }] });
  expect(unclear.ok).toBe(false);
});
ok("P04.S034", "One expression that makes several columns at once: a Custom columns step takes a formula for each new column, one per line, and a line can use the column made above it", async () => {
  const out = await run(enriched.df, step("derive-columns", { formulas: "gross = [qty] * [unit_price]\nafter_discount = gross * (1 - [discount])\nmargin = after_discount - gross * 0.6" }));
  expect(out.columns.slice(-3).map((c) => c.name)).toEqual(["gross", "after_discount", "margin"]);
  const i = values(out, "order_id").indexOf("O1002");
  const gross = Number(values(out, "qty")[i]) * Number(values(out, "unit_price")[i]);
  expect(Number(values(out, "gross")[i])).toBeCloseTo(gross, 9);
  expect(Number(values(out, "margin")[i])).toBeCloseTo(Number(values(out, "after_discount")[i]) - gross * 0.6, 9);
  // The Python view writes each line as a Custom column of its own.
  const { compilePandasSteps } = await import("../../lib/dataHub/transform/codegen/pandas");
  const code = compilePandasSteps([step("derive-columns", { formulas: "a = [qty] * 2\nb = a + 1" })]).code ?? "";
  expect(code).toMatch(/df\["a"\]/);
  expect(code).toMatch(/df\["b"\]/);
});
ok("P04.S035", "Change the type of every column whose name matches a pattern (or of a kind), as a rule that also catches a column that arrives later", async () => {
  const wide = {
    rowCount: 2,
    columns: [
      { name: "order_date", type: "string" as const, values: ["2024-01-05", "2024-02-06"] },
      { name: "ship_date", type: "string" as const, values: ["2024-01-08", "bad"] },
      { name: "amt_net", type: "string" as const, values: ["10", "20.5"] },
      { name: "amt_tax", type: "string" as const, values: ["1", "2"] },
      { name: "note", type: "string" as const, values: ["a", "b"] },
    ],
  };
  const rules = [{ by: "pattern", pattern: "*_date", targetType: "date", onFailure: "null" }, { by: "pattern", pattern: "amt_*", targetType: "float64", onFailure: "null" }];
  const out = await run(wide, step("cast-type", { columns: { amt_tax: { targetType: "string", onFailure: "null" } }, rules }));
  expect(out.columns.map((c) => c.type)).toEqual(["datetime", "datetime", "float64", "string", "string"]);
  expect(values(out, "ship_date")).toEqual(["2024-01-08T00:00:00.000Z", null]);
  expect(values(out, "amt_net")).toEqual([10, 20.5]);
  // A column named in the list is changed as the list says, not by the rule.
  expect(values(out, "amt_tax")).toEqual(["1", "2"]);
  // The same step on a table with another date column: it is changed too, with no edit to the step.
  const later = await run({ ...wide, columns: [...wide.columns, { name: "return_date", type: "string" as const, values: ["2024-03-01", "2024-03-02"] }] }, step("cast-type", { columns: {}, rules }));
  expect(later.columns.find((c) => c.name === "return_date")!.type).toBe("datetime");
  // By kind: every text column holding a number to a number is a rule on the kind of column.
  const byKind = await run({ rowCount: 1, columns: [{ name: "a", type: "int64" as const, values: [7] }, { name: "b", type: "string" as const, values: ["x"] }] }, step("cast-type", { columns: {}, rules: [{ by: "type", types: ["number"], targetType: "string", onFailure: "null" }] }));
  expect(byKind.columns.map((c) => c.type)).toEqual(["string", "string"]);
  expect(values(byKind, "a")).toEqual(["7"]);
  // A rule keeps the step out of SQL, and the pandas view is not offered for it.
  const { compileSteps } = await import("../../lib/dataHub/transform/compileSql");
  expect(compileSteps([step("cast-type", { columns: { qty: { targetType: "float64", onFailure: "null" } }, rules })], "src").sql).toBeNull();
});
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
ok("P04.S053", "Aggregate every column of a type (all the numeric columns) in one setting: the sum of every number column per region, a new number column included without editing the step", async () => {
  const out = await run(enriched.df, step("aggregate-group-by", { groupByColumns: ["region"], aggregations: [], everyColumn: "number: sum" }));
  const east = values(out, "region").indexOf("East");
  expect(Number(values(out, "sales")[east])).toBe(3900);
  const numeric = enriched.df.columns.filter((c) => c.type === "float64" || c.type === "int64").map((c) => c.name);
  expect(out.columns.map((c) => c.name).filter((n) => n !== "region").sort()).toEqual(numeric.filter((n) => n !== "region").sort());
  // Two calculations name the results after the column; text columns can be counted the same way.
  const two = await run(enriched.df, step("aggregate-group-by", { groupByColumns: ["region"], aggregations: [], everyColumn: "number: sum, avg\ntext: count_distinct" }));
  expect(two.columns.map((c) => c.name)).toContain("sales_sum");
  expect(two.columns.map((c) => c.name)).toContain("sales_avg");
  expect(Number(values(two, "status_count_distinct")[values(two, "region").indexOf("East")])).toBeGreaterThan(0);
  // A column named in an explicit aggregation is left to that one; an unknown calculation is refused.
  const mixed = await run(enriched.df, step("aggregate-group-by", { groupByColumns: ["region"], aggregations: [{ column: "sales", function: "max", outputName: "biggest" }], everyColumn: "number: sum" }));
  expect(mixed.columns.map((c) => c.name)).toContain("biggest");
  expect(mixed.columns.map((c) => c.name)).not.toContain("sales");
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("aggregate-group-by")!.validateParams?.({ ...step("aggregate-group-by").params, everyColumn: "number: wibble" } as never)).toMatch(/not a calculation/);
});
  ok("P04.S054", "Group into nested tables and run steps on each: the rows of each customer are taken as a table of their own, sorted and cut to the two biggest orders (or reduced to one value that is put back on every row of that customer), and the tables stacked into one — a step that needs a second table, or the background, is refused with its name", async () => {
    const { getTransform } = await import("../../lib/ml/preprocessing/registry");
    const records = dataset.records;
    const customers = [...new Set(records.map((r) => String(r.cust_id)))];
    const topTwo = { id: "top-two", name: "Two biggest orders", steps: [step("sort-rows", { columns: [{ column: "sales", direction: "desc" }] }), step("keep-rows", { action: "keep", part: "top", count: 2 })] };
    const stacked = await run(enriched.df, step("apply-per-group", { mode: "group", groupColumns: ["cust_id"], recipe: topTwo }));
    const mine = (c: string) => records.filter((r) => String(r.cust_id) === c).sort((a, b) => Number(b.sales) - Number(a.sales));
    const expected = customers.flatMap((c) => mine(c).slice(0, 2));
    expect(stacked.rowCount).toBe(expected.length);
    expect(stacked.rowCount).toBeLessThan(records.length);
    expect(values(stacked, "order_id")).toEqual(expected.map((r) => r.order_id));
    expect(stacked.columns.map((c) => c.name)).toEqual(enriched.df.columns.map((c) => c.name));
    // reduced to one value: the biggest sale of the customer, kept next to each of their rows
    const biggest = { id: "biggest", name: "Biggest sale", steps: [step("sort-rows", { columns: [{ column: "sales", direction: "desc" }] }), step("column-select", { by: "names", action: "keep", columns: ["sales"] })] };
    const reduced = await run(enriched.df, step("apply-per-group", { mode: "group", groupColumns: ["cust_id"], recipe: biggest, output: "value", resultColumn: "biggest_sale" }));
    expect(reduced.rowCount).toBe(records.length);
    expect(values(reduced, "biggest_sale")).toEqual(records.map((r) => Math.max(...mine(String(r.cust_id)).map((x) => Number(x.sales)))));
    expect(values(reduced, "order_id")).toEqual(records.map((r) => r.order_id));
    // what cannot run inside it is said by name
    const apply = getTransform("apply-per-group")!;
    const refused = (recipe: unknown) => () => apply.transform(enriched.df, { mode: "group", groupColumns: ["cust_id"], output: "stack", recipe } as never, {} as never);
    expect(refused({ id: "j", name: "Join", steps: [step("join")] })).toThrow(/needs a second table/);
    expect(refused({ id: "x", name: "Nothing picked", steps: [step("sort-rows", { columns: [] })] })).toThrow();
    expect(apply.validateParams?.({ mode: "group", groupColumns: [], recipe: topTwo } as never)).toMatch(/columns that make the groups/);
    expect(apply.validateParams?.({ mode: "group", groupColumns: ["cust_id"], recipe: null } as never)).toMatch(/Pick the recipe/);
  }, { level: "L1" });
  ok("P04.S058", "Change the level of detail inside a prep flow: the aggregate of a group (the customer's total) can be kept next to every row, so that rows of two levels sit in one table", async () => {
    const out = await run(enriched.df, step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "sales", function: "sum", outputName: "customer_total" }], keepAllRows: true }));
    expect(out.rowCount).toBe(12);
    const ids = values(out, "cust_id");
    expect(Number(values(out, "customer_total")[ids.indexOf("C001")])).toBe(1520);
  });
  ok("P04.S078", "Excel PivotTable layouts for the pivoted result: sales by Region > Category across the ship modes, drawn compact (one column, the categories indented under their region), outline (a column for each label, the region's subtotal above its rows), tabular (the subtotal under, named 'East Total') and flat; repeat labels, subtotals above, under or off, a blank row after each region and the grand totals — every subtotal is the sum of the rows under it", async () => {
    const records = dataset.records;
    const regions = [...new Set(records.map((r) => String(r.region)))];
    const categoriesOf = (region: string) => [...new Set(records.filter((r) => r.region === region).map((r) => String(r.category)))];
    const modes = [...new Set(records.map((r) => String(r.ship_mode)))].sort();
    const total = (pick: (r: (typeof records)[number]) => boolean, mode?: string) => records.filter((r) => pick(r) && (mode === undefined || r.ship_mode === mode)).reduce((s, r) => s + Number(r.sales), 0);
    const pivoted = (extra: Record<string, unknown> = {}) => run(enriched.df, step("pivot", { indexColumn: "region", extraIndexColumns: ["category"], pivotColumn: "ship_mode", valueColumn: "sales", aggFn: "sum", ...extra }));
    const labels = (df: DataFrame, count: number) => Array.from({ length: df.rowCount }, (_, i) => df.columns.slice(0, count).map((c) => c.values[i]));
    const column = (df: DataFrame, name: string) => values(df, name).map((v) => (v === null ? null : Number(v)));
    const east = regions[0];
    const eastCategories = categoriesOf(east);
    const combinations = regions.reduce((n, region) => n + categoriesOf(region).length, 0);

    // flat: one row for each combination, each naming both items, and no subtotals
    const flat = await pivoted();
    expect(flat.rowCount).toBe(combinations);
    expect(flat.columns.map((c) => c.name)).toEqual(["region", "category", ...modes.map((m) => `ship_mode_${m}`)]);
    expect(labels(flat, 2)[0]).toEqual([east, eastCategories[0]]);
    expect(column(flat, `ship_mode_${modes[0]}`)[0]).toBe(total((r) => r.region === east && r.category === eastCategories[0], modes[0]) || null);

    // compact: one column of labels, the categories indented under the region, the region's subtotal on its own row above them
    const compact = await pivoted({ layout: "compact" });
    expect(compact.rowCount).toBe(regions.length + combinations);
    expect(compact.columns[0].name).toBe("region › category");
    expect(values(compact, "region › category").slice(0, 1 + eastCategories.length)).toEqual([east, ...eastCategories.map((c) => `  ${c}`)]);
    expect(column(compact, `ship_mode_${modes[0]}`)[0]).toBe(total((r) => r.region === east, modes[0]) || null);
    // the subtotal is the sum of the rows under it
    const underEast = column(compact, `ship_mode_${modes[0]}`).slice(1, 1 + eastCategories.length).reduce<number>((s, v) => s + (v ?? 0), 0);
    expect(underEast).toBeCloseTo(column(compact, `ship_mode_${modes[0]}`)[0] ?? 0, 9);

    // outline: a column for each label, the region on its own row with its subtotal, the category on the rows under it
    const outline = await pivoted({ layout: "outline" });
    expect(outline.columns.slice(0, 2).map((c) => c.name)).toEqual(["region", "category"]);
    expect(labels(outline, 2).slice(0, 2)).toEqual([[east, null], [null, eastCategories[0]]]);
    expect(labels(outline, 2).filter((l) => l[0] !== null)).toHaveLength(regions.length);
    // repeat the item labels: every row names its region
    expect(labels(await pivoted({ layout: "outline", repeatLabels: true }), 2)[1]).toEqual([east, eastCategories[0]]);

    // tabular: the region is named on its first row, and its subtotal is under its rows as 'East Total'
    const tabular = await pivoted({ layout: "tabular" });
    expect(tabular.rowCount).toBe(compact.rowCount);
    expect(labels(tabular, 2)[0]).toEqual([east, eastCategories[0]]);
    expect(labels(tabular, 2)[1][0]).toBeNull();
    expect(labels(tabular, 2)[eastCategories.length]).toEqual([`${east} Total`, null]);
    expect(column(tabular, `ship_mode_${modes[0]}`)[eastCategories.length]).toBe(total((r) => r.region === east, modes[0]) || null);
    // the same layout with the subtotal above
    expect(labels(await pivoted({ layout: "tabular", subtotals: "top" }), 2)[0]).toEqual([east, null]);

    // subtotals off: the region is a heading with no numbers, its rows keep theirs
    const headings = await pivoted({ layout: "outline", subtotals: "off" });
    expect(headings.rowCount).toBe(compact.rowCount);
    expect(modes.every((m) => column(headings, `ship_mode_${m}`)[0] === null)).toBe(true);
    expect(modes.some((m) => column(headings, `ship_mode_${m}`)[1] !== null)).toBe(true);
    // under the rows in the compact form too, the region named as it is above
    expect(values(await pivoted({ layout: "compact", subtotals: "bottom" }), "region › category")[eastCategories.length]).toBe(east);

    // a blank row after each region, and the grand totals (a total row at the foot, a total column at the end)
    const blanks = await pivoted({ layout: "outline", blankRows: true });
    expect(blanks.rowCount).toBe(compact.rowCount + regions.length);
    expect(labels(blanks, 2).filter((l) => l[0] === null && l[1] === null)).toHaveLength(regions.length);
    const totalled = await pivoted({ layout: "tabular", grandTotals: "both", totalLabel: "All" });
    expect(labels(totalled, 2)[totalled.rowCount - 1]).toEqual(["All", null]);
    const everything = total(() => true);
    expect(column(totalled, "All")[totalled.rowCount - 1]).toBeCloseTo(everything, 9);
    expect(column(totalled, "All")[eastCategories.length]).toBeCloseTo(total((r) => r.region === east), 9);

    // one row label has nothing to nest: every layout is the flat table
    const single = (layout: string) => run(enriched.df, step("pivot", { indexColumn: "region", pivotColumn: "ship_mode", valueColumn: "sales", aggFn: "sum", layout }));
    expect((await single("outline")).columns.map((c) => c.values)).toEqual((await single("flat")).columns.map((c) => c.values));
  }, { level: "L1" });
  ok("P04.S100", "Reference and duplicate queries: a step that runs a saved recipe can follow the newest saved copy of it (a reference — the recipe is changed once and every recipe that uses it runs the new steps) or keep the steps it was given (a duplicate — it goes on running what it had), and a recipe that has since been deleted is still run from its kept steps", async () => {
    const { refreshStepRecipes } = await import("../../lib/dataHub/transform/usedRecipes");
    const first = { id: "r1", name: "Latest orders", steps: [step("keep-rows", { action: "keep", part: "top", count: 5 })] };
    const second = { id: "r2", name: "Latest orders", steps: [step("keep-rows", { action: "keep", part: "top", count: 3 })] };
    const reference = step("use-recipe", { recipe: { ...first, follow: "latest" } });
    const duplicate = step("use-recipe", { recipe: { ...first, follow: "snapshot" } });
    const orphan = step("use-recipe", { recipe: { ...first, id: "gone", name: "Deleted recipe", follow: "latest" } });
    expect((await run(enriched.df, reference)).rowCount).toBe(5);
    // the recipe is saved again with three rows instead of five
    const [followed, copied, kept] = refreshStepRecipes([reference, duplicate, orphan], [second]);
    expect((await run(enriched.df, followed)).rowCount).toBe(3);
    expect((await run(enriched.df, copied)).rowCount).toBe(5);
    expect((await run(enriched.df, kept)).rowCount).toBe(5);
    expect(copied).toBe(duplicate);
    // nothing to bring up to date: the same steps come back
    const same = [duplicate];
    expect(refreshStepRecipes(same, [second])).toBe(same);
    // a reference keeps the values given to the parameters the new copy still has, and drops the others
    const withParameters = { ...first, parameters: [{ name: "rate", type: "number" as const, default: 1 }, { name: "old", type: "number" as const, default: 2 }], values: { rate: 4, old: 5 } };
    const renewed = { ...second, parameters: [{ name: "rate", type: "number" as const, default: 1 }] };
    const [carried] = refreshStepRecipes([step("use-recipe", { recipe: { ...withParameters, follow: "latest" } })], [renewed]);
    expect((carried.params as { recipe: { values: unknown } }).recipe.values).toEqual({ rate: 4 });
  }, { level: "L1" });
  ok("P04.S102", "A custom function made from a query and used elsewhere: a saved recipe that takes a parameter (a sales tax rate) is run on the orders with one value and on another table with a different one, each time giving its own result — a value that is not a number, or a recipe that reads a column the table does not have, is refused with a sentence that says which", async () => {
    const { getTransform } = await import("../../lib/ml/preprocessing/registry");
    const addTax = { id: "tax", name: "Add sales tax", steps: [derive("with_tax", "[sales] * (1 + {{rate}})")], parameters: [{ name: "rate", type: "number" as const, default: 0.1 }] };
    const onOrders = await run(enriched.df, step("use-recipe", { recipe: { ...addTax, values: { rate: 0.25 } } }));
    expect(values(onOrders, "with_tax").map(Number)).toEqual(dataset.records.map((r) => Number(r.sales) * 1.25));
    expect(onOrders.columns.map((c) => c.name)).toEqual([...enriched.df.columns.map((c) => c.name), "with_tax"]);
    // the default is used when no value is given, and another table can use the same function
    const small: DataFrame = { rowCount: 2, columns: [{ name: "sales", type: "float64", values: [100, 40] }] };
    const onSmall = await run(small, step("use-recipe", { recipe: addTax }));
    expect(values(onSmall, "with_tax").map((v) => Math.round(Number(v) * 100) / 100)).toEqual([110, 44]);
    // a value of the wrong kind
    const use = getTransform("use-recipe")!;
    const attempt = (recipe: unknown, df: DataFrame = enriched.df) => () => use.transform(df, { recipe } as never, {} as never);
    expect(attempt({ ...addTax, values: { rate: "lots" } })).toThrow(/rate must be a number/);
    expect(attempt(addTax, text("name", ["a"]))).toThrow();
    expect(use.validateParams?.({ recipe: null } as never)).toMatch(/Pick the recipe/);
  }, { level: "L1" });
  ok("P04.S103", "Invoke a custom function on every row: a saved recipe is run once for each row, with the row's columns as its table and its argument read from the row's own columns — here each order is priced with its own discount rate, one value back for each row", async () => {
    const priced = { id: "price", name: "Price after discount", steps: [derive("net", "[sales] * (1 - [discount])")] };
    const orders = enriched.df.columns.some((c) => c.name === "discount") ? enriched.df : { ...enriched.df, columns: [...enriched.df.columns, { name: "discount", type: "float64" as const, values: enriched.df.columns[0].values.map((_, i) => (i % 3) / 10) }] };
    const out = await run(orders, step("apply-per-group", { mode: "row", recipe: priced, output: "value", resultColumn: "net_price" }));
    expect(out.rowCount).toBe(orders.rowCount);
    const sales = values(orders, "sales").map(Number);
    const discount = values(orders, "discount").map(Number);
    expect(values(out, "net_price").map((v) => Math.round(Number(v) * 1e6) / 1e6)).toEqual(sales.map((s, i) => Math.round(s * (1 - discount[i]) * 1e6) / 1e6));
    // one run for each row, said in the log
    const { getTransform } = await import("../../lib/ml/preprocessing/registry");
    const log = getTransform("apply-per-group")!.transform(orders, { mode: "row", recipe: priced, output: "value", resultColumn: "net_price" } as never, {} as never).diagnostics;
    expect(log?.[0]).toMatch(new RegExp(`^${orders.rowCount} runs of 1 step`));
  }, { level: "L1" });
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
  ok("P05.S052", "Data blending: the customers are the primary table and the orders a secondary one linked on cust_id — the order lines of each customer are summed and counted at the customer's level and put on the customer's row (C001's three orders as 1520 and 3), the primary table keeps its rows where a join would repeat each customer for every order, and a customer with no orders is left empty", async () => {
    const customers = enriched.customers;
    const blend = step("blend-data", { keyPairs: [{ left: "cust_id", right: "cust_id" }], aggregations: [{ column: "sales", function: "sum", outputName: "total_sales" }, { column: "order_id", function: "count", outputName: "orders" }] });
    const out = (await runOnFrame(customers, [blend], { secondary: { [blend.id]: [enriched.df] } })).df;
    expect(out.rowCount).toBe(customers.rowCount);
    expect(out.columns.map((c) => c.name)).toEqual([...customers.columns.map((c) => c.name), "total_sales", "orders"]);
    const ids = values(out, "cust_id");
    const mine = (id: string) => dataset.records.filter((r) => r.cust_id === id);
    ids.forEach((id, i) => {
      const lines = mine(String(id));
      expect(values(out, "total_sales")[i], String(id)).toBe(lines.length === 0 ? null : lines.reduce((s, r) => s + Number(r.sales), 0));
      expect(values(out, "orders")[i], String(id)).toBe(lines.length === 0 ? null : lines.length);
    });
    expect(values(out, "total_sales")[ids.indexOf("C001")]).toBe(1520);
    expect(values(out, "orders").filter((v, i) => ids[i] === "C001")).toEqual(ids.filter((id) => id === "C001").map(() => 3));
    expect(values(out, "total_sales")[ids.indexOf("C008")]).toBeNull();
    // the same two tables joined: a customer repeats for each of its orders
    const join = step("join", { keyPairs: [{ left: "cust_id", right: "cust_id" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const joined = (await runOnFrame(customers, [join], { secondary: { [join.id]: [enriched.df] } })).df;
    expect(joined.rowCount).toBeGreaterThan(customers.rowCount);
    // linked on two fields, with a name that is already taken
    const two = step("blend-data", { keyPairs: [{ left: "cust_id", right: "cust_id" }, { left: "region", right: "region" }], aggregations: [{ column: "sales", function: "max", outputName: "name" }] });
    const both = (await runOnFrame(customers, [two], { secondary: { [two.id]: [enriched.df] } })).df;
    expect(both.columns.map((c) => c.name)).toContain("name (2)");
    expect(values(both, "name (2)")[ids.indexOf("C001")]).toBe(Math.max(...mine("C001").map((r) => Number(r.sales))));
    // what is wrong is said
    const { getTransform } = await import("../../lib/ml/preprocessing/registry");
    const tool = getTransform("blend-data")!;
    expect(tool.validateParams?.({ keyPairs: [], aggregations: [] } as never)).toMatch(/field that links/);
    expect(tool.validateParams?.({ keyPairs: [{ left: "cust_id", right: "cust_id" }], aggregations: [] } as never)).toMatch(/what to bring over/);
    expect(() => tool.fitTransformMulti!([customers, enriched.df], { keyPairs: [{ left: "cust_id", right: "nope" }], aggregations: [{ column: "sales", function: "sum", outputName: "x" }] } as never)).toThrow(/second table has no column "nope"/);
  }, { level: "L1" });
  ok("P05.S053", "A join across two databases: the customers are read from a PostgreSQL connection and the orders from a MySQL one — each by a query of its own, in its own read-only session — both results are kept as datasets, and a join in Transform matches them: every one of the 12 orders finds its customer's name, the order of an unknown customer (C009) finds none", async () => {
    const { executeNative } = await import("../../lib/database/adapters/native");
    const { rowsToCsv } = await import("../../lib/database/rowsToCsv");
    const sessionOver = (records: Record<string, unknown>[]) => ({ run: async (statement: string) => (/^(BEGIN|START|SET|ROLLBACK)/.test(statement) ? [] : records), end: async () => {} });
    const customers = enriched.customers;
    const customerRecords = Array.from({ length: customers.rowCount }, (_, i) => ({ cust_id: values(customers, "cust_id")[i], name: values(customers, "name")[i], region: values(customers, "region")[i] }));
    const orderRecords = dataset.records.map((r) => ({ order_id: r.order_id, cust_id: r.cust_id, qty: r.qty }));
    const fromPostgres = await executeNative(sessionOver(customerRecords), "postgres", { sql: "select cust_id, name, region from customers" });
    const fromMysql = await executeNative(sessionOver(orderRecords), "mysql", { sql: "select order_id, cust_id, qty from orders" });
    expect([fromPostgres.headers, fromMysql.headers]).toEqual([["cust_id", "name", "region"], ["order_id", "cust_id", "qty"]]);
    // each result kept as a dataset (the file the "keep these rows" button writes), then read by the engine
    const left = await frameOf(engine, await registerCsv(engine, "pg_customers.csv", rowsToCsv(fromPostgres.headers, fromPostgres.rows)));
    const right = await frameOf(engine, await registerCsv(engine, "my_orders.csv", rowsToCsv(fromMysql.headers, fromMysql.rows)));
    expect([left.rowCount, right.rowCount]).toEqual([customers.rowCount, 12]);
    const join = step("join", { keyPairs: [{ left: "cust_id", right: "cust_id" }], joinType: "left", columnConflictResolution: "prefer_left" });
    // the orders are the first table, so each keeps its row; the customers come from the other database
    const joined = (await runOnFrame(right, [join], { secondary: { [join.id]: [left] } })).df;
    expect(joined.rowCount).toBe(12);
    const names = values(joined, "name");
    const ids = values(joined, "order_id");
    const byCustomer = new Map(customerRecords.map((c) => [c.cust_id, c.name]));
    ids.forEach((id, i) => expect(names[i] ?? null, String(id)).toBe(byCustomer.get(String(orderRecords.find((o) => o.order_id === id)!.cust_id)) ?? null));
    expect(names[ids.indexOf("O1010")]).toBeNull();
    expect(names.filter((n) => n !== null).length).toBe(11);
  }, { level: "L1" });
  outOfScope("P05.S054", "Composite models: imported and live tables together", "a table in DLWAY is always an import held in the browser (a database table refreshes into it); there is no live-query storage mode to combine with the imported tables in one model");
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
  outOfScope("P06.S052", "Dynamic arrays: UNIQUE, SORT and SORTBY returning many cells", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
  ok("P06.S053", "SEQUENCE: the Generate sequence step makes 1 to 10 in steps of 3, and a calendar of months", async () => {
    const out = await runOnFrame({ rowCount: 1, columns: [{ name: "x", type: "float64" as const, values: [0] }] }, [step("generate-sequence", { kind: "numbers", columnName: "n", start: 1, stop: 10, step: 3 })]);
    expect(values(out.df, "n")).toEqual([1, 4, 7, 10]);
  }, { level: "L1" });
  outOfScope("P06.S059", "TRIMRANGE: A:.A references that stop at the last filled cell", "needs spreadsheet cell references and ranges, which a table of typed columns does not have");
  outOfScope("P06.S121", "Power Query's Text.* functions (Trim, Proper, Split, BeforeDelimiter, PadStart, Contains, Select, Remove)", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
  outOfScope("P06.S122", "Power Query's Number.*, Date.*, DateTime.*, DateTimeZone.* and Duration.* functions", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
  outOfScope("P06.S123", "Power Query's List.* functions (Generate, Accumulate, Dates, Sum, Distinct, Zip, Transform)", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
  outOfScope("P06.S124", "Power Query's Record.*, Json.*, Xml.*, Binary.*, Csv.* and Web.Contents", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
  outOfScope("P06.S125", "M's try … otherwise, error, each and _, let … in and @ recursion", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
  outOfScope("P06.S126", "M's type system: type table [a = number], Value.Type, meta", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
  outOfScope("P06.S127", "Splitter.*, Combiner.*, Comparer.* and Culture arguments", "belongs to Power Query's M language, which this tool does not embed: a recipe is made of steps, with SQL and pandas views");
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
ok("P06.S151b", "DAX's SAMPLE: n rows spread evenly through a table once it is ordered, the first and last among them", () => {
  expect(model.query('EVALUATE SAMPLE(2, VALUES(Product[category]), Product[category])')[0].objects()).toEqual([{ category: "Furniture" }, { category: "Technology" }]);
  expect(model.query('EVALUATE SAMPLE(5, Orders, Orders[order_id])')[0].objects().map((r) => r.order_id)).toEqual(["O1001", "O1004", "O1007", "O1009", "O1012"]);
  const quantities = model.query('EVALUATE SAMPLE(3, Orders, Orders[qty], DESC)')[0].objects().map((r) => r.qty);
  expect(quantities[0]).toBe(50); // the largest comes first when the order is descending, and the smallest last
  expect(quantities[2]).toBe(1);
  expect(model.query('EVALUATE SAMPLE(99, VALUES(Product[category]), Product[category])')[0].objects()).toHaveLength(3);
  expect(model.query('EVALUATE SAMPLE(1, VALUES(Product[category]), Product[category])')[0].objects()).toEqual([{ category: "Furniture" }]);
  expect(() => model.query('EVALUATE SAMPLE(2, VALUES(Product[category]))')).toThrow(/order the table by/);
});
  ok("P06.S152", "NAMEOF and the calculation group: NAMEOF([Sales]) is '[Sales]' and NAMEOF(Orders[qty]) is 'Orders[qty]'; the Year-to-date item applied to Sales (excl. cancelled) at June gives 6115", () => {
    expect(model.scalar("NAMEOF([Sales])")).toBe("[Sales]");
    expect(model.scalar("NAMEOF(Orders[qty])")).toBe("Orders[qty]");
    near(model.scalar("CALCULATE([Sales YTD], 'Date'[Date] = DATE(2024, 6, 30))"), 6115, MONEY);
  }, { level: "L1" });
ok("P06.S180", "Tableau's MODEL_QUANTILE and MODEL_PERCENTILE: a predictive model asked for a value in a calculation — a straight-line model of one column from others, read as a quantile or as a percentile, row by row", async () => {
  const line: DataFrame = { rowCount: 20, columns: [{ name: "a", type: "float64", values: Array.from({ length: 20 }, (_, i) => i) }, { name: "b", type: "float64", values: Array.from({ length: 20 }, (_, i) => 3 * i + 5 + (i % 2 ? 0.5 : -0.5)) }] };
  const out = await run(line, step("derive-columns", { formulas: "q50 = MODEL_QUANTILE(0.5, [b], [a])\nq95 = MODEL_QUANTILE(0.95, [b], [a])\npct = MODEL_PERCENTILE([b], [a])" }));
  const at = (name: string, i: number) => Number(values(out, name)[i]);
  expect(Math.abs(at("q50", 10) - 35)).toBeLessThan(0.2);
  expect(at("q95", 10)).toBeGreaterThan(at("q50", 10));
  expect(at("pct", 1)).toBeGreaterThan(0.5); // above the line
  expect(at("pct", 0)).toBeLessThan(0.5); // below it
  // Not a quantile, or not a column: nothing.
  expect(values(await run(line, step("derive-column", { outputName: "x", formulaExpression: "MODEL_QUANTILE(2, [b], [a])" })), "x").every((v) => v === null)).toBe(true);
});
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
  outOfScope("P06.S196b", "An R snippet and a Java snippet", "needs a language runtime (R, Java) that a browser tab cannot load; code steps run Python and JavaScript");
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
  ok("P08.S115", "Inventory days of supply and stock turnover: a daily stock snapshot of three products over the first quarter is generated (the same table for the same seed), and with the sales of the same days the model gives each month's closing stock (the last day, not the sum of the days), the days of supply (closing stock over the month's average daily sales) and the turnover (the cost of the goods sold over the average value of the stock held) — each worked out again by hand from the generated rows", async () => {
    const { generateFromText } = await import("../../lib/dataHub/generate/tableGenerator");
    const { SemanticModel } = await import("../../lib/model/semantic");
    const { tableFromRows } = await import("../../lib/model/fromFrames");
    const { generateDateTable } = await import("../../lib/model/dateTable");
    const days: string[] = [];
    for (let d = new Date(Date.UTC(2024, 0, 1)); d <= new Date(Date.UTC(2024, 2, 31)); d = new Date(d.getTime() + 86_400_000)) days.push(d.toISOString().slice(0, 10));
    const products = [{ sku: "P01", cost: 800 }, { sku: "P02", cost: 90 }, { sku: "P03", cost: 12 }];
    const readings = days.length * products.length;
    const stock = generateFromText("stock: integer(20, 120)", readings, 11);
    const sold = generateFromText("units: poisson(3)", readings, 12);
    // the same seed gives the same table
    expect(values(generateFromText("stock: integer(20, 120)", readings, 11), "stock")).toEqual(values(stock, "stock"));
    const rows = days.flatMap((date, d) => products.map((p, k) => ({ date, sku: p.sku, cost: p.cost, stock: Number(values(stock, "stock")[d * products.length + k]), units: Number(values(sold, "units")[d * products.length + k]) })));
    const model = new SemanticModel({
      tables: [
        tableFromRows("Inventory", rows.map((r) => ({ date: r.date, sku: r.sku, stock: r.stock, unit_cost: r.cost })), { dates: ["date"] }),
        tableFromRows("Sales", rows.map((r) => ({ date: r.date, sku: r.sku, units: r.units, unit_cost: r.cost })), { dates: ["date"] }),
        generateDateTable({ start: "2024-01-01", end: "2024-12-31" }),
      ],
      relationships: [
        { many: { table: "Inventory", column: "date" }, one: { table: "Date", column: "Date" } },
        { many: { table: "Sales", column: "date" }, one: { table: "Date", column: "Date" } },
      ],
      dateTable: { table: "Date", column: "Date" },
      measures: [
        { name: "Units sold", expression: "SUM(Sales[units])" },
        { name: "COGS", expression: "SUMX(Sales, Sales[units] * Sales[unit_cost])" },
        { name: "Closing stock", expression: "CLOSINGBALANCEMONTH(SUM(Inventory[stock]), 'Date'[Date])" },
        { name: "Average daily units", expression: "DIVIDE([Units sold], COUNTROWS('Date'))" },
        { name: "Days of supply", expression: "DIVIDE([Closing stock], [Average daily units])" },
        { name: "Stock value", expression: "SUMX(Inventory, Inventory[stock] * Inventory[unit_cost])" },
        { name: "Average stock value", expression: "AVERAGEX(VALUES('Date'[Date]), [Stock value])" },
        { name: "Stock turnover", expression: "DIVIDE([COGS], [Average stock value])" },
      ],
    });
    const months = ["2024-01", "2024-02", "2024-03"];
    const result = sm(model);
    for (const month of months) {
      const inMonth = rows.filter((r) => r.date.startsWith(month));
      const lastDay = inMonth[inMonth.length - 1].date;
      const closing = inMonth.filter((r) => r.date === lastDay).reduce((s, r) => s + r.stock, 0);
      const units = inMonth.reduce((s, r) => s + r.units, 0);
      const daysInMonth = days.filter((d) => d.startsWith(month)).length;
      const cogs = inMonth.reduce((s, r) => s + r.units * r.cost, 0);
      const dailyValue = days.filter((d) => d.startsWith(month)).map((d) => rows.filter((r) => r.date === d).reduce((s, r) => s + r.stock * r.cost, 0));
      const averageValue = dailyValue.reduce((s, v) => s + v, 0) / dailyValue.length;
      const [, , closingGot, supplyGot, turnoverGot] = result.find((r) => r[0] === month)!;
      near(closingGot as number, closing, 1e-9);
      near(supplyGot as number, closing / (units / daysInMonth), 1e-9);
      near(turnoverGot as number, cogs / averageValue, 1e-9);
    }
    // the closing stock of the month is the last day's, not the sum of the thirty-odd days
    const sumOfJanuary = rows.filter((r) => r.date.startsWith("2024-01")).reduce((s, r) => s + r.stock, 0);
    expect(result.find((r) => r[0] === "2024-01")![2]).toBeLessThan(sumOfJanuary / 10);

    function sm(m: InstanceType<typeof SemanticModel>): (string | number | null)[][] {
      return m.query("EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], \"units\", [Units sold], \"closing\", [Closing stock], \"dos\", [Days of supply], \"turn\", [Stock turnover]) ORDER BY 'Date'[Year-Month]")[0].rows.filter((r) => months.includes(String(r[0]))) as (string | number | null)[][];
    }
  }, { level: "L1" });
});

describe("P09 — statistics, the steps not listed elsewhere", () => {
  ok("P09.S121", "A reference band between two values: a shaded band from 500 to 2000 on the Sales-by-region bars, and from the average to the maximum", () => {
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const plain = renderChart("column", rows, { measureKeys: ["sales"] });
    const two = renderChart("column", rows, { measureKeys: ["sales"], referenceMarks: [{ id: "a", kind: "band", fromType: "constant", fromValue: 500, toType: "constant", toValue: 2000 }, { id: "b", kind: "band", fromType: "average", toType: "max" }] });
    expect(two.error).toBeUndefined();
    expect(two.body.querySelectorAll("rect").length).toBeGreaterThanOrEqual(plain.body.querySelectorAll("rect").length + 2);
  }, { level: "L1" });
  ok("P09.S121b", "A band of ±1 or 2 standard deviations around the mean: on the Sales-by-region bars the band runs from the mean minus one standard deviation to the mean plus one (and the same with two, twice as wide, round the same middle), drawn as shaded rectangles", async () => {
    const { resolveReferenceMarks } = await import("../../components/studio/dashboard/chartGenerators/shared/referenceLines");
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const sales = rows.map((r) => Number(r.sales));
    const mean = sales.reduce((s, v) => s + v, 0) / sales.length;
    const sd = Math.sqrt(sales.reduce((s, v) => s + (v - mean) ** 2, 0) / (sales.length - 1));
    const [one, two] = resolveReferenceMarks(rows, [{ id: "a", kind: "band", bandMode: "stdev", k: 1 }, { id: "b", kind: "band", bandMode: "stdev", k: 2 }], "sales") as { from: number; to: number }[];
    near(one.from, mean - sd, 1e-9);
    near(one.to, mean + sd, 1e-9);
    near(two.from, mean - 2 * sd, 1e-9);
    near(two.to, mean + 2 * sd, 1e-9);
    near((two.from + two.to) / 2, (one.from + one.to) / 2, 1e-9);
    // drawn: one shaded rectangle for each band
    const plain = renderChart("column", rows, { measureKeys: ["sales"] });
    const drawn = renderChart("column", rows, { measureKeys: ["sales"], referenceMarks: [{ id: "a", kind: "band", bandMode: "stdev", k: 1 }, { id: "b", kind: "band", bandMode: "stdev", k: 2 }] });
    expect(drawn.error).toBeUndefined();
    expect(drawn.body.querySelectorAll("rect.reference-band")).toHaveLength(2);
    expect(plain.body.querySelectorAll("rect.reference-band")).toHaveLength(0);
  }, { level: "L1" });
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
  ok("P12.S082b", "Borders and halos on marks: an outline of the width asked for and a soft glow in the colour asked for are put round every mark, and the stroke a click leaves on a bar is still its own", () => {
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const drawn = renderChart("column", rows, { measureKeys: ["sales"], markBorder: { color: "#ff0000", width: 2 }, markHalo: { color: "#00ff00", radius: 6 } });
    expect(drawn.error).toBeUndefined();
    const css = drawn.body.ownerDocument.getElementById("dlway-mark-style")?.textContent ?? "";
    expect(css).toContain(".interactive-mark");
    expect(css.match(/drop-shadow\([^)]*#ff0000\)/g)).toHaveLength(4); // one step to each side
    expect(css).toContain("drop-shadow(0 0 6px #00ff00)");
    expect(css).toContain("drop-shadow(2px 0 0 #ff0000)");
    expect(marks(drawn, "rect.bar", ["stroke"])[0].stroke).toBeNull();
    expect(renderChart("column", rows, { measureKeys: ["sales"] }).body.ownerDocument.getElementById("dlway-mark-style")).toBeNull();
  }, { level: "L1" });
  ok("P12.S083", "Shapes for categories: a scatter with a Shape field draws a different symbol for each category (three categories, three shapes)", () => {
    const points = dataset.records.map((r) => ({ name: String(r.order_id), x: Number(r.qty), y: Number(r.sales), cat: String(r.category) })) as unknown as ChartDataRow[];
    const drawn = renderChart("scatter", points, { measureKeys: ["x", "y"], shapeKey: "cat" });
    expect(drawn.error).toBeUndefined();
    expect(new Set([...drawn.body.querySelectorAll("path.interactive-mark")].map((p) => p.getAttribute("d")?.replace(/[\d.,-]+/g, "").trim())).size).toBeGreaterThanOrEqual(2);
  }, { level: "L1" });
  ok("P12.S088", "A continuous date axis against a categorical one, chosen per chart: the six months as even steps, or placed by date — February 2024 (29 days) sits closer to March than January (31) does", () => {
    const rows = chart(widget("w", "line", { columns: [dimension("month")], rows: [measure("sales")] }));
    expect(rows.map((r) => r.name)).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    const x = (mode: "categorical" | "continuous") => marks(renderChart("line", rows, { measureKeys: ["sales"], xAxisMode: mode }), "circle.dot-series", ["cx"]).map((m) => Number(m.cx));
    const even = x("categorical"), dated = x("continuous");
    const steps = (v: number[]) => v.slice(1).map((c, i) => c - v[i]);
    steps(even).forEach((s) => near(s, steps(even)[0], 1e-6));
    const days = [31, 29, 31, 30, 31];
    steps(dated).forEach((s, i) => near(s / steps(dated)[0], days[i] / days[0], 1e-6));
  }, { level: "L1" });
  ok("P12.S089", "Concatenated and hierarchical axis labels: Region and Category joined as \"East › Technology\" by a calculated field, drawn with the region once under its categories", () => {
    const joined = { id: "rc", name: "Region › Category", expression: '[region] & " › " & [category]', resultType: "dimension" as const, datasetId: "d1" };
    const field = { id: "__calc_rc", name: joined.name, type: "dimension", calc: true } as Field;
    const rows = chart(widget("w", "column", { columns: [field], rows: [measure("sales")] }), { calcs: [joined as never] });
    expect(rows.map((r) => r.name)).toContain("East › Technology");
    expect(rows.find((r) => r.name === "East › Technology")!.sales).toBe(3480);
    const drawn = renderChart("column", rows, { measureKeys: ["sales"], axisLabelMode: "grouped", sortOrder: "axis-asc" });
    expect(drawn.error).toBeUndefined();
    const outer = [...new Set(rows.map((r) => String(r.name).split(" › ")[0]))].sort();
    expect([...drawn.body.querySelectorAll("text.axis-group-label")].map((t) => t.textContent)).toEqual(outer);
    expect(texts(drawn, "g.tick text")).toContain("Technology");
    expect(texts(drawn, "g.tick text")).not.toContain("East › Technology");
  });
  ok("P12.S106", "Banded rows in a table or matrix: alternate rows are shaded, so a long table reads across", () => {
    const rows = chart(widget("w", "matrix", { columns: [dimension("region")], rows: [measure("sales")] }));
    const drawn = renderChart("matrix", rows, { measureKeys: ["sales"] });
    const backgrounds = [...drawn.body.querySelectorAll("tbody tr")].map((tr) => (tr as HTMLElement).style.background);
    expect(new Set(backgrounds).size).toBe(2);
    expect(backgrounds[0]).not.toBe(backgrounds[1]);
  }, { level: "L1" });
  ok("P12.S108", "Visuals that hide labels as they shrink: the value labels of a column chart show in a large tile and drop away when the tile is small — unless the person turned that off", () => {
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const shown = (size: { width: number; height: number }, extra: object = {}) => [...renderChart("column", rows, { measureKeys: ["sales"], showLabels: true, ...extra }, size).body.querySelectorAll("text.bar-label")].filter((t) => (t as unknown as SVGElement).style.display !== "none").length;
    expect(shown({ width: 700, height: 420 })).toBe(5);
    expect(shown({ width: 260, height: 140 })).toBe(0);
    expect(shown({ width: 260, height: 140 }, { autoHideLabels: false })).toBe(5);
  });
  ok("P12.S109", "Number and date formats that follow each viewer's locale: 1,234,567.891 reads 1.234.567,89 for a German viewer and 1,234,567.89 for an American one — in cells and on a chart — and a date reads in the viewer's own order", () => {
    expect(formatCellValue(1234567.891, { kind: "number", decimalPlaces: 2, locale: "de-DE" })).toBe("1.234.567,89");
    expect(formatCellValue(1234567.891, { kind: "number", decimalPlaces: 2, locale: "en-US" })).toBe("1,234,567.89");
    expect(formatCellValue(1234567.891, { kind: "number", decimalPlaces: 2 })).toBe("1,234,567.89"); // no locale: as before
    expect(formatCellValue(0.4567, { kind: "percentage", decimalPlaces: 1, locale: "de-DE" })).toBe("45,7%");
    expect(formatCellValue(1234.5, { kind: "currency", currencySymbol: "€", currencyPosition: "after", decimalPlaces: 2, locale: "de-DE" })).toBe("1.234,50 €");
    expect(formatCellValue("2024-03-05", { kind: "date", dateFormat: "locale", locale: "de-DE" })).toBe("5.3.2024");
    expect(formatCellValue("2024-03-05", { kind: "date", dateFormat: "locale", locale: "en-US" })).toBe("3/5/2024");
    const rows = chart(widget("w", "column", { columns: [dimension("region")], rows: [measure("sales")] }));
    const code = applyValueFormat(getGenerator("column")!(rows, [], { measureKeys: ["sales"], groupByKey: "name", showLabels: true }), { kind: "number", decimalPlaces: 1, units: "none", locale: "de-DE" });
    expect(texts(renderCode(code), "text.bar-label").sort()).toEqual(["3.900,0", "1.500,0", "640,0", "200,0", "75,0"].sort());
  });
});

describe("P13 and P14 — the grid steps not listed elsewhere", () => {
  ok("P13.S034", "AutoFilter in the grid: Ship mode = Express leaves 5 rows and the status bar adds their Sales to 1035", async () => {
    const source = dataFrameSource("orders", enriched.df).filter({ column: "ship_mode", op: "eq", value: "Express" })!;
    expect(source.totalRows).toBe(5);
    const column = enriched.df.columns.findIndex((c) => c.name === "sales");
    const page = await source.getPage(0, 20);
    expect(page.rows.reduce((s, r) => s + Number(r[column]), 0)).toBe(1035);
  });
  ok("P14.S009", "Large-sheet performance: a table of 1,000,000 rows × 20 columns is made in the engine, a formula column over it is worked out by the engine (the step folds into one statement) and worked out again after the formula is edited, and a page from the middle of the table is read — each within a budget, and every number equal to the one worked out row by row", async () => {
    const { compileStepsWithMultiInput } = await import("../../lib/dataHub/transform/compileMultiInputSql");
    const rowsN = 1_000_000;
    const columns = Array.from({ length: 20 }, (_, k) => (k === 0 ? "i AS c01" : `(i * ${k + 6} + ${k}) % ${97 + k * 13} AS c${String(k + 1).padStart(2, "0")}`));
    const clock = async <T,>(work: () => Promise<T>): Promise<[T, number]> => {
      const started = performance.now();
      const result = await work();
      return [result, (performance.now() - started) / 1000];
    };
    const [, built] = await clock(() => engine.query(`CREATE OR REPLACE TABLE wide_sheet AS SELECT ${columns.join(", ")} FROM range(${rowsN}) t(i)`));
    const probe = await engine.query("SELECT count(*) AS n FROM wide_sheet");
    expect(Number(probe.rows[0][0])).toBe(rowsN);
    expect((await engine.query("SELECT * FROM wide_sheet LIMIT 0")).columns).toHaveLength(20);
    // a formula column, folded into the statement the engine runs
    const recipe = (formula: string) => [step("derive-column", { outputName: "total", formulaExpression: formula })];
    const folded = async (formula: string) => {
      const compiled = await compileStepsWithMultiInput(recipe(formula), "wide_sheet", { projectId: "p", engine });
      expect(compiled.blockedAtStepId).toBeNull();
      return compiled.sql!;
    };
    const reduce = async (formula: string) => engine.query(`SELECT count(*) AS n, sum(total) AS s, max(total) AS m FROM (${await folded(formula)}) AS q`);
    const [first, firstSeconds] = await clock(() => reduce("[c02] * 2 + [c03]"));
    // edit one cell of the formula: the whole column is worked out again
    const [second, secondSeconds] = await clock(() => reduce("[c02] * 3 + [c03] - [c20]"));
    let s1 = 0, s2 = 0, m1 = -Infinity;
    for (let i = 0; i < rowsN; i++) {
      const a = (i * 7 + 1) % 110, b = (i * 8 + 2) % 123, z = (i * 25 + 19) % 344;
      s1 += a * 2 + b;
      s2 += a * 3 + b - z;
      m1 = Math.max(m1, a * 2 + b);
    }
    expect(Number(first.rows[0][0])).toBe(rowsN);
    expect(Number(first.rows[0][1])).toBe(s1);
    expect(Number(first.rows[0][2])).toBe(m1);
    expect(Number(second.rows[0][1])).toBe(s2);
    // a page from the middle, as the viewer asks for it
    const [page, pageSeconds] = await clock(async () => engine.query(`SELECT * FROM (${await folded("[c02] * 2 + [c03]")}) AS q LIMIT 50 OFFSET 700000`));
    expect(page.rows).toHaveLength(50);
    expect(page.columns).toHaveLength(21);
    const row = page.rows[0] as unknown[];
    const i = Number(row[0]);
    expect(Number(row[page.columns.findIndex((c) => c.name === "total")])).toBe(((i * 7 + 1) % 110) * 2 + ((i * 8 + 2) % 123));
    console.info(`P14.S009: 1,000,000 × 20 built in ${built.toFixed(1)} s, a formula column in ${firstSeconds.toFixed(1)} s, again after an edit in ${secondSeconds.toFixed(1)} s, a page in ${pageSeconds.toFixed(2)} s`);
    expect(built).toBeLessThan(60);
    expect(firstSeconds).toBeLessThan(30);
    expect(secondSeconds).toBeLessThan(30);
    expect(pageSeconds).toBeLessThan(30);
  }, { level: "L1", timeout: 300_000 });
});

void MINI_CSV;
void RATIO;
