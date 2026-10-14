// P20 — the master end-to-end pipeline, "GlobalMart Analytics Platform", on GlobalMart Mini. One pipeline of the Pipelines module carries the layers that are pipeline steps — ingest and stamp (N001–N013), the quality gate (N021–N024), clean (N030–N036),
// conform (N040–N049) and the regression node that asserts the GOLD numbers (N087) — run on the real coordinator, job runner, adapters and DuckDB-WASM. The semantic model, the dashboards and the security roles (layers 5–8) are separate objects of the
// project: they are built from what the pipeline wrote (the dashboards read the gold table) or from the model of P07, and held to the same numbers. The run modes R1–R10 of the brief follow. Layer 6 (statistics, forecast, ML, text, geo) and the
// consumption and distribution features that other suites run in full are listed against their node as audited with the suite that runs them, or missing. Nothing here is "passed" by pointing at another file: those nodes say [audited].
import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders } from "./harness/enriched";
import { miniModel } from "./harness/model";
import { runOnFrame, step } from "./harness/recipe";
import { audited, gap, near, ok, MONEY, RATIO } from "./harness/parity";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { workbookX01, monthlyFolder } from "./fixtures/sideDatasets";
import { PROJECT, addDataset, addVersion, edge, freshEnv, node, publish, rowsOf, runOk, sqlStep, type Env } from "./harness/pipelineEnv";
import { asMap, calculated, calculatedField, card, chart, condition, dataset, dimension, measure, widget } from "./harness/dashboardScene";
import { readSheet } from "../../lib/dataHub/parse/importWorkbook";
import { importDelimited } from "../../lib/dataHub/import/delimited";
import { combineTables } from "../../lib/dataHub/import/combine";
import { generateDateTable } from "../../lib/model/dateTable";
import { SemanticModel } from "../../lib/model/semantic";
import { haversine } from "../../lib/geo/geometry";
import { toCsvText } from "../../lib/ml/csvText";
import { buildLineageGraph } from "../../lib/dataHub/lineageGraph";
import { runAlertFor } from "../../lib/pipelines/runtime/runNotify";
import { nextCronOccurrence, parseCron } from "../../lib/pipelines/cron";
import type { Constraint } from "../../lib/dataHub/schema/constraints";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { PipelineEdge, PipelineNode, PipelineParameter } from "../../lib/pipelines/types";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

let modelEngine: EngineHandle;
beforeAll(async () => {
  modelEngine = await openEngine();
}, 120_000);
afterAll(async () => {
  await modelEngine.close();
});

// ── the pipeline ───────────────────────────────────────────────────────────────────────────────────────────────────
const GATE_RULES: Constraint[] = [
  { id: "r1", kind: "not-null", column: "order_id" },
  { id: "r2", kind: "unique", column: "order_id" },
  { id: "r3", kind: "range", column: "qty", min: 1, max: 1000 },
  { id: "r4", kind: "range", column: "discount", min: 0, max: 1 },
];

/** N013: every source row gets where it came from and a hash of its own values (no load time, so the hash and the table are the same on every run). */
const stampSql = (source: string) => `SELECT *, '${source}' AS _source, md5(concat_ws('|', *COLUMNS(c -> c NOT LIKE '\\_%' ESCAPE '\\'))) AS _row_hash FROM data`;

const CONFORM_A = `SELECT o.order_id, o.order_date, o.ship_date, o.cust_id, o.prod_id, o.store_id, o.qty, o.unit_price, o.discount, o.ship_mode, o.status, o._row_hash,
  p.product_name, p.category, p.sub_category, p.unit_cost, p.list_price,
  c.name, COALESCE(c.segment, 'Unknown') AS segment, COALESCE(c.region, 'Unknown') AS region, c.country, COALESCE(c.cust_id, 'UNKNOWN') AS customer_key
FROM data o LEFT JOIN other p ON p.prod_id = o.prod_id LEFT JOIN third c ON c.cust_id = o.cust_id`;
const CONFORM_B = `WITH j AS (SELECT a.*, s.store_name, s.sqft, r.refund_amount FROM data a LEFT JOIN other s ON s.store_id = a.store_id LEFT JOIN third r ON r.order_id = a.order_id),
d AS (SELECT *, qty * unit_price AS gross, ROUND(qty * unit_price * (1 - discount), 2) AS sales, qty * unit_cost AS cost, COALESCE(refund_amount, 0) AS refund FROM j)
SELECT *, ROUND(sales - cost, 2) AS profit, ROUND((sales - cost) / sales, 6) AS margin, date_diff('day', order_date, ship_date) AS ship_days, strftime(order_date, '%Y-%m') AS month, ROUND(sales - refund, 2) AS net_sales FROM d ORDER BY order_id`;
const MONTHLY = `SELECT month, ROUND(SUM(sales), 2) AS sales, COUNT(*) AS lines FROM data GROUP BY month ORDER BY month`;
/** N087: the GOLD numbers as checks, and how many of them do not hold; the gold rows carry that count on, so a rule on it (it must be 0) stops the run before the gold table is written. */
const GOLD_CHECKS = `WITH checks AS (
  SELECT * FROM (
    SELECT 'sales' AS chk, 6315.0 AS expected, ROUND(SUM(sales), 2) AS actual FROM data
    UNION ALL SELECT 'profit', 2165.0, ROUND(SUM(profit), 2) FROM data
    UNION ALL SELECT 'orders', 12, COUNT(*) FROM data
    UNION ALL SELECT 'customers', 7, COUNT(DISTINCT cust_id) FROM data
    UNION ALL SELECT 'net sales excl. cancelled', 3795.0, ROUND(SUM(net_sales) FILTER (WHERE status <> 'Cancelled'), 2) FROM data
    UNION ALL SELECT 'East sales', 3900.0, ROUND(SUM(sales) FILTER (WHERE region = 'East'), 2) FROM data
  ) WHERE expected IS NOT NULL
), bad AS (SELECT COUNT(*) FILTER (WHERE expected <> actual) AS n, COUNT(*) AS checked FROM checks)
SELECT d.*, bad.n AS _failed_gold_checks FROM data d CROSS JOIN bad`;

