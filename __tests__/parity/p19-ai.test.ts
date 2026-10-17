// P19 — AI-assisted analytics. DLWAY's assistant (Copilot) is a coding agent: it reads and writes the project's files, notebooks and pipelines through tools, with a language model behind it that needs a network and gives different words each time, so a
// golden "ask → answer" check cannot run here, and there is no question box that answers from the model. What can be held to the numbers is the part of "augmented analytics" that is plain computation: the Smart narrative visual, drivers behind a number by
// the dashboard's own filters, model explanations (P10), anomaly detection on a series, and a sentiment function over rows. The rest is listed as missing or audited.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { audited, ok, outOfScope } from "./harness/parity";
import { renderChart } from "./harness/chartRender";
import { asMap, chart, condition, dataset, dimension, handSum, measure, recordsOf, widget } from "./harness/dashboardScene";
import { miniModel } from "./harness/model";
import { SemanticModel } from "../../lib/model/semantic";
import { askModel, schemaFromModel } from "../../components/studio/dashboard/qa/modelBackend";
import { pageFromDescription, pageNameOf } from "../../components/studio/dashboard/qa/page";
import { chartFromDescription, readStyle, restyleInWords } from "../../components/studio/dashboard/qa/restyle";
import { composeDigest, decompositionTree, detectSeriesAnomalies, explainValue, forecastNarrative, formatInsightNumber, quickInsights, scoreSplits, sumsBy, type InsightField } from "../../lib/assist/insights";
import { aiSplitOrder, withAiSplit } from "../../components/studio/dashboard/aiSplit";
import { digestMessage, sendDigest } from "../../lib/assist/deliver";
import { forecastSheet } from "../../lib/stats/forecast";
import { explainDax, explainFormula, explainPipeline } from "../../lib/assist/explain";
import { repairFormula, suggestFormulaFixes } from "../../lib/assist/fixes";
import { validateFormula } from "../../lib/formula/validate";
import { describeColumn, describeColumns, describeMeasure } from "../../lib/assist/describe";
import { profileDataset } from "../../lib/dataHub/profile";
import { aiOffReason, isAiEnabled, setAiSwitch } from "../../lib/ai/switches";
import { NOOP_LOOP_CALLBACKS, runAgentTurn } from "../../lib/copilot/agent-loop";
import { DEFAULT_MARKS } from "../../components/studio/dashboard/types";
import { parseQuestion } from "../../components/studio/dashboard/qa/parse";
import { runOnRecords, toSql } from "../../components/studio/dashboard/qa/run";
import { schemaFromRecords, suggestSynonyms, type QaFieldInput, type QaSchemaOptions } from "../../components/studio/dashboard/qa/schema";
import { suggestFieldSynonyms, suggestQuestions } from "../../components/studio/dashboard/qa/suggest";
import { parseTermDefinition, withTerm } from "../../components/studio/dashboard/qa/terms";
import { describeAnswer, linkAnswer } from "../../components/studio/dashboard/qa/answer";
import { queryToVisual } from "../../components/studio/dashboard/qa/widget";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
let model: SemanticModel;
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  model = await miniModel(engine, t);
  dataset.records = recordsOf((await enrichedOrders(engine, t)).df);
  // the same rows as a table of the engine, to run the SQL of an answer on
  const keys = Object.keys(dataset.records[0]);
  const cell = (v: unknown) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [keys.join(","), ...dataset.records.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\n");
  await engine.registerFile("qa_orders.csv", new Blob([csv], { type: "text/csv" }));
  await engine.query("CREATE OR REPLACE TABLE orders AS SELECT * FROM read_csv_auto('qa_orders.csv')");
}, 120_000);
afterAll(async () => {
  await engine.close();
});

/** 15 July 2024: where "last quarter" is counted from in the questions below (the data is January to June 2024). */
const NOW = new Date(Date.UTC(2024, 6, 15));
const ORDER_FIELDS: QaFieldInput[] = [
  ...["order_id", "cust_id", "name", "prod_id", "product_name", "category", "sub_category", "segment", "region", "country", "store_name", "ship_mode", "status", "month", "order_date", "ship_date"].map((id): QaFieldInput => ({ id, name: id, type: "dimension" })),
  ...["qty", "sales", "profit", "cost", "discount", "margin", "gross", "net_sales"].map((id): QaFieldInput => ({ id, name: id, type: "measure", agg: id === "discount" || id === "margin" ? "avg" : "sum" })),
];
const INSIGHT_FIELDS: InsightField[] = ORDER_FIELDS.map((f) => ({ id: f.id, name: f.name, kind: f.type === "measure" ? "measure" : f.id.endsWith("_date") ? "date" : "dimension", ...(f.id === "month" ? { grain: "month" as const } : {}) }));
const qaSchema = (options: QaSchemaOptions = {}) => schemaFromRecords(dataset.records, ORDER_FIELDS, { tableName: "orders", terms: [], ...options });

const narrative = (key: string, rows: ReturnType<typeof chart>): string => renderChart("smart-narrative", rows, { measureKeys: [key] }).body.textContent ?? "";

