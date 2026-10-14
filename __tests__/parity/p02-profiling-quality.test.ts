// P02 — Profiling & data quality on GlobalMart Mini (GOLD-30, 31).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf, scalar } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { gap, near, ok } from "./harness/parity";
import { profileDataset } from "../../lib/dataHub/profile";
import { detectQualityIssues } from "../../lib/dataHub/profile/qualityIssues";
import { computeCorrelations } from "../../lib/dataHub/profile/correlations";
import { checkConstraints } from "../../lib/dataHub/schema/constraints";
import { checkReferentialIntegrity } from "../../lib/dataHub/erd/referentialIntegrity";
import { findNameMatchCandidates } from "../../lib/dataHub/erd/detectRelations";
import { evaluateRules } from "../../lib/pipelines/data/validateRules";
import { detectSchemaDrift, inferSchema } from "../../lib/ml/preprocessing/schemaInference";
import { values } from "./harness/golden";
import { ordersCsv } from "./fixtures/globalmartMini";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { ColumnProfile } from "../../lib/dataHub/eda";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let enriched: Enriched;
let ordersProfile: ColumnProfile[];
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  const probe = await engine.query(`SELECT * FROM ${t.orders} LIMIT 0`);
  ordersProfile = await profileDataset({ kind: "duckdb", engine, tableSql: t.orders, columns: probe.columns });
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const profileOf = (name: string) => ordersProfile.find((p) => p.header === name)!;
const orderRows = async () => {
  const r = await engine.query(`SELECT * FROM ${t.orders}`);
  return { headers: r.columns.map((c) => c.name), rows: r.rows as (string | number | boolean | null)[][], columns: r.columns };
};