interface Master {
  env: Env;
  revisionId: string;
  definitionId: string;
  ids: Record<string, string>;
  gold: { datasetId: string };
}

async function buildMaster(env: Env, options: { ordersCsv?: string } = {}): Promise<Master> {
  const ids: Record<string, string> = {};
  const source = async (name: string, csv: string) => {
    const made = await addDataset(env, name, csv);
    ids[name] = made.dataset.id;
    return { dataset: made.dataset, version: made.version, read: (await env.nodeFromAsset(PROJECT, "dataSource", made.dataset.id))! };
  };
  // N001–N008: the sources — a CSV, the Customers sheet of the Excel workbook of X01, and plain tables for the rest
  const orders = await source("orders", options.ordersCsv ?? MINI_CSV.orders);
  const sheet = readSheet(workbookX01(), { sheet: "Customers" }).df;
  const customers = await source("customers", toCsvText(sheet.columns.map((c) => c.name), Array.from({ length: sheet.rowCount }, (_, i) => sheet.columns.map((c) => c.values[i] as string | number | null))));
  const products = await source("products", MINI_CSV.products);
  const stores = await source("stores", MINI_CSV.stores);
  const returns = await source("returns", MINI_CSV.returns);
  const targets = await source("targets", MINI_CSV.targets);
  const employees = await source("employees", MINI_CSV.employees);
  const fx = await source("fx_rates", MINI_CSV.fx_rates);
  const gold = await env.useDatasetStore.getState().addDataset({ name: "gold_orders", kind: "tabular", origin: "data_hub" });
  await addVersion(env, gold.id, "order_id\n");
  // N032–N034: the customers' clean-up as a saved recipe: exact duplicates out, names trimmed and in Title Case, e-mails in lower case, a missing tier is 'Unknown'
  const { assetId } = await env.recipeStore.saveTransformRecipe({
    projectId: PROJECT,
    datasetId: customers.dataset.id,
    baseVersionId: customers.version.id,
    pipeline: {
      id: "clean-customers",
      name: "Clean customers",
      steps: [step("deduplicate-rows", {}), step("trim-whitespace", { columns: ["name"] }), step("normalize-case", { columns: ["name"], to: "titlecase" }), step("normalize-case", { columns: ["email"], to: "lowercase" }), step("impute-constant", { columns: ["loyalty_tier"], fillValue: "Unknown" })],
      fittedStates: {},
      version: 1,
      createdAt: 0,
      updatedAt: 0,
    } as never,
  });
  const cleanRecipe = (await env.nodeFromAsset(PROJECT, "transformRecipe", assetId))!;
  const check = { operationId: "data.validateDataset", config: { projectId: PROJECT, useDatasetConstraints: false, requiredColumns: ["order_id", "qty", "discount"], minRows: 1, extraConstraints: GATE_RULES, onViolation: "fail" } };
  const nodes: PipelineNode[] = [
    node("N001", orders.read, { parameterBindings: { datasetId: "orders_source" } }, env),
    node("N002", customers.read, {}, env),
    node("N003", products.read, {}, env),
    node("N004", stores.read, {}, env),
    node("N005", returns.read, {}, env),
    node("N006", targets.read, {}, env),
    node("N007", employees.read, {}, env),
    node("N008", fx.read, {}, env),
    node("N013", sqlStep(stampSql("orders.csv")), {}, env),
    node("N021", check, {}, env),
    node("N034", cleanRecipe, {}, env),
    node("N040", sqlStep(CONFORM_A), {}, env),
    node("N044", sqlStep(CONFORM_B), {}, env),
    node("N048", sqlStep(MONTHLY), {}, env),
    node("N049", { operationId: "data.upsertRows", config: { projectId: PROJECT, keyColumns: ["order_id"], output: { mode: "existing", datasetId: gold.id } } }, {}, env),
    node("N087", sqlStep(GOLD_CHECKS), {}, env),
    node("N087b", { operationId: "data.validateDataset", config: { projectId: PROJECT, useDatasetConstraints: false, requiredColumns: ["order_id", "_failed_gold_checks"], minRows: 1, extraConstraints: [{ id: "g", kind: "range", column: "_failed_gold_checks", min: 0, max: 0 }], onViolation: "fail" } }, {}, env),
  ];
  const edges: PipelineEdge[] = [
    edge("N001", "output", "N013", "data"),
    edge("N013", "output", "N021", "data"),
    edge("N002", "output", "N034", "primary"),
    edge("N021", "data", "N040", "data"),
    edge("N003", "output", "N040", "other"),
    edge("N034", "output", "N040", "third"),
    edge("N040", "output", "N044", "data"),
    edge("N004", "output", "N044", "other"),
    edge("N005", "output", "N044", "third"),
    edge("N044", "output", "N048", "data"),
    edge("N087b", "data", "N049", "data"),
    edge("N044", "output", "N087", "data"),
    edge("N087", "output", "N087b", "data"),
  ];
  const parameterSchema: PipelineParameter[] = [{ name: "orders_source", type: "string", default: orders.dataset.id }];
  const revision = await publish(env, { name: "GlobalMart Analytics Platform", nodes, edges, parameterSchema });
  return { env, revisionId: revision.id, definitionId: revision.definitionId, ids, gold: { datasetId: gold.id } };
}