describe("P19 Stage A — natural-language query", () => {
  ok("P19.S001", "A question typed in words becomes a chart: 'total sales' is a number (6315), 'sales by region' columns, 'sales by month' a line, 'sales by region and category' stacked columns, 'top 3 customers by sales' bars — and each draws the numbers the question asks for", () => {
    const visual = (q: string) => {
      const parsed = parseQuestion(q, qaSchema(), { now: NOW, defaultYear: 2024 });
      if (!parsed.ok) throw new Error(`${q}: ${parsed.reason}`);
      let n = 0;
      return { query: parsed.query, ...queryToVisual(parsed.query, qaSchema(), { datasetId: "d1", makeId: () => `v${++n}` }) };
    };
    const draw = (v: ReturnType<typeof visual>) => chart(v.widgets[0], { widgets: v.widgets, page: v.conditions });
    const total = visual("total sales");
    expect(total.widgets).toHaveLength(1);
    expect(total.widgets[0].chartType).toBe("card");
    expect(Number(draw(total)[0].sales)).toBe(6315);
    const byRegion = visual("sales by region");
    expect(byRegion.widgets[0].chartType).toBe("column");
    expect(byRegion.widgets[0].shelves.columns.map((f) => f.id)).toEqual(["region"]);
    expect(byRegion.widgets[0].shelves.rows.map((f) => [f.id, f.agg])).toEqual([["sales", "sum"]]);
    expect(asMap(draw(byRegion), "sales")).toEqual({ East: 3900, West: 640, Asia: 1500, Europe: 200, Unknown: 75 });
    expect(byRegion.widgets[0].marks.title).toBe("Sales by region");
    const overTime = visual("sales by month");
    expect(overTime.widgets[0].chartType).toBe("line");
    expect(Object.keys(asMap(draw(overTime), "sales"))).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    const two = visual("sales by region and category");
    expect(two.widgets[0].chartType).toBe("stacked-column");
    expect(two.widgets[0].shelves.color.map((f) => f.id)).toEqual(["category"]);
    const ranked = visual("top 3 customers by sales");
    expect(ranked.widgets[0].chartType).toBe("bar");
    expect(asMap(draw(ranked), "sales")).toEqual({ C004: 2380, C001: 1520, C003: 1350 });
    // the conditions of the question belong to its visual alone
    const technology = visual("sales for Technology by region");
    expect(technology.conditions.every((c) => c.scope === "visual" && c.widgetId === technology.widgets[0].id)).toBe(true);
    expect(asMap(draw(technology), "sales")).toEqual({ East: 3480, Asia: 1350, West: handSum("sales", (r) => r.category === "Technology" && r.region === "West") });
    expect(Object.keys(asMap(draw(technology), "sales")).sort()).toEqual([...new Set(dataset.records.filter((r) => r.category === "Technology").map((r) => String(r.region)))].sort());
    const other = widget("other", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    expect(asMap(chart(other, { widgets: [other, ...technology.widgets], page: technology.conditions }), "sales").East).toBe(3900); // another visual is not narrowed
    // several numbers and no groups: a number for each
    const pair = visual("sales vs profit");
    expect(pair.widgets.map((w) => w.chartType)).toEqual(["card", "card"]);
    expect(pair.widgets.map((w) => Number(chart(w, { widgets: pair.widgets, page: pair.conditions })[0][w.shelves.rows[0].id]))).toEqual([6315, 2165]);
  });
  ok("P19.S002", "Synonyms and a linguistic schema: revenue means Sales and client means Customer, so 'revenue by client' reads as sales by customer; a synonym can be added to a field, the words a question could use are suggested from the field's name, and a word not known is named with the fields it is close to", () => {
    const schema = qaSchema();
    const same = (a: string, b: string) => {
      const x = parseQuestion(a, schema, { now: NOW }), y = parseQuestion(b, schema, { now: NOW });
      expect(x.ok && y.ok).toBe(true);
      if (x.ok && y.ok) {
        expect(x.query.measures).toEqual(y.query.measures);
        expect(x.query.groupBy).toEqual(y.query.groupBy);
      }
    };
    same("revenue by client", "sales by customer");
    same("takings per buyer", "sales by cust_id");
    same("units by shop", "qty by store_name");
    same("profit by area", "profit by region");
    // a synonym given to a field is read like its name, and other names the field has still work
    const given = parseQuestion("turnover by territory", qaSchema({ synonyms: { sales: ["turnover"], region: ["territory"] } }), { now: NOW });
    expect(given.ok && given.query.measures[0].field).toBe("sales");
    expect(given.ok && given.query.groupBy).toEqual(["region"]);
    // the synonyms worked out from a name
    expect(suggestSynonyms("cust_id")).toEqual(expect.arrayContaining(["customer", "client", "buyer"]));
    expect(suggestSynonyms("qty")).toEqual(expect.arrayContaining(["quantity", "units"]));
    expect(suggestSynonyms("sales")).toEqual(expect.arrayContaining(["revenue", "turnover"]));
    expect(suggestSynonyms("product_name")).toEqual(expect.arrayContaining(["product", "item"]));
    expect(suggestSynonyms("sub_category")).not.toContain("department"); // only the whole name is looked up, not each word of it
    // a word that is not known is said so, with the fields it is close to
    const typo = parseQuestion("total revenew", schema, { now: NOW });
    expect(typo.ok).toBe(false);
    if (!typo.ok) {
      expect(typo.unresolved).toEqual(["revenew"]);
      expect(typo.didYouMean).toContain("sales");
    }
    const partly = parseQuestion("sales by regoin", schema, { now: NOW });
    expect(partly.ok && partly.query.unresolved).toEqual(["regoin"]);
    expect(partly.ok && partly.query.didYouMean).toContain("region");
    // the synonyms written on the measures of a semantic model are read too (P07.S101)
    const withSynonyms = new SemanticModel({ ...model.def, measures: (model.def.measures ?? []).map((x) => (x.name === "Sales" ? { ...x, synonyms: ["money in"] } : x)) }, { today: 45473 });
    const asked = askModel("total money in", withSynonyms, {}, { now: NOW });
    expect(asked.parse.ok && asked.parse.query.measures[0].field).toBe("[Sales]");
    expect(asked.result?.rows[0].values[0]).toBe(6315);
    expect(askModel("total money in", model, {}, { now: NOW }).parse.ok).toBe(false); // the model without the synonym does not know the words
    // each word is explained: what it was taken to mean
    const explained = parseQuestion("revenue by client", schema, { now: NOW });
    expect(explained.ok && explained.query.understood.map((u) => [u.phrase, u.meaning])).toEqual([["revenue", "sales (total)"], ["client", "by cust_id"]]);
  });
  ok("P19.S003", "Suggested questions: made from the fields of the dataset — a total, the measure by each category and by month, the leaders, a comparison, the highest — and every one of them is understood and gives an answer", () => {
    const schema = qaSchema();
    const suggestions = suggestQuestions(schema, 12);
    expect(suggestions.length).toBeGreaterThanOrEqual(6);
    expect(suggestions[0]).toBe("total sales");
    expect(suggestions).toContain("sales by month");
    expect(suggestions.filter((q) => q.startsWith("sales by ")).length).toBeGreaterThanOrEqual(3);
    expect(suggestions.some((q) => q.startsWith("top 3 "))).toBe(true);
    expect(suggestions.some((q) => / vs /.test(q))).toBe(true);
    expect(suggestions.some((q) => q.startsWith("which "))).toBe(true);
    expect(new Set(suggestions).size).toBe(suggestions.length);
    for (const q of suggestions) {
      const parsed = parseQuestion(q, schema, { now: NOW, defaultYear: 2024 });
      expect(parsed.ok, q).toBe(true);
      if (parsed.ok) {
        expect(parsed.query.unresolved, q).toEqual([]);
        expect(runOnRecords(parsed.query, schema, dataset.records, NOW).rows.length, q).toBeGreaterThan(0);
      }
    }
    expect(suggestQuestions({ ...schema, fields: schema.fields.filter((f) => f.kind !== "measure") })).toEqual([]);
  });
  ok("P19.S004", "Time words: last quarter, last 3 months, last month, this year, year to date, in 2024, in March 2024, in Q1 2024, in June, since April 2024 — each filters the date column the way it is said, counted from the day the question is asked", () => {
    const sales = (q: string, now: Date = NOW) => {
      const parsed = parseQuestion(q, qaSchema(), { now, defaultYear: 2024 });
      if (!parsed.ok) throw new Error(`${q}: ${parsed.reason}`);
      return runOnRecords(parsed.query, qaSchema(), dataset.records, now).rows[0].values[0];
    };
    const between = (from: string, to: string) => handSum("sales", (r) => Number(r.order_date) >= Date.parse(from) && Number(r.order_date) <= Date.parse(to));
    expect(sales("sales in 2024")).toBe(6315);
    expect(sales("sales in March 2024")).toBe(between("2024-03-01", "2024-03-31"));
    expect(sales("sales in March 2024")).toBe(2480);
    expect(sales("sales in Q1 2024")).toBe(between("2024-01-01", "2024-03-31"));
    expect(sales("sales in Q2 2024")).toBe(between("2024-04-01", "2024-06-30"));
    expect(sales("sales in June")).toBe(between("2024-06-01", "2024-06-30"));
    expect(sales("sales since April 2024")).toBe(between("2024-04-01", "2024-12-31"));
    expect(sales("sales in 2023")).toBe(0);
    // counted from the day of asking: on 15 July 2024 the last quarter is April to June, the last month June
    expect(sales("sales last quarter")).toBe(between("2024-04-01", "2024-06-30"));
    expect(sales("sales last month")).toBe(between("2024-06-01", "2024-06-30"));
    expect(sales("sales last 3 months")).toBe(between("2024-04-01", "2024-06-30"));
    expect(sales("sales this year")).toBe(6315);
    expect(sales("sales year to date")).toBe(6315);
    expect(sales("sales this month")).toBe(0);
    // the same words on another day mean another time
    expect(sales("sales last quarter", new Date(Date.UTC(2024, 3, 20)))).toBe(between("2024-01-01", "2024-03-31"));
    expect(sales("sales year to date", new Date(Date.UTC(2024, 2, 10)))).toBe(between("2024-01-01", "2024-03-10"));
    expect(sales("sales last year", new Date(Date.UTC(2025, 1, 1)))).toBe(6315);
    // with groups and other words
    const monthly = parseQuestion("sales by month in 2024", qaSchema(), { now: NOW });
    expect(monthly.ok && runOnRecords(monthly.query, qaSchema(), dataset.records, NOW).rows.map((r) => r.keys[0])).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    // the condition is on the date column, and the words are explained
    const parsed = parseQuestion("sales last quarter", qaSchema(), { now: NOW });
    expect(parsed.ok && parsed.query.filters[0]).toMatchObject({ field: "order_date", op: "relative_date", relative: { unit: "quarter", amount: 1, mode: "last" } });
    expect(parsed.ok && parsed.query.understood.map((u) => u.phrase)).toContain("last quarter");
    // a dataset with no date field says so instead of ignoring the words
    const noDates = parseQuestion("sales last quarter", { ...qaSchema(), fields: qaSchema().fields.filter((f) => f.kind !== "date" && f.id !== "month") }, { now: NOW });
    expect(noDates.ok && noDates.query.understood.some((u) => /no date field/.test(u.meaning))).toBe(true);
    // a table with a month column but no date column filters its months
    const byMonthOnly = parseQuestion("sales in Q1 2024", { ...qaSchema(), fields: qaSchema().fields.filter((f) => f.kind !== "date") }, { now: NOW });
    expect(byMonthOnly.ok && byMonthOnly.query.filters[0]).toMatchObject({ field: "month", op: "in", values: ["2024-01", "2024-02", "2024-03"] });
  });
  ok("P19.S005", "Top-N and superlatives: 'top 3 customers by sales', 'bottom 2 regions by profit', 'which region has the highest sales', 'best category', 'lowest profit', 'highest sales' — a ranking keeps that many groups, a superlative with no group is the largest or smallest value", () => {
    const run = (q: string) => {
      const parsed = parseQuestion(q, qaSchema(), { now: NOW });
      if (!parsed.ok) throw new Error(`${q}: ${parsed.reason}`);
      return { query: parsed.query, rows: runOnRecords(parsed.query, qaSchema(), dataset.records, NOW).rows };
    };
    const bySum = (key: string, value: string) => {
      const sums = new Map<string, number>();
      for (const r of dataset.records) sums.set(String(r[key]), (sums.get(String(r[key])) ?? 0) + Number(r[value]));
      return [...sums.entries()].sort((a, b) => b[1] - a[1]);
    };
    expect(run("top 3 customers by sales").rows.map((r) => [r.keys[0], r.values[0]])).toEqual(bySum("cust_id", "sales").slice(0, 3));
    expect(run("bottom 2 regions by profit").rows.map((r) => [r.keys[0], r.values[0]])).toEqual(bySum("region", "profit").slice(-2).reverse());
    expect(run("which region has the highest sales").rows.map((r) => [r.keys[0], r.values[0]])).toEqual([["East", 3900]]);
    expect(run("which category has the lowest profit").rows.map((r) => [r.keys[0], r.values[0]])).toEqual(bySum("category", "profit").slice(-1));
    expect(run("best category by sales").rows.map((r) => r.keys[0])).toEqual(["Technology"]);
    expect(run("highest sales by region").rows.map((r) => r.keys[0])).toEqual(["East"]);
    expect(run("top 5 products by quantity").rows.map((r) => r.keys[0])).toEqual(bySum("product_name", "qty").slice(0, 5).map((e) => e[0]));
    expect(run("top 2 regions").rows).toHaveLength(2); // no measure named: the default one, sales
    expect(run("top 2 regions").rows.map((r) => r.keys[0])).toEqual(["East", "Asia"]);
    // the query says what was ranked
    expect(run("top 3 customers by sales").query.topN).toEqual({ n: 3, direction: "top", field: "cust_id", measure: "sales" });
    expect(run("bottom 2 regions by profit").query.topN).toMatchObject({ n: 2, direction: "bottom" });
    // with no group, a superlative is the largest or the smallest value
    expect(run("highest sales").rows[0].values[0]).toBe(Math.max(...dataset.records.map((r) => Number(r.sales))));
    expect(run("lowest profit").rows[0].values[0]).toBe(Math.min(...dataset.records.map((r) => Number(r.profit))));
    // a top N is also a Top N filter of the dashboard, so the visual that answers it keeps those groups
    const filter = run("top 3 customers by sales").query.filters.find((c) => c.op === "top_n")!;
    expect(filter).toMatchObject({ op: "top_n", topN: 3, topNMeasure: "sales", field: "cust_id" });
    const bottom = run("bottom 2 regions by profit").query.filters.find((c) => c.op === "top_n")!;
    expect(bottom.topNDirection).toBe("bottom");
    const lowest = chart(widget("w", "bar", { columns: [dimension("region")], rows: [measure("profit")] }), { page: [{ ...bottom, scope: "page" }] });
    expect(lowest.map((r) => r.name).sort()).toEqual(bySum("region", "profit").slice(-2).map((e) => e[0]).sort());
  });
  ok("P19.S006", "Comparisons: 'Express vs Standard average sales' compares the two ship modes on the average, 'East vs West sales' the two regions on the total, 'compare Technology and Furniture profit' the two categories, 'sales vs profit' two measures side by side", () => {
    const run = (q: string) => {
      const parsed = parseQuestion(q, qaSchema(), { now: NOW });
      if (!parsed.ok) throw new Error(`${q}: ${parsed.reason}`);
      return { query: parsed.query, rows: runOnRecords(parsed.query, qaSchema(), dataset.records, NOW).rows };
    };
    const mean = (rows: Record<string, unknown>[], key: string) => rows.reduce((s, r) => s + Number(r[key]), 0) / rows.length;
    const express = run("Express vs Standard average sales");
    expect(express.query.compare).toEqual({ field: "ship_mode", values: ["Express", "Standard"] });
    expect(express.query.measures).toMatchObject([{ field: "sales", agg: "avg" }]);
    expect(Object.fromEntries(express.rows.map((r) => [r.keys[0], r.values[0]]))).toEqual({
      Express: mean(dataset.records.filter((r) => r.ship_mode === "Express"), "sales"),
      Standard: mean(dataset.records.filter((r) => r.ship_mode === "Standard"), "sales"),
    });
    expect(Object.fromEntries(run("East vs West sales").rows.map((r) => [r.keys[0], r.values[0]]))).toEqual({ East: 3900, West: 640 });
    expect(Object.fromEntries(run("East versus Asia versus West sales").rows.map((r) => [r.keys[0], r.values[0]]))).toEqual({ East: 3900, Asia: 1500, West: 640 });
    expect(Object.fromEntries(run("compare Technology and Furniture profit").rows.map((r) => [r.keys[0], r.values[0]]))).toEqual({
      Technology: handSum("profit", (r) => r.category === "Technology"),
      Furniture: handSum("profit", (r) => r.category === "Furniture"),
    });
    expect(Object.fromEntries(run("Technology compared to Office Supplies sales").rows.map((r) => [r.keys[0], r.values[0]]))).toEqual({ Technology: 4930, "Office Supplies": 300 });
    const measures = run("sales vs profit");
    expect(measures.query.measures.map((m) => m.field)).toEqual(["sales", "profit"]);
    expect(measures.rows[0].values).toEqual([6315, 2165]);
    // the compared values are the only ones kept
    expect(run("East vs West sales").rows).toHaveLength(2);
  });
  ok("P19.S007", "Teach the question box a term: 'big orders' = qty over 20 makes 'total sales of big orders' 200, a meaning is written in a few words (qty > 20, category is Technology, sales between 100 and 200, region in East, West), a wrong one says what is wrong, and teaching the same words again replaces them", () => {
    const base = qaSchema({ terms: [] });
    const untaught = parseQuestion("total sales of big orders", base, { now: NOW });
    expect(untaught.ok && untaught.query.unresolved).toEqual(["big"]); // the word is not known yet
    const taught = parseTermDefinition("big orders", "qty > 20", base);
    expect(taught).toEqual({ ok: true, term: { phrase: "big orders", conditions: [{ field: "qty", op: "gt", numValue: 20 }] } });
    if (!taught.ok) return;
    const schema = { ...base, terms: withTerm(base.terms, taught.term) };
    const parsed = parseQuestion("total sales of big orders", schema, { now: NOW });
    expect(parsed.ok && runOnRecords(parsed.query, schema, dataset.records, NOW).rows[0].values[0]).toBe(handSum("sales", (r) => Number(r.qty) > 20));
    expect(parsed.ok && parsed.query.understood).toEqual(expect.arrayContaining([{ phrase: "big orders", meaning: "qty > 20" }]));
    expect(parsed.ok && parsed.query.unresolved).toEqual([]);
    // a taught word works with the others
    const withRegion = parseQuestion("big orders by region", schema, { now: NOW });
    expect(withRegion.ok && runOnRecords(withRegion.query, schema, dataset.records, NOW).rows.map((r) => r.keys[0])).toEqual([...new Set(dataset.records.filter((r) => Number(r.qty) > 20).map((r) => String(r.region)))]);
    // the ways to say what a term means
    const meaning = (text: string) => parseTermDefinition("x", text, base);
    expect(meaning("category is Technology")).toMatchObject({ ok: true, term: { conditions: [{ field: "category", op: "in", values: ["Technology"] }] } });
    expect(meaning("sales between 100 and 200")).toMatchObject({ ok: true, term: { conditions: [{ field: "sales", op: "between", numValue: 100, numValue2: 200 }] } });
    expect(meaning("region in East, West")).toMatchObject({ ok: true, term: { conditions: [{ field: "region", op: "in", values: ["East", "West"] }] } });
    expect(meaning("status is not Cancelled")).toMatchObject({ ok: true, term: { conditions: [{ field: "status", op: "not_in", values: ["Cancelled"] }] } });
    expect(meaning("discount >= 10%")).toMatchObject({ ok: true, term: { conditions: [{ field: "discount", op: "gte", numValue: 0.1 }] } });
    expect(meaning("quantity < 3")).toMatchObject({ ok: true, term: { conditions: [{ field: "qty", op: "lt", numValue: 3 }] } });
    // what is wrong is said
    expect(meaning("weight > 3")).toEqual({ ok: false, reason: "There is no field called “weight”." });
    expect(meaning("")).toMatchObject({ ok: false });
    expect(meaning("qty")).toMatchObject({ ok: false, reason: expect.stringContaining("could not read") });
    expect(meaning("qty > many")).toMatchObject({ ok: false, reason: expect.stringContaining("is a number") });
    expect(parseTermDefinition("", "qty > 20", base)).toMatchObject({ ok: false });
    // teaching the same words again replaces the meaning
    const again = parseTermDefinition("Big Orders", "qty > 4", base);
    if (!again.ok) return;
    const replaced = withTerm(schema.terms, again.term);
    expect(replaced).toHaveLength(1);
    expect(replaced[0].conditions[0].numValue).toBe(4);
  });
  ok("P19.S008", "Show the query an answer used: every question is also written as SQL — the select, the where with the dates worked out, the group by, the having for 'customers with sales over 1000', the order and limit of a top N — and that SQL, run on the data, gives the answer's numbers", async () => {
    const schema = qaSchema();
    const sql = (q: string) => {
      const parsed = parseQuestion(q, schema, { now: NOW, defaultYear: 2024 });
      if (!parsed.ok) throw new Error(`${q}: ${parsed.reason}`);
      return toSql(parsed.query, schema, NOW);
    };
    expect(sql("total sales")).toBe('SELECT SUM(sales) AS sales\nFROM orders');
    expect(sql("average profit by segment")).toBe('SELECT segment, AVG(profit) AS "average of profit"\nFROM orders\nGROUP BY segment');
    expect(sql("sales for Technology in Asia")).toBe("SELECT SUM(sales) AS sales\nFROM orders\nWHERE category IN ('Technology')\n  AND region IN ('Asia')");
    expect(sql("sales excluding Cancelled")).toContain("WHERE status NOT IN ('Cancelled')");
    expect(sql("sales in March 2024")).toContain("WHERE CAST(epoch_ms(order_date) AS DATE) BETWEEN DATE '2024-03-01' AND DATE '2024-03-31'");
    expect(sql("sales last quarter")).toContain("BETWEEN DATE '2024-04-01' AND DATE '2024-06-30'");
    expect(sql("top 3 customers by sales")).toBe("SELECT cust_id, SUM(sales) AS sales\nFROM orders\nGROUP BY cust_id\nORDER BY sales DESC\nLIMIT 3");
    expect(sql("bottom 2 regions by profit")).toContain("ORDER BY profit ASC\nLIMIT 2");
    expect(sql("customers with sales over 1000")).toBe("SELECT cust_id, SUM(sales) AS sales\nFROM orders\nGROUP BY cust_id\nHAVING SUM(sales) > 1000");
    expect(sql("how many orders")).toBe('SELECT COUNT(DISTINCT order_id) AS "Number of order_id"\nFROM orders');
    expect(sql("sales by month")).toContain("GROUP BY month\nORDER BY month");
    // run on the data, the SQL gives what the answer gave
    const closeRows = async (q: string) => {
      const parsed = parseQuestion(q, schema, { now: NOW, defaultYear: 2024 });
      if (!parsed.ok) throw new Error(q);
      const mine = runOnRecords(parsed.query, schema, dataset.records, NOW);
      const theirs = await engine.query(toSql(parsed.query, schema, NOW));
      const key = (cells: unknown[]) => cells.slice(0, parsed.query.groupBy.length).map((c) => (c === null ? "(blank)" : String(c))).join("/");
      const asMapRows = (rows: { key: string; values: number[] }[]) => Object.fromEntries(rows.map((r) => [r.key, r.values]));
      const expectedRows = mine.rows.map((r) => ({ key: r.keys.join("/"), values: r.values }));
      const actualRows = theirs.rows.map((cells) => ({ key: key(cells), values: cells.slice(parsed.query.groupBy.length).map(Number) }));
      expect(Object.keys(asMapRows(actualRows)).sort(), q).toEqual(Object.keys(asMapRows(expectedRows)).sort());
      for (const row of expectedRows) row.values.forEach((v, i) => expect(asMapRows(actualRows)[row.key][i], `${q} / ${row.key}`).toBeCloseTo(v, 6));
    };
    for (const q of ["total sales", "sales by region", "average profit by segment", "how many orders", "number of orders by status", "sales for Technology in Asia", "sales excluding Cancelled", "sales in March 2024", "sales last quarter", "sales by month in 2024", "top 3 customers by sales", "bottom 2 regions by profit", "customers with sales over 1000", "Express vs Standard average sales", "median sales", "maximum profit by region", "how many unique customers"]) await closeRows(q);
  });
  audited("P19.S009", "Calculation authoring in words: the Copilot panel writes code, formulas and pipelines in the project through tools and shows each change as a diff before it is kept", [{ file: "lib/copilot/agent-loop.ts" }, { file: "lib/copilot/diff.ts" }, { file: "components/studio/CopilotPanel.tsx" }], { level: "L1" });
  audited("P19.S010", "Data-preparation steps in words: the assistant builds and runs pipelines (steps, wires, parameters) through its pipeline tools", [{ file: "lib/copilot/tools/pipelines.ts" }, { file: "__tests__/copilot/tools-pipelines.test.ts" }], { level: "L1" });
  ok("P19.S011", "A whole report page from a description: 'a sales overview by region and category' is a page with the total as a number, sales by month as a line, sales by region and by category as columns and the leading regions as bars — each made by asking the data, so they show what the question box answers — and a description that narrows (for Technology in 2024) narrows every visual", () => {
    const schema = qaSchema();
    let n = 0;
    const makeId = () => `v${++n}`;
    const built = pageFromDescription("create a sales overview page by region and category", schema, { datasetId: "d1", makeId, now: NOW, defaultYear: 2024 })!;
    expect(built.page.name).toBe("Sales overview by region and category");
    expect(built.questions).toEqual(["total sales", "sales by month", "sales by region", "sales by category", "top 5 region by sales"]);
    expect(built.page.widgets.map((w) => w.chartType)).toEqual(["card", "line", "column", "column", "bar"]);
    // every visual shows what its question gives
    const asked = (q: string) => {
      const parsed = parseQuestion(q, schema, { now: NOW });
      if (!parsed.ok) throw new Error(q);
      return Object.fromEntries(runOnRecords(parsed.query, schema, dataset.records, NOW).rows.map((r) => [r.keys.join("/"), r.values[0]]));
    };
    built.page.widgets.forEach((w, i) => {
      const drawn = chart(w, { widgets: built.page.widgets, page: built.page.filterConditions });
      const expected = asked(built.questions[i]);
      const got = w.chartType === "card" ? { "": Number(drawn[0][w.shelves.rows[0].id]) } : asMap(drawn, w.shelves.rows[0].id);
      expect(got, built.questions[i]).toEqual(expected);
    });
    // the visuals are laid out without overlapping, inside the page
    const boxes = built.page.widgets.map((w) => [w.x, w.y, w.x + w.width, w.y + w.height]);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3]).toBe(true)));
    expect(Math.max(...boxes.map((b) => b[2]))).toBeLessThanOrEqual(built.page.canvas!.width);
    expect(Math.max(...boxes.map((b) => b[3]))).toBeLessThanOrEqual(built.page.canvas!.height);
    // a description that narrows narrows each visual
    const narrowed = pageFromDescription("a sales overview for Technology in 2024", schema, { datasetId: "d1", makeId, now: NOW, defaultYear: 2024 })!;
    const total = narrowed.page.widgets[0];
    expect(Number(chart(total, { widgets: narrowed.page.widgets, page: narrowed.page.filterConditions })[0].sales)).toBe(4930);
    const bySegment = narrowed.page.widgets.find((w) => w.shelves.columns[0]?.id === "segment")!;
    expect(Object.values(asMap(chart(bySegment, { widgets: narrowed.page.widgets, page: narrowed.page.filterConditions }), "sales")).reduce((s, v) => s + v, 0)).toBe(4930);
    // a description that names a measure gets that measure; one that names nothing gets the default
    expect(pageFromDescription("a profit summary", schema, { datasetId: "d1", makeId, now: NOW })!.questions[0]).toBe("total profit");
    expect(pageFromDescription("an overview", schema, { datasetId: "d1", makeId, now: NOW })!.questions[0]).toBe("total sales");
    expect(pageFromDescription("an overview", { ...schema, fields: schema.fields.filter((f) => f.kind !== "measure") }, { datasetId: "d1", makeId, now: NOW })).toBeNull();
    expect(pageNameOf("create a customer dashboard")).toBe("Customer");
  });
});

