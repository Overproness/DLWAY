// The table behind each dashboard chart that reads a table kept in a database (lib/pipelines/report/databaseResults.ts), kept by a pipeline's dashboard refresh and read again
// without the page: which questions are asked of the database, how its answers become the charts' tables, what is skipped and why, and that a database that does not answer
// never undoes a refresh.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { DataSource } from "../../../lib/dataHub/types";
import type { DashboardDocument } from "../../../lib/dashboard-store";
import type { AggregateResult } from "../../../components/studio/dashboard/aggregateCursor";
import type { DashboardWidget, Field, ShelfState } from "../../../components/studio/dashboard/types";
import { streamedRequestFor } from "../../../components/studio/dashboard/streamedRequests";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { RefreshDashboardAdapterConfig } from "../../../lib/pipelines/adapters/refreshDashboardAdapter";
import { compareResults } from "../../../lib/pipelines/report/chartResults";
import { computeDatabaseResults, mergeResults, type DatabaseAggregate } from "../../../lib/pipelines/report/databaseResults";

const field = (name: string, type: "dimension" | "measure", extra: Partial<Field> = {}): Field => ({ name, id: name, type, ...extra });
const shelves = (parts: Partial<ShelfState>): ShelfState => ({ columns: [], rows: [], color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [], ...parts });
const widget = (id: string, datasetId: string | null, parts: Partial<ShelfState>, extra: Partial<DashboardWidget> = {}): DashboardWidget => ({
  id, datasetId, chartType: "bar" as DashboardWidget["chartType"], shelves: shelves(parts), marks: {} as DashboardWidget["marks"], x: 0, y: 0, width: 4, height: 4, ...extra,
});
function doc(widgets: DashboardWidget[], overrides: Partial<DashboardDocument> = {}): DashboardDocument {
  return {
    pages: [{ id: "p1", name: "Orders", widgets, filters: { segments: {}, regions: {}, dateRange: [0, 100] }, filterConditions: [], crossFilter: null }],
    activePageId: "p1", globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [], fieldTypeOverrides: {},
    ...overrides,
  };
}

const TABLE_REF = { engine: "postgres", kind: "table", schema: "public", name: "orders" } as const;
const dbSource = (id = "orders"): DataSource => ({ id, name: "orders", access: "inline", headers: [], rows: [], records: [], addedAt: 0, queryBacked: true, connectionId: "conn-1", tableRef: TABLE_REF as never, sourceKind: "databaseQuery" });

/** What the server answers for a question: a total per group, in the order it was asked. */
function server(calls: { groupBy: string; measures: string[] }[] = []): DatabaseAggregate {
  const totals: Record<string, Record<string, Record<string, number>>> = {
    region: { east: { sales: 40, qty: 4, profit: 8 }, west: { sales: 20, qty: 2, profit: 3 } },
    channel: { web: { sales: 50, qty: 5, profit: 9 }, shop: { sales: 10, qty: 1, profit: 2 } },
  };
  return async (_connection, _table, groupBy, measures): Promise<AggregateResult> => {
    calls.push({ groupBy, measures });
    const groups = totals[groupBy];
    if (!groups) throw new Error(`no such column ${groupBy}`);
    const chartData = Object.entries(groups).map(([name, values]) => ({ name, ...Object.fromEntries(measures.map((m) => [m, values[m]])) }));
    return { chartData, rowsProcessed: 100, totalRows: 100 } as AggregateResult;
  };
}

describe("streamedRequestFor", () => {
  const byRegion = (id: string, measures: Field[]) => widget(id, "orders", { columns: [field("region", "dimension")], rows: measures });

  it("asks for the first dimension and each column once, under the key the chart reads its answer by", () => {
    const w = byRegion("w1", [field("sales", "measure"), field("sales", "measure", { agg: "avg" }), field("qty", "measure")]);
    expect(streamedRequestFor(w, dbSource(), [])).toEqual({ key: "w1:region:sales,qty", sourceId: "orders", groupBy: "region", measures: ["sales", "qty"], isDb: true });
  });

  it("asks nothing for a source that is held in the browser, or a chart with no dimension or no value", () => {
    const inBrowser = { ...dbSource(), queryBacked: false } as DataSource;
    expect(streamedRequestFor(byRegion("w1", [field("sales", "measure")]), inBrowser, [])).toBeNull();
    expect(streamedRequestFor(widget("w2", "orders", { rows: [field("sales", "measure")] }), dbSource(), [])).toBeNull();
    expect(streamedRequestFor(widget("w3", "orders", { columns: [field("region", "dimension")] }), dbSource(), [])).toBeNull();
  });

  it("asks nothing for a formula measure, which needs every row of each bar, nor for the row count, which the server cannot sum", () => {
    const formula = { id: "c1", name: "Rate", expression: "SUM([sales]) / COUNTROWS()", resultType: "measure", datasetId: "orders" };
    const w = byRegion("w1", [field("Rate", "measure", { id: "__calc_c1", calc: true })]);
    expect(streamedRequestFor(w, dbSource(), [formula as never])).toBeNull();
    expect(streamedRequestFor(byRegion("w2", [field("Number of rows", "measure", { id: "__rows__" })]), dbSource(), [])).toBeNull();
  });
});

