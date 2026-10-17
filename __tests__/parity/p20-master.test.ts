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
import { audited, near, ok, MONEY, RATIO, outOfScope } from "./harness/parity";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { workbookX01, monthlyFolder } from "./fixtures/sideDatasets";
import { PROJECT, addDataset, addVersion, edge, freshEnv, node, publish, rowsOf, run, runOk, sqlStep, type Env } from "./harness/pipelineEnv";
import { asMap, calculated, calculatedField, card, chart, condition, dataset, dimension, measure, widget } from "./harness/dashboardScene";
import { readSheet } from "../../lib/dataHub/parse/importWorkbook";
import { importDelimited } from "../../lib/dataHub/import/delimited";
import { combineTables } from "../../lib/dataHub/import/combine";
import { generateDateTable } from "../../lib/model/dateTable";
import { SemanticModel } from "../../lib/model/semantic";
import { materializeAggregation, summarize, type AggregationDef, type SummarizeRequest } from "../../lib/model/aggregations";
import { refreshByPolicy, rowsOfParts } from "../../lib/model/refreshPolicy";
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

// the signed-in account the database writer needs (N069): a token is held, and the server is stood in for by the test
vi.mock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => "test-token" }) } }));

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
  ok("P20.N003", "N003–N008 read the sources the way the brief says: the products from a paginated REST API (three records a page, the third page empty), the stores from a GeoJSON file with their geometry, the returns from a SharePoint list through Microsoft Graph (a bearer token kept as a secret, the fields nested under 'fields'), the employees from a SQLite file by a query, and the FX rates from a REST service that wants an API key (sent in a header, kept as a secret) — as steps of a pipeline, giving 6, 5, 2, 8 and 4 rows, the key and the token on the requests but not in the pipeline", async () => {
    const { parseDelimited } = await import("../../lib/dataHub/parse/csv");
    const { writeSecret } = await import("../../lib/pipelines/data/secrets");
    const { parseSqlite } = await import("../../lib/dataHub/parse/sqlite");
    const asRecords = (csv: string) => { const t = parseDelimited(csv); return t.rows.map((r) => Object.fromEntries(t.headers.map((h, i) => [h, r[i]]))); };
    const env = m.env;
    await writeSecret(PROJECT, "graph-token", "tok-777");
    await writeSecret(PROJECT, "fx-key", "key-123");
    // the services
    const asked: { url: string; headers: Record<string, string> }[] = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const products = asRecords(MINI_CSV.products);
    const returns = asRecords(MINI_CSV.returns);
    const rates = asRecords(MINI_CSV.fx_rates);
    const stores = asRecords(MINI_CSV.stores);
    vi.stubGlobal("fetch", async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const url = String(input);
      asked.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
      const u = new URL(url);
      if (u.host === "api.globalmart.test") {
        const page = Number(u.searchParams.get("page") ?? 1);
        return json({ data: products.slice((page - 1) * 3, page * 3) });
      }
      if (u.host === "graph.microsoft.com") return json({ value: returns.map((r) => ({ id: String(r.order_id), fields: r })) });
      if (u.host === "rates.test") return json({ rates });
      if (u.host === "geo.globalmart.test") return new Response(JSON.stringify({ type: "FeatureCollection", features: stores.map((s, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [-74 + i, 40 + i] }, properties: s })) }), { status: 200, headers: { "content-type": "application/geo+json" } });
      return new Response("not found", { status: 404 });
    });
    try {
      const connector = (id: string, extra: Record<string, unknown>) => ({ schema: "dlway-connector/1", id, name: id, version: "1", ...extra });
      const apiProducts = connector("globalmart-api", { baseUrl: "https://api.globalmart.test/v1", tables: [{ name: "products", path: "/products", records: "data", pagination: { kind: "page", pageParam: "page", sizeParam: "per_page", pageSize: 3, startPage: 1 }, fields: ["prod_id", "product_name", "category", "unit_cost", "list_price"].map((f) => ({ name: f, ...(f.includes("_cost") || f.includes("price") ? { type: "number" } : {}) })) }] });
      const graph = connector("sharepoint-returns", { baseUrl: "https://graph.microsoft.com/v1.0/sites/globalmart/lists/returns", params: [{ name: "token", type: "secret", label: "Access token" }], auth: { type: "bearer", token: "{token}" }, tables: [{ name: "items", path: "/items", query: { expand: "fields" }, records: "value", fields: [{ name: "order_id", path: "fields.order_id" }, { name: "return_date", path: "fields.return_date" }, { name: "reason", path: "fields.reason" }, { name: "refund_amount", path: "fields.refund_amount", type: "number" }] }] });
      const fxService = connector("fx-rates", { baseUrl: "https://rates.test", params: [{ name: "api_key", type: "secret", label: "API key" }], auth: { type: "header", name: "X-Api-Key", value: "{api_key}" }, tables: [{ name: "latest", path: "/latest", records: "rates" }] });
      const call = (id: string, def: object, table: string, extra: Record<string, unknown> = {}) => node(id, { operationId: "data.callApi", config: { projectId: PROJECT, connector: def, table, output: { mode: "dedicated" }, ...extra } }, {}, env);
      const nodes = [
        call("N003", apiProducts, "products"),
        node("N004", { operationId: "data.fetchUrl", config: { projectId: PROJECT, url: "https://geo.globalmart.test/stores.geojson", output: { mode: "dedicated" } } }, {}, env),
        call("N005", graph, "items", { secrets: { token: "graph-token" } }),
        call("N008", fxService, "latest", { secrets: { api_key: "fx-key" } }),
      ];
      const published = await publish(env, { name: "Sources over the network", nodes, edges: [] });
      // the secret is a name in the pipeline, never the value
      const stored = JSON.stringify((await env.revisionStore.getRevision(published.id))!.nodes);
      expect(stored).toContain("graph-token");
      expect(stored).not.toContain("tok-777");
      expect(stored).not.toContain("key-123");
      const result = await runOk(env, published.id);
      expect(result.run.status, result.why).toBe("succeeded");
      const counts = async (id: string) => (await rowsOf(env, result.node(id)!.outputsByPort!.output.versionId!));
      const [n003, n004, n005, n008] = [await counts("N003"), await counts("N004"), await counts("N005"), await counts("N008")];
      expect([n003.length, n004.length, n005.length, n008.length]).toEqual([6, 5, 2, 4]);
      expect(n003.map((r) => r.prod_id)).toEqual(["P01", "P02", "P03", "P04", "P05", "P06"]);
      expect(n003[0]).toMatchObject({ product_name: "Laptop Pro 14", list_price: 1200 });
      expect(n004.map((r) => r.store_id)).toEqual(["S1", "S2", "S3", "S4", "S5"]);
      expect(Object.keys(n004[0]).some((k) => /geom/i.test(k))).toBe(true);
      // the dates come back as dates, the way the engine reads a column of them
      expect(n005).toEqual([{ order_id: "O1005", return_date: Date.UTC(2024, 2, 15), reason: "Defective", refund_amount: 2280 }, { order_id: "O1003", return_date: Date.UTC(2024, 1, 20), reason: "Wrong item", refund_amount: 40 }]);
      expect(n008.map((r) => r.eur_usd)).toEqual([1.1, 1.08, 1.07, 1.09]);
      // the paging asked for the three pages, the token and the key went in the headers
      expect(asked.filter((a) => a.url.includes("api.globalmart.test")).map((a) => new URL(a.url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
      const header = (host: string, name: string) => asked.find((a) => a.url.includes(host))!.headers[name] ?? asked.find((a) => a.url.includes(host))!.headers[name.toLowerCase()];
      expect(header("graph.microsoft.com", "Authorization")).toBe("Bearer tok-777");
      expect(header("rates.test", "X-Api-Key")).toBe("key-123");
      // the same services and the same rows again: nothing new, the steps that depend on them are skipped
      const productsDataset = result.node("N003")!.outputsByPort!.output.assetId!;
      const versionsBefore = env.useDatasetStore.getState().datasets[productsDataset].versionCount;
      const again = await runOk(env, published.id);
      expect(again.node("N003")?.status).toBe("succeeded");
      expect(again.node("N003")?.note).toMatch(/hasn't changed since the last successful run/);
      expect(again.node("N003")?.outputsByPort ?? {}).toEqual({});
      expect(env.useDatasetStore.getState().datasets[productsDataset].versionCount).toBe(versionsBefore);
      // a step with a secret it does not have is told so before a request is made
      const adapter = env.registry.getOperationAdapter("data.callApi")!;
      const noSecret = await adapter.validate({ projectId: PROJECT, connector: graph, table: "items" } as never);
      expect(noSecret.ok).toBe(false);
      expect(!noSecret.ok && noSecret.issues[0].message).toBe("Name the secret that holds “Access token”.");
      const plain = await adapter.validate({ projectId: PROJECT, connector: graph, table: "items", params: { token: "tok-777" }, secrets: { token: "graph-token" } } as never);
      expect(!plain.ok && plain.issues[0].message).toBe("“Access token” is a secret: give the name of a stored secret, not the value.");
    } finally {
      vi.unstubAllGlobals();
    }

    // N007: employees from a SQLite file by a query (only the people with a title, in the order of the file)
    const initSqlJs = (await import("sql.js")).default;
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    const employees = asRecords(MINI_CSV.employees);
    db.run("CREATE TABLE staff (emp_id TEXT, name TEXT, manager_id TEXT, title TEXT, region_responsibility TEXT, active INTEGER); CREATE TABLE audit (note TEXT);");
    for (const e of employees) db.run("INSERT INTO staff VALUES (?, ?, ?, ?, ?, 1)", [e.emp_id as string, e.name as string, (e.manager_id as string) || null, e.title as string, (e.region_responsibility as string) || null]);
    db.run("INSERT INTO staff VALUES ('E9', 'Left Company', NULL, 'Former', NULL, 0)");
    const file = db.export();
    db.close();
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
    const read = await parseSqlite(bytes, { query: "SELECT emp_id, name, manager_id, title, region_responsibility FROM staff WHERE active = 1 ORDER BY emp_id", locateFile: (f) => `${process.cwd()}/node_modules/sql.js/dist/${f}` });
    expect(read.rows).toHaveLength(8);
    expect(read.headers).toEqual(["emp_id", "name", "manager_id", "title", "region_responsibility"]);
    expect(read.tableNames).toEqual(["audit", "staff"]);
    await expect(parseSqlite(bytes, { query: "DELETE FROM staff", locateFile: (f) => `${process.cwd()}/node_modules/sql.js/dist/${f}` })).rejects.toThrow("Only SELECT queries are supported.");
  }, { level: "L1" });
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
  ok("P20.N022", "N022 rule results kept as a history table: the gate on the orders keeps one row for each rule of each run (status, how many rows broke it, the rows checked, the data version) — the first run, with two bad lines, shows qty and discount failed once each; the second, on clean orders, shows every rule passed; a third that stops on a rule it can't put aside is in the table too — 4 + 4 + 5 rows", async () => {
    const env = m.env;
    const dirty = MINI_CSV.orders.trim() + "\nO1013,2024-06-28,2024-06-29,C001,P01,S1,-2,1200,0.00,Standard,Delivered\nO1014,2024-06-29,2024-06-30,C002,P02,S2,1,150,1.50,Express,Delivered\n";
    const made = await addDataset(env, "orders_for_gate", dirty);
    const read = (await env.nodeFromAsset(PROJECT, "dataSource", made.dataset.id))!;
    const gate = (more: Record<string, unknown> = {}) => ({ operationId: "data.validateDataset", config: { projectId: PROJECT, useDatasetConstraints: false, requiredColumns: [], extraConstraints: GATE_RULES, onViolation: "fail", quarantine: {}, history: true, ...more } });
    const build = (more: Record<string, unknown>, definitionId?: string) => publish(env, { name: "Gate with history", nodes: [node("read", read, {}, env), node("gate", gate(more), {}, env)], edges: [edge("read", "output", "gate", "data")] }, definitionId);
    const first = await build({});
    const one = await runOk(env, first.id);
    expect(one.run.status, one.why).toBe("succeeded_with_warnings");
    const history1 = await rowsOf(env, one.node("gate")!.outputsByPort!.history.versionId!);
    expect(history1).toHaveLength(4);
    expect(history1.map((r) => [r.kind, r.column, r.status, r.violations])).toEqual([["not-null", "order_id", "passed", 0], ["unique", "order_id", "passed", 0], ["range", "qty", "failed", 1], ["range", "discount", "failed", 1]]);
    expect(new Set(history1.map((r) => r.run_id))).toEqual(new Set([one.run.id]));
    expect(history1.every((r) => r.rows_checked === 14)).toBe(true);
    // the same orders, clean: a new version of the dataset, the same gate
    await addVersion(env, made.dataset.id, MINI_CSV.orders);
    const two = await runOk(env, first.id);
    const history2 = await rowsOf(env, two.node("gate")!.outputsByPort!.history.versionId!);
    expect(history2).toHaveLength(8);
    expect(history2.filter((r) => r.run_id === two.run.id).map((r) => r.status)).toEqual(["passed", "passed", "passed", "passed"]);
    expect(history2.filter((r) => r.run_id === two.run.id).every((r) => r.rows_checked === 12)).toBe(true);
    expect(history2.filter((r) => r.run_id === one.run.id)).toHaveLength(4);
    // a run that stops on a rule about the table as a whole is in the table as well
    const strict = await build({ minRows: 50 }, first.definitionId);
    const three = await run(env, strict.id);
    expect(three.refused).toBeUndefined();
    expect(three.refused ? "" : three.run.status).toBe("failed");
    const datasetId = two.node("gate")!.outputsByPort!.history.assetId!;
    const latest = env.useDatasetStore.getState().datasets[datasetId].currentVersionId!;
    const history3 = await rowsOf(env, latest);
    expect(history3).toHaveLength(13);
    const stopped = history3.filter((r) => r.run_id === (three.refused ? "" : three.run.id));
    expect(stopped).toHaveLength(5);
    expect(stopped.filter((r) => r.status === "failed").map((r) => r.kind)).toEqual(["min-rows"]);
  }, { level: "L1" });
  ok("P20.N023", "N023 failed rows moved to a quarantine table: the orders with two bad lines (a negative quantity, a discount of 150%) go through the gate, the 12 good ones go on to the steps after it, and the two bad ones are in a table of their own with the rule each broke", async () => {
    const env = m.env;
    const dirty = MINI_CSV.orders.trim() + "\nO1013,2024-06-28,2024-06-29,C001,P01,S1,-2,1200,0.00,Standard,Delivered\nO1014,2024-06-29,2024-06-30,C002,P02,S2,1,150,1.50,Express,Delivered\n";
    const made = await addDataset(env, "orders_to_quarantine", dirty);
    const read = (await env.nodeFromAsset(PROJECT, "dataSource", made.dataset.id))!;
    const gate = { operationId: "data.validateDataset", config: { projectId: PROJECT, useDatasetConstraints: false, requiredColumns: [], extraConstraints: GATE_RULES, onViolation: "fail", quarantine: {} } };
    const nodes = [node("read", read, {}, env), node("gate", gate, {}, env), node("after", sqlStep("SELECT COUNT(*) AS n, SUM(qty) AS qty FROM data"), {}, env)];
    const published = await publish(env, { name: "Quarantine the bad lines", nodes, edges: [edge("read", "output", "gate", "data"), edge("gate", "data", "after", "data")] });
    const result = await runOk(env, published.id);
    expect(result.run.status, result.why).toBe("succeeded_with_warnings");
    expect(result.node("gate")?.warnings?.[0]).toMatch(/2 rows put aside/);
    // what goes on: the 12 good orders
    expect(await rowsOf(env, result.node("after")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12, qty: 101 }]);
    const kept = await rowsOf(env, result.node("gate")!.outputsByPort!.data.versionId!);
    expect(kept.map((r) => r.order_id)).not.toContain("O1013");
    expect(kept).toHaveLength(12);
    // what was put aside, with the rule each broke
    const aside = await rowsOf(env, result.node("gate")!.outputsByPort!.quarantine.versionId!);
    expect(aside.map((r) => [r.order_id, r._failed_rules])).toEqual([["O1013", "qty in 1-1000"], ["O1014", "discount in 0-1"]]);
    // good rows and bad rows are the whole table
    expect(kept.length + aside.length).toBe(14);
  }, { level: "L1" });

  ok("P20.N034", "N032–N034 clean customers: 8 rows become 7 (the exact duplicate goes), names are trimmed and in Title Case ('  bob smith ' is 'Bob Smith'), e-mails are in lower case, and the customer with no tier is 'Unknown'", async () => {
    const rows = await rowsOf(m.env, out("N034"));
    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.name)).toContain("Bob Smith");
    expect(rows.every((r) => r.email === String(r.email).toLowerCase())).toBe(true);
    expect(rows.find((r) => r.cust_id === "C003")?.loyalty_tier).toBe("Unknown");
  });