describe("P19 Stage B — automated insights", () => {
  ok("P19.S020", "Explain a data point: March's sales are 2480 and one order line, O1005 (a Laptop for C004, 2280), is 92% of it — found by filtering to the month and ranking its order lines", () => {
    const month = condition({ field: "month", op: "in", values: ["2024-03"] });
    const lines = chart(widget("w", "column", { columns: [dimension("order_id")], rows: [measure("sales")] }), { page: [month] });
    const sorted = [...lines].sort((a, b) => Number(b.sales) - Number(a.sales));
    const total = sorted.reduce((s, r) => s + Number(r.sales), 0);
    expect(total).toBe(2480);
    expect(sorted[0].name).toBe("O1005");
    expect(Math.round((Number(sorted[0].sales) / total) * 100)).toBe(92);
    expect(dataset.records.find((r) => r.order_id === "O1005")).toMatchObject({ product_name: "Laptop Pro 14", cust_id: "C004" });
  }, { level: "L1" });
  ok("P19.S020b", "'Why is March high?' answered by a button: the drivers of a clicked value are found and ranked — March's sales (2480) against 767 in an average other month, and the order O1005 (a Laptop for C004) is 92% of it; a low month is explained the other way; a value that is not there is not explained", () => {
    const explained = explainValue(dataset.records, INSIGHT_FIELDS, { measure: "sales", field: "month", value: "2024-03" })!;
    expect(explained.total).toBe(2480);
    expect(explained.baseline).toBeCloseTo((6315 - 2480) / 5, 9);
    expect(explained.direction).toBe("above");
    const first = explained.drivers[0];
    expect(first).toMatchObject({ field: "order_id", member: "O1005", amount: 2280 });
    expect(first.shareOfValue).toBeCloseTo(2280 / 2480, 9);
    expect(Math.round(first.shareOfValue * 100)).toBe(92);
    // the same rows seen from another field are one driver, not three
    expect(first.alsoExplainedBy).toEqual(expect.arrayContaining([{ field: "product_name", member: "Laptop Pro 14" }, { field: "cust_id", member: "C004" }]));
    expect(explained.drivers.filter((d) => d.member === "Laptop Pro 14")).toEqual([]);
    expect(explained.text).toContain("order_id O1005");
    expect(explained.text).toContain("91.9% of it");
    // drivers are ranked: each adds no more than the one before it over what the average other month has
    for (let i = 1; i < explained.drivers.length; i++) expect(explained.drivers[i].versusOthers).toBeLessThanOrEqual(explained.drivers[i - 1].versusOthers);
    // a low value is explained the other way: what is missing from it
    const low = explainValue(dataset.records, INSIGHT_FIELDS, { measure: "sales", field: "month", value: "2024-02" })!;
    expect(low.direction).toBe("below");
    expect(low.drivers[0].versusOthers).toBeLessThan(0);
    expect(low.total).toBe(250);
    // another field and measure
    const east = explainValue(dataset.records, INSIGHT_FIELDS, { measure: "profit", field: "region", value: "East" })!;
    expect(east.total).toBe(handSum("profit", (r) => r.region === "East"));
    expect(east.drivers.length).toBeGreaterThan(0);
    expect(explainValue(dataset.records, INSIGHT_FIELDS, { measure: "sales", field: "month", value: "1999-01" })).toBeNull();
    expect(explainValue(dataset.records, INSIGHT_FIELDS, { measure: "nothing", field: "month", value: "2024-03" })).toBeNull();
  });
  audited("P19.S021", "Key influencers: permutation importance on held-out rows puts recency first, then complaints and frequency, matching the churn generator's truth (P10.S112); there is no Key Influencers visual", [{ file: "__tests__/parity/p10-tuning-explain-deploy.test.ts", has: ["P10.S112", "recency"] }, { file: "lib/ml/explain/permutation.ts" }], { level: "L1" });
  ok("P19.S022", "A decomposition tree whose AI split picks the field that explains most: at each level the field with the highest adjusted R² for Sales among those left, then the largest member followed — and a tree set to split by itself draws its fields in that order", () => {
    const adjusted = (rows: Record<string, unknown>[], by: string): number | null => {
      const groups = new Map<string, number[]>();
      for (const r of rows) groups.set(String(r[by] ?? "(blank)"), [...(groups.get(String(r[by] ?? "(blank)")) ?? []), Number(r.sales)]);
      const ys = rows.map((r) => Number(r.sales));
      const nn = ys.length, k = groups.size;
      if (k < 2 || k >= nn) return null;
      const my = ys.reduce((s, v) => s + v, 0) / nn;
      const sst = ys.reduce((s, v) => s + (v - my) ** 2, 0);
      const sse = [...groups.values()].reduce((s, g) => { const m = g.reduce((a, b) => a + b, 0) / g.length; return s + g.reduce((a, v) => a + (v - m) ** 2, 0); }, 0);
      return 1 - (sse / (nn - k)) / (sst / (nn - 1));
    };
    // the fields a tree can split by: the text fields that are not ids
    const candidates = ["name", "product_name", "category", "sub_category", "segment", "region", "country", "store_name", "ship_mode", "status", "month"];
    const rank = (rows: Record<string, unknown>[], among: string[]) => among.map((c) => ({ c, a: adjusted(rows, c) })).filter((x): x is { c: string; a: number } => x.a !== null).sort((x, y) => y.a - x.a);
    const best = rank(dataset.records, candidates)[0];
    const scores = scoreSplits(dataset.records, "sales", candidates);
    expect(scores[0].field).toBe(best.c);
    expect(scores[0].explained).toBeCloseTo(best.a, 5);
    expect(scores.map((s) => s.field)).toEqual(rank(dataset.records, candidates).map((x) => x.c));
    // a field that gives every row its own group explains nothing
    expect(scoreSplits(dataset.records, "sales", ["order_id"])).toEqual([]);
    // the tree: the best field, its largest member, then the best of the rest among that member's rows
    const tree = decompositionTree(dataset.records, INSIGHT_FIELDS, { measure: "sales", levels: 3 });
    expect(tree[0].field).toBe(best.c);
    const top = [...sumsBy(dataset.records, best.c, "sales").entries()].sort((a, b) => b[1] - a[1])[0];
    expect(tree[0].followed).toBe(top[0]);
    expect(tree[0].members[0]).toMatchObject({ name: top[0], value: top[1] });
    expect(tree[0].members.reduce((s, m) => s + m.share, 0)).toBeCloseTo(1, 9);
    const inside = dataset.records.filter((r) => String(r[best.c]) === top[0]);
    const second = rank(inside, candidates.filter((c) => c !== best.c)).find((x) => x.a > 0)!;
    expect(tree[1].field).toBe(second.c);
    // a visual set to split by itself has its fields in that order, and drilling follows the values
    const dims = [...new Set(["status", "ship_mode", best.c])];
    const unordered = widget("tree", "decomposition-tree", { columns: dims.map((d) => dimension(d)), rows: [measure("sales")] }, { marks: { ...DEFAULT_MARKS, aiSplit: true } });
    const ordered = withAiSplit(unordered, dataset.records);
    expect(ordered.shelves.columns[0].id).toBe(best.c);
    expect(ordered.shelves.columns.map((f) => f.id).sort()).toEqual([...dims].sort());
    expect(Object.keys(asMap(chart(ordered), "sales")).sort()).toEqual([...new Set(dataset.records.map((r) => String(r[best.c])))].sort());
    const off = { ...unordered, marks: { ...unordered.marks, aiSplit: false } };
    expect(withAiSplit(off, dataset.records)).toBe(off); // off: the order on the shelf
    const drilled = withAiSplit({ ...unordered, drillPath: [top[0]] }, dataset.records);
    expect(drilled.shelves.columns[0].id).toBe(best.c);
    expect(drilled.shelves.columns[1].id).toBe(rank(inside, dims.filter((d) => d !== best.c))[0]?.c ?? dims.filter((d) => d !== best.c)[0]);
    expect(aiSplitOrder(dataset.records, dims, "sales")[0]).toBe(best.c);
  });

  ok("P19.S024", "Smart narrative: the text for Sales by region says that 'East' leads with 3.9K (61.8% of the total) and that 'Unknown' is lowest at 75; with a filter on Technology it is written again from the filtered numbers", () => {
    const byRegion = chart(widget("w", "smart-narrative", { columns: [dimension("region")], rows: [measure("sales")] }));
    const text = narrative("sales", byRegion);
    expect(text).toContain('Across 5 categories, total sales is 6.3K.');
    expect(text).toContain('"East" leads with 3.9K (61.8% of the total).');
    expect(text).toContain('"Unknown" is lowest at 75.');
    const technology = chart(widget("w", "smart-narrative", { columns: [dimension("region")], rows: [measure("sales")] }), { page: [condition({ field: "category", op: "in", values: ["Technology"] })] });
    expect(asMap(technology, "sales").East).toBe(3480);
    expect(narrative("sales", technology)).toContain('"East" leads with 3.5K');
  });
  ok("P19.S025", "Quick insight, the majority: of Sales by category 'Technology' leads with 4.9K (78.1% of the total) — the finding a scan for a dominant value would report", () => {
    const rows = chart(widget("w", "smart-narrative", { columns: [dimension("category")], rows: [measure("sales")] }));
    expect(narrative("sales", rows)).toContain('"Technology" leads with 4.9K (78.1% of the total).');
  }, { level: "L1" });
  ok("P19.S025b", "Quick insights that scan a dataset on their own: of Sales by category 'Technology' leads with 4,930 (78.1%), the order O1005 is an unusually large row, Sales moves with Gross sales, a steady rise over time is found where there is one — ranked by strength, each with its numbers", () => {
    const found = quickInsights(dataset.records, INSIGHT_FIELDS, { measure: "sales" });
    const majority = found.find((i) => i.kind === "majority" && i.fields[0] === "category")!;
    expect(majority.text).toBe('"Technology" leads sales by category with 4,930 (78.1% of the total).');
    expect(majority.score).toBeCloseTo(4930 / 6315, 9);
    const outlier = found.find((i) => i.kind === "outlier")!;
    expect(outlier.text).toContain("order_id O1005");
    expect(outlier.text).toContain("2,280");
    // two measures that move together, checked against Pearson's r worked out here
    const pearson = (a: string, b: string) => {
      const xs = dataset.records.map((r) => Number(r[a])), ys = dataset.records.map((r) => Number(r[b]));
      const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
      return xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0) * ys.reduce((s, y) => s + (y - my) ** 2, 0));
    };
    const together = found.filter((i) => i.kind === "correlation");
    expect(together.length).toBeGreaterThan(0);
    for (const c of together) {
      expect(c.score).toBeGreaterThanOrEqual(0.8);
      expect(Math.abs(pearson(c.fields[0], c.fields[1]))).toBeCloseTo(c.score, 2);
    }
    expect(together.some((c) => c.fields[1] === "gross")).toBe(true);
    // ranked by strength
    for (let i = 1; i < found.length; i++) expect(found[i].score).toBeLessThanOrEqual(found[i - 1].score);
    expect(quickInsights(dataset.records, INSIGHT_FIELDS, { measure: "sales", limit: 2 })).toHaveLength(2);
    // no steady trend in these six months; a series that rises each month has one
    expect(found.some((i) => i.kind === "trend")).toBe(false);
    const rising = Array.from({ length: 8 }, (_, i) => ({ month: `2024-${String(i + 1).padStart(2, "0")}`, sales: 100 + 40 * i + (i % 2) * 5, region: "East" }));
    const trend = quickInsights(rising, [{ id: "month", name: "month", kind: "dimension", grain: "month" }, { id: "sales", name: "sales", kind: "measure" }], { measure: "sales" }).find((i) => i.kind === "trend")!;
    expect(trend.text).toContain("going up");
    expect(trend.text).toContain("40");
    expect(quickInsights([], INSIGHT_FIELDS, { measure: "sales" })).toEqual([]);
    expect(quickInsights(dataset.records, INSIGHT_FIELDS, { measure: "nothing" })).toEqual([]);
  });
  ok("P19.S026", "Metric digests: how each metric moved since the last time is written as a short summary — the unusual moves first, a metric that has not changed said so — and sent to a webhook as a message (generic JSON, Slack or Teams), with only the metric names and values in it", async () => {
    const digest = composeDigest("Weekly digest", [
      { name: "Sales", current: 6315, previous: 5000, history: [4800, 5600, 4500, 5300, 4900] },
      { name: "Rows loaded", current: 330, previous: 1005, history: [1000, 1020, 990, 1010, 1005] },
      { name: "Customers", current: 7, previous: 7 },
      { name: "Refunds", current: 2320, previous: null },
    ]);
    expect(digest.items.map((i) => [i.name, i.direction, i.unusual])).toEqual([["Rows loaded", "down", true], ["Sales", "up", false], ["Refunds", "new", false], ["Customers", "flat", false]]);
    expect(digest.text.split("\n")[0]).toBe("Rows loaded is 330, down from 1,005 (-67.2%). That is unusual against its history.");
    expect(digest.items.find((i) => i.name === "Sales")!.line).toBe("Sales is 6,315, up from 5,000 (+26.3%).");
    expect(digest.items.find((i) => i.name === "Customers")!.line).toBe("Customers is unchanged at 7.");
    expect(digest.items.find((i) => i.name === "Refunds")!.line).toBe("Refunds is 2,320 (new).");
    expect(digest.subject).toBe("Weekly digest: 1 unusual move");
    expect(digest.needsAttention).toBe(true);
    const calm = composeDigest("Weekly digest", [{ name: "Sales", current: 5100, previous: 5000 }]);
    expect(calm.needsAttention).toBe(false);
    expect(calm.subject).toBe("Weekly digest: 1 metric moved");
    // delivered: the body that is posted, for each format; only names and values are in it
    const posted: { url: string; body: string }[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => { posted.push({ url: String(url), body: String(init?.body) }); return { ok: true, status: 200, statusText: "OK" } as Response; }) as unknown as typeof fetch;
    expect(await sendDigest("https://hooks.example.com/x", digest, "generic", fakeFetch)).toEqual({ status: "delivered" });
    const generic = JSON.parse(posted[0].body);
    expect(generic).toMatchObject({ source: "dlway", event: "digest", subject: "Weekly digest: 1 unusual move", needsAttention: true });
    expect(generic.items[0]).toEqual({ name: "Rows loaded", current: 330, previous: 1005, change: expect.any(Number), direction: "down", unusual: true });
    await sendDigest("https://hooks.example.com/x", digest, "slack", fakeFetch);
    expect(JSON.parse(posted[1].body).text).toContain("Weekly digest: 1 unusual move");
    expect(JSON.parse(posted[1].body).blocks[0].text.text).toContain("⚠️");
    await sendDigest("https://hooks.example.com/x", calm, "teams", fakeFetch);
    expect(JSON.parse(posted[2].body).type).toBe("message");
    expect(posted.every((p) => p.url === "https://hooks.example.com/x")).toBe(true);
    expect(JSON.stringify(posted)).not.toContain("O1005"); // no rows leave
    expect(digestMessage(digest)).toMatchObject({ title: "Weekly digest: 1 unusual move", problem: true });
  });
  ok("P19.S027", "A forecast explained in words: where the series is expected to be at the end, the range, the direction against the last value, the season found, and how many points and what error it rests on", () => {
    // 16 quarters: a rise of 5 a quarter with a repeating season of 4
    const season = [10, -5, 0, -5];
    const history = Array.from({ length: 16 }, (_, i) => ({ name: `period ${i + 1}`, value: 100 + 5 * i + season[i % 4] }));
    const ys = history.map((p) => p.value as number);
    const { points, period, fit } = forecastSheet(ys, 4, { confidence: 0.95, trend: "additive", seasonal: "additive" });
    const text = forecastNarrative(history, 4, { measureName: "Sales" });
    const end = points[points.length - 1];
    expect(period).toBe(4);
    expect(text).toContain("Sales is forecast to rise to " + formatInsightNumber(end.value) + " by period 4");
    expect(text).toContain(`The 95% range for period 4 is ${formatInsightNumber(end.lower)} to ${formatInsightNumber(end.upper)}.`);
    expect(text).toContain("A season of 4 periods was found and is repeated in the forecast.");
    expect(text).toContain(`built from 16 points; on those, its typical error is ${formatInsightNumber(fit.rmse)}`);
    const change = (end.value - ys[15]) / ys[15];
    expect(text).toContain(`${change >= 0 ? "+" : ""}${Math.round(change * 1000) / 10}% on the last value, ${formatInsightNumber(ys[15])}`);
    // months continue from the last one
    const months = Array.from({ length: 12 }, (_, i) => ({ name: `2023-${String(i + 1).padStart(2, "0")}`, value: 200 - 3 * i }));
    expect(forecastNarrative(months, 6, { measureName: "Churn" })).toMatch(/^Churn is forecast to fall to .* by 2024-06/);
    // too few points say so
    expect(forecastNarrative(months.slice(0, 3), 3)).toBe("The value has too few points (3) to forecast.");
  });
  audited("P19.S028", "Segmentation suggestions: k-means with the silhouette, elbow and Calinski–Harabasz scores to choose k (P10.S070)", [{ file: "lib/ml/clustering.ts" }], { level: "L1" });
  ok("P19.S023", "Anomaly detection on a line chart with an explanation: for a year of months where 2022-07 is missing and 2022-10 jumps, the missing month is flagged and counted, the jump is ringed with its reason, and an ordinary wobble is left alone", () => {
    const months = ["2022-01", "2022-02", "2022-03", "2022-04", "2022-05", "2022-06", "2022-08", "2022-09", "2022-10", "2022-11", "2022-12"];
    const values = [100, 104, 98, 102, 101, 99, 103, 97, 400, 100, 102];
    const points = months.map((name, i) => ({ name, value: values[i] }));
    const found = detectSeriesAnomalies(points);
    expect(found.map((a) => [a.kind, a.name])).toEqual([["missing", "2022-07"], ["spike", "2022-10"]]);
    expect(found[0].text).toBe("2022-07 has no data: every other month from 2022-01 to 2022-12 has.");
    expect(found[1].text).toBe("2022-10 is a spike: 400 against about 101 expected from the points before it — about 4 times the usual.");
    expect(found[1]).toMatchObject({ value: 400, expected: 101 }); // the middle of the seven points before it: 97 98 99 101 102 103 104
    // a series with an ordinary wobble has none
    expect(detectSeriesAnomalies(months.map((name, i) => ({ name, value: [100, 104, 98, 102, 101, 99, 103, 97, 105, 100, 102][i] }))).map((a) => a.kind)).toEqual(["missing"]);
    expect(detectSeriesAnomalies([{ name: "a", value: 1 }, { name: "b", value: 2 }])).toEqual([]);
    // a gap in the data (null) is not a point
    expect(detectSeriesAnomalies([...points.slice(0, 6), { name: "2022-07", value: null }, ...points.slice(6)]).map((a) => a.name)).toContain("2022-10");
    // drawn: the jump is ringed with its reason, the missing month counted in a badge; a chart with the setting off draws neither
    const rows = points.map((p) => ({ name: p.name, v: p.value as number }));
    const withMarks = renderChart("line", rows, { measureKeys: ["v"], anomalies: found });
    const rings = Array.from(withMarks.body.querySelectorAll('circle.dot-series[data-anomaly]'));
    expect(rings).toHaveLength(1);
    expect(rings[0].getAttribute("data-anomaly")).toBe("spike");
    expect(rings[0].querySelector("title")!.textContent).toBe(found[1].text);
    const badge = withMarks.body.ownerDocument.querySelector(".anomaly-badge")!;
    expect(badge.textContent).toBe("1 month with no data");
    expect(badge.getAttribute("data-missing")).toBe("2022-07");
    const plain = renderChart("line", rows, { measureKeys: ["v"] });
    expect(plain.body.querySelectorAll("circle.dot-series[data-anomaly]")).toHaveLength(0);
    expect(plain.body.ownerDocument.querySelector(".anomaly-badge")).toBeNull();
  });
});

