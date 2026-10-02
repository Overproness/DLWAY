// The dashboard's chart computation (components/studio/dashboard/chartData.ts, moved out of Dashboard.tsx) and
// the stored chart results built on it (lib/pipelines/report/chartResults.ts).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import type { SharedDataset } from "../../../lib/dataHub/types";
import type { DashboardWidget, Field, FilterCondition, ShelfState } from "../../../components/studio/dashboard/types";
import { computeWidgetChartData, effectiveConditionsFor, ROW_LEVEL_SAMPLE_SIZE, resolveWidgetShelvesForParams, type WidgetChartContext } from "../../../components/studio/dashboard/chartData";
import {
  compareResults,
  computeResultsForDataset,
  loadChartResults,
  MAX_RESULT_ROWS,
  storeChartResults,
  summarizeResults,
  type DashboardChartResults,
  type ResultsDocument,
} from "../../../lib/pipelines/report/chartResults";

const field = (name: string, type: "dimension" | "measure", extra: Partial<Field> = {}): Field => ({ name, id: name, type, ...extra });
const shelves = (parts: Partial<ShelfState>): ShelfState => ({ columns: [], rows: [], color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [], ...parts });
const widget = (id: string, parts: Partial<ShelfState>, extra: Partial<DashboardWidget> = {}): DashboardWidget => ({
  id, datasetId: "ds", chartType: "bar" as DashboardWidget["chartType"], shelves: shelves(parts), marks: {} as DashboardWidget["marks"], x: 0, y: 0, width: 4, height: 4, ...extra,
});
const dataset = (records: Record<string, string | number | null>[]): SharedDataset => {
  const headers = Object.keys(records[0] ?? {});
  return { name: "Sales", headers, rows: records.map((r) => headers.map((h) => r[h])), records };
};

const SALES = dataset([
  { region: "east", segment: "a", sales: 10, qty: 1 },
  { region: "east", segment: "b", sales: 30, qty: 3 },
  { region: "west", segment: "a", sales: 20, qty: 2 },
  { region: "north", segment: "b", sales: 40, qty: 4 },
]);

function ctx(ds: SharedDataset | null, extra: Partial<WidgetChartContext> = {}): WidgetChartContext {
  return { parameters: [], sources: [], datasetCache: ds ? { ds } : {}, aggregateCache: {}, calculatedFields: [], conditionsFor: () => [], ...extra };
}
const compute = (w: DashboardWidget, ds: SharedDataset | null = SALES, extra: Partial<WidgetChartContext> = {}) => computeWidgetChartData(w, ctx(ds, extra));