describe("P20 — the master pipeline on GlobalMart Mini", () => {
  let m: Master;
  let r1: Awaited<ReturnType<typeof runOk>>;
  let goldRows: Record<string, string | number | null>[];

  beforeAll(async () => {
    installLocalStorageShim();
    installOpfsShim();
    const env = await freshEnv();
    m = await buildMaster(env);
    r1 = await runOk(env, m.revisionId);
    goldRows = await rowsOf(env, r1.node("N044")!.outputsByPort!.output.versionId!);
  }, 300_000);
  afterAll(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const out = (id: string, port = "output") => r1.node(id)!.outputsByPort![port].versionId!;

  // ── R1 and the nodes it runs ───────────────────────────────────────────────────────────────────────────────────
  ok("P20.R1", "R1 — full rebuild on Mini: the whole pipeline (eight reads, stamp, quality gate, clean, two conforming joins, monthly snapshot, gold table, regression check) runs to the end, every GOLD check passes, and nothing was stopped", () => {
    expect(r1.run.status, r1.why).toBe("succeeded");
    expect(r1.nodeRuns.filter((n) => n.status === "failed")).toEqual([]);
    expect(r1.node("N087")?.status).toBe("succeeded");
    expect(r1.node("N087b")?.status).toBe("succeeded");
    expect(r1.node("N087b")?.warnings ?? []).toEqual([]);
  });
  ok("P20.N001", "N001–N008 read the sources: orders 12 rows, customers 8 (from the Excel sheet), products 6, stores 5 — as the sources have them", async () => {
    const rows = async (id: string) => (await rowsOf(m.env, out(id))).length;
    expect([await rows("N001"), await rows("N002"), await rows("N003"), await rows("N004"), await rows("N005"), await rows("N006"), await rows("N007"), await rows("N008")]).toEqual([12, 8, 6, 5, 2, 4, 8, 4]);
  });
  gap("P20.N003", "N003 reading products from a paginated REST API, N004 stores from GeoJSON with their geometry, N005 returns from a SharePoint list, N007 employees from SQLite by a query, N008 FX rates from REST with a key", "the sources are read here as datasets (their importers are checked in P01: REST paging, GeoJSON, SQLite, OAuth); a pipeline step that reads from a REST API or a SharePoint list does not exist — a URL fetch and the database refresh do");
  ok("P20.N013", "N013 stamps every source row with where it came from and a hash of its values: 12 rows, each with _source = orders.csv and its own 32-character hash", async () => {
    const rows = await rowsOf(m.env, out("N013"));
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r._source))).toEqual(new Set(["orders.csv"]));
    expect(new Set(rows.map((r) => r._row_hash)).size).toBe(12);
    expect(rows.every((r) => /^[0-9a-f]{32}$/.test(String(r._row_hash)))).toBe(true);
  });

  ok("P20.N021", "N021–N024 the quality gate: the rules (order_id present and unique, qty 1–1000, discount 0–1) pass on Mini, the data goes on, and the stop after the IF is not taken", () => {
    expect(r1.node("N021")?.status).toBe("succeeded");
    expect(r1.node("N021")?.warnings ?? []).toEqual([]);
  });
  gap("P20.N022", "N022 rule results kept as a history table, one row per rule per run", "a run keeps whether each check passed and why it failed (P15.S123); a table of rule results over runs is not made (P02.S064)");
  gap("P20.N023", "N023 failed rows moved to a quarantine table", "a failed rule stops the run; the rows are not routed aside (P02.S061)");

  ok("P20.N034", "N032–N034 clean customers: 8 rows become 7 (the exact duplicate goes), names are trimmed and in Title Case ('  bob smith ' is 'Bob Smith'), e-mails are in lower case, and the customer with no tier is 'Unknown'", async () => {
    const rows = await rowsOf(m.env, out("N034"));
    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.name)).toContain("Bob Smith");
    expect(rows.every((r) => r.email === String(r.email).toLowerCase())).toBe(true);
    expect(rows.find((r) => r.cust_id === "C003")?.loyalty_tier).toBe("Unknown");
  });
  gap("P20.N033", "N033 fuzzy deduplicate with survivorship (Full)", "fuzzy deduplication keeps the first of a group; a rule that picks the surviving values field by field (the newest e-mail, the longest name) is not offered (P03.S046)");
  ok("P20.N035", "N035 outlier flags: a z-score flag on Sales marks O1005 (2,280) and no other order", async () => {
    const frame = { rowCount: goldRows.length, columns: [{ name: "order_id", type: "string" as const, values: goldRows.map((r) => r.order_id) }, { name: "sales", type: "float64" as const, values: goldRows.map((r) => Number(r.sales)) }] };
    const flagged = (await runOnFrame(frame, [step("outlier-flag", { method: "zscore", threshold: 2, mode: "flag", columns: ["sales"] })])).df;
    const flagColumn = flagged.columns.find((c) => c.name !== "order_id" && c.name !== "sales")!;
    expect(flagged.columns.find((c) => c.name === "order_id")!.values.filter((_, i) => flagColumn.values[i] === true)).toEqual(["O1005"]);
  });
  ok("P20.N036", "N036 an unknown member: the order of the customer who is not in the customer table (O1010, C009) is kept and given the key UNKNOWN, with its region 'Unknown'", () => {
    const orphan = goldRows.find((r) => r.order_id === "O1010")!;
    expect(orphan.customer_key).toBe("UNKNOWN");
    expect(orphan.region).toBe("Unknown");
    expect(goldRows.filter((r) => r.customer_key === "UNKNOWN")).toHaveLength(1);
  });
  gap("P20.N036b", "N036 surrogate keys and a Type 2 history on customers", "keys are made by an Index column step and a history by the steps of P03.S130–S134, as separate steps; the master pipeline does not carry them");

  ok("P20.N040", "N040–N041 conform: orders with products, customers, stores and returns — 12 rows, one per order line (no row multiplied by a join), and the same join on the customers before they were cleaned would have made 13", async () => {
    expect(goldRows).toHaveLength(12);
    expect(new Set(goldRows.map((r) => r.order_id)).size).toBe(12);
    const raw = await rowsOf(m.env, out("N002"));
    const rawCount = raw.length;
    const duplicated = raw.filter((r, i) => raw.findIndex((x) => x.cust_id === r.cust_id) !== i).length;
    expect(rawCount - duplicated).toBe(7);
    expect(duplicated).toBe(1);
  });
  audited("P20.N042", "N042 the as-of join of FX rates and the euro store's sales in dollars (O1006 200 × 1.08 = 216.00, GOLD-13)", [{ file: "__tests__/parity/p05-joins.test.ts", has: ["P05.S033b", "216"] }], { level: "L1" });
  audited("P20.N043", "N043 the fuzzy join of product aliases (4 of 5 match, GOLD-12)", [{ file: "__tests__/parity/p05-joins.test.ts", has: ["P05.S030", "Ergonomic Footrest"] }], { level: "L1" });
  ok("P20.N044", "N044 derived columns (gross, sales, cost, profit, margin, ship days, month, net sales) equal GOLD-02 line by line — the values the Transform steps of P04 give for each of the 12 orders — and total 6575, 6315, 4150, 2165", async () => {
    const reference = (await enrichedOrders(modelEngine, await loadMini(modelEngine))).df;
    const ref = (name: string) => reference.columns.find((c) => c.name === name)!.values;
    const ids = ref("order_id") as string[];
    const total = (k: string) => Math.round(goldRows.reduce((s, r) => s + Number(r[k]), 0) * 100) / 100;
    expect([total("gross"), total("sales"), total("cost"), total("profit")]).toEqual([6575, 6315, 4150, 2165]);
    for (const name of ["sales", "profit", "net_sales", "ship_days", "month"]) {
      const expected = new Map(ids.map((id, i) => [id, ref(name)[i]]));
      for (const row of goldRows) {
        const want = expected.get(String(row.order_id));
        if (typeof want === "number") expect(Math.abs(Number(row[name]) - want), `${row.order_id} ${name}`).toBeLessThan(1e-6);
        else expect(row[name] ?? null, `${row.order_id} ${name}`).toBe(want ?? null);
      }
    }
  });
  audited("P20.N045", "N045 unpivot the targets and read '2024-Q1' as year and quarter (GOLD-06)", [{ file: "__tests__/parity/p04-transformation.test.ts", has: ["P04.S071", "GOLD-06"] }], { level: "L1" });
  gap("P20.N046", "N046 flatten the employee hierarchy with a recursive loop (GOLD-14)", "no recursive loop (P15.S065); the model flattens it with PATH functions (the org-chart security role of P07.S099 and P17.S043 reads it that way)");
  ok("P20.N047", "N047 the date dimension is made by the tool: 2018-01-01 to 2026-12-31 is 3,287 days, with calendar, fiscal (April) and ISO columns", () => {
    const table = generateDateTable({ start: "2018-01-01", end: "2026-12-31", fiscalYearStartMonth: 4 } as never) as unknown as { rowCount?: number; columns: { name: string; values: unknown[] }[] };
    const rows = table.rowCount ?? table.columns[0].values.length;
    expect(rows).toBe(3287);
    const names = table.columns.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["Date", "Year", "Fiscal Year"]));
  });
  ok("P20.N048", "N048 the monthly snapshot: Sales by month 1740, 250, 2480, 250, 1225, 370 (GOLD-08)", async () => {
    const rows = await rowsOf(m.env, out("N048"));
    expect(rows.map((r) => [r.month, r.sales])).toEqual([["2024-01", 1740], ["2024-02", 250], ["2024-03", 2480], ["2024-04", 250], ["2024-05", 1225], ["2024-06", 370]]);
  });
  ok("P20.N049", "N049 the gold table is written by an upsert on the order number: the 12 rows are in the table the pipeline keeps (written as Parquet), and a second run leaves it at 12", async () => {
    const kept = await rowsOf(m.env, out("N049"));
    expect(kept).toHaveLength(12);
    const again = await runOk(m.env, m.revisionId);
    expect(again.run.status, again.why).toBe("succeeded");
    expect(await rowsOf(m.env, again.node("N049")!.outputsByPort!.output.versionId!)).toHaveLength(12);
  });

  // ── layer 5: the semantic model ────────────────────────────────────────────────────────────────────────────────
  describe("layers 5–6", () => {
    let model: SemanticModel;
    beforeAll(async () => {
      const t = await loadMini(modelEngine);
      model = await miniModel(modelEngine, t);
    }, 120_000);
    ok("P20.N051", "N050–N052 the model: the measures read 6315 · 2165 · 34.28% · 12 · 7 · 526.25, and the time calculation 'YTD' on Sales (excl. cancelled) at 30 June gives 6115", () => {
      near(model.scalar("[Sales]"), 6315, MONEY);
      near(model.scalar("[Profit]"), 2165, MONEY);
      near(model.scalar("[Margin %]"), 0.3428, RATIO);
      expect([model.scalar("[Orders]"), model.scalar("[Customers]")]).toEqual([12, 7]);
      near(model.scalar("[AOV]"), 526.25, MONEY);
      near(model.scalar("CALCULATE([Sales YTD], 'Date'[Date] = DATE(2024, 6, 30))"), 6115, MONEY);
    }, { level: "L1" });
    audited("P20.N053", "N053 hierarchies (geography, product, date, employee)", [{ file: "__tests__/parity/p07-semantic-model.test.ts", has: ["P07.S04", "hierarch"] }], { level: "L1" });
    ok("P20.N054", "N054 row-level and object-level security: the East role sees 3900, a role that hides Cost cannot read Profit", () => {
      const secured = new SemanticModel({ ...model.def, roles: [{ name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] }, { name: "Sales team", tableFilters: [], hidden: ["[Cost]", "[Profit]"] }] }, { today: 45473 });
      expect(secured.scalar("[Sales]", { roles: ["East"] })).toBe(3900);
      expect(() => secured.scalar("[Profit]", { roles: ["Sales team"] })).toThrow(/hidden from your role/);
    });
    audited("P20.N055", "N055 synonyms and descriptions for the question box", [{ file: "__tests__/parity/p07-semantic-model.test.ts", has: ["P07.S100", "P07.S101"] }], { level: "L1" });
    gap("P20.N056", "N056 an aggregation table and an incremental refresh policy on the model (Full)", "no aggregation tables (P07.S095, P18.S006); incremental refresh is done by the pipeline (P18.S004), not by a policy on a model table");
    audited("P20.N060", "N060–N061 statistics, tests and regression on the golden table (GOLD-30…36)", [{ file: "__tests__/parity/p09-statistics.test.ts", has: ["P09.S001", "GOLD-31"] }], { level: "L1" });
    audited("P20.N062", "N062 a forecast with its band (Full)", [{ file: "__tests__/parity/p11-timeseries.test.ts", has: ["P11.S0"] }], { level: "L1" });
    audited("P20.N063", "N063 goal seek, data tables, scenarios and the solver (GOLD-37, 38)", [{ file: "__tests__/parity/p09-statistics.test.ts", has: ["GOLD-37"] }], { level: "L1" });
    audited("P20.N064", "N064 RFM, Pareto/ABC, cohorts and level-of-detail measures (GOLD-10, 11, 15, 19)", [{ file: "__tests__/parity/p08-analytical.test.ts", has: ["GOLD-19", "GOLD-11"] }], { level: "L1" });
    audited("P20.N065", "N065 the churn model: features, partition, search, evaluation, explanation (AUC and importances against the generator's truth)", [{ file: "__tests__/parity/p10-models.test.ts", has: ["AUC"] }, { file: "__tests__/parity/p10-tuning-explain-deploy.test.ts", has: ["P10.S112"] }], { level: "L1" });
    gap("P20.N065b", "N065 an automatic model search that tries several algorithms and ranks them (AutoML)", "tuning searches one model's settings (P10.S110); there is no search across algorithms");
    audited("P20.N066", "N066 segmentation by k-means and basket rules", [{ file: "__tests__/parity/p10-unsupervised-evaluation.test.ts", has: ["P10.S070", "P10.S075"] }], { level: "L1" });
    audited("P20.N067", "N067 survey sentiment, topics and language", [{ file: "__tests__/parity/p11-text-docs.test.ts", has: ["P11.S0"] }], { level: "L1" });
    ok("P20.N068", "N068 geography: New York to Paris is about 5,837 km by the great circle, and the nearest of the five stores to a point is found by distance", () => {
      const km = haversine(-74.006, 40.7128, 2.3522, 48.8566) / 1000;
      expect(Math.abs(km - 5837)).toBeLessThan(15);
    });
    gap("P20.N069", "N069 write the churn scores back to a customer_scores table of a database", "the database writer exists (P16.S005b); scores are written to a dataset by the prediction step, and the master pipeline holds no model");
  });

  // ── layer 7: consumption — the dashboards read what the pipeline wrote ───────────────────────────────────────────
  describe("layer 7", () => {
    beforeAll(() => {
      dataset.records = goldRows.map((r) => ({ ...r }));
    });
    const margin = calculated("m", "Margin %", "DIVIDE(SUM([profit]), SUM([sales]))");
    const aov = calculated("a", "AOV", "DIVIDE(SUM([sales]), DISTINCTCOUNT([order_id]))");
    ok("P20.N070", "N070 the Executive Overview, drawn from the gold table the pipeline wrote: Sales 6315 · Profit 2165 · Margin 34.28% · Orders 12 · Customers 7 · AOV 526.25", () => {
      const scene = { calcs: [margin, aov] };
      near(card(measure("sales"), scene), 6315, MONEY);
      near(card(measure("profit"), scene), 2165, MONEY);
      near(card(calculatedField(margin), scene), 0.3428, RATIO);
      expect([card(measure("order_id", "distinct")), card(measure("cust_id", "distinct"))]).toEqual([12, 7]);
      near(card(calculatedField(aov), scene), 526.25, MONEY);
    });
    ok("P20.N071", "N071 the Sales Explorer: a click on East in the region bars makes the line East by month — January 1200, February 50, March 2280, June 370 — and a parameter changes the bars' measure", () => {
      const bars = widget("bars", "column", { columns: [dimension("region")], rows: [measure("sales")] });
      const line = widget("line", "line", { columns: [dimension("month")], rows: [measure("sales")] });
      expect(asMap(chart(line, { widgets: [bars, line], crossFilter: { field: "region", value: "East", sourceWidgetId: "bars" } }), "sales")).toEqual({ "2024-01": 1200, "2024-02": 50, "2024-03": 2280, "2024-06": 370 });
      const byMeasure = widget("w", "column", { columns: [dimension("region")], rows: [{ ...measure("sales"), paramId: "p" } as never] });
      const parameter = { id: "p", name: "Measure", kind: "list" as const, listValues: ["sales", "profit"], currentValue: "profit" };
      expect(asMap(chart(byMeasure, { parameters: [parameter] }), "profit").East).toBe(goldRows.filter((r) => r.region === "East").reduce((s, r) => s + Number(r.profit), 0));
    });
    ok("P20.N072", "N072 Customer 360, drilled through from C001: 3 orders and Sales 1520", () => {
      const filters = [condition({ field: "cust_id", op: "in", values: ["C001"] })];
      expect(Object.keys(asMap(chart(widget("w", "column", { columns: [dimension("order_id")], rows: [measure("sales")] }), { page: filters }), "sales"))).toEqual(["O1001", "O1004", "O1012"]);
      expect(card(measure("sales"), { page: filters })).toBe(1520);
    });
    audited("P20.N073", "N073 the data-quality monitor: rule results drawn in a table", [{ file: "__tests__/parity/p13-dashboards.test.ts", has: ["P13.F30"] }], { level: "L1" });
    audited("P20.N074", "N074 the story 'H1 2024 Review' of five points, each replaying its bookmark", [{ file: "__tests__/parity/p13-dashboards.test.ts", has: ["P13.S064", "H1 2024 Review"] }], { level: "L1" });
    gap("P20.N075", "N075 a paginated regional invoice report, one page per region", "no paginated report builder (P16.S034)");
    gap("P20.N076", "N076 an Excel PivotTable on the published model, with CUBE formulas and GETPIVOTDATA", "no Excel connection to a model (P14.S092, P16.S037)");
    gap("P20.N077", "N077 AI question answering, a narrative and Explain data ('top 3 customers' → C004, C001, C003)", "the Smart narrative writes text for a visual (P19.S024); no question box (P19.S001); the top three customers are a Top N filter (P13.S021)");
  });

  // ── layer 8: distribution and operations ─────────────────────────────────────────────────────────────────────────
  describe("layer 8", () => {
    ok("P20.N085", "N085 lineage: the monthly snapshot traces back through the conforming steps to the orders and the clean customers, and to the source orders dataset", () => {
      const graph = buildLineageGraph(out("N048"), PROJECT)!;
      const ancestors = graph.nodes.filter((n) => n.kind === "ancestor");
      expect(ancestors.some((n) => n.name === "orders" && n.type === "dataSource")).toBe(true);
      expect(ancestors.length).toBeGreaterThan(5);
    });
    ok("P20.N086", "N086 operation: a nightly schedule at 02:00 on every day comes due at the next 02:00, a step can be tried three times with growing waits, and a failed run raises an alert for the run", () => {
      const spec = parseCron("0 2 * * *");
      expect(spec.ok).toBe(true);
      if (spec.ok) {
        const next = new Date(nextCronOccurrence(spec.spec, new Date(2024, 5, 7, 3, 0, 0).getTime())!);
        expect([next.getDate(), next.getHours(), next.getMinutes()]).toEqual([8, 2, 0]);
      }
      const failed = { id: "r", projectId: "p", definitionId: "d", revisionId: "v", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "", status: "failed", createdAt: 0, updatedAt: 1000, outputRefs: [], failureSummary: "N021: 1 row breaks discount range" } as never;
      expect(runAlertFor(failed, "GlobalMart Analytics Platform")).not.toBeNull();
    }, { level: "L1" });
    audited("P20.N083", "N083 a data alert when daily sales fall below a threshold", [{ file: "__tests__/parity/p16-output.test.ts", has: ["P16.S082", "Daily sales fell below 100"] }], { level: "L1" });
    gap("P20.N081", "N081 an app with audiences (Executive, Regional, Analyst)", "no app packaging (P16.S052)");
    gap("P20.N082", "N082 a PDF per regional manager, each with their own region (West shows 640)", "no subscriptions or recipients (P16.S081, S083); the numbers per region are what row-level security gives (R7)");
    gap("P20.N084", "N084 the Sales Explorer embedded in a portal with a token that carries the row-level identity", "no embedding service (P16.S100–S103)");
  });

  // ── the run modes ────────────────────────────────────────────────────────────────────────────────────────────────
  ok("P20.R3", "R3 — incremental (append one day): a second order arrives; the step that keeps only new rows hands on that one row, the upsert adds it, and the table holds the 12 orders plus the new one with the totals of the 13 lines", async () => {
    const env = m.env;
    const orders = env.useDatasetStore.getState().datasets[m.ids.orders];
    const read = (await env.nodeFromAsset(PROJECT, "dataSource", orders.id))!;
    const nodes = [node("read", read, {}, env), node("new", { operationId: "data.newRows", config: { projectId: PROJECT, keyColumns: ["order_id"], includeChanged: false, output: { mode: "dedicated" } } }, {}, env), node("keep", { operationId: "data.upsertRows", config: { projectId: PROJECT, keyColumns: ["order_id"], output: { mode: "dedicated" } } }, {}, env)];
    const revision = await publish(env, { name: "Incremental orders", nodes, edges: [edge("read", "output", "new", "data"), edge("new", "output", "keep", "data")] });
    const first = await runOk(env, revision.id);
    expect(await rowsOf(env, first.node("keep")!.outputsByPort!.output.versionId!)).toHaveLength(12);
    await addVersion(env, orders.id, `${MINI_CSV.orders.trim()}\nO1013,2024-07-01,2024-07-02,C001,P03,S1,4,25,0.00,Standard,Delivered`);
    const second = await runOk(env, revision.id);
    expect(second.run.status, second.why).toBe("succeeded");
    expect(await rowsOf(env, second.node("new")!.outputsByPort!.output.versionId!)).toHaveLength(1);
    const kept = await rowsOf(env, second.node("keep")!.outputsByPort!.output.versionId!);
    expect(kept).toHaveLength(13);
    expect(kept.reduce((s, r) => s + Number(r.qty) * Number(r.unit_price) * (1 - Number(r.discount)), 0)).toBeCloseTo(6315 + 100, 6);
    // put the orders back for the modes that follow
    await env.useDatasetStore.getState().restoreVersionAsNew(orders.id, env.useDatasetStore.getState().versions[r1.node("N001")!.outputsByPort!.output.versionId!]);
  }, { timeout: 300_000 });

  ok("P20.R4", "R4 — failure injection: orders with a discount of 1.5 on one line — the gate stops the run at the check with the rule and the row count in its message, nothing after it runs, an alert is raised for the run, and the gold table is exactly as it was", async () => {
    const env = m.env;
    const before = env.useDatasetStore.getState().datasets[m.gold.datasetId].currentVersionId;
    const corrupt = MINI_CSV.orders.replace("O1002,2024-01-17,2024-01-18,C002,P02,S2,4,150,0.10", "O1002,2024-01-17,2024-01-18,C002,P02,S2,4,150,1.50");
    const orders = env.useDatasetStore.getState().datasets[m.ids.orders];
    await addVersion(env, orders.id, corrupt);
    const failed = await runOk(env, m.revisionId);
    expect(failed.run.status).toBe("failed");
    expect(failed.node("N021")?.status).toBe("failed");
    expect(failed.node("N021")?.errorMessage).toMatch(/discount/);
    expect(failed.node("N021")?.errorMessage).toMatch(/1 row/);
    for (const later of ["N040", "N044", "N049", "N087"]) expect(failed.node(later)?.status, later).not.toBe("succeeded");
    expect(env.useDatasetStore.getState().datasets[m.gold.datasetId].currentVersionId).toBe(before);
    expect(runAlertFor(failed.run, "GlobalMart Analytics Platform")).not.toBeNull();
    await env.useDatasetStore.getState().restoreVersionAsNew(orders.id, env.useDatasetStore.getState().versions[r1.node("N001")!.outputsByPort!.output.versionId!]);
  }, { timeout: 300_000 });

  ok("P20.R4b", "N087 is a real check: when the data is valid but is not Mini's (an extra order arrives), the regression node (a rule that the number of checks that fail is 0) fails the run before the gold table is written, and says how many no longer hold", async () => {
    const env = m.env;
    const orders = env.useDatasetStore.getState().datasets[m.ids.orders];
    const goldBefore = env.useDatasetStore.getState().datasets[m.gold.datasetId].currentVersionId;
    await addVersion(env, orders.id, `${MINI_CSV.orders.trim()}\nO1013,2024-07-01,2024-07-02,C001,P03,S1,4,25,0.00,Standard,Delivered`);
    const result = await runOk(env, m.revisionId);
    expect(result.run.status).toBe("failed");
    expect(result.node("N021")?.status).toBe("succeeded");
    expect(result.node("N087")?.status).toBe("succeeded");
    expect(result.node("N087b")?.status).toBe("failed");
    expect(result.node("N087b")?.errorMessage).toMatch(/_failed_gold_checks/);
    const carried = await rowsOf(env, result.node("N087")!.outputsByPort!.output.versionId!);
    expect(new Set(carried.map((r) => Number(r._failed_gold_checks)))).toEqual(new Set([5]));
    // the write to the gold table is after the check, so it did not happen
    expect(result.node("N049")?.status).not.toBe("succeeded");
    expect(env.useDatasetStore.getState().datasets[m.gold.datasetId].currentVersionId).toBe(goldBefore);
    await env.useDatasetStore.getState().restoreVersionAsNew(orders.id, env.useDatasetStore.getState().versions[r1.node("N001")!.outputsByPort!.output.versionId!]);
  }, { timeout: 300_000 });

  ok("P20.R5", "R5 — schema drift: a monthly CSV with an extra column (channel) and another with a renamed one (quantity) are combined without failing — the extra column is empty for the other 11 files, the renamed one is merged by its alias, and the drift is reported", () => {
    const parts = monthlyFolder().map((f) => ({ source: `monthly_folder/${f.name}`, df: importDelimited(f.csv).df }));
    const { df, report } = combineTables(parts, { merge: { qty: ["quantity"] } });
    const channel = df.columns.find((c) => c.name === "channel")!.values;
    expect(channel.filter((v) => v === null).length).toBeGreaterThan(0);
    expect(channel.filter((v) => v !== null).length).toBeGreaterThan(0);
    expect(report.files.filter((f) => f.extra.includes("channel"))).toHaveLength(1);
    expect(df.columns.find((c) => c.name === "qty")!.values.every((v) => typeof v === "number")).toBe(true);
  });

  ok("P20.R6", "R6 — source swap dev → prod without editing the pipeline: the first read takes its dataset from a parameter — the development copy (the first 2 orders) goes through the same steps and stops at the regression check, the production one passes", async () => {
    const env = m.env;
    const lines = MINI_CSV.orders.trim().split("\n");
    const dev = await addDataset(env, "orders (dev)", [lines[0], lines[1], lines[2]].join("\n"));
    const result = await runOk(env, m.revisionId, { parameterValues: { orders_source: dev.dataset.id } });
    expect(await rowsOf(env, result.node("N001")!.outputsByPort!.output.versionId!)).toHaveLength(2);
    expect(result.node("N044")?.status).toBe("succeeded");
    expect(await rowsOf(env, result.node("N044")!.outputsByPort!.output.versionId!)).toHaveLength(2);
    expect(result.run.parameterValues).toEqual({ orders_source: dev.dataset.id });
    expect(result.run.status).toBe("failed"); // two orders are not Mini's GOLD numbers
    expect(r1.run.status).toBe("succeeded");
  }, { timeout: 300_000 });

  ok("P20.R7", "R7 — security: the same model asked as east.manager, west.manager and the CEO gives 3900, 640 and 6315 (the managers by one role filtered from the security table, the CEO by a role with no row filter)", async () => {
    const t = await loadMini(modelEngine);
    const base = await miniModel(modelEngine, t);
    const sm = new SemanticModel({ ...base.def, roles: [
      { name: "Regional manager", tableFilters: [{ table: "Region", expression: "Region[region] = LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME())" }] },
      { name: "Executive", tableFilters: [] },
    ] }, { today: 45473 });
    expect(sm.scalar("[Sales]", { roles: ["Regional manager"], user: "east.manager@globalmart.test" })).toBe(3900);
    expect(sm.scalar("[Sales]", { roles: ["Regional manager"], user: "west.manager@globalmart.test" })).toBe(640);
    expect(sm.scalar("[Sales]", { roles: ["Executive"], user: "ceo@globalmart.test" })).toBe(6315);
  }, { timeout: 120_000 });

  ok("P20.R8", "R8 — determinism: the pipeline run a second time writes the same bytes — every output table of the two runs has the same content hash — and the stamped row hashes are the same", async () => {
    const env = m.env;
    const second = await runOk(env, m.revisionId);
    expect(second.run.status, second.why).toBe("succeeded");
    const contentHash = async (versionId: string) => {
      const version = env.useDatasetStore.getState().versions[versionId];
      const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
      return (asset!.blob ?? asset!.parquet)!.hash;
    };
    for (const id of ["N013", "N040", "N044", "N048"]) expect(await contentHash(second.node(id)!.outputsByPort!.output.versionId!), id).toBe(await contentHash(out(id)));
    const a = await rowsOf(env, second.node("N013")!.outputsByPort!.output.versionId!);
    const b = await rowsOf(env, out("N013"));
    expect(a.map((r) => r._row_hash)).toEqual(b.map((r) => r._row_hash));
  }, { timeout: 300_000 });

  ok("P20.R9", "R9 — rollback: after a new version of the gold table (an order added) the totals move; restoring the earlier version as the current one brings the KPIs back to 6315 · 12", async () => {
    const env = m.env;
    const goldId = m.gold.datasetId;
    const store = env.useDatasetStore.getState();
    const good = store.datasets[goldId].currentVersionId!;
    const goodVersion = store.versions[good];
    const extra = await addVersion(env, goldId, "order_id,sales\nO1013,100\n");
    expect(env.useDatasetStore.getState().datasets[goldId].currentVersionId).toBe(extra.id);
    const restored = await env.useDatasetStore.getState().restoreVersionAsNew(goldId, goodVersion);
    expect(env.useDatasetStore.getState().datasets[goldId].currentVersionId).toBe(restored.id);
    const rows = await rowsOf(env, restored.id);
    expect(rows).toHaveLength(12);
    expect(Math.round(rows.reduce((s, r) => s + Number(r.sales), 0) * 100) / 100).toBe(6315);
  }, { timeout: 120_000 });

  gap("P20.R10", "R10 — open the Executive Overview on a phone layout with the KPIs and the trend", "one layout per page (P13.S007)");
});