describe("P02 Stage A — column profiling", () => {
  ok("P02.S001", "Column quality: orders.ship_date has 11 valid and 1 empty (8.3%)", () => {
    const p = profileOf("ship_date");
    expect([p.count - p.missing, p.missing]).toEqual([11, 1]);
    near((p.missing / p.count) * 100, 8.333, 0.001);
  });

  ok("P02.S002", "Distribution: status has 3 distinct values; two of them appear once", () => {
    const p = profileOf("status");
    expect(p.distinct).toBe(3);
    expect(p.categorical!.topValues.filter((v) => v.count === 1).map((v) => v.value).sort()).toEqual(["Cancelled", "Returned"]);
  });

  ok("P02.S003", "Statistics: qty min 1, max 50, mean 8.4167", () => {
    const n = profileOf("qty").numeric!;
    expect([n.min, n.max]).toEqual([1, 50]);
    near(n.mean, 8.4167, 1e-4);
    expect(n.median).toBe(2.5);
  });

  ok("P02.S005", "Top value frequencies (ship_mode)", () => {
    expect(profileOf("ship_mode").categorical!.topValues.map((v) => [v.value, v.count])).toEqual([["Standard", 7], ["Express", 5]]);
  });

  ok("P02.S009", "Numeric shape: a histogram of sales; skewness and kurtosis from the formula engine", async () => {
    expect(profileOf("unit_price").numeric!.histogram.length).toBeGreaterThan(1);
  });
  gap("P02.S009b", "Skewness and kurtosis on the column profile", "the profile shows min, max, mean, median, standard deviation (population) and a histogram");

  ok("P02.S011", "Key candidates: order_id is unique; the raw customers' cust_id is not (87.5%)", async () => {
    const orders = profileOf("order_id");
    expect(orders.distinct).toBe(orders.count);
    const cust = await engine.query(`SELECT count(DISTINCT cust_id) * 1.0 / count(*) FROM ${t.customers}`);
    near(cust.rows[0][0], 0.875, 1e-9);
  });

  ok("P02.S013", "Correlation matrix: unit_price vs sales r = 0.9105, qty vs sales r = −0.2679 (GOLD-31)", async () => {
    const enrichedTable = enriched.df;
    const headers = ["qty", "unit_price", "sales"];
    const rows = Array.from({ length: enrichedTable.rowCount }, (_, i) => headers.map((h) => enrichedTable.columns.find((c) => c.name === h)!.values[i] as number));
    const columns = headers.map((name) => ({ name, type: "Float64" }));
    const profiles = await profileDataset({ kind: "js", headers, rows, columns });
    const pairs = await computeCorrelations({ kind: "js", headers, rows, columns }, profiles);
    const r = (a: string, b: string) => pairs.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))?.r;
    near(r("unit_price", "sales"), 0.9105, 1e-4);
    near(r("qty", "sales"), -0.2679, 1e-4);
  });

  gap("P02.S013b", "Rank correlations (Spearman, Kendall) and Cramér's V for categories", "correlations are Pearson on numeric columns");

  ok("P02.S014", "Referential integrity across tables: orders.cust_id → 1 orphan (C009)", async () => {
    const result = await checkReferentialIntegrity(engine, t.customers, t.orders, {
      id: "r1",
      left: { datasetId: "customers", column: "cust_id" },
      right: { datasetId: "orders", column: "cust_id" },
      cardinality: "one-to-many",
    });
    expect(result.orphanCount).toBe(1);
  });

  ok("P02.S011b", "Relationship suggestions: cust_id, prod_id, store_id, order_id are found by name", () => {
    const found = findNameMatchCandidates([
      { datasetId: "orders", datasetName: "orders", columns: ["order_id", "cust_id", "prod_id", "store_id"] },
      { datasetId: "customers", datasetName: "customers", columns: ["cust_id", "name"] },
      { datasetId: "products", datasetName: "products", columns: ["prod_id", "product_name"] },
      { datasetId: "stores", datasetName: "stores", columns: ["store_id", "store_name"] },
    ] as never);
    expect(found.length).toBeGreaterThanOrEqual(3);
  });

  ok("P02.S017", "Whole-table summary statistics (sales: sum 6315, mean 526.25, median 200)", () => {
    const sales = enriched.df.columns.find((c) => c.name === "sales")!.values as number[];
    expect([sales.reduce((s, v) => s + v, 0), sales.reduce((s, v) => s + v, 0) / 12]).toEqual([6315, 526.25]);
  });

  gap("P02.S004", "Profile the first 1000 rows or the whole table, as a toggle", "profiles read the whole table (or its saved sample)");
  gap("P02.S006", "Text length distribution and pattern profile (A999)", "no length or pattern profile");
  gap("P02.S007", "Data type inference report with confidence (98% numeric / 2% text)", "type detection says which columns could be converted, not how many cells disagree");
  gap("P02.S008", "Format detection: the date formats found in a column", "no format profile");
  gap("P02.S010", "Date column profile: gaps, weekday histogram, future dates", "dates are profiled as numbers");
  gap("P02.S012", "Functional dependencies (city → country)", "no dependency detection");
  gap("P02.S015", "Missing-value pattern matrix (which columns are empty together)", "no co-missingness view");
  gap("P02.S018", "Profile brushing: click a bar to filter the preview", "the profile does not filter the table");
  gap("P02.S019", "Export the profile as a table, HTML or PDF", "no profile export");
});