describe("computeWidgetChartData", () => {
  it("groups by the dimension and sums the measure", () => {
    const result = compute(widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }));
    expect(result).toEqual({ chartData: [{ name: "east", sales: 40 }, { name: "west", sales: 20 }, { name: "north", sales: 40 }], measureKeys: ["sales"], hasConfig: true });
  });

  it("uses each measure's own aggregation, and several measures side by side", () => {
    const result = compute(widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure", { agg: "avg" }), field("qty", "measure", { agg: "max" })] }));
    expect(result.measureKeys).toEqual(["sales", "qty"]);
    expect(result.chartData[0]).toEqual({ name: "east", sales: 20, qty: 3 });
  });

  it("has nothing to draw until a measure is placed", () => {
    expect(compute(widget("w", { columns: [field("region", "dimension")] }))).toEqual({ chartData: [], measureKeys: [], hasConfig: false });
  });

  it("totals a card/kpi/gauge over every row, without a dimension", () => {
    const result = compute(widget("w", { rows: [field("sales", "measure")] }, { chartType: "card" as DashboardWidget["chartType"] }));
    expect(result.chartData).toEqual([{ name: "Total", sales: 100 }]);
  });

  it("draws nothing for a chart that needs a dimension and has none", () => {
    expect(compute(widget("w", { rows: [field("sales", "measure")] })).hasConfig).toBe(false);
  });

  it("applies the conditions it is given, and the top-N filter after grouping", () => {
    const inEast: FilterCondition = { id: "f", field: "region", fieldType: "dimension", op: "in", values: ["east"], scope: "page" };
    const w = widget("w", { columns: [field("segment", "dimension")], rows: [field("sales", "measure")] });
    expect(compute(w, SALES, { conditionsFor: () => [inEast] }).chartData).toEqual([{ name: "a", sales: 10 }, { name: "b", sales: 30 }]);
    const top1: FilterCondition = { id: "t", field: "region", fieldType: "dimension", op: "top_n", topN: 1, topNMeasure: "sales", scope: "page" };
    const grouped = compute(widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }), SALES, { conditionsFor: () => [top1] });
    expect(grouped.chartData).toHaveLength(1);
  });

  it("pivots a second dimension on Color into series, capped to the biggest few", () => {
    const result = compute(widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure")], color: [field("segment", "dimension")] }));
    expect(result.measureKeys.sort()).toEqual(["a", "b"]);
    expect(result.chartData.find((r) => r.name === "east")).toEqual({ name: "east", a: 10, b: 30 });
  });

  it("drills down: the second level, within the value already chosen at the first", () => {
    const w = widget("w", { columns: [field("region", "dimension"), field("segment", "dimension")], rows: [field("sales", "measure")] }, { drillPath: ["east"] });
    expect(compute(w).chartData).toEqual([{ name: "a", sales: 10 }, { name: "b", sales: 30 }]);
  });

  it("resolves a field bound to a list parameter before reading data", () => {
    const w = widget("w", { columns: [field("region", "dimension")], rows: [field("Pick", "measure", { paramId: "p1" })] });
    const params = [{ id: "p1", name: "Pick", kind: "list" as const, currentValue: "qty", options: ["sales", "qty"] }] as unknown as WidgetChartContext["parameters"];
    const resolved = resolveWidgetShelvesForParams(w, params);
    expect(resolved.shelves.rows[0]).toMatchObject({ id: "qty", name: "qty" });
    expect(compute(w, SALES, { parameters: params }).chartData[0]).toEqual({ name: "east", qty: 4 });
    // a parameter that no longer exists leaves the field as it was; a widget with no parameter fields is returned untouched
    expect(resolveWidgetShelvesForParams(w, []).shelves.rows[0]).toEqual(w.shelves.rows[0]);
    const plain = widget("p", { rows: [field("sales", "measure")] });
    expect(resolveWidgetShelvesForParams(plain, params)).toBe(plain);
  });

  it("reads calculated fields", () => {
    const w = widget("w", { columns: [field("region", "dimension")], rows: [field("Double", "measure", { id: "__calc_d", calc: true })] });
    const result = compute(w, SALES, { calculatedFields: [{ id: "d", name: "Double", expression: "[sales] * 2", resultType: "measure", datasetId: "ds" }] });
    expect(result.hasConfig).toBe(true);
    expect(result.chartData.find((r) => r.name === "west")).toMatchObject({ __calc_d: 40 });
  });

  it("draws one mark per row for the row-level charts, up to the sample size", () => {
    const w = widget("w", { rows: [field("sales", "measure")], columns: [field("qty", "measure")] }, { chartType: "scatter" as DashboardWidget["chartType"] });
    const result = compute(w);
    expect(result.chartData).toHaveLength(4);
    expect(result.chartData[0]).toMatchObject({ name: "Row 1", sales: 10, qty: 1 });
    const big = dataset(Array.from({ length: ROW_LEVEL_SAMPLE_SIZE + 50 }, (_, i) => ({ sales: i, qty: i })));
    expect(compute(w, big).chartData).toHaveLength(ROW_LEVEL_SAMPLE_SIZE);
  });

  it("says nothing is there when the dataset isn't loaded", () => {
    const w = widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] });
    expect(compute(w, null)).toEqual({ chartData: [], measureKeys: [], hasConfig: false });
  });

  it("reads a cursor-backed source from the aggregate cache, and waits while it isn't there", () => {
    const w = widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] });
    const sources = [{ id: "ds", access: "cursor" }] as unknown as WidgetChartContext["sources"];
    expect(compute(w, SALES, { sources }).hasConfig).toBe(false);
    const cached = { chartData: [{ name: "east", sales: 1 }] } as unknown as WidgetChartContext["aggregateCache"][string];
    expect(compute(w, SALES, { sources, aggregateCache: { "w:region:sales": cached } })).toEqual({ chartData: [{ name: "east", sales: 1 }], measureKeys: ["sales"], hasConfig: true });
  });
});

