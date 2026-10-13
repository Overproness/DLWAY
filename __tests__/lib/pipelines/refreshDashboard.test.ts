// report.refreshDashboard: which columns a saved dashboard reads, the check that runs before a refresh
// publishes anything, and the adapter that publishes the new version and records the snapshot.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { DashboardDocument } from "../../../lib/dashboard-store";
import type { DashboardWidget, Field, ShelfState } from "../../../components/studio/dashboard/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { RefreshDashboardAdapterConfig } from "../../../lib/pipelines/adapters/refreshDashboardAdapter";
import { checkDashboardFields, collectDashboardFieldRefs, dashboardLayoutHash, describeFieldProblems } from "../../../lib/pipelines/report/dashboardBindings";
import { expressionFieldNames } from "../../../components/studio/dashboard/calculatedFields";

const field = (name: string, type: "dimension" | "measure", extra: Partial<Field> = {}): Field => ({ name, id: name, type, ...extra });
const shelves = (parts: Partial<ShelfState>): ShelfState => ({ columns: [], rows: [], color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [], ...parts });
const widget = (id: string, datasetId: string | null, parts: Partial<ShelfState>): DashboardWidget => ({
  id, datasetId, chartType: "bar" as DashboardWidget["chartType"], shelves: shelves(parts),
  marks: {} as DashboardWidget["marks"], x: 0, y: 0, width: 4, height: 4,
});

function doc(overrides: Partial<DashboardDocument> = {}, widgets: DashboardWidget[] = []): DashboardDocument {
  return {
    pages: [{ id: "p1", name: "Sales", widgets, filters: { segments: {}, regions: {}, dateRange: [0, 100] }, filterConditions: [], crossFilter: null }],
    activePageId: "p1", globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [], fieldTypeOverrides: {},
    ...overrides,
  };
}

describe("expressionFieldNames", () => {
  it("lists bracketed and bare field references, not functions", () => {
    expect(expressionFieldNames("[Unit Price] * quantity + ROUND([tax], 2)").sort()).toEqual(["Unit Price", "quantity", "tax"]);
    expect(expressionFieldNames("IF [a] > 1 THEN [b] ELSE 0 END").sort()).toEqual(["a", "b"]);
    expect(expressionFieldNames("((")).toEqual([]);
  });
});