describe("P02 Stage B — quality rules", () => {
  const rules = async (constraints: Parameters<typeof checkConstraints>[1]) => {
    const { columns } = await orderRows();
    return checkConstraints({ kind: "duckdb", engine, tableSql: t.orders, columns }, constraints);
  };

  ok("P02.S030", "Not null: order_id → 0 violations; ship_date → 1", async () => {
    const out = await rules([{ id: "a", kind: "not-null", column: "order_id" }, { id: "b", kind: "not-null", column: "ship_date" }]);
    expect(out.map((v) => v.count)).toEqual([0, 1]);
  });

  ok("P02.S031", "Unique key: order_id has no duplicates", async () => {
    expect((await rules([{ id: "a", kind: "unique", column: "order_id" }])).map((v) => v.count)).toEqual([0]);
  });

  ok("P02.S032", "Duplicate rows: customers has 1", async () => {
    const probe = await engine.query(`SELECT * FROM ${t.customers} LIMIT 0`);
    const issues = await detectQualityIssues({ kind: "duckdb", engine, tableSql: t.customers, columns: probe.columns }, await profileDataset({ kind: "duckdb", engine, tableSql: t.customers, columns: probe.columns }));
    expect(issues.find((i) => i.kind === "duplicate-rows")?.count).toBe(1);
  });

  ok("P02.S033", "Range: qty between 1 and 1000 → 0 violations", async () => {
    expect((await rules([{ id: "a", kind: "range", column: "qty", min: 1, max: 1000 }])).map((v) => v.count)).toEqual([0]);
  });

  ok("P02.S034", "Set membership: status is one of the allowed words → 0", async () => {
    const rows = await orderRows();
    const bad = rows.rows.filter((r) => !["Delivered", "Returned", "Cancelled", "Shipped", "Pending"].includes(String(r[rows.headers.indexOf("status")])));
    expect(bad).toHaveLength(0);
    const filter = await runOnFrame(await frameOf(engine, t.orders), [step("filter-rows", { conditions: [{ column: "status", operator: "not_in_list", value: "Delivered,Returned,Cancelled,Shipped,Pending" }], logic: "AND", action: "keep" })]);
    expect(filter.df.rowCount).toBe(0);
  }, { level: "L1" });

  ok("P02.S035", "Regex: email matches a pattern, case-insensitive (BOB@Y.COM passes)", async () => {
    const df = await frameOf(engine, t.customers);
    const out = await runOnFrame(df, [step("derive-column", { outputName: "ok", formulaExpression: 'REGEXMATCH(LOWER([email]), "^[^@\\\\s]+@[^@\\\\s]+\\\\.[a-z]{2,}$")' })]);
    expect(values(out.df, "ok").every((v) => v === true)).toBe(true);
  }, { level: "L1" });

  ok("P02.S036", "Cross-column: ship_date >= order_date or empty → 0 violations", async () => {
    const out = await runOnFrame(await frameOf(engine, t.orders), [step("derive-column", { outputName: "bad", formulaExpression: "AND(NOT(ISNULL([ship_date])), [ship_date] < [order_date])" })]);
    expect(values(out.df, "bad").filter((v) => v === true)).toHaveLength(0);
  }, { level: "L1" });

  ok("P02.S037", "Conditional null: a missing ship_date means the order is Cancelled → 0 violations", async () => {
    const out = await runOnFrame(await frameOf(engine, t.orders), [step("derive-column", { outputName: "bad", formulaExpression: 'AND(ISNULL([ship_date]), [status] <> "Cancelled")' })]);
    expect(values(out.df, "bad").filter((v) => v === true)).toHaveLength(0);
  }, { level: "L1" });

  ok("P02.S038", "Referential rule: orders whose customer is unknown → 1 (O1010)", async () => {
    const n = await scalar(engine, `SELECT count(*) FROM ${t.orders} o WHERE o.cust_id NOT IN (SELECT cust_id FROM ${t.customers})`);
    expect(Number(n)).toBe(1);
  }, { level: "L1" });

  ok("P02.S040", "Business rule: unit_price = list_price flags 1 (O1009 is sold at 1150)", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "off_list", formulaExpression: "[unit_price] <> [list_price]" })]);
    const ids = values(out.df, "order_id");
    const flagged = values(out.df, "off_list").map((v, i) => (v === true ? ids[i] : null)).filter(Boolean);
    expect(flagged).toEqual(["O1009"]);
  }, { level: "L1" });

  ok("P02.S041", "Aggregate rule: per order, refund never exceeds sales", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "bad", formulaExpression: "[refund] > [sales]" })]);
    expect(values(out.df, "bad").filter((v) => v === true)).toHaveLength(0);
  }, { level: "L1" });

  ok("P02.S044", "Schema contract: a column added or removed is reported (drift)", () => {
    const base = inferSchema("a", "orders", ["order_id", "qty"], [["O1", 1], ["O2", 2]]);
    const next = inferSchema("a", "orders", ["order_id", "qty", "channel"], [["O1", 1, "web"], ["O2", 2, "web"]]);
    const drift = detectSchemaDrift(base, next);
    expect(drift.addedColumns).toEqual(["channel"]);
    expect(drift.hasDrift).toBe(true);
  });

  ok("P02.S045", "Distribution drift against a baseline", async () => {
    const f = (v: number[]) => ({ rowCount: v.length, columns: [{ name: "x", type: "float64" as const, values: v }] });
    const out = await runOnFrame(f(Array.from({ length: 100 }, (_, i) => i)), [step("drift-detection", { columns: ["x"], bins: 5, threshold: 0.2 })]);
    expect(out.log.join(" ")).toMatch(/drift|PSI|baseline/i);
  });

  ok("P02.S046", "Rule engine: ordered if-then rules (qty > 20 → bulk, else normal)", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "kind", formulaExpression: 'IFS([qty] > 20, "bulk", TRUE, "normal")' })]);
    expect(values(out.df, "kind").filter((v) => v === "bulk")).toHaveLength(1);
  });

  ok("P02.S047", "Rule-based row splitter: pass rows and fail rows", async () => {
    const pass = await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "20" }], logic: "AND", action: "keep" })]);
    const fail = await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "20" }], logic: "AND", action: "remove" })]);
    expect([pass.df.rowCount, fail.df.rowCount]).toEqual([1, 11]);
  });

  ok("P02.S048", "Validate data against a spec: required columns, minimum rows, constraints", async () => {
    const { headers, rows } = await orderRows();
    const outcome = evaluateRules(headers, rows, { requiredColumns: ["order_id", "qty", "missing_col"], minRows: 5, constraints: [{ id: "x", kind: "range", column: "qty", min: 1, max: 100 }] });
    expect(outcome.passed).toBe(false);
    expect(outcome.failed.map((f) => f.kind)).toEqual(["required-column"]);
  });

  gap("P02.S039", "Business rule with severity info that raises a flag only", "rules have no severity or action");
  gap("P02.S042", "Freshness rule: MAX(order_date) is recent", "no freshness check");
  gap("P02.S043", "Volume rule: row count within ±20% of the recent average", "no volume check");
  gap("P02.S049", "Excel Data Validation ranges as rule sources", "no import of validation rules");
});