describe("effectiveConditionsFor", () => {
  const page = { filterConditions: [] as FilterCondition[], crossFilter: null as { field: string; value: string | number; sourceWidgetId: string } | null };
  const w = widget("w", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] });

  it("adds the page's cross-filter to every widget except the one that made it, and only where the field exists", () => {
    const withCross = { ...page, crossFilter: { field: "region", value: "east", sourceWidgetId: "other" } };
    const make = (p: typeof withCross, wd: DashboardWidget, headers = SALES.headers) => effectiveConditionsFor(wd, { page: p, globalFilters: [], widgets: [wd], datasetCache: { ds: { headers } } });
    expect(make(withCross, w).map((c) => c.id)).toEqual(["__cross_filter__"]);
    expect(make({ ...withCross, crossFilter: { ...withCross.crossFilter, sourceWidgetId: "w" } }, w)).toEqual([]);
    expect(make(withCross, w, ["other_column"])).toEqual([]);
  });

  it("turns a slicer's selection into a filter on the other widgets, a range for a measure slicer", () => {
    const slicer = widget("s", { columns: [field("region", "dimension")] }, { chartType: "slicer" as DashboardWidget["chartType"], sliceSelection: ["east"] });
    const rangeSlicer = widget("r", { columns: [field("sales", "measure")] }, { chartType: "slicer" as DashboardWidget["chartType"], sliceSelection: [15, 35] });
    const out = effectiveConditionsFor(w, { page, globalFilters: [], widgets: [w, slicer, rangeSlicer], datasetCache: { ds: SALES } });
    expect(out.map((c) => c.id)).toEqual(["__slicer_s__", "__slicer_r_gte__", "__slicer_r_lte__"]);
    expect(effectiveConditionsFor(slicer, { page, globalFilters: [], widgets: [w, slicer], datasetCache: { ds: SALES } })).toEqual([]);
  });

  it("takes the widget's own, the page's and the all-pages filters", () => {
    const own: FilterCondition = { id: "own", field: "region", fieldType: "dimension", op: "in", values: ["east"], scope: "visual", widgetId: "w" };
    const pageWide: FilterCondition = { id: "pg", field: "segment", fieldType: "dimension", op: "in", values: ["a"], scope: "page" };
    const everywhere: FilterCondition = { id: "all", field: "segment", fieldType: "dimension", op: "in", values: ["b"], scope: "all_pages" };
    const out = effectiveConditionsFor(w, { page: { ...page, filterConditions: [own, pageWide] }, globalFilters: [everywhere], widgets: [w], datasetCache: { ds: SALES } });
    expect(out.map((c) => c.id).sort()).toEqual(["all", "own", "pg"]);
  });
});

// ── stored results ───────────────────────────────────────────────────────────────────────────────

function dashboard(widgetsByPage: DashboardWidget[][], extra: Partial<ResultsDocument> = {}): ResultsDocument {
  return {
    pages: widgetsByPage.map((widgets, i) => ({ id: `p${i + 1}`, name: `Page ${i + 1}`, widgets, filters: { segments: {}, regions: {}, dateRange: [0, 100] as [number, number] }, filterConditions: [], crossFilter: null })),
    globalFilters: [], parameters: [], calculatedFields: [], ...extra,
  };
}

describe("computeResultsForDataset", () => {
  const byRegion = widget("w1", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] });

  it("computes every chart that reads the dataset, across pages, and names them", () => {
    const titled = widget("w2", { columns: [field("segment", "dimension")], rows: [field("qty", "measure", { agg: "avg" })] }, { marks: { title: "Quantity by segment" } as DashboardWidget["marks"] });
    const elsewhere = widget("w3", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }, { datasetId: "other" });
    const results = computeResultsForDataset(dashboard([[byRegion], [titled, elsewhere]]), "ds", SALES);
    expect(results.widgets.map((w) => [w.widgetId, w.pageName, w.label, w.rowCount])).toEqual([
      ["w1", "Page 1", "sum of sales by region", 3],
      ["w2", "Page 2", "Quantity by segment", 2],
    ]);
    expect(results.widgets[0].rows).toEqual([{ name: "east", sales: 40 }, { name: "west", sales: 20 }, { name: "north", sales: 40 }]);
    expect(summarizeResults(results)).toEqual({ widgets: 2, skipped: 0, rows: 5, truncated: 0 });
  });

  it("applies the page's and the dashboard's filters, and a slicer's selection", () => {
    const slicer = widget("s", { columns: [field("segment", "dimension")] }, { chartType: "slicer" as DashboardWidget["chartType"], sliceSelection: ["b"] });
    const doc = dashboard([[byRegion, slicer]]);
    const results = computeResultsForDataset(doc, "ds", SALES);
    expect(results.widgets).toHaveLength(1); // the slicer is a filter, not a chart
    expect(results.widgets[0].rows).toEqual([{ name: "east", sales: 30 }, { name: "north", sales: 40 }]);
    const filtered = computeResultsForDataset({ ...doc, globalFilters: [{ id: "g", field: "region", fieldType: "dimension", op: "in", values: ["west"], scope: "all_pages" }] }, "ds", SALES);
    expect(filtered.widgets[0].rows).toEqual([]);
  });

  it("leaves out charts with no table to keep, and says why", () => {
    const box = widget("box", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] }, { chartType: "boxplot" as DashboardWidget["chartType"] });
    const empty = widget("empty", { columns: [field("region", "dimension")] });
    const results = computeResultsForDataset(dashboard([[box, empty, byRegion]]), "ds", SALES);
    expect(results.widgets.map((w) => w.widgetId)).toEqual(["w1"]);
    expect(results.skipped.map((s) => s.widgetId)).toEqual(["box", "empty"]);
    expect(results.skipped[0].reason).toContain("its own statistics");
    expect(results.skipped[1].reason).toContain("no measure");
  });

  it("stores NaN and infinities as null and cuts a long table to MAX_RESULT_ROWS, saying so", () => {
    const many = dataset(Array.from({ length: MAX_RESULT_ROWS + 25 }, (_, i) => ({ id: `r${i}`, v: i })));
    const w = widget("w", { columns: [field("id", "dimension")], rows: [field("v", "measure", { agg: "avg" })] });
    const results = computeResultsForDataset(dashboard([[w]]), "ds", many);
    expect(results.widgets[0]).toMatchObject({ rowCount: MAX_RESULT_ROWS + 25, truncated: true });
    expect(results.widgets[0].rows).toHaveLength(MAX_RESULT_ROWS);
    expect(JSON.parse(JSON.stringify(results))).toEqual(results);

    const text = dataset([{ g: "x", v: "n/a" }]);
    const nan = computeResultsForDataset(dashboard([[widget("w", { columns: [field("g", "dimension")], rows: [field("v", "measure", { agg: "avg" })] })]]), "ds", text);
    expect(Object.values(nan.widgets[0].rows[0]).every((c) => c === null || typeof c === "string" || Number.isFinite(c))).toBe(true);
  });
});

