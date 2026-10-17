// P06 — Calculations and the formula engine, run on GlobalMart Mini: the Excel function library, plus the DAX, Tableau and KNIME ones the formula language can say
// (GOLD-50…59). Every formula and its golden value is in fixtures/formulaCases.ts.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { monthlyFrame, groupsFrame, oneRow } from "./harness/formulaTables";
import { FORMULA_CASES } from "./fixtures/formulaCases";
import { miniModel } from "./harness/model";
import { quickMeasure, quickMeasureProblem } from "../../lib/model/quickMeasures";
import type { SemanticModel } from "../../lib/model/semantic";
import { audited, ok, outOfScope } from "./harness/parity";
import { dataset as dashboardDataset, chart as chartOf, widget as widgetOf, dimension as dimensionOf, asMap as asMapOf, calculated as calculatedOf, calculatedField as calculatedFieldOf } from "./harness/dashboardScene";
import { fieldReference, fieldsFromDrag, insertFields, isFieldDrag, setFieldDrag } from "../../lib/formula/dragFields";
import { planAdHocCalculation } from "../../components/studio/dashboard/adHocCalc";
import { explainFormula } from "../../lib/assist/explain";
import { formatExpression, precedentsOf } from "../../lib/formula/audit";
import { formulaToSql } from "../../lib/formula/sql";
import type { CalculatedField } from "../../components/studio/dashboard/types";
import { runOnFrame, step } from "./harness/recipe";
import { values } from "./harness/golden";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { completionsAt } from "../../lib/formula/autocomplete";
import { getFormulaFunction, signatureOf } from "../../lib/formula/catalog";
import { validateFormula } from "../../lib/formula/validate";
import { aggregateContextFor, augmentRecordsWithCalculatedFields, evalNode, parseExpression } from "../../lib/formula/engine";
import { formulaToPandas } from "../../lib/formula/pandas";
import { sqlProblem } from "../../lib/pipelines/data/sqlStep";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let enriched: Enriched;
let m: SemanticModel;
beforeAll(async () => {
  engine = await openEngine();
  const mini = await loadMini(engine);
  enriched = await enrichedOrders(engine, mini);
  m = await miniModel(engine, mini);
}, 120_000);
const dax = (query: string) => m.query(query)[0].objects();
/** The months of 2024 that have orders (January to June) of a query that gives a Year-Month column. */
const firstHalf = (rows: Record<string, unknown>[]) => rows.filter((r) => String(r["Year-Month"]) >= "2024-01" && String(r["Year-Month"]) <= "2024-06");
afterAll(async () => {
  await engine.close();
});

const tableOf = (over: string | undefined): DataFrame => (over === "monthly" ? monthlyFrame() : over === "groups" ? groupsFrame() : over === "none" ? oneRow() : enriched.df);
const evaluate = (df: DataFrame, formula: string): unknown => {
  const result = evaluateFormulaColumn(df, formula);
  if (result.error) throw new Error(`${formula}: ${result.error}`);
  return result.values[0];
};

describe("P06 Stage B — the Excel function library on Mini (GOLD-50…56)", () => {
  for (const c of FORMULA_CASES) {
    ok(c.id, `${c.group}: ${c.formula}`, () => {
      const got = evaluate(tableOf(c.over), c.formula);
      if (typeof c.expected === "number") {
        expect(typeof got, `${c.formula} gave ${JSON.stringify(got)}`).toBe("number");
        expect(Math.abs((got as number) - c.expected), `${c.formula}: ${got} vs ${c.expected}`).toBeLessThanOrEqual(c.tolerance ?? 1e-4);
      } else expect(got).toBe(c.expected);
    });
  }
});