describe("P19 Stage C — generative assistance in authoring", () => {
  ok("P19.S040", "Explain a formula, DAX or a workflow in plain language: [sales] - [cost] 'sales minus cost', IF, ROUND, OVER and the model's SUMX, CALCULATE and DIVIDE each said by what they do; a workflow listed step by step with where each takes its input from", () => {
    expect(explainFormula("[sales] - [cost]")).toBe("It works out sales minus cost.");
    expect(explainFormula('IF([qty] > 10, "bulk", "single")')).toBe('It works out if qty is more than 10, then "bulk"; otherwise "single".');
    expect(explainFormula("ROUND(SUM([sales]) / COUNT([order_id]), 2)")).toBe("It works out (the total of sales divided by how many values there are in order_id) rounded to 2 decimal places.");
    expect(explainFormula("AVG([sales]) OVER ([region])")).toBe("It works out the average of sales, worked out separately for each region.");
    expect(explainFormula("UPPER([name]) & \" - \" & [region]")).toBe('It works out name in capitals joined with " - " joined with region.');
    expect(explainFormula("[a] + [b] * [c]")).toBe("It works out a plus b times c.");
    expect(explainFormula("([a] + [b]) * [c]")).toBe("It works out (a plus b) times c.");
    expect(explainFormula("IFNULL([refund], 0)")).toBe("It works out refund, or 0 when it is empty.");
    expect(explainFormula("=SUM([qty] * [unit_price] * (1 - [discount]))")).toBe("It works out the total of (qty times unit_price times (1 minus discount)).");
    expect(explainFormula("-([a] + 1)")).toBe("It works out minus (a plus 1).");
    // a function without a phrase of its own is described from the catalogue
    const named = explainFormula("MOD([qty], 3)");
    expect(named).toContain("MOD(qty, 3)");
    expect(() => explainFormula("SUM([x")).toThrow();
    // DAX
    expect(explainDax("DIVIDE([Profit], [Sales])")).toBe("It works out the measure Profit divided by the measure Sales, or nothing when the divisor is 0.");
    expect(explainDax('CALCULATE([Sales], Orders[status] <> "Cancelled")')).toBe('It works out the measure Sales, but with this filter applied: status of Orders is not "Cancelled".');
    expect(explainDax("SUMX(Orders, Orders[qty] * Orders[unit_price] * (1 - Orders[discount]))")).toBe("It works out the total, over each row of Orders, of (qty of Orders times unit_price of Orders times (1 minus discount of Orders)).");
    expect(explainDax("DISTINCTCOUNT(Orders[cust_id])")).toBe("It works out the number of different cust_id of Orders.");
    expect(explainDax("CALCULATE([Sales], SAMEPERIODLASTYEAR('Date'[Date]))")).toContain("the same dates one year earlier");
    expect(explainDax("TOTALYTD([Sales], 'Date'[Date])")).toContain("adding up from the start of the year");
    // the measures of the model, each said
    const sayings = (model.def.measures ?? []).map((m) => { try { return explainDax(m.expression); } catch { return null; } });
    expect(sayings.filter((s) => s === null)).toEqual([]);
    expect(sayings.every((s) => s!.startsWith("It works out "))).toBe(true);
    // a workflow
    const nodes = [
      { id: "b", operationId: "data.runSql", operationVersion: 1, config: { sql: "SELECT region, SUM(sales) FROM orders GROUP BY region" }, inputs: ["primary"], outputs: ["output"] },
      { id: "a", operationId: "dataHub.readDataset", operationVersion: 1, config: { datasetName: "orders" }, inputs: [], outputs: ["output"] },
      { id: "c", operationId: "report.refreshDashboard", operationVersion: 1, config: {}, inputs: ["data"], outputs: [] },
    ];
    const edges = [
      { sourceNodeId: "a", sourcePort: "output", targetNodeId: "b", targetPort: "primary", kind: "data" as const },
      { sourceNodeId: "b", sourcePort: "output", targetNodeId: "c", targetPort: "data", kind: "data" as const },
    ];
    expect(explainPipeline({ name: "Nightly refresh", nodes, edges }).split("\n")).toEqual([
      "Nightly refresh has 3 steps, run in this order:",
      "1. Read Dataset (dataset name “orders”) — starts the workflow.",
      "2. Run SQL (sql “SELECT region, SUM(sales) FROM orders GROUP BY region”) — takes what step 1 made.",
      "3. Refresh Dashboard — takes what step 2 made.",
    ]);
    expect(explainPipeline({ nodes: [], edges: [] })).toBe("This workflow has 0 steps.");
  });
  ok("P19.S041", "Suggestions to fix a formula error: a function name one slip away (ROUDN → ROUND), a column one slip away, a bracket or a quote left open, a bracket too many, a stray comma, a value too many — each offered as the corrected formula and only if it has no error; several slips are fixed one after the other", () => {
    const columns = ["price", "qty", "sales", "region"];
    const fixed = (formula: string) => suggestFormulaFixes(formula, columns).map((f) => f.formula);
    expect(fixed("ROUDN([price], 2)")).toEqual(["ROUND([price], 2)"]);
    expect(fixed("[prce] * 2")).toEqual(["[price] * 2"]);
    expect(fixed("SUM([sales]")).toEqual(["SUM([sales])"]);
    expect(fixed("ROUND([price], 2))")).toEqual(["ROUND([price], 2)"]);
    expect(fixed('IF([qty] > 3, "bulk", "single)')).toEqual(['IF([qty] > 3, "bulk", "single")']);
    expect(fixed("SUM([sales)")).toEqual(["SUM([sales])"]);
    expect(fixed("ROUND([price], 2, 3)")).toEqual(["ROUND([price], 2)"]);
    expect(fixed("ROUND([price],)")).toEqual(["ROUND([price])"]);
    // what is wrong and what the change does are said
    const [fix] = suggestFormulaFixes("ROUDN([price], 2)", columns);
    expect(fix.problem).toBe("There is no function called ROUDN.");
    expect(fix.change).toBe("Use ROUND, which is the function with the closest name.");
    expect(suggestFormulaFixes("SUM([sales]", columns)[0].change).toBe("Add a ) at the end.");
    // a formula that is fine, or that cannot be fixed by a rule, gets nothing
    expect(fixed("SUM([sales])")).toEqual([]);
    expect(fixed("")).toEqual([]);
    expect(fixed("[zzzzzz] + 1")).toEqual([]);
    // several slips: fixed one after the other, with the steps
    const repaired = repairFormula("ROUDN([prce], 2", columns)!;
    expect(repaired.formula).toBe("ROUND([price], 2)");
    expect(repaired.steps).toHaveLength(3);
    expect(repairFormula("SUM([sales])", columns)).toBeNull();
    expect(repairFormula("[zzzzzz] + 1", columns)).toBeNull();
    // every fix offered is a formula that passes the formula editor's own check
    for (const bad of ["ROUDN([price], 2)", "[prce] * 2", "SUM([sales]", "ROUND([price], 2))", "ROUND([price], 2, 3)"]) {
      for (const f of suggestFormulaFixes(bad, columns)) expect(validateFormula(f.formula, columns).filter((i) => i.level === "error")).toEqual([]);
    }
  });
  ok("P19.S042", "Generate descriptions for measures and columns: a measure is described from its formula (Revenue: the total of (qty times unit_price)), a model measure from its DAX, a column from its profile — a number's range and average, a category's values and most common, an id that is different on every row, how much is empty", async () => {
    expect(describeMeasure("Revenue", "SUM([qty] * [unit_price])")).toBe("Revenue: the total of (qty times unit_price).");
    expect(describeMeasure("Profit", "[Sales] - [Cost]", "dax")).toBe("Profit: the measure Sales minus the measure Cost.");
    expect(describeMeasure("Margin %", "DIVIDE([Profit], [Sales])", "dax")).toBe("Margin %: the measure Profit divided by the measure Sales, or nothing when the divisor is 0.");
    expect(describeMeasure("Broken", "SUM([x")).toBe("Broken: a measure whose formula could not be read.");
    const probe = await engine.query("SELECT * FROM orders LIMIT 0");
    const profile = await profileDataset({ kind: "duckdb", engine, tableSql: "orders", columns: probe.columns });
    const said = describeColumns(profile);
    const sales = dataset.records.map((r) => Number(r.sales));
    const average = sales.reduce((s, v) => s + v, 0) / sales.length;
    expect(Math.round(average)).toBe(526);
    expect(said.sales).toBe("sales is a number from 50 to 2,280, on average 526 (the middle value is 200). No value is empty.");
    expect(Math.min(...sales)).toBe(50);
    expect(said.region).toContain("region is a category with 5 different values; the most common is East (");
    expect(said.region).toContain("No value is empty.");
    expect(said.order_id).toBe("order_id is text that is different on every row: it identifies a row. No value is empty.");
    expect(said.ship_date).toContain("of the values are empty.");
    expect(said.country).toMatch(/of the values are empty\.$/);
    expect(Object.keys(said)).toHaveLength(profile.length);
    expect(describeColumn({ header: "x", kind: "empty", count: 3, missing: 3, distinct: 0 })).toBe("x has no values.");
  });
  ok("P19.S043", "Suggest synonyms for questions: for each field the names a question could use are offered — written-out short forms, words that mean the same, the thing an id stands for — and the ones already taken by another field are left out", () => {
    const schema = qaSchema();
    const offered = suggestFieldSynonyms(schema);
    expect(offered.sales).toEqual(expect.arrayContaining(["revenue", "turnover"]));
    expect(offered.qty).toEqual(expect.arrayContaining(["quantity", "units"]));
    expect(offered.cust_id).toEqual(expect.arrayContaining(["customer", "client"]));
    expect(offered.store_name).toEqual(expect.arrayContaining(["store", "shop"]));
    expect(offered.region).toEqual(expect.arrayContaining(["area", "territory"]));
    // none of the offered names is the name of another field, and none is offered twice
    const taken = new Set(schema.fields.flatMap((f) => [f.name.toLowerCase(), f.id.toLowerCase()]));
    for (const [id, names] of Object.entries(offered)) {
      for (const n of names) expect(taken.has(n.toLowerCase()), `${id}: ${n}`).toBe(false);
    }
    const all = Object.values(offered).flat();
    expect(new Set(all).size).toBe(all.length);
    // a field with nothing to offer offers nothing
    expect(offered.status ?? []).toEqual(expect.arrayContaining(["state"]));
    expect(suggestFieldSynonyms({ ...schema, fields: [] })).toEqual({});
  });
  audited("P19.S044", "Code in a script step written by the assistant: the Copilot's notebook and Python tools run the code it writes", [{ file: "lib/copilot/tools/python.ts" }, { file: "lib/copilot/tools/notebook.ts" }], { level: "L1" });
  ok("P19.S045", "A chart from a description, or restyled in words: 'a bar chart of sales by region sorted from the highest, with labels, titled Regional sales, in blue' is made, and 'make it a line chart in green with no labels and smaller text' restyles it — the fields stay, what was not understood is said", () => {
    const schema = qaSchema();
    let n = 0;
    const made = chartFromDescription('a bar chart of sales by region sorted from the highest, with labels, titled Regional sales, in blue', schema, { datasetId: "d1", makeId: () => `v${++n}`, now: NOW });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const w = made.visual.widgets[0];
    expect(w.chartType).toBe("bar");
    expect(w.marks).toMatchObject({ sortOrder: "desc", showLabels: true, title: "Regional sales" });
    expect(w.customPalette).toEqual(["#3b82f6"]);
    expect(w.shelves.columns.map((f) => f.id)).toEqual(["region"]);
    expect(made.applied).toEqual(expect.arrayContaining(["chart type: bars", "sorted: highest first", "data labels on", "colour: blue", "title “Regional sales”"]));
    // drawn: the bars are the sales by region, the highest first, with their labels
    const rows = chart(w, { widgets: [w] });
    expect(asMap(rows, "sales")).toEqual({ East: 3900, West: 640, Asia: 1500, Europe: 200, Unknown: 75 });
    const drawn = renderChart("bar", rows, { measureKeys: ["sales"], sortOrder: w.marks.sortOrder, showLabels: w.marks.showLabels });
    const labels = Array.from(drawn.body.querySelectorAll("text.bar-label")).map((t) => t.textContent);
    expect(labels).toHaveLength(5);
    expect(labels[0]).toBe("3.9K");
    // restyled in words
    const restyled = restyleInWords(w, "make it a line chart in green with no labels and smaller text");
    expect(restyled.widget.chartType).toBe("line");
    expect(restyled.widget.marks).toMatchObject({ showLabels: false, fontSize: 9, sortOrder: "desc", title: "Regional sales" });
    expect(restyled.widget.customPalette).toEqual(["#22c55e"]);
    expect(restyled.widget.shelves).toBe(w.shelves);
    expect(restyled.unresolved).toBe("");
    expect(restyled.applied).toEqual(expect.arrayContaining(["chart type: a line", "no data labels", "smaller text", "colour: green"]));
    // other things that can be said
    expect(restyleInWords(w, "sorted alphabetically without legend, smooth").widget.marks).toMatchObject({ sortOrder: "axis-asc", showLegend: false, smoothing: 1 });
    expect(restyleInWords(w, "sort ascending").widget.marks.sortOrder).toBe("asc");
    expect(restyleInWords(w, 'title it "Sales split"').widget.marks.title).toBe("Sales split");
    expect(readStyle("a donut of sales by category").chartType).toBe("donut");
    expect(readStyle("a stacked chart of sales by region and category").chartType).toBe("stacked-column");
    // what is not understood is said, and nothing is changed for it
    const odd = restyleInWords(w, "make it zigzag");
    expect(odd.unresolved).toBe("zigzag");
    expect(odd.widget).toEqual(w);
    // a description that cannot be answered says why
    const none = chartFromDescription("a bar chart in red", schema, { datasetId: "d1", makeId: () => "x", now: NOW });
    expect(none.ok).toBe(false);
    expect(!none.ok && none.applied).toEqual(["chart type: bars", "colour: red"]);
  });

  ok("P19.S046", "A language function over rows: a Sentiment step reads each comment and writes a label and a score — 'I love it!' is positive, 'Terrible, broke at once' is negative, 'Arrived Tuesday' is neutral — the rule-based way, with no model call", async () => {
    const frame = { rowCount: 3, columns: [{ name: "review", type: "string" as const, values: ["I love it!", "Terrible, broke at once", "Arrived Tuesday"] }] };
    const out = (await runOnFrame(frame, [step("score-sentiment", { column: "review" })])).df;
    const label = out.columns.find((c) => /label|sentiment$/.test(c.name) && c.type === "string") ?? out.columns[out.columns.length - 1];
    expect((label.values as string[]).map((v) => String(v).toLowerCase())).toEqual(["positive", "negative", "neutral"]);
  }, { level: "L1" });
  outOfScope("P19.S046b", "A prompt column: a language model answers a question about each row (COPILOT(), AI.* functions, an LLM prompt node)", "needs a language model call for every row, which would send the rows to a provider from a data step; the language functions that run here (sentiment, language, keywords, topics) work by rules and statistics in the browser (P11), and the Copilot works on the files with the person watching");
  audited("P19.S047", "Chat with memory: the Copilot keeps a session with the conversation, the files it touched and checkpoints, and compacts old turns", [{ file: "lib/copilot/session.ts" }, { file: "lib/copilot/compaction.ts" }, { file: "lib/copilot/checkpoints.ts" }], { level: "L1" });
});