describe("collectDashboardFieldRefs", () => {
  it("collects the raw columns each widget reads, with whether a measure reads them", () => {
    const d = doc({}, [
      widget("w1", "ds-a", { columns: [field("region", "dimension")], rows: [field("sales", "measure")], color: [field("segment", "dimension")] }),
      widget("w2", "ds-a", { rows: [field("sales", "measure")] }),
      widget("w3", "ds-b", { rows: [field("profit", "measure")] }),
      widget("w4", null, { rows: [field("ignored", "measure")] }),
    ]);
    const refs = collectDashboardFieldRefs(d, "ds-a");
    expect(refs.widgetCount).toBe(2);
    expect(refs.columns.map((c) => c.column)).toEqual(["region", "sales", "segment"]);
    expect(refs.columns.find((c) => c.column === "sales")).toMatchObject({ measure: true });
    expect(refs.columns.find((c) => c.column === "region")).toMatchObject({ measure: false });
    expect(refs.columns.find((c) => c.column === "sales")!.usedBy).toEqual(['page "Sales" · widget 1 (rows)', 'page "Sales" · widget 2 (rows)']);
  });

  it("reads through calculated fields to the columns they use, and does not require the calculated field itself", () => {
    const d = doc(
      { calculatedFields: [{ id: "c1", name: "Revenue", expression: "[price] * [qty]", resultType: "measure", datasetId: "ds-a" }] },
      [widget("w1", "ds-a", { rows: [field("Revenue", "measure", { calc: true, id: "__calc_c1" })], columns: [field("region", "dimension")] })],
    );
    expect(collectDashboardFieldRefs(d, "ds-a").columns.map((c) => c.column)).toEqual(["price", "qty", "region"]);
  });

  it("requires every column a list parameter can switch a field to", () => {
    const d = doc(
      { parameters: [{ id: "p-measure", name: "Measure", kind: "list", listValues: ["sales", "profit"], currentValue: "sales" }] },
      [widget("w1", "ds-a", { rows: [field("sales", "measure", { paramId: "p-measure" })] })],
    );
    const refs = collectDashboardFieldRefs(d, "ds-a");
    expect(refs.columns.map((c) => c.column)).toEqual(["profit", "sales"]);
    expect(refs.columns.every((c) => c.measure)).toBe(true);
  });

  it("includes filters that apply to those widgets and skips visual filters on other widgets", () => {
    const d = doc(
      {
        globalFilters: [{ id: "g", field: "year", fieldType: "dimension", op: "in", values: [2024], scope: "all_pages" }],
      },
      [widget("w1", "ds-a", { rows: [field("sales", "measure")] }), widget("w9", "ds-other", {})],
    );
    d.pages[0].filterConditions = [
      { id: "f1", field: "country", fieldType: "dimension", op: "in", values: ["x"], scope: "page" },
      { id: "f2", field: "on_mine", fieldType: "dimension", op: "in", values: ["x"], scope: "visual", widgetId: "w1" },
      { id: "f3", field: "on_other", fieldType: "dimension", op: "in", values: ["x"], scope: "visual", widgetId: "w9" },
      { id: "f4", field: "region", fieldType: "dimension", op: "top_n", topN: 3, topNMeasure: "profit", scope: "page" },
    ];
    const cols = collectDashboardFieldRefs(d, "ds-a").columns.map((c) => c.column);
    expect(cols).toEqual(["country", "on_mine", "profit", "region", "sales", "year"]);
    expect(cols).not.toContain("on_other");
  });

  it("keeps at most three examples of where a column is read", () => {
    const d = doc({}, Array.from({ length: 6 }, (_, i) => widget(`w${i}`, "ds-a", { rows: [field("sales", "measure")] })));
    expect(collectDashboardFieldRefs(d, "ds-a").columns[0].usedBy).toHaveLength(3);
  });
});