describe("P06 lookups on the columns of one table", () => {
  const customers = (): DataFrame => enriched.customers;
  ok("P06.S050", "XLOOKUP with a not-found value: C009 → Unknown (GOLD-52)", () => {
    expect(evaluate(customers(), 'XLOOKUP("C009", [cust_id], [name], "Unknown")')).toBe("Unknown");
    expect(evaluate(customers(), 'XLOOKUP("C004", [cust_id], [name], "Unknown")')).toBe("Diana Prince");
  });
  ok("P06.S050", "XLOOKUP match modes: exact or next smaller, wildcard, search from the last", () => {
    const df: DataFrame = { rowCount: 4, columns: [{ name: "k", type: "float64", values: [10, 20, 30, 20] }, { name: "v", type: "string", values: ["a", "b", "c", "d"] }] };
    expect(evaluate(df, "XLOOKUP(25, [k], [v], \"-\", -1)")).toBe("b");
    expect(evaluate(df, "XLOOKUP(20, [k], [v], \"-\", 0, -1)")).toBe("d");
    expect(evaluate(df, 'XLOOKUP("*", [v], [k], 0, 2)')).toBe(10);
  });
  ok("P06.S050", "MATCH and INDEX: the two-step lookup", () => {
    expect(evaluate(customers(), 'INDEX([name], MATCH("C003", [cust_id], 0))')).toBe("Chen Wei");
    expect(evaluate(customers(), 'MATCH("C003", [cust_id], 0)')).toBe(3);
  });
  ok("P06.S050", "LOOKUP: the last value not above it", () => {
    const df: DataFrame = { rowCount: 3, columns: [{ name: "lo", type: "float64", values: [0, 100, 500] }, { name: "band", type: "string", values: ["low", "mid", "high"] }] };
    expect(evaluate(df, "LOOKUP(250, [lo], [band])")).toBe("mid");
  });
  ok("P06.S050", "CHOOSE", () => expect(evaluate(oneRow(), 'CHOOSE(2, "a", "b", "c")')).toBe("b"));

  outOfScope("P06.S050b", "VLOOKUP, HLOOKUP over a table range (VLOOKUP(\"P02\", products, 6, FALSE) → 150)", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
});

describe("P06 Stage A — the formula editor", () => {
  ok("P06.S001", "Autocomplete of functions and columns", () => {
    const functions = completionsAt("SUMI", 4, [{ name: "sales" }]);
    expect(functions?.items.map((i) => i.label)).toEqual(expect.arrayContaining(["SUMIF", "SUMIFS"]));
    const columns = completionsAt("[sa", 3, [{ name: "sales" }, { name: "qty" }]);
    expect(columns?.items.map((i) => i.label)).toEqual(["sales"]);
  });
  ok("P06.S002", "Signature help and documentation for a function", () => {
    expect(signatureOf(getFormulaFunction("XLOOKUP")!)).toBe("XLOOKUP(value, lookup column, return column, [if not found], [match mode], [search mode])");
    expect(getFormulaFunction("T.TEST")?.summary).toMatch(/paired/);
  });
  ok("P06.S003", "Validation as you type: an unknown function and a wrong number of values are named, with an example", () => {
    expect(validateFormula("SUMIFX([a])", ["a"])[0].message).toMatch(/Did you mean SUMIF/);
    expect(validateFormula("LARGE([a])", ["a"])[0].message).toMatch(/LARGE needs 2 values, but has 1.*For example/);
    expect(validateFormula("LARGE([a], 2)", ["a"])).toEqual([]);
  });
  ok("P06.S004", "Comments: // to the end of the line and /* */", () => {
    expect(evaluate(oneRow(), "1 + 2 // three\n + 4 /* four */")).toBe(7);
    expect(evaluate(oneRow(), '"a//b"')).toBe("a//b");
  });
  ok("P06.S007", "Variables inside a formula (LET), each able to use the one before", () => {
    expect(evaluate(oneRow(), "LET(a, 2, b, a * 3, a + b)")).toBe(8);
    expect(() => parseExpression("LET(a, 1)")).toThrow(/pairs/);
  });
  ok("P06.S011", "Errors become empty cells: IFERROR, ISERROR, IFNA; the language has no #DIV/0! or #N/A values", () => {
    expect(evaluate(oneRow(), "ISERROR(1 / 0)")).toBe(true);
    expect(evaluate(oneRow(), "1 / 0")).toBeNull();
  });
  ok("P06.S062", "& joins text, binding looser than + and tighter than a comparison, as in Excel", () => {
    expect(evaluate(oneRow(), '"a" & 1 + 2 & "b"')).toBe("a3b");
    expect(evaluate(oneRow(), '"a" & "b" = "ab"')).toBe(true);
  });
  ok("P06.S065", "Quotes inside a text are doubled, as in Excel", () => {
    expect(evaluate(oneRow(), '"say ""hi"""')).toBe('say "hi"');
  });

  ok("P06.S005", "Drag fields into the editor: a field dragged from the grid's column header or the field list is accepted by the formula box and written [name] at the caret (with a space ahead when it would run into the word before, a selection replaced, several fields separated by commas), while a drag of plain text is left to the box; the drag carries the names under its own type and as text", () => {
    const data = new Map<string, string>();
    const transfer = { types: [] as string[], setData: (t: string, v: string) => (data.set(t, v), void transfer.types.push(t)), getData: (t: string) => data.get(t) ?? "" };
    setFieldDrag(transfer as never, ["Sales", "Order Date"]);
    expect(isFieldDrag(transfer)).toBe(true);
    expect(fieldsFromDrag(transfer)).toEqual(["Sales", "Order Date"]);
    expect(data.get("text/plain")).toBe("[Sales], [Order Date]");
    expect(insertFields("SUM(", 4, 4, ["Sales"])).toEqual({ text: "SUM([Sales]", caret: 11 });
    expect(insertFields("[Sales] + OLD", 10, 13, ["Cost"])).toEqual({ text: "[Sales] + [Cost]", caret: 16 });
    expect(insertFields("[a]", 3, 3, ["b"]).text).toBe("[a] [b]");
    expect(fieldReference("a]b")).toBe("[a]]b]");
    // the formula reads the name the way it was written
    expect(evaluate(oneRow(), "LET(x, 5, x + 1)")).toBe(6);
  });
  audited("P06.S005b", "The formula box takes a dragged field at the caret (real events in a DOM), the grid's column headers and the calculated field dialog's field list start such a drag", [
    { file: "components/studio/formula/FormulaEditor.tsx", has: ["fieldsFromDrag", "insertFields", "onDrop"] },
    { file: "components/studio/grid/DataGrid.tsx", has: ["FIELD_DRAG_TYPE"] },
    { file: "components/studio/dashboard/CalculatedFieldEditor.tsx", has: ["setFieldDrag", "draggable"] },
    { file: "__tests__/formula/dragFields.dom.test.ts", has: ["dispatch(box, \"drop\""] },
  ]);
  ok("P06.S006", "Ad-hoc calculation typed on a chart shelf: a formula typed in a well is checked against the rows, becomes a calculated field of the dataset named from its formula and goes into the well at once, the same formula typed again uses the field already made, a formula that names a field the data does not have or cannot be read is refused with a sentence, and a number-per-bar formula is refused on a category shelf; the chart then draws it", () => {
    const sales = [{ region: "East", qty: 2, price: 10 }, { region: "East", qty: 1, price: 30 }, { region: "West", qty: 3, price: 5 }];
    dashboardDataset.records = sales;
    const plan = planAdHocCalculation("[qty] * [price]", { datasetId: "d1", sampleRows: sales, existing: [], fieldNames: ["region", "qty", "price"], acceptType: "measure" });
    expect(plan.ok && [plan.field.type, plan.field.name, plan.field.calc]).toEqual(["measure", "[qty] * [price]", true]);
    if (!plan.ok || !plan.created) throw new Error("the plan should make a field");
    expect(planAdHocCalculation("[qty] * [price]", { datasetId: "d1", sampleRows: sales, existing: [plan.created], fieldNames: ["region", "qty", "price"] })).toMatchObject({ ok: true, created: null });
    expect(planAdHocCalculation("[qty] * [cost]", { datasetId: "d1", sampleRows: sales, existing: [], fieldNames: ["region", "qty", "price"] })).toEqual({ ok: false, error: "There is no field called “cost” in this data." });
    // the chart draws the field the well was given: the total of qty × price for each region
    const sum = { ...plan.field, agg: "sum" as const };
    const rows = chartOf(widgetOf("w1", "bar", { columns: [dimensionOf("region")], rows: [sum] }), { calcs: [plan.created] });
    expect(Object.fromEntries(rows.map((r) => [r.name, Number(r[sum.id])]))).toEqual({ East: 50, West: 15 });
  });
  audited("P06.S006b", "A shelf has an fx box: type a formula, Enter puts it in the well, a refusal is shown beside the box; the dashboard turns the formula into a calculated field of the visual's dataset", [
    { file: "components/studio/dashboard/Shelf.tsx", has: ["onAddCalculation", "Type a calculation"] },
    { file: "components/studio/Dashboard.tsx", has: ["handleShelfCalculation", "planAdHocCalculation"] },
    { file: "__tests__/dashboard/adHocCalc.dom.test.ts", has: ["ƒx opens a box"] },
  ]);
ok("P06.S008", "User-defined functions: DEFINE name(a, b) = body; written in the formula, in Excel's LAMBDA style or with a parameter list, may use the ones above it, and work in the SQL and pandas views as well", async () => {
  const sales = enriched.df;
  expect(evaluate(oneRow(), "DEFINE TAX(price, rate) = price * rate; ROUND(TAX(200, 0.2), 2)")).toBe(40);
  expect(evaluate(oneRow(), "DEFINE area = LAMBDA(w, h, w * h); area(3, 4) + area(1, 2)")).toBe(14);
  expect(evaluate(oneRow(), "DEFINE inc(x) = x + 1; DEFINE twice(x) = inc(x) * 2; twice(3)")).toBe(8);
  // On the columns of a table: the first order's sales (a Technology laptop) are over 100.
  expect(evaluate(sales, 'DEFINE BAND(x) = IF(x > 100, "high", "low"); BAND([sales])')).toBe("high");
  // Every row is worked out, with the function in the formula of a Custom column.
  const out = await runOnFrame(sales, [step("derive-column", { outputName: "band", formulaExpression: 'DEFINE BAND(x) = IF(x > 1000, "high", "low"); BAND([sales])' })]);
  expect(values(out.df, "band").filter((v) => v === "high")).toHaveLength(sales.columns.find((c) => c.name === "sales")!.values.filter((v) => (v as number) > 1000).length);
  // A call with the wrong number of values, a definition with no end and a function that calls itself are said so.
  expect(() => evaluate(oneRow(), "DEFINE f(x) = x; f(1, 2)")).toThrow(/f takes 1 value: f\(x\)\. It was given 2/);
  expect(() => evaluate(oneRow(), "DEFINE f(x) = x + 1 f(1)")).toThrow(/needs a ;/);
  expect(() => evaluate(oneRow(), "DEFINE f(x) = f(x) + 1; f(1)")).toThrow();
  // The SQL and Python views read the same formula, since the functions are put in place when it is read.
  const { formulaToSql } = await import("../../lib/formula/sql");
  const { formulaToPandas } = await import("../../lib/formula/pandas");
  const sql = formulaToSql("DEFINE TAX(price, rate) = price * rate; TAX([qty], 0.2)", { qty: { kind: "number", floating: true } });
  expect(sql.ok).toBe(true);
  expect(formulaToPandas("DEFINE TAX(price, rate) = price * rate; TAX([qty], 0.2)").ok).toBe(true);
});
ok("P06.S009", "Evaluate a formula step by step: the columns are replaced by their values, then the innermost part is worked out, and an IF takes its branch as soon as its condition is known", async () => {
  const { evaluationSteps, formatExpression } = await import("../../lib/formula/audit");
  const rows = [{ qty: 3, unit_price: 20, ship_date: null }, { qty: 0, unit_price: 5, ship_date: "2024-01-05" }];
  const out = evaluationSteps("ROUND([qty] * [unit_price] * 1.1, 1)", rows, 0);
  expect(out.steps.map((s) => s.formula)).toEqual(["ROUND([qty] * [unit_price] * 1.1, 1)", "ROUND(3 * [unit_price] * 1.1, 1)", "ROUND(3 * 20 * 1.1, 1)", "ROUND(60 * 1.1, 1)", "ROUND(66, 1)", "66"]);
  expect(out.value).toBe(66);
  expect(out.steps[1].did).toBe("Read qty");
  expect(out.steps.at(-1)!.did).toBe("Worked out ROUND");
  // An IF takes its branch when the condition is known, and never works out the one it does not take.
  const branch = evaluationSteps('IF([qty] > 0, [unit_price] / [qty], "none")', rows, 1);
  expect(branch.steps.map((s) => s.formula)).toEqual(['IF([qty] > 0, [unit_price] / [qty], "none")', 'IF(0 > 0, [unit_price] / [qty], "none")', 'IF(FALSE, [unit_price] / [qty], "none")', '"none"']);
  expect(branch.value).toBe("none");
  // An empty cell is shown as NA(); a summary of the whole column is one step.
  expect(evaluationSteps("IF(ISBLANK([ship_date]), 0, 1)", rows, 0).steps.map((s) => s.formula)).toEqual(["IF(ISNULL([ship_date]), 0, 1)", "IF(ISNULL(NA()), 0, 1)", "IF(TRUE, 0, 1)", "0"]);
  const column = evaluationSteps("[qty] / SUM([qty])", rows, 0);
  expect(column.steps.map((s) => s.formula)).toEqual(["[qty] / SUM([qty])", "3 / SUM([qty])", "3 / 3", "1"]);
  expect(column.steps[2].did).toBe("Worked out SUM over the whole column");
  // The text written out is a formula that reads back the same.
  for (const formula of ["ROUND([qty] * ([unit_price] + 2), 1)", "([a] - [b]) - [c]", "[a] - ([b] - [c])", 'IFS([a] > 1, "x", [a] > 0, "y", TRUE, "z")']) expect(formatExpression(parseExpression(formatExpression(parseExpression(formula))))).toBe(formatExpression(parseExpression(formula)));
  expect(formatExpression(parseExpression("[a] - ([b] - [c])"))).toBe("[a] - ([b] - [c])");
});
ok("P06.S010", "Trace precedents and dependents: what a calculated column reads, however many columns away, what would change if a column changed, and the circle of formulas that read each other", async () => {
  const { precedentsOf, tracePrecedents, traceDependents, circularFormulas } = await import("../../lib/formula/audit");
  expect(precedentsOf("[qty] * [unit_price] + SUM([discount]) + AVG([sales]) OVER ([region])")).toEqual(["qty", "unit_price", "discount", "sales", "region"]);
  expect(precedentsOf("not a (formula")).toEqual([]);
  const formulas = [
    { name: "gross", expression: "[qty] * [unit_price]" },
    { name: "net", expression: "gross * (1 - [discount])" },
    { name: "label", expression: 'IF(net > 500, "big", "small")' },
    { name: "unrelated", expression: "[region]" },
  ];
  const label = tracePrecedents(formulas, "label");
  expect(label.direct).toEqual(["net"]);
  expect(label.all).toEqual(["net", "gross", "discount", "qty", "unit_price"]);
  expect(label.columns).toEqual(["discount", "qty", "unit_price"]);
  expect(traceDependents(formulas, "qty")).toEqual({ direct: ["gross"], all: ["gross", "net", "label"] });
  expect(traceDependents(formulas, "label")).toEqual({ direct: [], all: [] });
  expect(circularFormulas(formulas)).toEqual([]);
  expect(circularFormulas([{ name: "a", expression: "b + 1" }, { name: "b", expression: "a * 2" }, { name: "c", expression: "[x]" }])).toEqual(["a", "b"]);
});
});

describe("P06 what the language does not have", () => {
ok("P06.S025", "SUBTOTAL and AGGREGATE: a summary of a column chosen by number (9 sum, 1 average, 4 maximum …), with the 100 series and AGGREGATE's median, mode, large, small and percentile", () => {
  const sales = enriched.df.columns.find((c) => c.name === "sales")!.values as number[];
  const sorted = [...sales].sort((a, b) => b - a);
  expect(evaluate(enriched.df, "SUBTOTAL(9, [sales])")).toBe(6315);
  expect(evaluate(enriched.df, "SUBTOTAL(109, [sales])")).toBe(6315);
  expect(evaluate(enriched.df, "SUBTOTAL(1, [sales])")).toBe(526.25);
  expect(evaluate(enriched.df, "SUBTOTAL(4, [sales])")).toBe(sorted[0]);
  expect(evaluate(enriched.df, "SUBTOTAL(5, [sales])")).toBe(sorted[sorted.length - 1]);
  expect(evaluate(enriched.df, "SUBTOTAL(2, [sales])")).toBe(12);
  expect(evaluate(enriched.df, "SUBTOTAL(3, [ship_date])")).toBe(11);
  expect(Math.abs((evaluate(enriched.df, "SUBTOTAL(7, [sales])") as number) - Math.sqrt(sales.reduce((s, v) => s + (v - 526.25) ** 2, 0) / 11))).toBeLessThan(1e-9);
  expect(evaluate(enriched.df, "AGGREGATE(14, 6, [sales], 2)")).toBe(sorted[1]);
  expect(evaluate(enriched.df, "AGGREGATE(15, 6, [sales], 1)")).toBe(sorted[sorted.length - 1]);
  expect(evaluate(enriched.df, "AGGREGATE(12, 6, [sales])")).toBe((sorted[5] + sorted[6]) / 2);
  expect(evaluate(enriched.df, "AGGREGATE(9, 4, [sales])")).toBe(6315);
  expect(evaluate(enriched.df, "AGGREGATE(16, 6, [sales], 0.5)")).toBe((sorted[5] + sorted[6]) / 2);
  // A number that is not a function, or an option out of range, gives nothing.
  expect(evaluate(enriched.df, "SUBTOTAL(99, [sales])")).toBeNull();
  expect(evaluate(enriched.df, "AGGREGATE(9, 9, [sales])")).toBeNull();
});
  outOfScope("P06.S026", "MMULT, MINVERSE, MDETERM, SERIESSUM", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
ok("P06.S040", "FORECAST.ETS, .CONFINT, .SEASONALITY and .STAT: an additive trend and a 12-month season are found and carried forward, with an interval and the model's statistics", async () => {
  // Three years of months: 100 + 3 per month, and a season of period 12 that rises 10 above and falls 10 below.
  const season = [0, 5, 10, 5, 0, -5, -10, -5, 0, 5, 10, 5];
  const truth = (t: number) => 100 + 3 * t + season[t % 12];
  const months = Array.from({ length: 36 }, (_, t) => `${2022 + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`);
  const df: DataFrame = { rowCount: 36, columns: [{ name: "m", type: "string", values: months }, { name: "v", type: "float64", values: months.map((_, t) => truth(t)) }] };
  // The next month and the one after: within 2 of the truth.
  for (const [date, t] of [["2025-01-01", 36], ["2025-02-01", 37], ["2025-07-01", 42]] as const) {
    const forecast = evaluate(df, `FORECAST.ETS("${date}", [v], [m])`) as number;
    expect(Math.abs(forecast - truth(t)), `${date}: ${forecast} vs ${truth(t)}`).toBeLessThan(2);
  }
  // Inside the timeline it is the fitted value, close to the actual.
  expect(Math.abs((evaluate(df, 'FORECAST.ETS("2024-06-01", [v], [m])') as number) - truth(29))).toBeLessThan(3);
  // The season is found (12 months), or switched off, or set.
  expect(evaluate(df, "FORECAST.ETS.SEASONALITY([v], [m])")).toBe(12);
  expect(evaluate(df, "FORECAST.ETS.STAT([v], [m], 8)")).toBe(1);
  const noSeason = evaluate(df, 'FORECAST.ETS("2025-01-01", [v], [m], 0)') as number;
  expect(Number.isFinite(noSeason)).toBe(true);
  // An interval around a forecast; a wider confidence gives a wider interval; the model's error is small for a series it fits.
  const noisy: DataFrame = { ...df, columns: [df.columns[0], { name: "v", type: "float64", values: months.map((_, t) => truth(t) + (((t * 7) % 5) - 2) * 0.8) }] };
  const narrow = evaluate(noisy, 'FORECAST.ETS.CONFINT("2025-03-01", [v], [m], 0.8)') as number;
  const wide = evaluate(noisy, 'FORECAST.ETS.CONFINT("2025-03-01", [v], [m], 0.99)') as number;
  expect(narrow).toBeGreaterThan(0);
  expect(wide).toBeGreaterThan(narrow);
  expect(evaluate(noisy, "FORECAST.ETS.STAT([v], [m], 7)") as number).toBeLessThan(3);
  expect(evaluate(noisy, "FORECAST.ETS.STAT([v], [m], 6)") as number).toBeGreaterThan(0);
  // Gaps in the timeline are filled by a line between their neighbours, and too few points give nothing.
  const gappy: DataFrame = { rowCount: 35, columns: [{ name: "m", type: "string", values: months.filter((_, t) => t !== 10) }, { name: "v", type: "float64", values: months.map((_, t) => truth(t)).filter((_, t) => t !== 10) }] };
  expect(Math.abs((evaluate(gappy, 'FORECAST.ETS("2025-01-01", [v], [m])') as number) - truth(36))).toBeLessThan(4);
  expect(evaluate({ rowCount: 2, columns: [{ name: "m", type: "string", values: months.slice(0, 2) }, { name: "v", type: "float64", values: [1, 2] }] }, 'FORECAST.ETS("2025-01-01", [v], [m])')).toBeNull();
}, { level: "L1" });
  outOfScope("P06.S043", "FREQUENCY and PROB (arrays)", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
  outOfScope("P06.S051", "FILTER, UNIQUE, SORT, SORTBY, TAKE, DROP, SEQUENCE and the other dynamic-array functions", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
  outOfScope("P06.S054", "TAKE / DROP / CHOOSECOLS / VSTACK / HSTACK / TOROW / WRAPROWS", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
  outOfScope("P06.S055", "GROUPBY, PIVOTBY, PERCENTOF", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
  outOfScope("P06.S056", "OFFSET, INDIRECT, ADDRESS, ROW(S), COLUMN(S), TRANSPOSE, HYPERLINK, FORMULATEXT", "needs spreadsheet cell references and ranges, which a table of typed columns does not have");
  outOfScope("P06.S057", "Spill ranges and implicit intersection", "needs spreadsheet cell references and ranges, which a table of typed columns does not have");
  outOfScope("P06.S058", "MAP, REDUCE, SCAN, BYROW, BYCOL", "needs a value that holds many cells (an array); a formula here gives one value for each row, and the same tables are made by the Transform steps");
ok("P06.S067", "VALUETOTEXT: a value as text, strict (quoted) or concise; the functions that need arrays (ARRAYTOTEXT, TEXTSPLIT) are listed apart", () => {
  expect(evaluate(oneRow(), 'VALUETOTEXT("a""b", 1)')).toBe('"a""b"');
  expect(evaluate(oneRow(), 'VALUETOTEXT("hello")')).toBe("hello");
  expect(evaluate(oneRow(), "VALUETOTEXT(3.5)")).toBe("3.5");
  expect(evaluate(oneRow(), "VALUETOTEXT(TRUE)")).toBe("TRUE");
});
outOfScope("P06.S067b", "ARRAYTOTEXT and TEXTSPLIT: functions that take or give many cells", "they need a value that holds many cells; a delimited text is split into columns or rows by the Split column step");
  outOfScope("P06.S068", "TRANSLATE, DETECTLANGUAGE, COPILOT()", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
// P06.S093 (bond functions) is checked by the cases of fixtures/formulaCases.ts.
  outOfScope("P06.S094", "STOCKHISTORY and Data Types fields", "needs a third party's service, credentials or app registration that the tool does not own (its API, its sign-in, its quota)");
  outOfScope("P06.S100", "Database functions DSUM, DAVERAGE, DCOUNT, DGET, DMAX with criteria ranges", "needs spreadsheet cell references and ranges, which a table of typed columns does not have");
// P06.S101 (engineering functions) is checked by the cases of fixtures/formulaCases.ts.
ok("P06.S102", "ENCODEURL and FILTERXML: text written for a web address (Excel's own example), and the first value an XPath selects from XML text", () => {
  expect(evaluate(oneRow(), 'ENCODEURL("http://contoso.sharepoint.com/Finance/Profit and Loss Statement.xlsx")')).toBe("http%3A%2F%2Fcontoso.sharepoint.com%2FFinance%2FProfit%20and%20Loss%20Statement.xlsx");
  expect(evaluate(oneRow(), 'ENCODEURL("a&b=c (d)!")')).toBe("a%26b%3Dc%20%28d%29%21");
  expect(evaluate(oneRow(), 'FILTERXML("<root><city>Leeds</city><city>York</city></root>", "//city")')).toBe("Leeds");
  expect(evaluate(oneRow(), 'FILTERXML("<root><a>1</a></root>", "//nothing")')).toBeNull();
  expect(evaluate(oneRow(), 'FILTERXML("not xml", "//a")')).toBeNull();
});
outOfScope("P06.S102b", "WEBSERVICE: a formula that fetches a web address", "a formula that makes a network request would run once for every row and is blocked by the browser's cross-origin rules; a table is read from the web by Add data, which runs once");
  outOfScope("P06.S103", "CUBEVALUE, CUBEMEMBER, CUBESET against the data model", "belongs to another product's own application, language or file model, which this tool does not embed");
  outOfScope("P06.S104", "GETPIVOTDATA", "needs spreadsheet cell references and ranges, which a table of typed columns does not have");
  outOfScope("P06.S120", "Power Query M: Table.*, Text.*, List.*, Record.*, try … otherwise, let … in, custom functions", "belongs to another product's own application, language or file model, which this tool does not embed");
ok("P06.S143", "DAX table functions on the model: TOPN, ADDCOLUMNS with RELATEDTABLE, FILTER, CROSSJOIN, UNION, INTERSECT and GENERATE give the tables the formula text says", () => {
  expect(dax('EVALUATE TOPN(2, SUMMARIZECOLUMNS(Product[category], "s", [Sales]), [s], DESC)')).toEqual([{ category: "Technology", s: 4930 }, { category: "Furniture", s: 1085 }]);
  expect(dax('EVALUATE ADDCOLUMNS(VALUES(Product[category]), "n", COUNTROWS(RELATEDTABLE(Orders)))')).toEqual([{ category: "Furniture", n: 5 }, { category: "Office Supplies", n: 2 }, { category: "Technology", n: 5 }]);
  expect(dax('EVALUATE FILTER(VALUES(Product[category]), [Sales] > 1000)')).toEqual([{ category: "Furniture" }, { category: "Technology" }]);
  expect(dax('EVALUATE ROW("a", COUNTROWS(CROSSJOIN(VALUES(Product[category]), VALUES(Orders[ship_mode]))))')).toEqual([{ a: 6 }]);
  expect(dax('EVALUATE UNION(ROW("x", 1), ROW("x", 2))')).toEqual([{ x: 1 }, { x: 2 }]);
  expect(dax('EVALUATE INTERSECT(VALUES(Product[category]), FILTER(VALUES(Product[category]), [Sales] > 1000))')).toEqual([{ category: "Furniture" }, { category: "Technology" }]);
  expect(dax('EVALUATE GENERATE(VALUES(Orders[ship_mode]), ROW("n", COUNTROWS(Orders)))')).toEqual([{ ship_mode: "Express", n: 12 }, { ship_mode: "Standard", n: 12 }]);
  // The counts of orders by category are what the table of orders says.
  const byCategory = new Map<string, number>();
  const categories = enriched.df.columns.find((c) => c.name === "category")!.values as string[];
  categories.forEach((c) => byCategory.set(c, (byCategory.get(c) ?? 0) + 1));
  expect([...byCategory].sort()).toEqual([["Furniture", 5], ["Office Supplies", 2], ["Technology", 5]]);
}, { level: "L1" });
ok("P06.S144", "DAX context functions on the model: SELECTEDVALUE, LOOKUPVALUE, RELATED and RELATEDTABLE, and HASONEVALUE / ISFILTERED under CALCULATE", () => {
  expect(dax('EVALUATE ROW("v", SELECTEDVALUE(Product[category], "many"))')).toEqual([{ v: "many" }]);
  expect(dax('EVALUATE ROW("v", CALCULATE(SELECTEDVALUE(Product[category], "many"), Product[category] = "Furniture"))')).toEqual([{ v: "Furniture" }]);
  expect(dax('EVALUATE ROW("v", LOOKUPVALUE(Product[product_name], Product[prod_id], "P02"))')).toEqual([{ v: "Office Chair" }]);
  expect(dax('EVALUATE ROW("one", CALCULATE(HASONEVALUE(Product[category]), Product[category] = "Furniture"), "none", HASONEVALUE(Product[category]), "filtered", CALCULATE(ISFILTERED(Product[category]), Product[category] = "Furniture"))')).toEqual([{ one: true, none: false, filtered: true }]);
  // RELATED reads the one side from the many side: the cost of the product of each order line, 4,150 in all (P07.S063).
  expect(dax('EVALUATE ROW("v", SUMX(Orders, RELATED(Product[unit_cost]) * Orders[qty]))')).toEqual([{ v: 4150 }]);
  // EARLIER reads the row of an outer calculation: each category's rank by its own sales.
  expect(dax('EVALUATE ADDCOLUMNS(VALUES(Product[category]), "s", [Sales], "rank", RANKX(VALUES(Product[category]), [Sales]))')).toEqual([{ category: "Furniture", s: 1085, rank: 2 }, { category: "Office Supplies", s: 300, rank: 3 }, { category: "Technology", s: 4930, rank: 1 }]);
}, { level: "L1" });
ok("P06.S145", "Time intelligence on the model: TOTALYTD, DATEADD, DATESBETWEEN, SAMEPERIODLASTYEAR and DATESINPERIOD by month, the running total by hand (1,740 → 6,315)", () => {
  const month = (query: string) => firstHalf(dax(query)).map((r) => r.v);
  expect(month('DEFINE MEASURE Orders[V] = TOTALYTD([Sales], \'Date\'[Date]) EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [V]) ORDER BY \'Date\'[Year-Month]')).toEqual([1740, 1990, 4470, 4720, 5945, 6315]);
  // The month before: January has none (no row at all, as the measure is blank); the others have the month that came before them.
  expect(month('DEFINE MEASURE Orders[V] = CALCULATE([Sales], DATEADD(\'Date\'[Date], -1, MONTH)) EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [V]) ORDER BY \'Date\'[Year-Month]')).toEqual([1740, 250, 2480, 250, 1225]);
  expect(dax('EVALUATE ROW("q1", CALCULATE([Sales], DATESBETWEEN(\'Date\'[Date], DATE(2024, 1, 1), DATE(2024, 3, 31))))')).toEqual([{ q1: 4470 }]);
  // The same period of last year: nothing before 2024, so the change is the whole of the month.
  expect(month('DEFINE MEASURE Orders[V] = [Sales] - CALCULATE([Sales], SAMEPERIODLASTYEAR(\'Date\'[Date])) EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [V]) ORDER BY \'Date\'[Year-Month]')).toEqual([1740, 250, 2480, 250, 1225, 370]);
  // The three months up to each month, averaged.
  expect(month('DEFINE MEASURE Orders[V] = AVERAGEX(DATESINPERIOD(\'Date\'[Date], MAX(\'Date\'[Date]), -3, MONTH), [Sales]) EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [V]) ORDER BY \'Date\'[Year-Month]')).toEqual([870, 125, 1240, 125, 612.5, 185]);
}, { level: "L1" });
ok("P06.S146", "DAX window functions on the model: OFFSET (the month before), INDEX, WINDOW and ORDERBY / PARTITIONBY", () => {
  const month = (query: string) => dax(query).filter((r) => String(r["Year-Month"]) >= "2024-02" && String(r["Year-Month"]) <= "2024-06").map((r) => r.v);
  // The sales of the month before, by OFFSET: February's is January's 1,740, March's February's 250 …
  expect(month('DEFINE MEASURE Orders[V] = CALCULATE([Sales], OFFSET(-1, ALLSELECTED(\'Date\'[Year-Month]), ORDERBY(\'Date\'[Year-Month]))) EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [V]) ORDER BY \'Date\'[Year-Month]')).toEqual([1740, 250, 2480, 250, 1225]);
  // The change from the month before, by hand, gives what Quick measures write.
  expect(month(`DEFINE MEASURE Orders[V] = ${quickMeasure({ kind: "difference-from-previous", base: "[Sales]", field: "'Date'[Year-Month]" }).expression} EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], "v", [V]) ORDER BY 'Date'[Year-Month]`)).toEqual([-1490, 2230, -2230, 975, -855]);
  // A running total over the first three months by WINDOW (from the first to the current).
  expect(month('DEFINE MEASURE Orders[V] = CALCULATE([Sales], WINDOW(1, ABS, 0, REL, ALLSELECTED(\'Date\'[Year-Month]), ORDERBY(\'Date\'[Year-Month]))) EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [V]) ORDER BY \'Date\'[Year-Month]').slice(0, 3)).toEqual([1990, 4470, 4720]);
}, { level: "L1" });
ok("P06.S148", "PATH, PATHITEM, PATHLENGTH and PATHCONTAINS on the employee hierarchy: each person's chain of managers, its length and who is in it", () => {
  const out = dax('EVALUATE ADDCOLUMNS(Employee, "p", PATH(Employee[emp_id], Employee[manager_id]), "len", PATHLENGTH(PATH(Employee[emp_id], Employee[manager_id])), "boss", PATHITEM(PATH(Employee[emp_id], Employee[manager_id]), 1), "ceo", PATHCONTAINS(PATH(Employee[emp_id], Employee[manager_id]), "E1"))');
  const by = Object.fromEntries(out.map((r) => [r.emp_id, r]));
  expect(by.E1).toMatchObject({ p: "E1", len: 1, boss: "E1", ceo: true });
  expect(by.E2).toMatchObject({ p: "E1|E2", len: 2, boss: "E1", ceo: true });
  // Everyone has the CEO in their path, and the longest path is the depth of the tree.
  expect(out.every((r) => r.ceo === true)).toBe(true);
  expect(Math.max(...out.map((r) => Number(r.len)))).toBeGreaterThanOrEqual(3);
});
ok("P06.S153", "DAX query view: EVALUATE and DEFINE MEASURE run a query over the model, with a measure defined in the query itself and ORDER BY", () => {
  const r = dax('DEFINE MEASURE Orders[Big] = CALCULATE([Sales], Orders[qty] > 10) MEASURE Orders[Big share] = DIVIDE([Big], [Sales]) EVALUATE ROW("big", [Big], "share", [Big share])');
  expect(r[0].big).toBe(300);
  expect(Number(r[0].share)).toBeCloseTo(300 / 6315, 9);
  expect(dax('EVALUATE SUMMARIZECOLUMNS(Product[category], "s", [Sales]) ORDER BY [s] DESC').map((x) => x.category)).toEqual(["Technology", "Furniture", "Office Supplies"]);
  expect(() => dax("EVALUATE NOT_A_FUNCTION(1)")).toThrow(/NOT_A_FUNCTION|not supported|unknown/i);
});
ok("P06.S154", "Quick measures: running total, % of total, change from last year or month, rolling average, weighted average, star rating and rank are written as ordinary measures that give the numbers a hand-written one does", () => {
  const byMonth = (spec: Parameters<typeof quickMeasure>[0]) => firstHalf(dax(`DEFINE MEASURE Orders[Q] = ${quickMeasure(spec).expression} EVALUATE SUMMARIZECOLUMNS('Date'[Year-Month], "v", [Q]) ORDER BY 'Date'[Year-Month]`)).map((r) => r.v);
  expect(byMonth({ kind: "running-total", base: "[Sales]", field: "'Date'[Year-Month]" })).toEqual([1740, 1990, 4470, 4720, 5945, 6315]);
  expect(byMonth({ kind: "month-over-month", base: "[Sales]", dateColumn: "'Date'[Date]" })).toEqual([1740, -1490, 2230, -2230, 975, -855]);
  expect(byMonth({ kind: "year-over-year", base: "[Sales]", dateColumn: "'Date'[Date]" })).toEqual([1740, 250, 2480, 250, 1225, 370]);
  expect(byMonth({ kind: "rolling-average", base: "[Sales]", dateColumn: "'Date'[Date]", periods: 3 })).toEqual([870, 125, 1240, 125, 612.5, 185]);
  const pct = dax(`DEFINE MEASURE Orders[Q] = ${quickMeasure({ kind: "percent-of-total", base: "[Sales]", field: "Product[category]" }).expression} EVALUATE SUMMARIZECOLUMNS(Product[category], "v", [Q]) ORDER BY Product[category]`);
  expect(pct.map((r) => Number((r.v as number).toFixed(4)))).toEqual([0.1718, 0.0475, 0.7807]);
  expect(dax(`DEFINE MEASURE Orders[Q] = ${quickMeasure({ kind: "rank", base: "[Sales]", field: "Product[category]" }).expression} EVALUATE SUMMARIZECOLUMNS(Product[category], "v", [Q]) ORDER BY Product[category]`).map((r) => r.v)).toEqual([2, 3, 1]);
  // A weighted average of the unit price by the quantity: 6,575 over the 101 units.
  const weighted = quickMeasure({ kind: "weighted-average", base: "Orders[unit_price]", weight: "Orders[qty]" });
  const units = (enriched.df.columns.find((c) => c.name === "qty")!.values as number[]).reduce((a, b) => a + b, 0);
  expect(Number(dax(`DEFINE MEASURE Orders[Q] = ${weighted.expression} EVALUATE ROW("v", [Q])`)[0].v)).toBeCloseTo(6575 / units, 9);
  // Stars: a measure at 4,930 on a scale of 0 to 5,000 is nearly full.
  const stars = quickMeasure({ kind: "star-rating", base: "[Sales]", scale: { min: 0, max: 5000 } });
  expect(dax(`DEFINE MEASURE Orders[Q] = ${stars.expression} EVALUATE SUMMARIZECOLUMNS(Product[category], "v", [Q]) ORDER BY Product[category]`).map((r) => r.v)).toEqual(["★☆☆☆☆", "☆☆☆☆☆", "★★★★★"]);
  expect(quickMeasure({ kind: "percent-of-total", base: "[Sales]", field: "Product[category]", name: "Share" }).name).toBe("Share");
  expect(quickMeasureProblem({ kind: "year-over-year", base: "[Sales]" })).toMatch(/date column/);
  expect(quickMeasureProblem({ kind: "weighted-average", base: "Orders[unit_price]", weight: "Product[unit_cost]" })).toMatch(/same table/);
  expect(() => quickMeasure({ kind: "running-total", base: "[Sales]" })).toThrow(/field/);
});
  ok("P06.S174", "Tableau level of detail: { FIXED [region] : SUM([sales]) } gives each row its group's total whatever the chart shows, { SUM([sales]) } and { FIXED : … } the whole table's, { INCLUDE [city] : SUM([sales]) } works out the inner sum for each city inside every bar and the summary around it (AVG) works on those values, { EXCLUDE [city] : SUM([sales]) } gives each bar the total of the rows that share the chart's other columns; the engine says what is wrong with a malformed one and why INCLUDE and EXCLUDE need a summary around them", () => {
    const sales = [
      { region: "East", city: "Boston", sales: 100 }, { region: "East", city: "Boston", sales: 50 }, { region: "East", city: "NYC", sales: 300 },
      { region: "West", city: "Seattle", sales: 200 }, { region: "West", city: "Portland", sales: 100 }, { region: "West", city: "Portland", sales: 100 },
    ];
    dashboardDataset.records = sales;
    const frame: DataFrame = { rowCount: 6, columns: [{ name: "region", type: "string", values: sales.map((r) => r.region) }, { name: "city", type: "string", values: sales.map((r) => r.city) }, { name: "sales", type: "float64", values: sales.map((r) => r.sales) }] };
    const column = (formula: string) => evaluateFormulaColumn(frame, formula).values;
    // FIXED: for each row, the total of its region; without columns, or with only the aggregate, the whole table
    expect(column("{FIXED [region] : SUM([sales])}")).toEqual([450, 450, 450, 400, 400, 400]);
    expect(column("{ FIXED [region], [city] : SUM([sales]) }")).toEqual([150, 150, 300, 200, 200, 200]);
    expect(column("{FIXED : SUM([sales])}")).toEqual(new Array(6).fill(850));
    expect(column("{SUM([sales])}")).toEqual(new Array(6).fill(850));
    expect(column("{MIN([sales])}")).toEqual(new Array(6).fill(50));
    // a share of the region's total, written the Tableau way
    expect(column("ROUND([sales] / {FIXED [region] : SUM([sales])}, 3)")).toEqual([0.222, 0.111, 0.667, 0.5, 0.25, 0.25]);
    // a summary of a FIXED value over the rows of a column (the engine counts a row for each row of the table)
    expect(column("AVG({FIXED [region] : SUM([sales])})")).toEqual(new Array(6).fill((450 * 3 + 400 * 3) / 6));
    // INCLUDE and EXCLUDE need the chart: bars by region
    const byRegion = (calc: CalculatedField) => asMapOf(chartOf(widgetOf("w2", "bar", { columns: [dimensionOf("region")], rows: [calculatedFieldOf(calc)] }), { calcs: [calc] }), `__calc_${calc.id}`);
    // the average of the inner sums for each city: East = (150 + 300) / 2, West = (200 + 200) / 2, not the average of the rows
    expect(byRegion(calculatedOf("c1", "Average city total", "AVG({INCLUDE [city] : SUM([sales])})"))).toEqual({ East: 225, West: 200 });
    expect(byRegion(calculatedOf("c2", "Most in a city", "MAX({INCLUDE [city] : SUM([sales])})"))).toEqual({ East: 300, West: 200 });
    expect(byRegion(calculatedOf("c3", "Cities", "COUNT({INCLUDE [city] : SUM([sales])})"))).toEqual({ East: 2, West: 2 });
    // the whole table inside a bar's measure: each region's share of it
    expect(byRegion(calculatedOf("c4", "Share", "SUM([sales]) / {SUM([sales])}"))).toEqual({ East: 450 / 850, West: 400 / 850 });
    // EXCLUDE: bars by region and city, each given its region's total (the chart's other column)
    const split = calculatedOf("c5", "Region total", "AVG({EXCLUDE [city] : SUM([sales])})");
    const cells = chartOf(widgetOf("w3", "bar", { columns: [dimensionOf("region")], rows: [calculatedFieldOf(split)], color: [dimensionOf("city")] }), { calcs: [split] });
    expect(Object.fromEntries(cells.map((r) => [r.name, ["Boston", "NYC", "Seattle", "Portland"].map((c) => (r[c] === undefined ? null : Number(r[c])))]))).toEqual({ East: [450, 450, 0, 0], West: [0, 0, 400, 400] }); // a city with no rows in a region has no bar there (0)
    // a malformed one, and one without the summary it needs
    expect(() => parseExpression("{FIXED [region] SUM([sales])}")).toThrow(/names its columns and then a colon/);
    expect(() => parseExpression("{INCLUDE : SUM([sales])}")).toThrow(/needs at least one column/);
    expect(() => parseExpression("{SUM([sales])")).toThrow(/close the level of detail/);
    expect(() => evalNode(parseExpression("{INCLUDE [city] : SUM([sales])}"), sales[0], aggregateContextFor(sales))).toThrow(/needs a summary around it/);
    expect(() => evalNode(parseExpression("AVG({EXCLUDE [city] : SUM([sales])})"), {}, aggregateContextFor(sales))).toThrow(/chart/);
    expect(evaluateFormulaColumn(frame, "{INCLUDE [city] : SUM([sales])}").error).toMatch(/needs a summary around it/); // a column where every row fails reports why
    // the other views of a formula say what they cannot do
    expect(explainFormula("{FIXED [region] : SUM([sales])}")).toBe("It works out the total of sales, worked out for each region on its own, whatever the chart shows.");
    expect(explainFormula("{SUM([sales])}")).toMatch(/over the whole table/);
    expect(precedentsOf("{FIXED [region] : SUM([sales])}")).toEqual(["region", "sales"]);
    expect(formatExpression(parseExpression("{ FIXED [region] : SUM([sales]) }"))).toBe("{FIXED [region] : SUM([sales])}");
    expect(formulaToSql("{FIXED [region] : SUM([sales])}", { sales: { kind: "number" }, region: { kind: "text" } }).ok).toBe(false);
    expect(validateFormula("{FIXED [region] : SUM([sales])}", ["region", "sales"]).filter((i) => i.level === "error")).toEqual([]);
  });
ok("P06.S175", "Table calculations: WINDOW_SUM / AVG / MIN / MAX / COUNT over a window of rows, RANK_DENSE, RANK_MODIFIED and RANK_UNIQUE, and MODEL_QUANTILE and MODEL_PERCENTILE", () => {
  const x: DataFrame = { rowCount: 4, columns: [{ name: "x", type: "float64", values: [6, 9, 9, 14] }] };
  const column = (formula: string) => evaluateFormulaColumn(x, formula).values;
  // Tableau's own example: 6, 9, 9, 14 largest first.
  expect(column("RANK_DENSE([x])")).toEqual([3, 2, 2, 1]);
  expect(column("RANK_MODIFIED([x])")).toEqual([4, 3, 3, 1]);
  expect(column("RANK_UNIQUE([x])")).toEqual([4, 2, 3, 1]);
  expect(column("RANK([x])")).toEqual([4, 2, 2, 1]);
  expect(column("RANK_DENSE([x], FALSE)")).toEqual([1, 2, 2, 3]);
  expect(column("WINDOW_SUM([x], -1, 0)")).toEqual([6, 15, 18, 23]);
  expect(column("WINDOW_AVG([x], -1, 1)")).toEqual([7.5, 8, 32 / 3, 11.5]);
  expect(column("WINDOW_MAX([x], 0, 1)")).toEqual([9, 9, 14, 14]);
  expect(column("WINDOW_MIN([x], -2, 0)")).toEqual([6, 6, 6, 9]);
  expect(column("WINDOW_COUNT([x], 0, 2)")).toEqual([3, 3, 2, 1]);
  expect(column("WINDOW_SUM([x])")).toEqual([38, 38, 38, 38]);
  // A model of the target from the predictor: a straight line through the data gives the same answers as the line.
  const line: DataFrame = { rowCount: 20, columns: [{ name: "a", type: "float64", values: Array.from({ length: 20 }, (_, i) => i) }, { name: "b", type: "float64", values: Array.from({ length: 20 }, (_, i) => 3 * i + 5 + (i % 2 ? 0.5 : -0.5)) }] };
  const median = evaluateFormulaColumn(line, "MODEL_QUANTILE(0.5, [b], [a])").values;
  expect(Math.abs(Number(median[10]) - (3 * 10 + 5))).toBeLessThan(0.2);
  const upper = evaluateFormulaColumn(line, "MODEL_QUANTILE(0.95, [b], [a])").values;
  expect(Number(upper[10])).toBeGreaterThan(Number(median[10]));
  const percentile = evaluateFormulaColumn(line, "MODEL_PERCENTILE([b], [a])").values;
  // A row above the line is above its median (percentile over 0.5), a row below is under it.
  expect(Number(percentile[1])).toBeGreaterThan(0.5);
  expect(Number(percentile[0])).toBeLessThan(0.5);
}, { level: "L1" });
ok("P06.S175b", "PREVIOUS_VALUE: a formula that reads its own result for the row before — PREVIOUS_VALUE(0) + [x] is a running total, PREVIOUS_VALUE([x]) * 1.1 + 1 grows from the first row, an IF can reset it — worked out down the rows in order in a Transform column and in a dashboard calculated field, the first row taking the value given; used inside a summary it says why not; the pandas code view runs it as a row-by-row recurrence (held to real pandas by the live parity test), and the SQL view declines it with the reason", () => {
  const x: DataFrame = { rowCount: 5, columns: [{ name: "x", type: "float64", values: [10, 15, 15, 5, 20] }, { name: "reset", type: "boolean", values: [false, false, true, false, false] }] };
  const column = (formula: string) => evaluateFormulaColumn(x, formula).values;
  expect(column("PREVIOUS_VALUE(0) + [x]")).toEqual([10, 25, 40, 45, 65]); // the running total
  expect(column("PREVIOUS_VALUE(0) + [x]")).toEqual(column("RUNNINGTOTAL([x])"));
  expect(column("PREVIOUS_VALUE([x]) * 2")).toEqual([20, 40, 80, 160, 320]); // the first row starts from its own x
  expect(column("IF([reset], [x], PREVIOUS_VALUE(0) + [x])")).toEqual([10, 25, 15, 20, 40]); // a running total that starts again
  expect(column("ROUND(PREVIOUS_VALUE(100) * 0.9 + [x], 2)")).toEqual([100, 105, 109.5, 103.55, 113.2]);
  // with no first value, or in a summary, it says what is wrong
  expect(evaluateFormulaColumn(x, "PREVIOUS_VALUE() + [x]").error).toMatch(/takes the value for the first row/);
  expect(() => evalNode(parseExpression("PREVIOUS_VALUE(0)"), { x: 1 }, aggregateContextFor([{ x: 1 }]))).toThrow(/works down a column/);
  // the dashboard's calculated fields are worked out the same way
  const records = [{ x: 10 }, { x: 15 }, { x: 15 }];
  const augmented = augmentRecordsWithCalculatedFields(records, [{ id: "c1", name: "Running", expression: "PREVIOUS_VALUE(0) + [x]", resultType: "dimension", datasetId: "d1" }]);
  expect(augmented.map((r) => r.Running)).toEqual([10, 25, 40]);
  // the Python code view
  const pandas = formulaToPandas("PREVIOUS_VALUE(0) + [x]");
  expect(pandas).toMatchObject({ ok: true, rows: true });
  expect(pandas.ok && pandas.expression).toBe('_f_recurrence(df, lambda df, _prev: _f_plus(_prev, _f_col(df, "x")), lambda df: 0)');
  expect(formulaToPandas("PREVIOUS_VALUE(0) + SUM([x])")).toMatchObject({ ok: false, reason: expect.stringMatching(/next to a summary/) });
  expect(formulaToPandas("PREVIOUS_VALUE(0) + [x] + PREVIOUS_VALUE(1)")).toMatchObject({ ok: false, reason: expect.stringMatching(/different values for the first row/) });
  expect(formulaToSql("PREVIOUS_VALUE(0) + [x]", { x: { kind: "number" } })).toMatchObject({ ok: false, reason: expect.stringMatching(/PREVIOUS_VALUE/) });
  expect(getFormulaFunction("PREVIOUS_VALUE")?.category).toBe("rows");
});
outOfScope("P06.S175c", "SCRIPT_REAL / SCRIPT_STR: an external R or Python script called from a calculation", "R and Python run in a separate server process (Rserve, TabPy) that a calculation sends its columns to; the formula language here is worked out inside the browser, row by row, and has nothing to send them to. Python on a table is the Code step (it runs in the browser's own Python), which takes whole columns and gives them back");
ok("P06.S177", "Spatial functions: MAKEPOINT, MAKELINE, DISTANCE, BUFFER, INTERSECTS, AREA and PERIMETER on points and shapes written as WKT", () => {
  const seattle = "MAKEPOINT(47.6062, -122.3321)";
  const newYork = "MAKEPOINT(40.7128, -74.006)";
  expect(evaluate(oneRow(), seattle)).toBe("POINT (-122.3321 47.6062)");
  expect(evaluate(oneRow(), `MAKELINE(${seattle}, ${newYork})`)).toBe("LINESTRING (-122.3321 47.6062, -74.006 40.7128)");
  const km = evaluate(oneRow(), `DISTANCE(${seattle}, ${newYork}, "km")`) as number;
  expect(Math.abs(km - 3866)).toBeLessThan(5);
  expect(Math.abs((evaluate(oneRow(), `DISTANCE(${seattle}, ${newYork}, "mi")`) as number) - km / 1.609344)).toBeLessThan(1e-6);
  // A circle of 10 km around Seattle holds a point 2 km away and not Tacoma, 40 km away; its area is close to π r².
  const circle = `BUFFER(${seattle}, 10, "km")`;
  expect(evaluate(oneRow(), `INTERSECTS(MAKEPOINT(47.62, -122.33), ${circle})`)).toBe(true);
  expect(evaluate(oneRow(), `INTERSECTS(MAKEPOINT(47.2529, -122.4443), ${circle})`)).toBe(false);
  expect(Math.abs((evaluate(oneRow(), `AREA(${circle}, "km")`) as number) - Math.PI * 100)).toBeLessThan(1);
  expect(Math.abs((evaluate(oneRow(), `PERIMETER(${circle}, "km")`) as number) - 2 * Math.PI * 10)).toBeLessThan(0.2);
  // Lines that cross meet, parallel ones do not; two areas that overlap intersect, two that are apart do not.
  expect(evaluate(oneRow(), 'INTERSECTS("LINESTRING (0 0, 2 2)", "LINESTRING (0 2, 2 0)")')).toBe(true);
  expect(evaluate(oneRow(), 'INTERSECTS("LINESTRING (0 0, 2 0)", "LINESTRING (0 1, 2 1)")')).toBe(false);
  expect(evaluate(oneRow(), 'INTERSECTS("POLYGON ((0 0, 4 0, 4 4, 0 4, 0 0))", "POLYGON ((3 3, 6 3, 6 6, 3 6, 3 3))")')).toBe(true);
  expect(evaluate(oneRow(), 'INTERSECTS("POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0))", "POLYGON ((5 5, 6 5, 6 6, 5 6, 5 5))")')).toBe(false);
  // Out of range or not a place: empty.
  expect(evaluate(oneRow(), "MAKEPOINT(91, 0)")).toBeNull();
  expect(evaluate(oneRow(), 'DISTANCE("not a point", "POINT (0 0)")')).toBeNull();
});
ok("P06.S178", "USERNAME, FULLNAME and ISMEMBEROF: who is signed in, and the groups they are in — empty when nobody is", async () => {
  const { setFormulaUser } = await import("../../lib/formula/library/misc");
  expect(evaluate(oneRow(), "USERNAME()")).toBeNull();
  setFormulaUser({ name: "ann@example.com", fullName: "Ann Lee", groups: ["Managers", "East"] });
  try {
    expect(evaluate(oneRow(), "USERNAME()")).toBe("ann@example.com");
    expect(evaluate(oneRow(), "FULLNAME()")).toBe("Ann Lee");
    expect(evaluate(oneRow(), 'ISMEMBEROF("managers")')).toBe(true);
    expect(evaluate(oneRow(), 'ISMEMBEROF("West")')).toBe(false);
    // A calculated column that keeps the rows of the person signed in.
    expect(evaluate({ rowCount: 1, columns: [{ name: "owner", type: "string", values: ["ann@example.com"] }] }, "[owner] = USERNAME()")).toBe(true);
  } finally {
    setFormulaUser(null);
  }
  expect(evaluate(oneRow(), "FULLNAME()")).toBeNull();
}, { level: "L1" });
outOfScope("P06.S178b", "Who a person is according to a company directory (groups from Active Directory)", "the groups come from an identity provider the app is not connected to; ISMEMBEROF reads the groups it is given");
  outOfScope("P06.S179", "RAWSQL pass-through", "passes text to the data source's own SQL, but a formula here is worked out by the engine, in JavaScript, SQL and Python alike");
ok("P06.S193", "KNIME Column Expressions: several formulas in one step, one per line, each able to use the ones above it", async () => {
  const out = await runOnFrame(enriched.df, [step("derive-columns", { formulas: "line_total = [qty] * [unit_price]\n// a comment\n[net] = line_total * (1 - [discount])\nbig = IF(net > 500, \"big\", \"small\")" })]);
  const names = out.df.columns.map((c) => c.name);
  expect(names.slice(-3)).toEqual(["line_total", "net", "big"]);
  expect(values(out.df, "line_total")[0]).toBe(Number(values(out.df, "qty")[0]) * Number(values(out.df, "unit_price")[0]));
  expect(values(out.df, "big").filter((v) => v === "big").length).toBeGreaterThan(0);
  expect(out.log.join(" ")).toMatch(/Derived 3 columns: line_total, net, big/);
  // A line that fails stops the step with the line named; the table is left as it was before that line.
  const bad = await runOnFrame(enriched.df, [step("derive-columns", { formulas: "a = [qty] * 2\nb = BOGUS([qty])" })]);
  expect(bad.log.join(" ")).toMatch(/line 2 \(b\)/);
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("derive-columns")!.validateParams?.({ formulas: "a = 1\na = 2" } as never)).toMatch(/names "a" again/);
  expect(getTransform("derive-columns")!.validateParams?.({ formulas: "just text" } as never)).toMatch(/no name/);
});
ok("P06.S197", "Parameters inside formulas ({{threshold}} written in a Custom column's formula, filled when the recipe runs), like KNIME's flow variables in an expression", async () => {
  const { resolvePipeline } = await import("../../lib/dataHub/transform/parameters");
  const { pipelineOf } = await import("./harness/recipe");
  const { PipelineRunner } = await import("../../lib/ml/preprocessing/pipeline");
  const pipeline = pipelineOf([step("derive-column", { outputName: "size", formulaExpression: 'IF([qty] > {{threshold}}, "big", "small")' }), step("derive-column", { outputName: "label", formulaExpression: '"{{label}}: " & [size]' })], {
    parameters: [{ name: "threshold", type: "number", default: 5 }, { name: "label", type: "string", default: "order" }],
  });
  const run = async (values?: Record<string, unknown>) => {
    const { pipeline: resolved, issues } = resolvePipeline(pipeline, values);
    expect(issues).toEqual([]);
    return (await PipelineRunner.fitTransform(resolved, enriched.df, { strict: true })).df;
  };
  const count = (df: DataFrame, word: string) => values(df, "size").filter((v) => v === word).length;
  const qty = enriched.df.columns.find((c) => c.name === "qty")!.values as number[];
  // The default, then another value: the same recipe gives a different answer.
  expect(count(await run(), "big")).toBe(qty.filter((q) => q > 5).length);
  expect(count(await run({ threshold: 1 }), "big")).toBe(qty.filter((q) => q > 1).length);
  expect(count(await run({ threshold: 100 }), "big")).toBe(0);
  expect(values(await run({ label: "line" }), "label")[0]).toMatch(/^line: (big|small)$/);
  // A parameter that is not defined is said so, and the formula is left as written, so the step fails rather than guessing.
  const unknown = resolvePipeline(pipelineOf([step("derive-column", { outputName: "x", formulaExpression: "[qty] > {{nothing}}" })]));
  expect(unknown.issues[0].message).toMatch(/nothing isn't defined/);
});
  outOfScope("P06.S210", "Qlik set analysis", "belongs to another product's own application, language or file model, which this tool does not embed");
  outOfScope("P06.S211", "LookML measures, derived tables and Liquid templating", "belongs to another product's own application, language or file model, which this tool does not embed");
  outOfScope("P06.S213", "Google Sheets QUERY(), ARRAYFORMULA, IMPORTRANGE, GOOGLEFINANCE", "belongs to another product's own application, language or file model, which this tool does not embed");
});

describe("P06 the same calculation by every route", () => {
  ok("P06.S190", "Math formula: qty × unit_price × (1 − discount) in a Derive column step = GOLD-02", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "check", formulaExpression: "ROUND([qty] * [unit_price] * (1 - [discount]), 2)" })]);
    expect(values(out.df, "check")).toEqual(values(enriched.df, "sales"));
  });
  ok("P06.S192", "Rule engine: ordered rules, the first that matches wins", () => {
    expect(evaluate(oneRow(), 'IFS(1 > 2, "a", 2 > 1, "b", TRUE(), "c")')).toBe("b");
  });
  ok("P06.S214", "SQL as a calculation language: a SELECT over the tables data / other / third is checked, then run in DuckDB", async () => {
    expect(sqlProblem("SELECT region, SUM(qty) FROM data GROUP BY region")).toBeNull();
    expect(sqlProblem("DROP TABLE data")).not.toBeNull();
    const result = await engine.query("SELECT 6 * 7 AS answer");
    expect(result.rows[0][0]).toBe(42);
  });
});