describe("P19 Stage D — AI governance", () => {
  ok("P19.S060", "AI respects row- and object-level security: asked 'total sales', east.manager is answered 3900, west.manager 640, asia.manager 1500, the CEO 6240 and an unknown user nothing — the DAX is run as them; sales by region lists only the regions a manager may see; a role that hides Cost and Profit makes those words unknown to the box", () => {
    const dynamic = { name: "Regional manager", tableFilters: [{ table: "Region", expression: 'OR(LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME()) = "*", Region[region] = LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME()))' }] };
    const sm = new SemanticModel({ ...model.def, roles: [dynamic, { name: "Sales team", tableFilters: [], hidden: ["[Cost]", "[Profit]", "Product[unit_cost]"] }] }, { today: 45473 });
    const as = (user: string) => ({ roles: ["Regional manager"], user });
    const sales = (user: string) => {
      const asked = askModel("total sales", sm, as(user), { now: NOW });
      return asked.result?.rows[0]?.values[0];
    };
    expect(sales("east.manager@globalmart.test")).toBe(3900);
    expect(sales("west.manager@globalmart.test")).toBe(640);
    expect(sales("asia.manager@globalmart.test")).toBe(1500);
    expect(sales("ceo@globalmart.test")).toBe(6240);
    // a person with no row in the security table sees nothing: the answer says so, it does not fall back to the whole
    const nobody = askModel("total sales", sm, as("nobody@globalmart.test"), { now: NOW });
    expect(nobody.answer?.text).toBe("Nothing matches that.");
    // the owner, with no role, is answered for the whole model
    expect(askModel("total sales", sm, {}, { now: NOW }).result?.rows[0].values[0]).toBe(6315);
    // the answer is the model's: the DAX it shows is what ran, and it ran as the person
    const east = askModel("sales by region", sm, as("east.manager@globalmart.test"), { now: NOW });
    expect(east.dax).toContain("EVALUATE");
    expect(east.dax).toContain("SUMMARIZECOLUMNS(");
    expect(east.result?.rows.map((r) => r.keys[0])).toEqual(["East"]);
    expect(askModel("sales by region", sm, as("ceo@globalmart.test"), { now: NOW }).result?.rows.length).toBeGreaterThan(1);
    // object-level security: a hidden measure is not a word the box knows, for the owner it still is
    const sales2 = { roles: ["Sales team"] };
    expect(askModel("total sales", sm, sales2, { now: NOW }).result?.rows[0].values[0]).toBe(6315);
    const hidden = askModel("total profit", sm, sales2, { now: NOW });
    expect(hidden.parse.ok).toBe(false);
    expect(!hidden.parse.ok && hidden.parse.unresolved).toEqual(["profit"]);
    expect(schemaFromModel(sm, sales2).fields.map((f) => f.name)).not.toEqual(expect.arrayContaining(["Cost"]));
    expect(schemaFromModel(sm, {}).fields.map((f) => f.name)).toEqual(expect.arrayContaining(["Cost", "Profit", "Sales"]));
    expect(askModel("total profit", sm, {}, { now: NOW }).result?.rows[0].values[0]).toBeCloseTo(2165, 6);
    // the values of a column that a role cannot see are not offered either: east.manager's box knows East only
    const eastSchema = schemaFromModel(sm, as("east.manager@globalmart.test"));
    expect(eastSchema.fields.find((f) => f.id === "Customer[region]")?.values).toEqual(["East"]);
  });
  ok("P19.S061", "Switches that turn AI off for a workspace or a project: the language model and the assistants that work from rules are separate switches, a switch off for the workspace is off in every project, one off for a project is off there only, the reason says where to turn it back on, and the Copilot turn is stopped before the model is asked", async () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(isAiEnabled("model", "p1", storage)).toBe(true);
    expect(aiOffReason("assist", "p1", storage)).toBeNull();
    // off for one project
    expect(setAiSwitch("model", false, { projectId: "p1" }, storage)).toBe(true);
    expect(isAiEnabled("model", "p1", storage)).toBe(false);
    expect(isAiEnabled("model", "p2", storage)).toBe(true);
    expect(isAiEnabled("model", null, storage)).toBe(true);
    expect(isAiEnabled("assist", "p1", storage)).toBe(true); // the other kind is its own switch
    expect(aiOffReason("model", "p1", storage)).toBe("The language model (Copilot) is turned off for this project. It can be turned on in Settings.");
    // off for the workspace: off everywhere
    setAiSwitch("assist", false, {}, storage);
    expect(isAiEnabled("assist", "p2", storage)).toBe(false);
    expect(isAiEnabled("assist", null, storage)).toBe(false);
    expect(aiOffReason("assist", "p2", storage)).toBe("The question box and the other assistants that work from rules are turned off for this workspace. They can be turned on in Settings.");
    // back on
    setAiSwitch("model", true, { projectId: "p1" }, storage);
    expect(isAiEnabled("model", "p1", storage)).toBe(true);
    // no storage: nothing can be written, and nothing is off
    expect(setAiSwitch("model", false, {}, null)).toBe(false);
    expect(isAiEnabled("model", "p1", null)).toBe(true);
    // a Copilot turn is stopped before anything is asked of the model
    const globals = globalThis as unknown as { localStorage?: unknown };
    const before = globals.localStorage;
    globals.localStorage = storage;
    try {
      setAiSwitch("model", false, { projectId: "p3" }, storage);
      const errors: string[] = [];
      const result = await runAgentTurn({
        projectId: "p3", userInput: "hello", priorApiMessages: [], model: "m", apiKey: "k", maxTokens: 10, maxIterations: 1, planMode: false,
        ctx: {} as never, toolAvailability: {} as never, systemPromptParams: {} as never, signal: new AbortController().signal,
        callbacks: { ...NOOP_LOOP_CALLBACKS, onError: (m: string) => errors.push(m) },
      });
      expect(result.status).toBe("error");
      expect(result.iterations).toBe(0);
      expect(errors).toEqual(["The language model (Copilot) is turned off for this project. It can be turned on in Settings."]);
    } finally {
      globals.localStorage = before;
    }
  });
  audited("P19.S062", "Choice of model and where data goes: providers are configured by the person (own keys, own base URL), the key is kept in the browser's vault and requests go from the browser, or through the app's proxy when chosen", [{ file: "lib/ai/providers/registry.ts" }, { file: "lib/ai/credentials.ts" }, { file: "lib/copilot/providerRoute.ts" }], { level: "L1" });
  audited("P19.S063", "Prompt and response logging: each session keeps its turns, tool calls and token usage, in the browser", [{ file: "lib/copilot/session.ts" }, { file: "lib/copilot/usage.ts" }], { level: "L1" });
  ok("P19.S064", "Citations: every number in an answer is linked to the group and measure it came from and to the SQL that made it, and once the answer is a visual, to that visual — so each can be traced and checked", () => {
    const schema = qaSchema();
    const answer = (q: string) => {
      const parsed = parseQuestion(q, schema, { now: NOW });
      if (!parsed.ok) throw new Error(q);
      const result = runOnRecords(parsed.query, schema, dataset.records, NOW);
      return { parsed: parsed.query, result, answer: describeAnswer(parsed.query, result, toSql(parsed.query, schema, NOW)) };
    };
    const total = answer("total sales").answer;
    expect(total.text).toBe("Sales is 6,315.");
    expect(total.citations).toEqual([{ text: "6,315", value: 6315, keys: [], measure: "sales" }]);
    const byRegion = answer("sales by region");
    expect(byRegion.answer.text).toBe("Sales by region: East 3,900; West 640; Asia 1,500; Europe 200; Unknown 75.");
    expect(byRegion.answer.citations.map((c) => [c.keys[0], c.value])).toEqual([["East", 3900], ["West", 640], ["Asia", 1500], ["Europe", 200], ["Unknown", 75]]);
    // every number in the text is a citation, in order, and the text holds nothing else that looks like a number
    const numbersIn = (text: string) => text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
    expect(numbersIn(byRegion.answer.text)).toEqual(byRegion.answer.citations.map((c) => c.text));
    expect(byRegion.answer.query).toBe(toSql(byRegion.parsed, schema, NOW));
    expect(answer("which region has the highest sales").answer.text).toBe("East has the highest sales: 3,900.");
    expect(answer("sales for Technology in 2025").answer.text).toBe("Nothing matches that.");
    const top = answer("top 3 customers by sales").answer;
    expect(top.citations.map((c) => c.keys[0])).toEqual(["C004", "C001", "C003"]);
    // long answers are cut, and say how many more there are
    const long = describeAnswer(byRegion.parsed, byRegion.result, "", { maxRows: 2 });
    expect(long.text).toBe("Sales by region: East 3,900; West 640; and 3 more.");
    expect(long.citations).toHaveLength(2);
    // the numbers point to the visual that shows them
    let n = 0;
    const visual = queryToVisual(byRegion.parsed, schema, { datasetId: "d1", makeId: () => `v${++n}` });
    const linked = linkAnswer(byRegion.answer, visual.widgets[0].id);
    expect(linked.widgetId).toBe(visual.widgets[0].id);
    expect(linked.citations).toEqual(byRegion.answer.citations);
    expect(asMap(chart(visual.widgets[0], { widgets: visual.widgets, page: visual.conditions }), "sales")).toEqual(Object.fromEntries(linked.citations.map((c) => [c.keys[0], c.value])));
  });
  ok("P19.S065", "A test set of questions with golden answers: 60 questions are read and answered, the answers compared with numbers worked out by hand from the rows, and at least 95% match exactly", () => {
    const schema = qaSchema({ terms: [{ phrase: "big orders", conditions: [{ field: "qty", op: "gt", numValue: 20 }] }] });
    const rowsOf = (q: string) => {
      const parsed = parseQuestion(q, schema, { now: NOW, defaultYear: 2024 });
      return parsed.ok ? Object.fromEntries(runOnRecords(parsed.query, schema, dataset.records, NOW).rows.map((r) => [r.keys.join("/"), r.values])) : null;
    };
    const sum = (key: string, where: (r: Record<string, unknown>) => boolean = () => true) => handSum(key, where);
    const group = (by: string | string[], value: (rows: Record<string, unknown>[]) => number, where: (r: Record<string, unknown>) => boolean = () => true): Record<string, number[]> => {
      const keys = Array.isArray(by) ? by : [by];
      const groups = new Map<string, Record<string, unknown>[]>();
      for (const r of dataset.records.filter(where)) groups.set(keys.map((k) => String(r[k] ?? "(blank)")).join("/"), [...(groups.get(keys.map((k) => String(r[k] ?? "(blank)")).join("/")) ?? []), r]);
      return Object.fromEntries([...groups].map(([k, rows]) => [k, [value(rows)]]));
    };
    const total = (key: string) => (rows: Record<string, unknown>[]) => rows.reduce((s, r) => s + Number(r[key]), 0);
    const mean = (key: string) => (rows: Record<string, unknown>[]) => rows.reduce((s, r) => s + Number(r[key]), 0) / rows.length;
    const distinct = (key: string) => (rows: Record<string, unknown>[]) => new Set(rows.map((r) => r[key])).size;
    const one = (v: number) => ({ "": [v] });
    const inMonth = (from: string, to: string) => (r: Record<string, unknown>) => Number(r.order_date) >= Date.parse(from) && Number(r.order_date) <= Date.parse(to);
    const golden: [string, Record<string, number[]>][] = [
      ["total sales", one(6315)], ["total profit", one(2165)], ["total quantity", one(sum("qty"))], ["how many orders", one(12)], ["how many customers", one(7)],
      ["average sales", one(6315 / 12)], ["average discount", one(mean("discount")(dataset.records))], ["maximum sales", one(2280)], ["lowest sales", one(50)], ["median sales", one(200)],
      ["sales by region", group("region", total("sales"))], ["profit by category", group("category", total("profit"))], ["average profit by segment", group("segment", mean("profit"))],
      ["number of orders by status", group("status", distinct("order_id"))], ["sales per category", group("category", total("sales"))], ["quantity by store", group("store_name", total("qty"))],
      ["sales by region and category", group(["region", "category"], total("sales"))], ["revenue by client", group("cust_id", total("sales"))], ["units by product", group("product_name", total("qty"))],
      ["sales in East", one(3900)], ["sales for Technology", one(4930)], ["sales for Technology in Asia", one(1350)], ["sales excluding Cancelled", one(6115)], ["profit for Consumer", one(sum("profit", (r) => r.segment === "Consumer"))],
      ["how many orders in Europe", one(distinct("order_id")(dataset.records.filter((r) => r.region === "Europe")))], ["how many orders returned", one(distinct("order_id")(dataset.records.filter((r) => r.status === "Returned")))],
      ["sales in 2024", one(6315)], ["sales in March 2024", one(2480)], ["sales in Q1 2024", one(sum("sales", inMonth("2024-01-01", "2024-03-31")))], ["sales since April 2024", one(sum("sales", inMonth("2024-04-01", "2024-12-31")))],
      ["sales last quarter", one(sum("sales", inMonth("2024-04-01", "2024-06-30")))], ["sales last 3 months", one(sum("sales", inMonth("2024-04-01", "2024-06-30")))], ["sales year to date", one(6315)],
      ["sales by month in 2024", group("month", total("sales"))], ["sales last month", one(sum("sales", inMonth("2024-06-01", "2024-06-30")))], ["sales this year", one(6315)], ["sales in June", one(sum("sales", inMonth("2024-06-01", "2024-06-30")))],
      ["top 3 customers by sales", { C004: [2380], C001: [1520], C003: [1350] }], ["bottom 2 regions by profit", { Unknown: [39], Europe: [100] }], ["which region has the highest sales", { East: [3900] }],
      ["which category has the lowest profit", { "Office Supplies": [sum("profit", (r) => r.category === "Office Supplies")] }], ["best category by sales", { Technology: [4930] }], ["worst segment by profit", { Unknown: [39] }],
      ["East vs West sales", { East: [3900], West: [640] }], ["Express vs Standard average sales", group("ship_mode", mean("sales"))], ["sales vs profit", one(0)], ["compare Technology and Furniture profit", group("category", total("profit"), (r) => r.category === "Technology" || r.category === "Furniture")],
      ["orders with qty over 5", group("order_id", total("qty"), (r) => Number(r.qty) > 5)], ["customers with sales over 1000", { C001: [1520], C003: [1350], C004: [2380] }], ["total sales of big orders", one(sum("sales", (r) => Number(r.qty) > 20))],
      ["sales between 100 and 500", one(sum("sales", (r) => Number(r.sales) >= 100 && Number(r.sales) <= 500))], ["average margin by category", group("category", mean("margin"))], ["unique customers by region", group("region", distinct("cust_id"))],
      ["total sales by country", group("country", total("sales"))], ["average sales by ship mode", group("ship_mode", mean("sales"))], ["maximum profit by region", group("region", (rows) => Math.max(...rows.map((r) => Number(r.profit))))],
      ["count of orders by ship mode", group("ship_mode", distinct("order_id"))], ["top 2 regions by sales", { East: [3900], Asia: [1500] }],
      ["total quantity by region", group("region", total("qty"))], ["average discount by category", group("category", mean("discount"))],
    ];
    expect(golden.length).toBeGreaterThanOrEqual(60);
    const matches = golden.map(([q, expected]) => {
      const got = rowsOf(q);
      if (!got) return false;
      if (q === "sales vs profit") return got[""]?.[0] === 6315 && got[""]?.[1] === 2165;
      const keysOk = JSON.stringify(Object.keys(got).sort()) === JSON.stringify(Object.keys(expected).sort());
      return keysOk && Object.keys(expected).every((k) => expected[k].every((v, i) => Math.abs(got[k][i] - v) < 1e-9));
    });
    const missed = golden.filter((_, i) => !matches[i]).map(([q]) => q);
    expect(missed).toEqual([]);
    expect(matches.filter(Boolean).length / golden.length).toBeGreaterThanOrEqual(0.95);
  });
});