describe("checkDashboardFields", () => {
  const refs = collectDashboardFieldRefs(doc({}, [widget("w1", "ds-a", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]), "ds-a");

  it("passes when every column is there and measures are numeric", () => {
    const check = checkDashboardFields(refs, [{ name: "region", type: "string" }, { name: "sales", type: "float64" }, { name: "extra", type: "string" }]);
    expect(check).toMatchObject({ ok: true, checked: 2 });
  });

  it("reports missing columns and measures that arrive as text", () => {
    const missing = checkDashboardFields(refs, [{ name: "region", type: "string" }]);
    expect(missing.ok).toBe(false);
    expect(missing.missing.map((m) => m.column)).toEqual(["sales"]);
    const text = checkDashboardFields(refs, [{ name: "region", type: "string" }, { name: "sales", type: "string" }]);
    expect(text.notNumeric.map((m) => m.column)).toEqual(["sales"]);
    expect(describeFieldProblems(text)).toContain('"sales" holds text but is used as a measure');
    expect(describeFieldProblems(missing)).toContain('"sales" is missing (read by page "Sales" · widget 1 (rows))');
  });
});

describe("dashboardLayoutHash", () => {
  it("is stable, and changes with any edit to the saved document", async () => {
    const a = doc({}, [widget("w1", "ds-a", { rows: [field("sales", "measure")] })]);
    expect(await dashboardLayoutHash(a)).toBe(await dashboardLayoutHash(JSON.parse(JSON.stringify(a))));
    const b = JSON.parse(JSON.stringify(a)) as DashboardDocument;
    b.pages[0].widgets[0].width = 9;
    expect(await dashboardLayoutHash(b)).not.toBe(await dashboardLayoutHash(a));
  });
});

// ── The adapter ────────────────────────────────────────────────────────────────────────────

type Cell = string | number | null;
interface Table { headers: string[]; rows: Cell[][] }

function tableEngine(table: Table, onQuery?: () => void): EngineHandle {
  // Like DuckDB, report a column as numeric when every value in it is a number.
  const typeOf = (i: number) => (table.rows.every((r) => typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => {
      onQuery?.();
      return { columns: table.headers.map((n, i) => ({ name: n, type: typeOf(i) })), rowCount: table.rows.length, rows: table.rows };
    },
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
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, refreshDashboardAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File(["a,b\n1,2"], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

/** Saves a dashboard document the way saveDashboardDocument does, minus its window event. */
function saveDashboard(env: Env, document: DashboardDocument) {
  env.projectStore.upsertAsset({ id: "visual-report-main", type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { document } }, "proj-1");
}

const goodTable: Table = { headers: ["region", "sales", "extra"], rows: [["east", 10, "x"], ["west", 20, "y"], ["north", 30, "z"]] };

function ctxFor(config: RefreshDashboardAdapterConfig, inputs: Record<string, ArtifactReference>, engine: EngineHandle): ExecuteContext<RefreshDashboardAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine } };
}

describe("report.refreshDashboard", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(env: Env) {
    const slot = await addDataset(env, "Sales data");
    const feed = await addDataset(env, "Nightly load");
    saveDashboard(env, doc({}, [widget("w1", slot.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]));
    return { slot, feed, config: { projectId: "proj-1", datasetId: slot.assetId! } as RefreshDashboardAdapterConfig };
  }

  it("publishes the data as the dashboard dataset's next version and records the refresh", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    const versionsBefore = env.useDatasetStore.getState().datasets[slot.assetId!].versionCount;

    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine(goodTable)));
    expect(result.ok).toBe(true);
    expect(env.useDatasetStore.getState().datasets[slot.assetId!].versionCount).toBe(versionsBefore + 1);

    const out = result.outputs.snapshot;
    expect(out.kind).toBe("ReportSnapshot");
    const snapshot = env.projectStore.getAsset(out.assetId!, "proj-1")!;
    expect(snapshot.type).toBe("reportSnapshot");
    expect(snapshot.inputs).toEqual(expect.arrayContaining([out.versionId!, "visual-report-main"]));
    expect(snapshot.metadata).toMatchObject({
      source: "pipeline", widgetCount: 1, layoutChangedDuringRun: false,
      bindings: [{ slotDatasetId: slot.assetId, datasetName: "Sales data", versionId: out.versionId, rows: 3, publishedFromDatasetId: feed.assetId }],
      fieldCheck: { checked: 2, missing: [], notNumeric: [] },
    });
    expect(snapshot.metadata.layoutHash).toMatch(/^sha256-/);
    expect(snapshot.metadata.note).toContain("newest version");
    // The feeding dataset is untouched.
    expect(env.useDatasetStore.getState().datasets[feed.assetId!].versionCount).toBe(2);
  });

  it("keeps the table behind each chart that reads the dataset, computed from the data it published", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    // a second dataset's widget is not this refresh's business
    saveDashboard(env, doc({}, [
      widget("w1", slot.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
      widget("w2", slot.assetId!, { rows: [field("sales", "measure", { agg: "avg" })] }),
      widget("w3", "another-dataset", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }),
    ]));
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine(goodTable)));
    expect(result.ok).toBe(true);

    const meta = env.projectStore.getAsset(result.outputs.snapshot.assetId!, "proj-1")!.metadata;
    const summary = meta.computedResults as { hash: string; widgets: number; skipped: number; rows: number; truncated: number; computedAt: number };
    expect(summary).toMatchObject({ widgets: 1, skipped: 1, rows: 3, truncated: 0 });
    expect(summary.hash).toMatch(/^sha256-/);
    expect(result.diagnostics.join(" ")).toContain("Kept the table behind 1 chart (3 rows); 1 chart has nothing to keep");

    const { loadChartResults } = await import("../../../lib/pipelines/report/chartResults");
    const stored = (await loadChartResults("proj-1", summary.hash))!;
    expect(stored.widgets).toHaveLength(1);
    expect(stored.widgets[0]).toMatchObject({ widgetId: "w1", pageName: "Sales", label: "sum of sales by region", rowCount: 3, truncated: false });
    expect(stored.widgets[0].rows).toEqual([{ name: "east", sales: 10 }, { name: "west", sales: 20 }, { name: "north", sales: 30 }]);
    expect(stored.skipped.map((s) => s.widgetId)).toEqual(["w2"]); // no dimension: a bar chart can't be drawn from a lone measure
  });

  it("stores the same numbers once, and different data under a different hash", async () => {
    const env = await freshEnv();
    const { feed, config } = await setup(env);
    const hashOf = (r: Awaited<ReturnType<typeof env.refreshDashboardAdapter.execute>>) =>
      (env.projectStore.getAsset(r.outputs.snapshot.assetId!, "proj-1")!.metadata.computedResults as { hash: string }).hash;
    // (the snapshot asset is the same one each time here — same run and node id — so each hash is read straight after its run)
    const first = hashOf(await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine(goodTable))));
    const again = hashOf(await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine(goodTable))));
    const changed = hashOf(await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine({ ...goodTable, rows: [["east", 11, "x"]] }))));
    expect(again).toBe(first);
    expect(changed).not.toBe(first);
  });

  it("still refreshes when the results can't be kept, and the snapshot says why", async () => {
    vi.doMock("../../../lib/pipelines/report/chartResults", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../../../lib/pipelines/report/chartResults")>()),
      storeChartResults: async () => {
        throw new Error("storage is full");
      },
    }));
    try {
      const env = await freshEnv();
      const { slot, feed, config } = await setup(env);
      const before = env.useDatasetStore.getState().datasets[slot.assetId!].versionCount;
      const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine(goodTable)));
      expect(result.ok).toBe(true);
      expect(env.useDatasetStore.getState().datasets[slot.assetId!].versionCount).toBe(before + 1);
      expect(env.projectStore.getAsset(result.outputs.snapshot.assetId!, "proj-1")!.metadata.computedResults).toEqual({ error: "storage is full" });
      expect(result.diagnostics.join(" ")).toContain("results could not be kept: storage is full");
    } finally {
      vi.doUnmock("../../../lib/pipelines/report/chartResults");
    }
  });

  it("pins the dashboard to the version it fed only when asked, and says so on the snapshot", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    const dashboardStore = await import("../../../lib/dashboard-store");

    const plain = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine(goodTable)));
    expect(plain.ok).toBe(true);
    expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({});
    expect(env.projectStore.getAsset(plain.outputs.snapshot.assetId!, "proj-1")!.metadata).toMatchObject({ pinnedDashboard: false });

    const pinning = await env.refreshDashboardAdapter.execute(ctxFor({ ...config, pinDashboard: true }, { data: feed }, tableEngine(goodTable)));
    expect(pinning.ok).toBe(true);
    expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({ [slot.assetId!]: pinning.outputs.snapshot.versionId });
    const snapshot = env.projectStore.getAsset(pinning.outputs.snapshot.assetId!, "proj-1")!;
    expect(snapshot.metadata).toMatchObject({ pinnedDashboard: true });
    expect(snapshot.metadata.note).toContain("pinned to that version");
    expect(pinning.diagnostics[0]).toContain("pinned to that version");
  });

  describe("pins left by an earlier refresh", () => {
    // each refresh is its own run, so each publishes its own version (the same run publishing twice would be one commit)
    async function pinSetup() {
      const env = await freshEnv();
      const s = await setup(env);
      const dashboardStore = await import("../../../lib/dashboard-store");
      const run = (n: number, cfg: RefreshDashboardAdapterConfig, nodeId = "node-1") =>
        env.refreshDashboardAdapter.execute({ ...ctxFor(cfg, { data: s.feed }, tableEngine(goodTable)), runId: `run-${n}`, attemptId: `a${n}`, nodeId });
      const meta = (r: Awaited<ReturnType<typeof run>>) => env.projectStore.getAsset(r.outputs.snapshot.assetId!, "proj-1")!.metadata;
      return { env, ...s, dashboardStore, run, meta };
    }

    it("lets go of the pin its own step set once pinning is switched off, so the dashboard follows the newest again", async () => {
      const { slot, config, dashboardStore, run, meta } = await pinSetup();
      const first = await run(1, config);
      expect(meta(first).stillPinnedTo).toBeUndefined();
      expect(meta(first).releasedPin).toBeUndefined();

      const pinning = await run(2, { ...config, pinDashboard: true });
      expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({ [slot.assetId!]: pinning.outputs.snapshot.versionId });
      expect(dashboardStore.loadPinOwner(slot.assetId!, "proj-1")).toEqual({ definitionId: "def-1", nodeId: "node-1" });

      const plain = await run(3, config);
      expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({});
      expect(dashboardStore.loadPinOwner(slot.assetId!, "proj-1")).toBeUndefined();
      expect(meta(plain)).toMatchObject({ pinnedDashboard: false, releasedPin: { versionId: pinning.outputs.snapshot.versionId } });
      expect(meta(plain).stillPinnedTo).toBeUndefined();
      expect(meta(plain).note).toContain("draws the dataset's newest version");
      expect(plain.diagnostics.join(" ")).toContain("now follows the newest version");
    });

    it("moves its own pin along when it pins again, with nothing to warn about", async () => {
      const { slot, config, dashboardStore, run, meta } = await pinSetup();
      await run(1, { ...config, pinDashboard: true });
      const again = await run(2, { ...config, pinDashboard: true });
      expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({ [slot.assetId!]: again.outputs.snapshot.versionId });
      expect(meta(again).stillPinnedTo).toBeUndefined();
      expect(meta(again).releasedPin).toBeUndefined();
    });

    it("leaves a pin another pipeline step set, and says whose it is", async () => {
      const { slot, config, dashboardStore, run, meta } = await pinSetup();
      const other = await run(1, { ...config, pinDashboard: true }, "node-other");
      const plain = await run(2, config, "node-1");
      expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({ [slot.assetId!]: other.outputs.snapshot.versionId });
      expect(meta(plain)).toMatchObject({ pinnedDashboard: false, stillPinnedTo: { versionId: other.outputs.snapshot.versionId, heldBy: "pipeline" } });
      expect(meta(plain).releasedPin).toBeUndefined();
      expect(meta(plain).note).toContain("still pinned to an earlier version");
      expect(plain.diagnostics.join(" ")).toContain("set by another pipeline step");
      expect(plain.diagnostics.join(" ")).toContain("isn't drawing this refresh");
    });

    it("leaves a pin a person set by hand, and a person's pin takes the pin over from a step", async () => {
      const { slot, config, dashboardStore, run, meta } = await pinSetup();
      const pinning = await run(1, { ...config, pinDashboard: true });
      // the person picks the same version in the dashboard's version picker: it is theirs now
      expect(dashboardStore.saveDatasetPin(slot.assetId!, pinning.outputs.snapshot.versionId!, "proj-1")).toBe(true);
      expect(dashboardStore.loadPinOwner(slot.assetId!, "proj-1")).toBeUndefined();

      const plain = await run(2, config);
      expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({ [slot.assetId!]: pinning.outputs.snapshot.versionId });
      expect(meta(plain)).toMatchObject({ stillPinnedTo: { heldBy: "person" } });
      expect(plain.diagnostics.join(" ")).toContain("set by hand on the dashboard");
    });

    it("a person following the newest again clears the pin and its owner", async () => {
      const { slot, config, dashboardStore, run } = await pinSetup();
      await run(1, { ...config, pinDashboard: true });
      expect(dashboardStore.saveDatasetPin(slot.assetId!, null, "proj-1")).toBe(true);
      expect(dashboardStore.loadDatasetPins("proj-1")).toEqual({});
      expect(dashboardStore.loadPinOwner(slot.assetId!, "proj-1")).toBeUndefined();
    });
  });

  it("publishes nothing when a column the dashboard reads is missing", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    const before = env.useDatasetStore.getState().datasets[slot.assetId!].versionCount;
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine({ headers: ["region", "extra"], rows: [["east", "x"]] })));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("was not refreshed");
    expect(result.reason).toContain('"sales" is missing');
    expect(env.useDatasetStore.getState().datasets[slot.assetId!].versionCount).toBe(before);
    expect(env.projectStore.getProjectAssets("proj-1").some((a) => a.type === "reportSnapshot")).toBe(false);
  });

  it("publishes nothing when a measure arrives as text", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    const before = env.useDatasetStore.getState().datasets[slot.assetId!].versionCount;
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, tableEngine({ headers: ["region", "sales"], rows: [["east", "lots"], ["west", "few"]] })));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('"sales" holds text but is used as a measure');
    expect(env.useDatasetStore.getState().datasets[slot.assetId!].versionCount).toBe(before);
  });

  it("records the input's version without copying it again when the upstream step already wrote to the dashboard dataset", async () => {
    const env = await freshEnv();
    const { slot, config } = await setup(env);
    const before = env.useDatasetStore.getState().datasets[slot.assetId!].versionCount;
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: slot }, tableEngine(goodTable)));
    expect(result.ok).toBe(true);
    expect(env.useDatasetStore.getState().datasets[slot.assetId!].versionCount).toBe(before);
    expect(result.outputs.snapshot.versionId).toBe(slot.versionId);
  });

  it("notes when the layout was edited while the refresh ran", async () => {
    const env = await freshEnv();
    const { slot, feed, config } = await setup(env);
    let edited = false;
    const engine = tableEngine(goodTable, () => {
      if (edited) return;
      edited = true;
      saveDashboard(env, doc({}, [widget("w1", slot.assetId!, { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }), widget("w2", slot.assetId!, { rows: [field("sales", "measure")] })]));
    });
    const result = await env.refreshDashboardAdapter.execute(ctxFor(config, { data: feed }, engine));
    expect(result.ok).toBe(true);
    expect(env.projectStore.getAsset(result.outputs.snapshot.assetId!, "proj-1")!.metadata.layoutChangedDuringRun).toBe(true);
    expect(result.diagnostics.join(" ")).toContain("layout was edited");
  });

  it("validates that there is a dashboard and that a widget reads the chosen dataset", async () => {
    const env = await freshEnv();
    const slot = await addDataset(env, "Sales data");
    const config = { projectId: "proj-1", datasetId: slot.assetId! };
    expect((await env.refreshDashboardAdapter.validate(config)).issues[0].message).toContain("no saved dashboard");
    saveDashboard(env, doc({}, [widget("w1", "some-other-dataset", { rows: [field("sales", "measure")] })]));
    expect((await env.refreshDashboardAdapter.validate(config)).issues[0].message).toContain("No widget of the dashboard reads");
    saveDashboard(env, doc({}, [widget("w1", slot.assetId!, { rows: [field("sales", "measure")] })]));
    expect((await env.refreshDashboardAdapter.validate(config)).ok).toBe(true);
    expect((await env.refreshDashboardAdapter.validate({ projectId: "proj-1", datasetId: "" })).ok).toBe(false);
  });

  it("fails clearly when the dashboard dataset no longer exists or the input isn't connected", async () => {
    const env = await freshEnv();
    const { feed } = await setup(env);
    const gone = await env.refreshDashboardAdapter.execute(ctxFor({ projectId: "proj-1", datasetId: "deleted" }, { data: feed }, tableEngine(goodTable)));
    expect(gone.reason).toContain("no longer exists");
    const { config } = await setup(env);
    const noInput = await env.refreshDashboardAdapter.execute(ctxFor(config, {}, tableEngine(goodTable)));
    expect(noInput.ok).toBe(false);
  });
});