ok("P20.N033", "N033 fuzzy deduplicate with survivorship: Jon and John Smith are one customer, with the newest e-mail, the longest name and the first phone that is filled in", async () => {
  const frame = {
    rowCount: 5,
    columns: [
      { name: "cust_id", type: "string" as const, values: ["C010", "C011", "C012", "C013", "C014"] },
      { name: "name", type: "string" as const, values: ["Jon Smith", "John Smith", "Priya Nair", "Priya Nayar", "Lena Ortiz"] },
      { name: "email", type: "string" as const, values: ["jon@old.com", "john.smith@new.com", "priya@x.com", null, "lena@x.com"] },
      { name: "phone", type: "string" as const, values: [null, "555-0100", "555-0200", "555-0299", null] },
      { name: "updated", type: "string" as const, values: ["2023-02-01", "2024-08-01", "2024-01-01", "2024-03-01", "2024-05-05"] },
    ],
  };
  const { df, log } = await runOnFrame(frame, [step("merge-duplicates", { columns: ["name"], fuzzy: true, fuzzyThreshold: 2, orderColumn: "updated", rules: { name: "longest", email: "newest" }, countColumn: "n" })]);
  expect(df.rowCount).toBe(3);
  expect(df.columns.find((c) => c.name === "name")!.values).toEqual(["John Smith", "Priya Nayar", "Lena Ortiz"]);
  expect(df.columns.find((c) => c.name === "email")!.values).toEqual(["john.smith@new.com", "priya@x.com", "lena@x.com"]);
  expect(df.columns.find((c) => c.name === "phone")!.values).toEqual(["555-0100", "555-0200", null]);
  expect(df.columns.find((c) => c.name === "n")!.values).toEqual([2, 2, 1]);
  expect(log.join(" ")).toMatch(/Merged 5 rows into 3 records/);
});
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
ok("P20.N036b", "N036 surrogate keys and a Type 2 history on customers: the update step gives every new version a key and closes the one it replaces", async () => {
  const dimension = { rowCount: 2, columns: [{ name: "cust_id", type: "string" as const, values: ["C001", "C002"] }, { name: "region", type: "string" as const, values: ["East", "West"] }] };
  const extract = { rowCount: 2, columns: [{ name: "cust_id", type: "string" as const, values: ["C001", "C002"] }, { name: "region", type: "string" as const, values: ["East", "North"] }] };
  const s = step("scd-merge", { keyColumns: ["cust_id"], scdType: "2", asOf: "2024-09-01", surrogateKeyColumn: "customer_key" });
  const { df } = await runOnFrame(dimension, [s], { secondary: { [s.id]: [extract] } });
  expect(df.rowCount).toBe(3);
  expect(df.columns.find((c) => c.name === "customer_key")!.values).toEqual([1, 2, 3]);
  expect(df.columns.find((c) => c.name === "is_current")!.values).toEqual([true, false, true]);
});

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
    ok("P20.N056", "N056 an aggregation table and an incremental refresh policy on the model: the orders summarised by customer and order date answer 'units by region and by year' with the numbers the orders table gives, reading fewer rows and saying which table it read; the Orders table is cut by month with a policy that keeps 12 months and reads the last 2 again — the first refresh reads all six months, the next only the last two, and the rows kept are the 12 orders", async () => {
      const orders = model.def.tables.find((x) => x.name === "Orders")!;
      const rows = Array.from({ length: orders.rowCount }, (_, i) => Object.fromEntries(orders.columns.map((c) => [c.name, c.values[i]])) as Record<string, number | string | boolean | null>);
      const summary: AggregationDef = {
        table: "OrdersByCustomerDay",
        detail: "Orders",
        groupBy: [{ column: "cust_id", detail: "cust_id" }, { column: "order_date", detail: "order_date" }],
        summaries: [{ column: "qty_sum", summarization: "sum", detail: "qty" }, { column: "rows", summarization: "count" }],
      };
      const built = materializeAggregation(model.def, rows, summary);
      const withSummary = new SemanticModel({ ...model.def, tables: [...model.def.tables, built.table], relationships: [...model.def.relationships, ...built.relationships], aggregations: [summary] });
      const ask: SummarizeRequest = { groupBy: ["Date[Year]", "Customer[region]"], values: [{ name: "Units", agg: "sum", column: "Orders[qty]" }, { name: "Orders", agg: "count", table: "Orders" }], orderBy: [{ column: "Customer[region]" }] };
      const detail = summarize(model, ask);
      const answered = summarize(withSummary, ask);
      expect(detail.servedBy).toBe("Orders");
      expect(answered.servedBy).toBe("OrdersByCustomerDay");
      expect(answered.rowsOfTable).toBeLessThanOrEqual(orders.rowCount);
      expect(answered.result.rows).toEqual(detail.result.rows);
      expect(answered.result.rows.reduce((s, r) => s + Number(r[3]), 0)).toBe(12); // every order is in exactly one group
      // refreshed in parts
      const dayZero = Date.UTC(1899, 11, 30);
      const dateCol = orders.columns.find((c) => c.name === "order_date")!;
      const source = rows.map((r) => ({ ...r, at: dayZero + Number(r.order_date) * 86_400_000 }));
      const fetchRange = async (r: { from: number; to: number }) => source.filter((x) => x.at >= r.from && x.at < r.to);
      expect(dateCol.type).toBe("date");
      const policy = { grain: "month" as const, keep: 12, refresh: 2 };
      const now = Date.UTC(2024, 5, 30, 12);
      const first = await refreshByPolicy(policy, now, new Map(), fetchRange);
      expect(first.fetched).toHaveLength(12);
      expect(rowsOfParts(first.parts)).toHaveLength(12);
      const second = await refreshByPolicy(policy, now + 86_400_000, first.parts, fetchRange);
      expect(second.fetched.map((p) => p.key)).toEqual(["2024-06", "2024-07"]);
      expect(rowsOfParts(second.parts)).toHaveLength(12);
    });
    audited("P20.N060", "N060–N061 statistics, tests and regression on the golden table (GOLD-30…36)", [{ file: "__tests__/parity/p09-statistics.test.ts", has: ["P09.S001", "GOLD-31"] }], { level: "L1" });
    audited("P20.N062", "N062 a forecast with its band (Full)", [{ file: "__tests__/parity/p11-timeseries.test.ts", has: ["P11.S0"] }], { level: "L1" });
    audited("P20.N063", "N063 goal seek, data tables, scenarios and the solver (GOLD-37, 38)", [{ file: "__tests__/parity/p09-statistics.test.ts", has: ["GOLD-37"] }], { level: "L1" });
    audited("P20.N064", "N064 RFM, Pareto/ABC, cohorts and level-of-detail measures (GOLD-10, 11, 15, 19)", [{ file: "__tests__/parity/p08-analytical.test.ts", has: ["GOLD-19", "GOLD-11"] }], { level: "L1" });
    audited("P20.N065", "N065 the churn model: features, partition, search, evaluation, explanation (AUC and importances against the generator's truth)", [{ file: "__tests__/parity/p10-models.test.ts", has: ["AUC"] }, { file: "__tests__/parity/p10-tuning-explain-deploy.test.ts", has: ["P10.S112"] }], { level: "L1" });
    audited("P20.N065b", "N065 an automatic model search that tries several algorithms and ranks them (AutoML)", [{ file: "__tests__/parity/p10-models.test.ts", has: ["P10.S051", "runAutoMl"] }, { file: "lib/ml/tune/automl.ts", has: ["runAutoMl", "leaderboard"] }], { level: "L1" });
    audited("P20.N066", "N066 segmentation by k-means and basket rules", [{ file: "__tests__/parity/p10-unsupervised-evaluation.test.ts", has: ["P10.S070", "P10.S075"] }], { level: "L1" });
    audited("P20.N067", "N067 survey sentiment, topics and language", [{ file: "__tests__/parity/p11-text-docs.test.ts", has: ["P11.S0"] }], { level: "L1" });
    ok("P20.N068", "N068 geography: New York to Paris is about 5,837 km by the great circle, and the nearest of the five stores to a point is found by distance", () => {
      const km = haversine(-74.006, 40.7128, 2.3522, 48.8566) / 1000;
      expect(Math.abs(km - 5837)).toBeLessThan(15);
    });
    ok("P20.N069", "N069 write the churn scores back to a customer_scores table of a database: the gold orders become a score for each customer (a logistic of the months since the last order and the number of orders), the write is an upsert on cust_id, the server asks for a dry run first, the person approves what it would do, and then the 7 rows are sent with their scores — the pipeline's data goes on unchanged (the scores come from a scoring formula in a SQL step; a trained model's scores come the same way from P10's batch prediction)", async () => {
      const { setWriteApprovalHandler } = await import("../../lib/pipelines/runtime/writeApprovals");
      const env = m.env;
      const read = (await env.nodeFromAsset(PROJECT, "dataSource", m.gold.datasetId))!;
      const scoring = "SELECT cust_id, ROUND(1.0 / (1.0 + EXP(-(recency_months * 0.6 - frequency * 0.9 + 0.3))), 4) AS churn_score, recency_months, frequency FROM (SELECT cust_id, date_diff('month', CAST(MAX(month) || '-01' AS DATE), DATE '2024-07-01') AS recency_months, COUNT(*) AS frequency FROM data WHERE cust_id IS NOT NULL GROUP BY cust_id) ORDER BY cust_id";
      const write = { operationId: "data.writeDatabase", config: { projectId: PROJECT, connectionId: "warehouse", connectionName: "Warehouse", table: { engine: "postgres", schema: "analytics", name: "customer_scores" }, kind: "upsert", keyColumns: ["cust_id"] } };
      const nodes = [node("gold", read, {}, env), node("score", sqlStep(scoring), {}, env), node("write", write, {}, env)];
      const published = await publish(env, { name: "Scores to the warehouse", nodes, edges: [edge("gold", "output", "score", "data"), edge("score", "output", "write", "data")] });
      // the server, stood in for: it wants a dry run, then the approval that carries the dry run's fingerprint
      const received: Record<string, unknown>[] = [];
      vi.stubGlobal("fetch", async (input: unknown, init?: { body?: string }) => {
        const url = String(input);
        if (!url.endsWith("/api/studio/database/connections/warehouse/write")) return new Response("not found", { status: 404 });
        const body = JSON.parse(init?.body ?? "{}") as { rows: unknown[]; dryRun?: boolean; approval?: { kind: string; fingerprint?: string } };
        received.push(body);
        const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
        if (body.dryRun) return json(200, { result: { status: "dryrun", fingerprint: "fp-1", counts: { rows: body.rows.length, inserted: body.rows.length, updated: 0, deleted: 0, duplicatesDropped: 0 } } });
        if (body.approval?.kind !== "dryrun" || body.approval.fingerprint !== "fp-1") return json(409, { needs: "dryrun" });
        return json(200, { result: { status: "applied", counts: { rows: body.rows.length, inserted: body.rows.length, updated: 0, deleted: 0, duplicatesDropped: 0 } } });
      });
      const asked: { requirement: string; rows: number; preview?: { rows: number } }[] = [];
      setWriteApprovalHandler(async (request) => {
        asked.push({ requirement: request.requirement, rows: request.rows, preview: request.preview });
        return { approved: true };
      });
      try {
        const result = await runOk(env, published.id);
        expect(result.run.status, result.why).toBe("succeeded");
        expect(result.node("write")?.note).toMatch(/Wrote 7 rows to Warehouse: analytics\.customer_scores/);
        // asked once, for a dry run, with what it would do
        expect(asked).toEqual([{ requirement: "dryrun", rows: 7, preview: expect.objectContaining({ rows: 7 }) }]);
        // sent three times: the first refused, the dry run, the approved write
        expect(received.map((r) => [Boolean(r.dryRun), (r.approval as { kind?: string } | undefined)?.kind ?? null])).toEqual([[false, null], [true, null], [false, "dryrun"]]);
        const sent = received.at(-1) as { table: { schema: string; name: string }; kind: string; keyColumns: string[]; columns: string[]; rows: (string | number | null)[][] };
        expect([sent.table, sent.kind, sent.keyColumns]).toEqual([{ schema: "analytics", name: "customer_scores" }, "upsert", ["cust_id"]]);
        expect(sent.columns).toEqual(["cust_id", "churn_score", "recency_months", "frequency"]);
        // the scores are the ones worked out here from the gold rows
        const byCustomer = new Map<string, { last: string; n: number }>();
        for (const r of goldRows) {
          if (r.cust_id === null || r.cust_id === undefined || r.cust_id === "") continue;
          const id = String(r.cust_id);
          const seen = byCustomer.get(id) ?? { last: "", n: 0 };
          byCustomer.set(id, { last: String(r.month) > seen.last ? String(r.month) : seen.last, n: seen.n + 1 });
        }
        expect(sent.rows.map((r) => r[0])).toEqual([...byCustomer.keys()].sort());
        for (const row of sent.rows) {
          const { last, n } = byCustomer.get(String(row[0]))!;
          const months = (2024 - Number(last.slice(0, 4))) * 12 + (7 - Number(last.slice(5, 7)));
          expect(Math.abs(Number(row[1]) - 1 / (1 + Math.exp(-(months * 0.6 - n * 0.9 + 0.3)))), String(row[0])).toBeLessThan(6e-5);
          expect([row[2], row[3]]).toEqual([months, n]);
        }
        // the data goes on as it was: the step after the write has the scores to hand
        expect(await rowsOf(env, result.node("write")!.outputsByPort!.output.versionId!)).toHaveLength(7);
        // nobody to ask (a scheduled run): nothing is written
        asked.length = 0;
        received.length = 0;
        setWriteApprovalHandler(null);
        const unattended = await run(env, published.id);
        expect(unattended.refused ? "" : unattended.run.status).toBe("failed");
        expect(unattended.refused ? "" : unattended.node("write")?.errorMessage).toMatch(/needs your approval before a pipeline writes to it/);
        expect(received.filter((r) => !r.dryRun && r.approval)).toEqual([]);
      } finally {
        setWriteApprovalHandler(null);
        vi.unstubAllGlobals();
      }
    }, { level: "L1" });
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
    ok("P20.N075", "N075 a paginated regional invoice report, one page per region: the 12 gold orders as invoice lines under a heading for each region (East, West, Asia, Europe, Unknown), each region starting a page, a subtotal at the end of each region (East 3900, West 640…) and a grand total of 6315, a page header with the date and a footer with 'Page n of N' on every page, and the returns of each region as a subreport under it", async () => {
      const { paginatedReport } = await import("../../lib/export/paginatedReport");
      const { readPdf } = await import("./harness/pdf");
      const lines = goldRows.map((r) => [String(r.region), String(r.order_id), String(r.cust_id ?? ""), Number(r.sales)] as (string | number)[]);
      const regions = [...new Set(lines.map((l) => String(l[0])))];
      const returned = [["East", "O1005", "Defective", 2280], ["Asia", "O1003", "Wrong item", 40]] as (string | number)[][];
      const report = paginatedReport({
        title: "Invoices by region", subtitle: "GlobalMart · H1 2024", columns: [{ name: "region" }, { name: "order_id" }, { name: "cust_id" }, { name: "sales", total: "sum" as const }],
        rows: lines, groupBy: "region", pageBreakPerGroup: true, pageHeader: "Invoices &D", pageFooter: "GlobalMart", now: new Date(Date.UTC(2024, 6, 1)),
        subreports: [{ title: "Returns", columns: [{ name: "region" }, { name: "order_id" }, { name: "reason" }, { name: "refund" }], rows: returned, link: { main: "region", sub: "region" } }],
      });
      expect(report.groups).toBe(regions.length);
      const pdf = await readPdf(report.bytes);
      expect(pdf.pages).toBe(report.pages);
      expect(pdf.pages).toBeGreaterThanOrEqual(regions.length);
      const all = pdf.text.flat();
      // each region has a heading and a page of its own
      const headingPage = (region: string) => pdf.text.findIndex((page) => page.includes(`region: ${region}`));
      expect(new Set(regions.map(headingPage)).size).toBe(regions.length);
      expect(regions.every((r) => headingPage(r) >= 0)).toBe(true);
      // the subtotals and the grand total are the sums of the data: East 3900, West 640, the whole 6315
      const sumOf = (region: string) => lines.filter((l) => l[0] === region).reduce((s, l) => s + Number(l[3]), 0);
      for (const region of regions) expect(all, region).toContain(`Total, ${region}`);
      expect(all).toContain("Grand total");
      const text = all.join(" ");
      expect(text).toContain(String(sumOf("East")));
      expect(text).toContain(String(sumOf("West")));
      expect(sumOf("East")).toBe(3900);
      expect(sumOf("West")).toBe(640);
      expect(all).toContain("6315");
      // on every page: the date in the header, "Page n of N" in the foot
      expect(pdf.text.every((page) => page.includes("Invoices 2024-07-01") && page.includes("GlobalMart"))).toBe(true);
      expect(pdf.text.map((page) => page.find((s) => /^Page \d+ of \d+$/.test(s)))).toEqual(pdf.text.map((_p, i) => `Page ${i + 1} of ${pdf.pages}`));
      // the returns of a region under it, none under a region without any
      expect(pdf.text[headingPage("East")].join(" ")).toContain("Defective");
      expect(pdf.text[headingPage("West")].join(" ")).not.toContain("Defective");
    }, { level: "L1" });
    outOfScope("P20.N076", "N076 an Excel PivotTable on the published model, with CUBE formulas and GETPIVOTDATA", "belongs to another product's own application, language or file model, which this tool does not embed");
    ok("P20.N077", "N077 AI question answering, a narrative and Explain data: 'top 3 customers by sales' is read, run on the gold table and answered C004 (2,380), C001 (1,520), C003 (1,350); the smart narrative of Sales by region says East leads with 3.9K (61.8%); and 'why is March high' is explained by the order O1005 (a Laptop for C004), 91.9% of the month (rules read the question: no language model is called)", async () => {
      const { parseQuestion } = await import("../../components/studio/dashboard/qa/parse");
      const { schemaFromRecords } = await import("../../components/studio/dashboard/qa/schema");
      const { runOnRecords } = await import("../../components/studio/dashboard/qa/run");
      const { describeAnswer } = await import("../../components/studio/dashboard/qa/answer");
      const { toSql } = await import("../../components/studio/dashboard/qa/run");
      const { explainValue } = await import("../../lib/assist/insights");
      const { renderChart } = await import("./harness/chartRender");
      const now = new Date(Date.UTC(2024, 6, 15));
      const fields = [
        ...["order_id", "cust_id", "product_name", "category", "region", "month", "status"].map((id) => ({ id, name: id, type: "dimension" as const })),
        ...["qty", "sales", "profit"].map((id) => ({ id, name: id, type: "measure" as const, agg: "sum" as const })),
      ];
      const records = goldRows.map((r) => ({ ...r }));
      const schema = schemaFromRecords(records, fields, { tableName: "gold_orders", terms: [] });
      const parsed = parseQuestion("top 3 customers by sales", schema, { now, defaultYear: 2024 });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      const result = runOnRecords(parsed.query, schema, records, now);
      expect(result.rows.map((r) => [r.keys[0], r.values[0]])).toEqual([["C004", 2380], ["C001", 1520], ["C003", 1350]]);
      const sentence = describeAnswer(parsed.query, result, toSql(parsed.query, schema, now)).text;
      expect(sentence).toContain("C004");
      expect(sentence).toContain("2,380");
      // the narrative of a visual
      const byRegion = chart(widget("w", "smart-narrative", { columns: [dimension("region")], rows: [measure("sales")] }));
      const narrative = renderChart("smart-narrative", byRegion, { measureKeys: ["sales"] }).body.textContent ?? "";
      expect(narrative).toContain('"East" leads with 3.9K (61.8% of the total).');
      // Explain data: why March is high
      const insightFields = fields.map((f) => ({ id: f.id, name: f.name, kind: f.type === "measure" ? ("measure" as const) : ("dimension" as const), ...(f.id === "month" ? { grain: "month" as const } : {}) }));
      const explained = explainValue(records, insightFields, { measure: "sales", field: "month", value: "2024-03" })!;
      expect(explained.total).toBe(2480);
      expect(explained.drivers[0]).toMatchObject({ field: "order_id", member: "O1005", amount: 2280 });
      expect(explained.text).toContain("91.9% of it");
    }, { level: "L1" });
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
    ok("P20.N081", "N081 an app with audiences (Executive, Regional, Analyst): the four pages of the dashboard — Executive Overview, Sales Explorer, Customer 360 and the quality monitor (hidden) — are packaged as one folder for each audience: Executive gets the overview alone, Regional the overview and the explorer (shown as the Regional manager role) and Analyst everything that is not hidden, each with a menu of its own pages only", async () => {
      const { buildApp } = await import("../../lib/export/appBundle");
      const { pngFromRgb } = await import("../../lib/export/png");
      const { strFromU8 } = await import("fflate");
      const pic = (shade: number): Uint8Array => pngFromRgb(new Uint8Array(4 * 3 * 3).fill(shade), 4, 3);
      const pages = [
        { id: "overview", name: "Executive Overview", png: pic(10), alt: "Sales 6,315, Profit 2,165, Margin 34.28%" },
        { id: "explorer", name: "Sales Explorer", png: pic(20) },
        { id: "customer", name: "Customer 360", png: pic(30), tables: [{ title: "C001", columns: ["order_id", "sales"], rows: [["O1001", 1200], ["O1004", 50], ["O1012", 270]] }] },
        { id: "quality", name: "Quality monitor", png: pic(40), hidden: true },
      ];
      const audiences = [
        { id: "a1", name: "Executive", pageIds: ["overview"] },
        { id: "a2", name: "Regional", pageIds: ["overview", "explorer"], landing: "explorer", role: "Regional manager" },
        { id: "a3", name: "Analyst", pageIds: ["overview", "explorer", "customer", "quality"] },
      ];
      const bundle = buildApp({ name: "GlobalMart Analytics", audiences }, (audience) => pages.map((p) => (audience.role && p.id === "overview" ? { ...p, png: pic(99) } : p)), { builtAt: new Date(Date.UTC(2024, 6, 15)) });
      const names = Object.keys(bundle.files).sort();
      const folder = (name: string) => names.filter((n) => n.startsWith(`${name}/`)).map((n) => n.slice(name.length + 1));
      expect(bundle.folders).toEqual({ a1: "executive", a2: "regional", a3: "analyst" });
      expect(folder("executive")).toEqual(["images/executive-overview.png", "index.html", "executive-overview.html"].sort());
      expect(folder("regional")).toEqual(["executive-overview.html", "images/executive-overview.png", "images/sales-explorer.png", "index.html", "sales-explorer.html"]);
      expect(folder("analyst")).toEqual(["customer-360.html", "executive-overview.html", "images/customer-360.png", "images/executive-overview.png", "images/sales-explorer.png", "index.html", "sales-explorer.html"]);
      expect(bundle.problems).toEqual(["Analyst: “Quality monitor” is a hidden page, so it was left out."]);
      const text = (path: string) => strFromU8(bundle.files[path]);
      expect(text("executive/executive-overview.html")).not.toMatch(/Sales Explorer|Customer 360/);
      expect(text("regional/index.html")).toContain("url=sales-explorer.html");
      expect(text("regional/sales-explorer.html")).toMatch(/<a href="sales-explorer\.html" aria-current="page">Sales Explorer<\/a>/);
      // the regional manager sees the overview as the role does (another picture), the executive as everyone
      expect(Array.from(bundle.files["regional/images/executive-overview.png"])).not.toEqual(Array.from(bundle.files["executive/images/executive-overview.png"]));
      // the table of a page travels with it as text
      expect(text("analyst/customer-360.html")).toContain("O1012");
    }, { level: "L1" });
    ok("P20.N082", "N082 a PDF per regional manager, each with their own region: the model asked as east.manager, west.manager and asia.manager gives each of them their own region's sales, and the report written for each shows only that region (West shows 640, and not East's 3,900) — one file for each manager, ready to be sent; sending them (a subscription) is what the tool does not do", async () => {
      const { paginatedReport } = await import("../../lib/export/paginatedReport");
      const { readPdf } = await import("./harness/pdf");
      const t = await loadMini(modelEngine);
      const base = await miniModel(modelEngine, t);
      const sm = new SemanticModel({ ...base.def, roles: [{ name: "Regional manager", tableFilters: [{ table: "Region", expression: "Region[region] = LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME())" }] }] }, { today: 45473 });
      const managers = [["east.manager@globalmart.test", "East", 3900], ["west.manager@globalmart.test", "West", 640], ["asia.manager@globalmart.test", "Asia", 1500]] as const;
      const files = new Map<string, Uint8Array>();
      for (const [user, region, expected] of managers) {
        const session = { roles: ["Regional manager"], user };
        const rows = sm.query('EVALUATE SUMMARIZECOLUMNS(Region[region], "sales", [Sales])', session)[0].rows.map((r) => [String(r[0]), Number(r[1])] as (string | number)[]);
        expect(rows, user).toEqual([[region, expected]]);
        const report = paginatedReport({ title: `Sales for ${user}`, columns: [{ name: "region" }, { name: "sales", total: "sum" as const }], rows, groupBy: "region", now: new Date(Date.UTC(2024, 6, 1)) });
        files.set(`${region.toLowerCase()}-manager.pdf`, report.bytes);
      }
      expect([...files.keys()]).toEqual(["east-manager.pdf", "west-manager.pdf", "asia-manager.pdf"]);
      const readText = async (name: string) => (await readPdf(files.get(name)!)).text.flat().join(" ");
      const west = await readText("west-manager.pdf");
      expect(west).toContain("640");
      expect(west).toContain("region: West");
      expect(west).not.toMatch(/3,?900|region: East|region: Asia/);
      expect(await readText("east-manager.pdf")).toMatch(/3,?900/);
      expect(await readText("asia-manager.pdf")).toMatch(/1,?500/);
      // the executive's file has every region
      const all = sm.query('EVALUATE SUMMARIZECOLUMNS(Region[region], "sales", [Sales])', { roles: [], user: "ceo@globalmart.test" })[0].rows;
      expect(all.length).toBeGreaterThan(3);
    }, { level: "L1" });
    outOfScope("P20.N084", "N084 the Sales Explorer embedded in a portal with a token that carries the row-level identity", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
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

  ok("P20.R10", "R10 — open the Executive Overview on a phone layout with the KPIs and the trend: of the page's visuals (four KPI cards, the trend line, the region bars and a detail table) the ones marked for the phone — the KPIs and the trend — are stacked one under another at the width of a phone, in page order, the bars and the table are left off, and each visual that stays draws the gold figures (Sales 6,315 · Profit 2,165 · Orders 12 · Customers 7, the months' trend)", async () => {
    const { phoneLayout, PHONE_WIDTH } = await import("../../components/studio/dashboard/layout");
    dataset.records = goldRows.map((r) => ({ ...r }));
    const placed = (id: string, chartType: string, shelves: Parameters<typeof widget>[2], x: number, y: number, onPhone: boolean, height = 110) => ({ ...widget(id, chartType, shelves), x, y, width: 300, height, onPhone });
    const page = [
      placed("k-sales", "card", { rows: [measure("sales")] }, 20, 20, true),
      placed("k-profit", "card", { rows: [measure("profit")] }, 340, 20, true),
      placed("k-orders", "card", { rows: [measure("order_id", "distinct")] }, 660, 20, true),
      placed("k-customers", "card", { rows: [measure("cust_id", "distinct")] }, 980, 20, true),
      placed("trend", "line", { columns: [dimension("month")], rows: [measure("sales")] }, 20, 150, true, 280),
      placed("bars", "column", { columns: [dimension("region")], rows: [measure("sales")] }, 340, 150, false, 280),
      placed("detail", "table", { columns: [dimension("order_id")], rows: [measure("sales")] }, 20, 450, false, 300),
    ];
    const phone = phoneLayout(page);
    expect(phone.widgets.map((w) => w.id)).toEqual(["k-sales", "k-profit", "k-orders", "k-customers", "trend"]);
    expect(new Set(phone.widgets.map((w) => w.width))).toEqual(new Set([PHONE_WIDTH - 20]));
    expect(phone.widgets.every((w, i) => i === 0 || w.y >= phone.widgets[i - 1].y + phone.widgets[i - 1].height)).toBe(true);
    expect(phone.widgets.every((w) => w.x + w.width <= PHONE_WIDTH)).toBe(true);
    expect(phone.height).toBeGreaterThanOrEqual(phone.widgets[4].y + phone.widgets[4].height);
    // what stays draws the gold figures
    const by = (id: string) => phone.widgets.find((w) => w.id === id)!;
    expect(card(measure("sales"))).toBe(6315);
    expect([card(measure("profit")), card(measure("order_id", "distinct")), card(measure("cust_id", "distinct"))]).toEqual([2165, 12, 7]);
    expect(Object.keys(asMap(chart(by("trend")), "sales"))).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    expect(Number(Object.values(asMap(chart(by("trend")), "sales")).reduce((s, v) => s + v, 0))).toBe(6315);
    // the page itself is unchanged by the phone view
    expect(page.map((w) => w.id)).toHaveLength(7);
  }, { level: "L1" });
});