describe("computeDatabaseResults", () => {
  it("asks one question for charts that group the same table the same way, and gives each chart its own columns", async () => {
    const calls: { groupBy: string; measures: string[] }[] = [];
    const d = doc([
      widget("w1", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
      widget("w2", "orders", { columns: [field("region", "dimension")], rows: [field("qty", "measure")] }),
      widget("w3", "orders", { columns: [field("channel", "dimension")], rows: [field("sales", "measure")] }),
      widget("w4", "other", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
    ]);
    const results = await computeDatabaseResults(d, dbSource(), server(calls));
    expect(calls).toEqual([
      { groupBy: "region", measures: ["sales", "qty"] },
      { groupBy: "channel", measures: ["sales"] },
    ]);
    expect(results.widgets.map((w) => w.widgetId)).toEqual(["w1", "w2", "w3"]);
    expect(results.widgets[0].rows).toEqual([{ name: "east", sales: 40 }, { name: "west", sales: 20 }]);
    expect(results.widgets[1].rows).toEqual([{ name: "east", qty: 4 }, { name: "west", qty: 2 }]);
    expect(results.widgets[0]).toMatchObject({ origin: "database", pageName: "Orders", label: "sum of sales by region", rowCount: 2, truncated: false });
  });

  it("lists what has no table to keep, with the reason, and skips slicers and charts of other datasets", async () => {
    const formula = { id: "c1", name: "Rate", expression: "SUM([sales]) / COUNTROWS()", resultType: "measure", datasetId: "orders" };
    const d = doc(
      [
        widget("ok", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
        widget("box", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }, { chartType: "boxplot" as DashboardWidget["chartType"] }),
        widget("rate", "orders", { columns: [field("region", "dimension")], rows: [field("Rate", "measure", { id: "__calc_c1", calc: true })] }),
        widget("slice", "orders", { columns: [field("region", "dimension")] }, { chartType: "slicer" as DashboardWidget["chartType"] }),
        widget("card", "orders", { rows: [field("sales", "measure")] }, { chartType: "card" as DashboardWidget["chartType"] }),
      ],
      { calculatedFields: [formula as never] },
    );
    const results = await computeDatabaseResults(d, dbSource(), server());
    expect(results.widgets.map((w) => w.widgetId)).toEqual(["ok"]);
    const reasons = Object.fromEntries(results.skipped.map((s) => [s.widgetId, s.reason]));
    expect(Object.keys(reasons).sort()).toEqual(["box", "card", "rate"]);
    expect(reasons.box).toContain("works out its own statistics");
    expect(reasons.rate).toMatch(/measure/);
  });

  it("skips only the charts a failed question was for, and says what the database said", async () => {
    const d = doc([
      widget("w1", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
      widget("w2", "orders", { columns: [field("missing", "dimension")], rows: [field("sales", "measure")] }),
    ]);
    const results = await computeDatabaseResults(d, dbSource(), server());
    expect(results.widgets.map((w) => w.widgetId)).toEqual(["w1"]);
    expect(results.skipped).toEqual([expect.objectContaining({ widgetId: "w2", reason: "The database did not answer: no such column missing" })]);
  });

  it("stops when the run is cancelled instead of reporting every question as failed", async () => {
    const controller = new AbortController();
    const d = doc([widget("w1", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]);
    const aggregate: DatabaseAggregate = async () => {
      controller.abort();
      throw new Error("aborted");
    };
    await expect(computeDatabaseResults(d, dbSource(), aggregate, { signal: controller.signal })).rejects.toThrow();
  });

  it("merges with the results of another dataset", async () => {
    const d = doc([widget("w1", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]);
    const db = await computeDatabaseResults(d, dbSource(), server());
    const merged = mergeResults({ widgets: [], skipped: [{ widgetId: "x", pageName: "p", chartType: "bar", label: "x", reason: "r" }], widgetsOverLimit: 2 }, { ...db, widgetsOverLimit: 3 });
    expect(merged.widgets).toHaveLength(1);
    expect(merged.skipped).toHaveLength(1);
    expect(merged.widgetsOverLimit).toBe(5);
  });

  it("is comparable with itself and notices a total that moved", async () => {
    const d = doc([widget("w1", "orders", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]);
    const before = await computeDatabaseResults(d, dbSource(), server());
    expect(compareResults(before, await computeDatabaseResults(d, dbSource(), server()))[0].status).toBe("same");
    const moved: DatabaseAggregate = async (...args) => {
      const answer = await server()(...args);
      return { ...answer, chartData: answer.chartData.map((row) => ({ ...row, sales: Number(row.sales) + 1 })) } as AggregateResult;
    };
    expect(compareResults(before, await computeDatabaseResults(d, dbSource(), moved))[0]).toMatchObject({ status: "differs", detail: "2 of 2 rows differ" });
  });
});

// ── In a pipeline: the refresh step ──────────────────────────────────────────────

type Cell = string | number | null;
interface Table { headers: string[]; rows: Cell[][] }
function tableEngine(table: Table): EngineHandle {
  const typeOf = (i: number) => (table.rows.every((r) => typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: table.headers.map((n, i) => ({ name: n, type: typeOf(i) })), rowCount: table.rows.length, rows: table.rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { refreshDashboardAdapter } = await import("../../../lib/pipelines/adapters/refreshDashboardAdapter");
  const live = await import("../../../lib/pipelines/report/liveResults");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, refreshDashboardAdapter, live };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string, databaseRef?: NonNullable<import("../../../lib/dataHub/model/types").DatasetVersion["databaseRef"]>): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: databaseRef ? "database" : "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File(["a,b\n1,2"], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 },
  });
  if (databaseRef) env.useDatasetStore.setState((state) => ({ versions: { ...state.versions, [version.id]: { ...state.versions[version.id], databaseRef } } }));
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const goodTable: Table = { headers: ["region", "sales", "extra"], rows: [["east", 10, "x"], ["west", 20, "y"], ["north", 30, "z"]] };
const liveRef = { connectionId: "conn-1", engine: "postgres", table: "public.orders", tableRef: TABLE_REF as never, mode: "live" as const };

function ctxFor(config: RefreshDashboardAdapterConfig, inputs: Record<string, ArtifactReference>, services: Record<string, unknown>): ExecuteContext<RefreshDashboardAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: services };
}

describe("report.refreshDashboard with a chart on a database table", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).endsWith("/datasets/token")) return new Response(JSON.stringify({ token: "read-key", binding: { serverDatasetId: "srv" } }), { status: 200 });
      return new Response("{}", { status: 404 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(env: Env) {
    const slot = await addDataset(env, "Sales data");
    const feed = await addDataset(env, "Nightly load");
    const orders = await addDataset(env, "orders", liveRef);
    const document = doc([
      widget("w1", slot.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
      widget("w2", orders.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
      widget("w3", orders.assetId!, { columns: [field("channel", "dimension")], rows: [field("qty", "measure")] }),
    ]);
    env.projectStore.upsertAsset({ id: "visual-report-main", type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { document } }, "proj-1");
    return { slot, feed, orders, document, config: { projectId: "proj-1", datasetId: slot.assetId! } as RefreshDashboardAdapterConfig };
  }
  const services = (aggregate: DatabaseAggregate) => ({ engine: tableEngine(goodTable), databaseAggregate: aggregate, getAccountToken: async () => "account-token" });

  it("asks the database, as the person running it, and keeps the answers beside the refreshed dataset's charts", async () => {
    const env = await freshEnv();
    const { feed, config } = await setup(env);
    const calls: { groupBy: string; measures: string[] }[] = [];
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, services(server(calls))));
    expect(result.ok).toBe(true);
    expect(calls).toEqual([{ groupBy: "region", measures: ["sales"] }, { groupBy: "channel", measures: ["qty"] }]);

    const meta = env.projectStore.getAsset(result.outputs.snapshot.assetId!, "proj-1")!.metadata;
    const summary = meta.computedResults as { hash: string; widgets: number; fromDatabase?: number };
    expect(summary).toMatchObject({ widgets: 3, fromDatabase: 2 });
    const { loadChartResults } = await import("../../../lib/pipelines/report/chartResults");
    const stored = (await loadChartResults("proj-1", summary.hash))!;
    expect(stored.widgets.map((w) => [w.widgetId, w.origin ?? "browser"])).toEqual([["w1", "browser"], ["w2", "database"], ["w3", "database"]]);
    expect(stored.widgets[1].rows).toEqual([{ name: "east", sales: 40 }, { name: "west", sales: 20 }]);
    expect(result.diagnostics.join(" ")).toContain("2 of those charts were asked of the database");
  });

  it("leaves the database alone when the option is switched off", async () => {
    const env = await freshEnv();
    const { feed, config } = await setup(env);
    const calls: { groupBy: string; measures: string[] }[] = [];
    const result = await env.refreshDashboardAdapter.execute(ctxFor({ ...config, includeDatabaseCharts: false }, { data: feed }, services(server(calls))));
    expect(result.ok).toBe(true);
    expect(calls).toEqual([]);
    expect(env.projectStore.getAsset(result.outputs.snapshot.assetId!, "proj-1")!.metadata.computedResults).toMatchObject({ widgets: 1 });
  });

  it("still refreshes when the database does not answer, and lists the charts it could not keep", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    const before = env.useDatasetStore.getState().datasets[slot.assetId!].versionCount;
    const down: DatabaseAggregate = async () => {
      throw new Error("connection refused");
    };
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, services(down)));
    expect(result.ok).toBe(true);
    expect(env.useDatasetStore.getState().datasets[slot.assetId!].versionCount).toBe(before + 1);
    const summary = env.projectStore.getAsset(result.outputs.snapshot.assetId!, "proj-1")!.metadata.computedResults as { hash: string; widgets: number; skipped: number };
    expect(summary).toMatchObject({ widgets: 1, skipped: 2 });
    const { loadChartResults } = await import("../../../lib/pipelines/report/chartResults");
    const stored = (await loadChartResults("proj-1", summary.hash))!;
    expect(stored.skipped.map((s) => s.reason)).toEqual(["The database did not answer: connection refused", "The database did not answer: connection refused"]);
  });

  it("names a table imported before its exact table was saved, instead of guessing from its name", async () => {
    const env = await freshEnv();
    const slot = await addDataset(env, "Sales data");
    const feed = await addDataset(env, "Nightly load");
    const old = await addDataset(env, "orders", { connectionId: "conn-1", engine: "postgres", table: "public.orders", mode: "live" });
    env.projectStore.upsertAsset({ id: "visual-report-main", type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { document: doc([
      widget("w1", slot.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
      widget("w2", old.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
    ]) } }, "proj-1");
    const calls: { groupBy: string; measures: string[] }[] = [];
    const result = await env.refreshDashboardAdapter.execute(ctxFor({ projectId: "proj-1", datasetId: slot.assetId! }, { data: feed }, services(server(calls))));
    expect(result.ok).toBe(true);
    expect(calls).toEqual([]);
    expect(result.diagnostics.join(" ")).toContain('"orders": It was imported before its exact table was saved');
  });

  it("works out what the dashboard draws now without the page, and compares it with what was kept", async () => {
    const env = await freshEnv();
    const { slot, feed, document, config } = await setup(env);
    const run = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, services(server())));
    expect(run.ok).toBe(true);
    const summary = env.projectStore.getAsset(run.outputs.snapshot.assetId!, "proj-1")!.metadata.computedResults as { hash: string };
    const { loadChartResults } = await import("../../../lib/pipelines/report/chartResults");
    const stored = (await loadChartResults("proj-1", summary.hash))!;

    const readRows = async () => ({ ok: true as const, headers: goodTable.headers, records: goodTable.rows.map((r) => Object.fromEntries(goodTable.headers.map((h, i) => [h, r[i]]))) });
    const now = await env.live.computeLiveResultsWithoutPage("proj-1", document, slot.assetId, { readRows, aggregate: server(), getToken: async () => "t" });
    expect(now.notes).toEqual([]);
    expect(compareResults(stored, now.results!).map((c) => c.status)).toEqual(["same", "same", "same"]);

    const grown: DatabaseAggregate = async (...args) => {
      const answer = await server()(...args);
      return { ...answer, chartData: answer.chartData.map((row) => ({ ...row, sales: 999 })) } as AggregateResult;
    };
    const later = await env.live.computeLiveResultsWithoutPage("proj-1", document, slot.assetId, { readRows, aggregate: grown, getToken: async () => "t" });
    expect(compareResults(stored, later.results!).map((c) => c.status)).toEqual(["same", "differs", "same"]);
  });

  it("says why the refreshed dataset could not be read, and still answers for the database charts", async () => {
    const env = await freshEnv();
    const { slot, document } = await setup(env);
    const readRows = async () => ({ ok: false as const, message: "It has 900,000 rows; comparing here is limited to 200,000." });
    const now = await env.live.computeLiveResultsWithoutPage("proj-1", document, slot.assetId, { readRows, aggregate: server(), getToken: async () => "t" });
    expect(now.notes).toEqual(['"Sales data": It has 900,000 rows; comparing here is limited to 200,000.']);
    expect(now.results!.widgets.map((w) => w.widgetId)).toEqual(["w2", "w3"]);
  });
});