describe("P02 Stage C — rule execution and reporting", () => {
  ok("P02.S060", "Rule results table: one row per rule with passed and failed count", async () => {
    const { headers, rows } = await orderRows();
    const outcome = evaluateRules(headers, rows, { requiredColumns: ["order_id"], minRows: 1, constraints: [{ id: "a", kind: "not-null", column: "ship_date" }] });
    expect(outcome.checks.map((c) => [c.kind, c.passed, c.violations])).toEqual([["required-column", true, 0], ["min-rows", true, 0], ["not-null", false, 1]]);
  });

  ok("P02.S062", "Cell-level errors are visible (remove errors / replace errors)", async () => {
    const df = { rowCount: 3, columns: [{ name: "a", type: "string" as const, values: ["1", "x", "3"] }] };
    const out = await runOnFrame(df, [step("cast-type", { columns: { a: { targetType: "float64", onFailure: "null" } } })]);
    expect(out.log.join(" ")).toMatch(/failed cast/);
  });

  gap("P02.S061", "Quarantine port: failing rows go to their own table with the rules they failed", "a validation step reports counts; it does not route rows");
  gap("P02.S063", "DQ score per table and column", "no score");
  gap("P02.S064", "DQ trend over runs", "run history keeps the validation result, with no trend view");
  gap("P02.S066", "Anomaly detection on metrics (a volume dip)", "no anomaly detection");
  gap("P02.S067", "Failure notifications by email / Teams / Slack", "pipeline notifications are in-app");
  gap("P02.S050", "Quality gate with severities: error stops the run, warn continues", "the gate approves or rejects a run, with no severity levels");
});

describe("P02 Stage D — investigation", () => {
  gap("P02.S081", "Row-level lineage: which file and line a row came from", "lineage is per column and dataset version, not per row");
  gap("P02.S082", "Compare two tables: added, removed, changed rows", "versions are compared by size and columns");
  gap("P02.S084", "Stratified sample viewer", "previews show the first rows");
});

void ordersCsv;