describe("stored chart results", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  });
  const results = (): DashboardChartResults => computeResultsForDataset(dashboard([[widget("w1", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]]), "ds", SALES);

  it("round-trips by hash, and the same numbers are the same entry", async () => {
    const hash = await storeChartResults("proj", "visual-report-main", results());
    expect(hash).toMatch(/^sha256-/);
    expect(await storeChartResults("proj", "visual-report-main", results())).toBe(hash);
    expect(await loadChartResults("proj", hash)).toEqual(results());

    const changed = computeResultsForDataset(dashboard([[widget("w1", { columns: [field("region", "dimension")], rows: [field("sales", "measure")] })]]), "ds", dataset([{ region: "east", sales: 1 }]));
    expect(await storeChartResults("proj", "visual-report-main", changed)).not.toBe(hash);
  });

  it("finds nothing for another project, an unknown hash, or an entry that isn't chart results", async () => {
    const hash = await storeChartResults("proj", "visual-report-main", results());
    expect(await loadChartResults("someone-else", hash)).toBeNull();
    expect(await loadChartResults("proj", "sha256-nothing")).toBeNull();
    const { putAssetSnapshot, snapshotConfig } = await import("../../../lib/pipelines/assets/snapshotStore");
    const other = await snapshotConfig({ projectId: "proj", originalAssetId: "r", originalAssetVersion: 1, serialized: { steps: [] }, schemaVersion: 1, adapterVersion: 1 });
    await putAssetSnapshot(other);
    expect(await loadChartResults("proj", other.contentHash)).toBeNull();
  });
});

describe("compareResults", () => {
  const one = (rows: Record<string, number | string | null>[], extra: Partial<DashboardChartResults["widgets"][number]> = {}): DashboardChartResults => ({
    widgets: [{ widgetId: "w1", pageId: "p1", pageName: "Page 1", chartType: "bar", label: "Sales by region", measureKeys: ["sales"], rowCount: rows.length, rows: rows as never, truncated: false, ...extra }],
    skipped: [],
  });
  const east = { name: "east", sales: 40 };

  it("calls identical tables the same, within floating-point noise", () => {
    expect(compareResults(one([east]), one([east]))[0]).toMatchObject({ status: "same" });
    expect(compareResults(one([{ name: "e", sales: 0.1 + 0.2 }]), one([{ name: "e", sales: 0.3 }]))[0].status).toBe("same");
  });

  it("says how a table differs", () => {
    expect(compareResults(one([east]), one([east, { name: "west", sales: 1 }]))[0]).toMatchObject({ status: "differs", detail: "1 → 2 rows" });
    expect(compareResults(one([east, { name: "w", sales: 1 }]), one([east, { name: "w", sales: 2 }]))[0]).toMatchObject({ status: "differs", detail: "1 of 2 rows differ" });
    expect(compareResults(one([east]), one([east], { measureKeys: ["qty"] }))[0]).toMatchObject({ status: "differs", detail: "The measures drawn changed." });
  });

  it("doesn't compare a chart that is gone or not loaded", () => {
    expect(compareResults(one([east]), { widgets: [], skipped: [] })[0].status).toBe("not-compared");
  });
});
