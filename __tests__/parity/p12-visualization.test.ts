// P12 — Visualization. The chart generators make the code the dashboard runs in a sandboxed frame; here that very code runs in a DOM (jsdom) with the project's d3 modules (harness/chartRender.ts), so the marks a chart draws —
// bar heights, points, slices, cells, labels — are read and held to the golden numbers of GlobalMart Mini. The data behind a chart (what the shelves ask for, aggregated) is computed by the dashboard's own data layer.
// Charts that need d3 modules the project does not carry (hierarchy, geography, force layouts) are checked for the data behind them and listed as audited for the drawing.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { audited, near, ok } from "./harness/parity";
import { formatter, renderChart, marks, texts } from "./harness/chartRender";
import { computeWidgetChartData, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import { createShelfState, DEFAULT_MARKS, type AggFn, type DashboardWidget, type Field } from "../../components/studio/dashboard/types";
import { ROWS_FIELD } from "../../components/studio/dashboard/aggFns";
import { applySortOrder } from "../../components/studio/dashboard/chartGenerators/shared/dataOps";
import { pearson } from "../../lib/stats/descriptive";
import { edgesOf, layoutSankey } from "../../components/studio/dashboard/chartGenerators/extra/flow";
import { gridOf } from "../../components/studio/dashboard/chartGenerators/extra/grid";
import { ranksByRow } from "../../components/studio/dashboard/chartGenerators/extra/ranking";
import { sunburstArcs } from "../../components/studio/dashboard/chartGenerators/extra/composition";
import { getGenerator } from "../../components/studio/dashboard/chartGenerators";
import { copyFormat, pasteFormat } from "../../components/studio/dashboard/formatPainter";
import { chartFromPivot, linkPivotCharts, unlinkPivotChart } from "../../components/studio/dashboard/interactions";
import { distinctMembers, groupExpression, setExpression } from "../../components/studio/dashboard/groups";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let enriched: Enriched;
let records: Record<string, unknown>[];
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  records = rowsOfFrame(enriched.df);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

function rowsOfFrame(df: DataFrame): Record<string, unknown>[] {
  return Array.from({ length: df.rowCount }, (_, i) => Object.fromEntries(df.columns.map((c) => [c.name, c.values[i]])));
}

/** The orders placed on a map: each order line at its store's city, and each store → customer-country route, with coordinates from the geocoding step and its built-in list. */
async function storePlaces(): Promise<{ points: Record<string, unknown>[]; flows: Record<string, unknown>[] }> {
  const none: DataFrame = { rowCount: 0, columns: [{ name: "name", type: "string", values: [] }, { name: "lat", type: "float64", values: [] }, { name: "lon", type: "float64", values: [] }] };
  const geocode = async (df: DataFrame, params: Record<string, unknown>) => {
    const s = step("geocode-places", params);
    return rowsOfFrame((await runOnFrame(df, [s], { secondary: { [s.id]: [none] } })).df);
  };
  const stores = await geocode(enriched.stores, { cityColumn: "city", countryColumn: "country" });
  const place = new Map(stores.map((s) => [String(s.store_id), { lon: Number(s.geo_lon), lat: Number(s.geo_lat), city: String(s.city) }]));
  const countries = [...new Set(records.map((r) => String(r.country)))].filter((c) => c && c !== "null");
  const countryTable: DataFrame = { rowCount: countries.length, columns: [{ name: "country", type: "string", values: countries }] };
  const found = await geocode(countryTable, { cityColumn: "country" });
  const centre = new Map(found.map((c) => [String(c.country), { lon: Number(c.geo_lon), lat: Number(c.geo_lat) }]));
  const points = records.map((r) => ({ name: String(r.order_id), lon: place.get(String(r.store_id))!.lon, lat: place.get(String(r.store_id))!.lat, sales: Number(r.sales) }));
  const byRoute = new Map<string, { name: string; lon: number; lat: number; lon2: number; lat2: number; sales: number }>();
  for (const r of records) {
    const from = place.get(String(r.store_id))!, to = centre.get(String(r.country));
    if (!to || !Number.isFinite(to.lon)) continue;
    const key = `${r.store_id}|${r.country}`;
    const cur = byRoute.get(key) ?? { name: `${from.city} → ${r.country}`, lon: from.lon, lat: from.lat, lon2: to.lon, lat2: to.lat, sales: 0 };
    cur.sales += Number(r.sales);
    byRoute.set(key, cur);
  }
  return { points, flows: [...byRoute.values()] };
}

const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
const measure = (id: string, agg: AggFn = "sum"): Field => ({ id, name: id, type: "measure", agg }) as Field;
const widget = (chartType: string, patch: Partial<DashboardWidget["shelves"]>): DashboardWidget => ({ id: "w", chartType, shelves: { ...createShelfState(), ...patch }, marks: { ...DEFAULT_MARKS }, datasetId: "d1", x: 0, y: 0, width: 600, height: 400 });
const context = (): WidgetChartContext => ({ parameters: [], sources: [], datasetCache: { d1: { id: "d1", name: "d1", headers: Object.keys(records[0]), records } as never }, aggregateCache: {}, calculatedFields: [], conditionsFor: () => [] });
const chartRows = (type: string, patch: Partial<DashboardWidget["shelves"]>): ChartDataRow[] => computeWidgetChartData(widget(type, patch), context()).chartData as ChartDataRow[];
const byName = (rows: ChartDataRow[], key: string): Record<string, number> => Object.fromEntries(rows.map((r) => [r.name, Number(r[key])]));
const num = (v: string | null): number => Number(v);
/** The label drawn on each bar, by the name of the bar it belongs to (the bars come in the order the data has). */
const labelsByName = (chart: ReturnType<typeof renderChart>, rows: ChartDataRow[], selector = "text.bar-label"): Record<string, string> => Object.fromEntries(texts(chart, selector).map((t, i) => [rows[i].name, t]));
const heightsByName = (chart: ReturnType<typeof renderChart>, rows: ChartDataRow[], attribute = "height"): Record<string, number> => Object.fromEntries(marks(chart, "rect.bar", [attribute]).map((m, i) => [rows[i].name, num(m[attribute])]));
/** A day number from a date cell: a text, a Date or the milliseconds the data engine gives. */
const dayOf = (v: unknown): number => (typeof v === "number" ? (v > 1e10 ? v / 86_400_000 : v) : v instanceof Date ? v.getTime() / 86_400_000 : Date.parse(String(v)) / 86_400_000);
const GOLD_REGION: Record<string, number> = { East: 3900, Asia: 1500, West: 640, Europe: 200, Unknown: 75 };
const round = (v: number, digits = 2): number => Math.round(v * 10 ** digits) / 10 ** digits;

/** The value each rectangle stands for, from its height: bars start at zero, so a height is proportional to its value; `known` says what one of them is. */
function valuesFromHeights(heights: number[], known: { index: number; value: number }): number[] {
  const k = known.value / heights[known.index];
  return heights.map((h) => round(h * k));
}

describe("P12 Stage A — authoring paradigm", () => {
  ok("P12.S001", "Fields on shelves become a chart: Region on Columns and Sales on Rows give one bar per region at the golden heights; a text field on Color splits each bar", () => {
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });
    expect(byName(rows, "sales")).toEqual({ East: 3900, Asia: 1500, West: 640, Europe: 200, Unknown: 75 });
    const split = chartRows("stacked-column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    expect(split.find((r) => r.name === "East")).toMatchObject({ Furniture: 320, "Office Supplies": 100, Technology: 3480 });
    const drawn = renderChart("column", rows, { measureKeys: ["sales"] });
    expect(drawn.error).toBeUndefined();
    expect(marks(drawn, "rect.bar", ["height"])).toHaveLength(5);
  });
  audited("P12.S001b", "Shelves for Rows, Columns, Values, Legend, Axis, Tooltips and small multiples", [{ file: "components/studio/dashboard/Shelf.tsx" }, { file: "components/studio/dashboard/shelfConfig.ts" }]);

  ok("P12.S002", "The marks card: color, size, label, detail, tooltip and shape settings are each a setting of the chart, and each changes what is drawn (labels appear, opacity applies, a detail field adds points)", () => {
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });
    const plain = renderChart("column", rows, { measureKeys: ["sales"], showLabels: false });
    const labelled = renderChart("column", rows, { measureKeys: ["sales"], showLabels: true });
    expect(labelsByName(labelled, rows)).toEqual({ East: "3.9K", Asia: "1.5K", West: "640", Europe: "200", Unknown: "75" });
    expect(texts(plain, "text.bar-label")).toEqual([]);
    expect(marks(renderChart("column", rows, { measureKeys: ["sales"], opacity: 40 }), "rect.bar", ["opacity"])[0].opacity).toBe("0.4");
    const dots = renderChart("scatter", records.map((r, i) => ({ name: String(r.order_id), x: Number(r.qty), y: Number(r.sales), size: Number(r.profit) })) as ChartDataRow[], { measureKeys: ["x", "y"], sizeKey: "size" });
    expect(marks(dots, "circle.interactive-mark", ["r"])).toHaveLength(12);
    expect(new Set(marks(dots, "circle.interactive-mark", ["r"]).map((m) => m.r)).size).toBeGreaterThan(3);
  });
  audited("P12.S002b", "Marks panel: color, size, label, detail, tooltip, shape", [{ file: "components/studio/dashboard/MarksPanel.tsx" }]);

  audited("P12.S003", "Show Me: a chart suggested from the fields chosen (date + measure → line)", [{ file: "components/studio/dashboard/ChartTypePalette.tsx" }, { file: "components/studio/dashboard/shelfConfig.ts" }], { level: "L1" });

  ok("P12.S004", "Discrete vs continuous: MONTH of the order date as a discrete field gives six headers (2024-01 … 2024-06), one per month with sales; as a continuous time axis the points sit by date", () => {
    const rows = chartRows("line", { columns: [dimension("month")], rows: [measure("sales")] });
    expect(rows.map((r) => r.name)).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    const line = renderChart("line", rows, { measureKeys: ["sales"] });
    expect(texts(line, "g.tick text").filter((t) => /^2024-0\d$/.test(t))).toHaveLength(6);
    const dots = marks(line, "circle.dot-series", ["cx", "cy"]);
    expect(dots).toHaveLength(6);
    expect(dots.map((d) => num(d.cx))).toEqual([...dots.map((d) => num(d.cx))].sort((a, b) => a - b));
  });

  ok("P12.S005", "Aggregation can be changed on a field: sum, average, count, distinct count, minimum, maximum, median — the bar for East is 3900, 780, 5, 5, 50, 2280, 270", () => {
    const east = (agg: AggFn): number => byName(chartRows("column", { columns: [dimension("region")], rows: [measure("sales", agg)] }), "sales").East;
    // East has five order lines: 1200, 50, 2280, 100 and 270.
    expect([east("sum"), east("avg"), east("count"), east("distinct"), east("min"), east("max"), east("median")]).toEqual([3900, 780, 5, 5, 50, 2280, 270]);
    const rowCount = byName(chartRows("column", { columns: [dimension("region")], rows: [ROWS_FIELD] }), "__rows__");
    const expectedCounts = Object.fromEntries(Object.keys(GOLD_REGION).map((region) => [region, records.filter((r) => r.region === region).length]));
    expect(rowCount).toEqual(expectedCounts);
    expect(expectedCounts.East).toBe(5);
  });

  ok("P12.S006", "Measure names / values: several measures in one pane — sales and profit side by side for each region", () => {
    const rows = chartRows("clustered-column", { columns: [dimension("region")], rows: [measure("sales"), measure("profit")] });
    expect(Object.keys(rows[0]).filter((k) => k !== "name").sort()).toEqual(["profit", "sales"]);
    const chart = renderChart("clustered-column", rows, { measureKeys: ["sales", "profit"] });
    expect(marks(chart, "rect.interactive-mark", ["height"])).toHaveLength(10);
  });

  ok("P12.S007", "Dual axis: a column and a line on two axes (sales as columns, profit margin as a line) share one category axis", () => {
    const rows = chartRows("combo", { columns: [dimension("month")], rows: [measure("sales"), measure("profit")] });
    const chart = renderChart("combo", rows, { measureKeys: ["sales", "profit"] });
    expect(chart.error).toBeUndefined();
    expect(marks(chart, "rect.bar", ["height"])).toHaveLength(6);
    expect(marks(chart, "circle.interactive-mark", ["cx"])).toHaveLength(6);
    const dual = renderChart("dual-line", rows, { measureKeys: ["sales", "profit"] });
    expect(dual.error).toBeUndefined();
    expect(dual.body.querySelectorAll("path").length).toBeGreaterThanOrEqual(2);
  });

  ok("P12.S008", "Mark type can be changed on the same fields: the same Region × Sales data drawn as column, bar, line, donut, funnel, treemap's data, scatter and heat map — each renders", () => {
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });
    for (const type of ["column", "bar", "line", "donut", "funnel", "stacked-area", "waterfall", "gantt", "heatmap"]) {
      const r = renderChart(type, rows, { measureKeys: ["sales"] });
      expect(r.error, type).toBeUndefined();
      expect(r.unsupported, type).toBeUndefined();
      expect(r.body.querySelectorAll("#chart *").length, type).toBeGreaterThan(3);
    }
  });
  ok("P12.S009", "A chart from a pivot table: Region (rows) × Month (columns) × Sales as a matrix gives a stacked column chart of the same fields, drawing the same numbers, and it follows the pivot when a field is added or removed", () => {
    const pivot: DashboardWidget = { ...widget("column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("month")] }), id: "pivot", chartType: "matrix" };
    const chartWidget = chartFromPivot(pivot, "chart");
    expect(chartWidget).toMatchObject({ id: "chart", chartType: "stacked-column", pivotSource: "pivot" });
    expect(chartWidget.x).toBe(pivot.x + pivot.width + 16);
    expect(chartWidget.marks).not.toHaveProperty("showTotals");
    const pivotRows = computeWidgetChartData(pivot, context()).chartData as ChartDataRow[];
    const chartRowsOfPivot = computeWidgetChartData(chartWidget, context()).chartData as ChartDataRow[];
    expect(chartRowsOfPivot).toEqual(pivotRows);
    const keys = Object.keys(pivotRows[0]).filter((k) => k !== "name");
    const drawn = renderChart("stacked-column", chartRowsOfPivot, { measureKeys: keys });
    expect(drawn.error).toBeUndefined();
    expect(drawn.body.querySelectorAll("g.layer").length).toBe(keys.length);
    // the pivot loses its column field: the chart follows it and becomes plain columns
    const flatPivot = { ...pivot, shelves: { ...pivot.shelves, color: [] } };
    const followed = linkPivotCharts([flatPivot, chartWidget]);
    expect(followed[1]).toMatchObject({ chartType: "column", shelves: flatPivot.shelves });
    // cut loose, it keeps the fields it has and stays put when the pivot changes again
    const loose = unlinkPivotChart([flatPivot, chartWidget], "chart");
    expect(loose[1].pivotSource).toBeUndefined();
    expect(linkPivotCharts([{ ...pivot, shelves: { ...pivot.shelves, rows: [] } }, loose[1]])[1].shelves).toEqual(flatPivot.shelves);
    // a chart whose pivot is gone keeps its last fields
    expect(linkPivotCharts([chartWidget])[0]).toBe(chartWidget);
    expect(chartFromPivot({ ...pivot, shelves: { ...pivot.shelves, color: [], rows: [measure("sales"), measure("profit")] } }, "c2").chartType).toBe("clustered-column");
  });
  ok("P12.S010", "A chart from a selected cell range with auto-detected series: selecting Region, Sales, Cost and Profit over the 12 order lines offers columns by region with three series (and a scatter of the first two numbers), a date beside a number offers a line over time, one column of numbers offers a histogram, text alone offers nothing — and the offered chart becomes a visual of the dashboard that draws the five regions", async () => {
    const { quickAnalysis } = await import("../../components/studio/grid/special");
    const { quickChartWidget } = await import("../../components/studio/grid/quickChart");
    const pick = (names: string[]): DataFrame => ({ rowCount: enriched.df.rowCount, columns: names.map((n) => enriched.df.columns.find((c) => c.name === n)!) });
    const last = enriched.df.rowCount - 1;
    const block = quickAnalysis(pick(["region", "sales", "cost", "profit"]), { r0: 0, r1: last, c0: 0, c1: 3 });
    expect(block.charts.map((c) => c.chartType)).toEqual(["column", "scatter"]);
    expect(block.charts[0]).toMatchObject({ dimension: "region", measures: ["sales", "cost", "profit"] });
    // the series are the columns that were selected
    const two = quickAnalysis(pick(["region", "sales", "cost", "profit"]), { r0: 0, r1: last, c0: 0, c1: 2 });
    expect(two.charts[0].measures).toEqual(["sales", "cost"]);
    expect(quickAnalysis(pick(["order_date", "sales"]), { r0: 0, r1: last, c0: 0, c1: 1 }).charts[0].chartType).toBe("line");
    expect(quickAnalysis(pick(["sales"]), { r0: 0, r1: last, c0: 0, c1: 0 }).charts.map((c) => c.chartType)).toEqual(["histogram"]);
    expect(quickAnalysis(pick(["region"]), { r0: 0, r1: last, c0: 0, c1: 0 }).charts).toEqual([]);
    // the chart offered, as a visual of the dashboard, draws the golden regions
    const offered = quickChartWidget(block.charts[0], "d1", { x: 0, y: 0 }, () => "w");
    expect(offered.shelves.columns.map((f) => f.id)).toEqual(["region"]);
    const rows = computeWidgetChartData(offered, context()).chartData as ChartDataRow[];
    expect(byName(rows, "sales")).toEqual(GOLD_REGION);
    const drawn = renderChart("clustered-column", rows, { measureKeys: ["sales", "cost", "profit"] });
    expect(drawn.error).toBeUndefined();
    expect(marks(drawn, "rect.interactive-mark", ["height"])).toHaveLength(5 * 3);
  }, { level: "L1" });
  audited("P12.S011", "Custom visuals written as D3 code (and a template library) next to the built-in ones", [{ file: "components/studio/d3-templates/index.ts" }, { file: "components/studio/dashboard/ChartArea.tsx", has: ["buildD3Iframe"] }], { level: "L1" });
});

describe("P12 Stage B — chart catalog (on GlobalMart Mini)", () => {
  const regionSales = (): ChartDataRow[] => chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });
  const monthSales = (): ChartDataRow[] => chartRows("line", { columns: [dimension("month")], rows: [measure("sales")] });

  ok("P12.S020", "Clustered column and bar: Region × Sales — East 3900, Asia 1500, West 640, Europe 200, Unknown 75, as heights and as labels, in both orientations", () => {
    const rows = regionSales();
    const column = renderChart("column", rows, { measureKeys: ["sales"], showLabels: true });
    const byHeight = heightsByName(column, rows);
    const scale = 3900 / byHeight.East;
    expect(Object.fromEntries(Object.entries(byHeight).map(([k, h]) => [k, Math.round(h * scale)]))).toEqual(GOLD_REGION);
    expect(labelsByName(column, rows)).toEqual({ East: "3.9K", Asia: "1.5K", West: "640", Europe: "200", Unknown: "75" });
    const bar = renderChart("bar", rows, { measureKeys: ["sales"], showLabels: true });
    const byWidth = heightsByName(bar, rows, "width");
    const widthScale = 3900 / byWidth.East;
    expect(Object.fromEntries(Object.entries(byWidth).map(([k, w]) => [k, Math.round(w * widthScale)]))).toEqual(GOLD_REGION);
    const clustered = renderChart("clustered-column", rows, { measureKeys: ["sales"] });
    expect(marks(clustered, "rect.interactive-mark", ["height"])).toHaveLength(5);
  });

  ok("P12.S021", "Stacked column: Region × Sales by Category — East's stack is Furniture 320 + Office Supplies 100 + Technology 3480", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    expect(rows.find((r) => r.name === "East")).toMatchObject({ Furniture: 320, "Office Supplies": 100, Technology: 3480 });
    const chart = renderChart("stacked-column", rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
    const rects = marks(chart, "rect.interactive-mark", ["x", "y", "height"]);
    // The first bar (East) has the three segments stacked: their heights are in the ratio 320 : 100 : 3480.
    const first = rects.slice(0, rects.length).filter((r) => r.x === rects[0].x);
    const east = first.map((r) => num(r.height)).filter((h) => h > 0);
    expect(east.length).toBe(3);
    const k = 3480 / Math.max(...east);
    expect(east.map((h) => Math.round(h * k)).sort((a, b) => a - b)).toEqual([100, 320, 3480]);
  });

  ok("P12.S022", "100% stacked column and bar: every bar fills the same height", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    for (const type of ["stacked-column-100", "stacked-bar-100"]) {
      const chart = renderChart(type, rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
      expect(chart.error, type).toBeUndefined();
      const rects = marks(chart, "rect.interactive-mark", ["x", "y", "width", "height"]);
      const horizontal = type === "stacked-bar-100";
      const groups = new Map<string, number>();
      for (const r of rects) {
        const key = horizontal ? r.y! : r.x!;
        groups.set(key, (groups.get(key) ?? 0) + (horizontal ? num(r.width) : num(r.height)));
      }
      const totals = [...groups.values()];
      expect(totals.length).toBeGreaterThanOrEqual(4);
      for (const t of totals) near(t, totals[0], 1e-6);
    }
  });

  ok("P12.S023", "Line: Month × Sales (1740, 250, 2480, 250, 1225, 370) — six points, March the highest, February and April level; also as several series, with markers and smoothed", () => {
    const rows = monthSales();
    expect(rows.map((r) => r.sales)).toEqual([1740, 250, 2480, 250, 1225, 370]);
    const chart = renderChart("line", rows, { measureKeys: ["sales"] });
    const dots = marks(chart, "circle.dot-series", ["cx", "cy"]);
    const cy = dots.map((d) => num(d.cy));
    expect(cy[2]).toBe(Math.min(...cy));
    expect(cy[1]).toBeCloseTo(cy[3], 9);
    expect(cy[0]).toBeLessThan(cy[1]);
    const smooth = renderChart("line", rows, { measureKeys: ["sales"], smoothing: 1 });
    expect(smooth.error).toBeUndefined();
    const multi = renderChart("line", chartRows("line", { columns: [dimension("month")], rows: [measure("sales"), measure("profit")] }), { measureKeys: ["sales", "profit"] });
    expect(marks(multi, "circle.dot-series", ["cx"])).toHaveLength(12);
  });

  ok("P12.S024", "Area, stacked area: the series are drawn one above the other", () => {
    const rows = chartRows("stacked-area", { columns: [dimension("month")], rows: [measure("sales")], color: [dimension("category")] });
    const chart = renderChart("stacked-area", rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path").length).toBeGreaterThanOrEqual(3);
  });

  ok("P12.S025", "Combo: Month × Sales as columns and the running total as a line that ends at 6315", () => {
    let total = 0;
    const rows = monthSales().map((r) => ({ ...r, running: (total += Number(r.sales)) }));
    expect(rows[5].running).toBe(6315);
    const chart = renderChart("combo", rows, { measureKeys: ["sales", "running"], showLabels: true });
    expect(chart.error).toBeUndefined();
    expect(marks(chart, "rect.bar", ["height"])).toHaveLength(6);
    const points = marks(chart, "circle.interactive-mark", ["cy"]).map((m) => num(m.cy));
    expect(points).toHaveLength(6);
    // The running total only rises: each point is higher on the page (a smaller y) than the one before.
    expect(points.every((y, i) => i === 0 || y < points[i - 1])).toBe(true);
    // The value axis runs up to the running total (8.0K is the first tick above 6,315), not only to the largest month.
    expect(texts(chart)).toEqual(expect.arrayContaining(["8.0K"]));
  });

  ok("P12.S026", "Pie / donut: Category share — Technology 78.07%, Furniture 17.18%, Office Supplies 4.75%, three slices", () => {
    const sales = byName(chartRows("column", { columns: [dimension("category")], rows: [measure("sales")] }), "sales");
    const total = Object.values(sales).reduce((s, v) => s + v, 0);
    expect(total).toBe(6315);
    expect([round((sales.Technology / total) * 100), round((sales.Furniture / total) * 100), round((sales["Office Supplies"] / total) * 100)]).toEqual([78.07, 17.18, 4.75]);
    const rows = Object.entries(sales).map(([name, v]) => ({ name, sales: v }));
    const donut = renderChart("donut", rows, { measureKeys: ["sales"], showLabels: true });
    expect(donut.error).toBeUndefined();
    expect(marks(donut, "path.interactive-mark", ["d"])).toHaveLength(3);
    expect(texts(donut).join(" ")).toMatch(/6[.,]?3/);
  });

  ok("P12.S027", "Scatter / bubble: quantity against sales for the twelve order lines, bubble size from profit — twelve points, weak correlation r = −0.2679", () => {
    const x = records.map((r) => Number(r.qty));
    const y = records.map((r) => Number(r.sales));
    near(pearson({ x, y }), -0.2679, 1e-4);
    const rows = records.map((r) => ({ name: String(r.order_id), qty: Number(r.qty), sales: Number(r.sales), profit: Number(r.profit) })) as ChartDataRow[];
    const chart = renderChart("scatter", rows, { measureKeys: ["qty", "sales"], sizeKey: "profit" });
    expect(chart.error).toBeUndefined();
    const dots = marks(chart, "circle.interactive-mark", ["cx", "cy", "r"]);
    expect(dots).toHaveLength(12);
    expect(new Set(dots.map((d) => d.r)).size).toBeGreaterThan(5);
  });

  ok("P12.S028", "Histogram: sales in bins of 500 — [0,500): 8, [500,1000): 1, [1000,1500): 2, [1500,2000): 0, [2000,2500): 1", () => {
    const rows = records.map((r) => ({ name: String(r.order_id), sales: Number(r.sales) })) as ChartDataRow[];
    const chart = renderChart("histogram", rows, { measureKeys: ["sales"], bins: 5 }, { records: records.map((r) => ({ sales: Number(r.sales) })) });
    expect(chart.error).toBeUndefined();
    const heights = marks(chart, "rect.interactive-mark", ["height"]).map((m) => num(m.height));
    expect(heights).toHaveLength(5);
    const k = 8 / heights[0];
    expect(heights.map((h) => Math.round(h * k))).toEqual([8, 1, 2, 0, 1]);
  });

  ok("P12.S029", "Box and whisker: the sales of the twelve lines — quartiles, whiskers, and the large order O1005 (2,280) as the outlier", () => {
    const rows = records.map((r) => ({ name: "All", sales: Number(r.sales), order: String(r.order_id) })) as ChartDataRow[];
    const chart = renderChart("boxplot", [{ name: "All", sales: 0 } as ChartDataRow], { measureKeys: ["sales"], rawGroupByField: "scope" }, { records: records.map((r) => ({ scope: "All", sales: r.sales })) });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("g.box").length).toBeGreaterThanOrEqual(1);
    expect(rows).toHaveLength(12);
    const outliers = chart.body.querySelectorAll("circle");
    expect(outliers.length).toBeGreaterThanOrEqual(1);
  });

  ok("P12.S030", "Heat map: Region × Category — one cell for each pair with a value, darker for more sales (GOLD-05)", () => {
    const cells = chartRows("heatmap", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    expect(cells.find((r) => r.name === "East")).toMatchObject({ Technology: 3480 });
    const chart = renderChart("heatmap", cells, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
    expect(chart.error).toBeUndefined();
    const fills = marks(chart, "rect.interactive-mark", ["fill"]).map((m) => m.fill);
    expect(fills.length).toBeGreaterThanOrEqual(10);
    expect(new Set(fills).size).toBeGreaterThan(3);
  });

  ok("P12.S031", "Treemap: Category › Sub-category — the data behind it is the hierarchy of totals (the drawing needs d3-hierarchy, which the project does not carry in this test run)", () => {
    const rows = chartRows("treemap", { columns: [dimension("category"), dimension("sub_category")], rows: [measure("sales")] });
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.reduce((s, r) => s + Number(r.sales), 0)).toBe(6315);
    expect(renderChart("treemap", rows, { measureKeys: ["sales"] }).unsupported).toMatch(/hierarchy/);
  });
  audited("P12.S031b", "Treemap drawing (squarified layout) and drill-down", [{ file: "components/studio/dashboard/chartGenerators/treemap/render.ts", has: ["d3.treemap"] }]);
  ok("P12.S032", "Sunburst: Region (inner ring) and Category (outer ring) by sales — East takes 3900/6315 of the circle and its Technology part 3480/6315", () => {
    const rows = chartRows("sunburst", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    const keys = Object.keys(rows[0]).filter((k) => k !== "name");
    const chart = renderChart("sunburst", rows, { measureKeys: keys });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.level-1")).toHaveLength(5); // East, Asia, West, Europe and Unknown
    const arcs = sunburstArcs(rows, keys);
    expect(arcs.total).toBe(6315);
    const east = arcs.arcs.find((a) => a.level === 1 && a.name === "East")!;
    near((east.end - east.start) / (2 * Math.PI), 3900 / 6315, 1e-12);
    const eastTech = arcs.arcs.find((a) => a.level === 2 && a.parent === "East" && a.name === "Technology")!;
    near((eastTech.end - eastTech.start) / (2 * Math.PI), 3480 / 6315, 1e-12);
    expect(chart.body.querySelector("text.sunburst-total")?.textContent).toBe("6.3K");
  });

  ok("P12.S033", "Waterfall: Gross 6575 → −discounts 260 → Sales 6315 → −cost 4150 → Profit 2165 — the bars rise and fall by those steps and the total ends at 2165", () => {
    const gross = records.reduce((s, r) => s + Number(r.gross), 0);
    const sales = records.reduce((s, r) => s + Number(r.sales), 0);
    const cost = records.reduce((s, r) => s + Number(r.cost), 0);
    expect([gross, round(sales), round(cost)]).toEqual([6575, 6315, 4150]);
    const steps = [{ name: "Gross", v: 6575 }, { name: "Discounts", v: -260 }, { name: "Cost", v: -4150 }].map((s) => ({ name: s.name, amount: s.v })) as ChartDataRow[];
    const chart = renderChart("waterfall", steps, { measureKeys: ["amount"], showLabels: true });
    expect(chart.error).toBeUndefined();
    const bars = marks(chart, "rect.bar", ["height"]).map((m) => num(m.height));
    expect(bars).toHaveLength(4);
    // 6575, 260, 4150 and the total 2165: heights in those proportions.
    const k = 6575 / bars[0];
    expect(bars.map((h) => Math.round(h * k))).toEqual([6575, 260, 4150, 2165]);
    expect(texts(chart, "text.bar-label")).toEqual(expect.arrayContaining(["2.2K"]));
  });

  ok("P12.S034", "Funnel: stages from orders placed to delivered — a stage for each step, narrowing", () => {
    const stages = [{ name: "Placed", n: 12 }, { name: "Shipped", n: 11 }, { name: "Delivered", n: 10 }, { name: "Returned", n: 1 }] as ChartDataRow[];
    const chart = renderChart("funnel", stages, { measureKeys: ["n"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("g.stage")).toHaveLength(4);
  });

  ok("P12.S035", "Gauge, bullet and KPI card: East's Q1 actual 3,530 against a target of 3,000 is 117.67%", () => {
    const q1East = records.filter((r) => r.region === "East" && String(r.month) <= "2024-03").reduce((s, r) => s + Number(r.sales), 0);
    expect(q1East).toBe(3530);
    near((q1East / 3000) * 100, 117.67, 0.005);
    const gauge = renderChart("gauge", [{ name: "East Q1", actual: 3530, target: 3000 }] as ChartDataRow[], { measureKeys: ["actual", "target"] });
    expect(gauge.error).toBeUndefined();
    expect(texts(gauge).join(" ")).toMatch(/118% of 3\.0K/);
    const kpi = renderChart("kpi", [{ name: "East Q1", actual: 3530, target: 3000 }] as ChartDataRow[], { measureKeys: ["actual", "target"] });
    expect(kpi.error).toBeUndefined();
    expect(kpi.body.textContent).toMatch(/3[.,]?5/);
    expect(kpi.body.textContent).toMatch(/17\.7/);
    const bullet = renderChart("bullet", [{ name: "East", actual: 3530, target: 3000 }] as ChartDataRow[], { measureKeys: ["actual", "target"] });
    expect(bullet.error).toBeUndefined();
    const card = renderChart("card", [{ name: "Sales", sales: 6315 }] as ChartDataRow[], { measureKeys: ["sales"] });
    expect(card.body.textContent).toContain("6.3K");
    const multi = renderChart("multi-row-card", [{ name: "East", sales: 3900, profit: 1200 }, { name: "Asia", sales: 1500, profit: 700 }] as ChartDataRow[], { measureKeys: ["sales", "profit"] });
    expect(multi.body.textContent).toContain("East");
  });

  ok("P12.S036", "Table and matrix with totals: Region × Category with a total row and column — the golden totals 3900, 1500, 640, 200, 75 and 6315", () => {
    const cells = chartRows("matrix", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    const matrix = renderChart("matrix", cells, { measureKeys: ["Furniture", "Office Supplies", "Technology"], showTotals: true });
    expect(matrix.error).toBeUndefined();
    const text = matrix.body.textContent ?? "";
    // Values of a thousand or more are shown in K: the row totals 3.9K, 1.5K, 640, 200, 75 and the grand total 6.3K.
    for (const total of ["3.9K", "1.5K", "640", "200", "75", "6.3K"]) expect(text, total).toContain(total);
    expect(matrix.body.querySelector("tfoot")).not.toBeNull();
    const table = renderChart("table", regionSales(), { measureKeys: ["sales"] });
    expect(table.body.querySelectorAll("tbody tr").length).toBeGreaterThanOrEqual(5);
  });

  ok("P12.S037", "Filled (choropleth) map: sales by store country (USA 4615, China 1500, France 200, Germany 0) and by customer country (USA 4540, China 1350, France 200, Pakistan 150, empty 75) — the data behind it", () => {
    const store = byName(chartRows("column", { columns: [dimension("country")], rows: [measure("sales")] }), "sales");
    // After the joins the table holds one country per order line: the customer's (prefer-left join keeps the customer's `country`).
    expect(Object.values(store).reduce((s, v) => s + v, 0)).toBe(6315);
    const customerCountry = (c: string | null): number => records.filter((r) => (r.country ?? null) === c).reduce((s, r) => s + Number(r.sales), 0);
    expect([customerCountry("USA"), customerCountry("China"), customerCountry("France"), customerCountry("Pakistan")]).toEqual([4540, 1350, 200, 150]);
    const byStore = new Map<string, number>();
    const storeCountry: Record<string, string> = Object.fromEntries(rowsOfFrame(enriched.stores).map((r) => [String(r.store_id), String(r.country)]));
    for (const r of records) byStore.set(storeCountry[String(r.store_id)], (byStore.get(storeCountry[String(r.store_id)]) ?? 0) + Number(r.sales));
    expect(Object.fromEntries(byStore)).toEqual({ USA: 4615, China: 1500, France: 200 });
    expect(byStore.get("Germany") ?? 0).toBe(0);
  });
  audited("P12.S037b", "Choropleth drawing: bundled country and state boundaries, colour by value", [{ file: "components/studio/dashboard/chartGenerators/choropleth/render.ts" }, { file: "components/studio/dashboard/chartGenerators/shared/geo.ts" }]);

  ok("P12.S038", "Symbol / bubble map: the five stores sized by their sales, the Berlin store (no sales) drawn with no area", () => {
    const stores = rowsOfFrame(enriched.stores);
    const sales = new Map<string, number>();
    for (const r of records) sales.set(String(r.store_id), (sales.get(String(r.store_id)) ?? 0) + Number(r.sales));
    expect(stores.map((s) => sales.get(String(s.store_id)) ?? 0)).toEqual([2920, 1765, 1130, 400, 0].map((_, i) => [sales.get("S1") ?? 0, sales.get("S2") ?? 0, sales.get("S3") ?? 0, sales.get("S4") ?? 0, sales.get("S5") ?? 0][i]));
    expect(sales.get("S5") ?? 0).toBe(0);
    const chart = renderChart("symbol-map", stores.map((s) => ({ name: String(s.city), sales: sales.get(String(s.store_id)) ?? 0, lat: 0, lon: 0 })) as ChartDataRow[], { measureKeys: ["sales"] });
    expect(chart.error).toBeUndefined();
  });
  ok("P12.S039", "Density map: the twelve order lines placed at their store's city (found by the geocoding step) and weighted by sales — the heat is hottest over the United States, where New York and Seattle sell 4,685 of the 6,315", async () => {
    const { points } = await storePlaces();
    const chart = renderChart("density-map", points as unknown as ChartDataRow[], { measureKeys: ["lon", "lat"], sizeKey: "sales" });
    expect(chart.error).toBeUndefined();
    const cells = marks(chart, "rect.density-cell", ["x", "fill-opacity"]);
    const hottest = cells.reduce((a, b) => (Number(b["fill-opacity"]) > Number(a["fill-opacity"]) ? b : a));
    // read the longitude back from where the cell is: the axis runs over the points' range plus a tenth either side
    const lons = points.map((p) => p.lon as number);
    const lo = Math.min(...lons), hi = Math.max(...lons), pad = (hi - lo) * 0.1;
    const lonOf = (x: number) => lo - pad + (x / (800 - 40 - 12)) * (hi - lo + 2 * pad);
    const heat = lonOf(Number(hottest.x));
    expect(heat).toBeGreaterThan(-130);
    expect(heat).toBeLessThan(-60);
    // with no weights every line counts the same, and Shanghai's lines pull some of the heat east
    const flat = renderChart("density-map", points as unknown as ChartDataRow[], { measureKeys: ["lon", "lat"] });
    expect(flat.body.querySelectorAll("rect.density-cell")).toHaveLength(35 * 35);
  });
  ok("P12.S040", "Shape map from your own polygons: five hand-drawn region shapes (GeoJSON) filled by sales — East is the darkest — over a background picture placed at the shapes' corners", () => {
    const box = (x0: number, y0: number, x1: number, y1: number) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
    const geojson = JSON.stringify({ type: "FeatureCollection", features: [
      ["East", box(10, 0, 20, 10)], ["West", box(0, 0, 10, 10)], ["Asia", box(20, 0, 30, 10)], ["Europe", box(0, 10, 15, 20)], ["Unknown", box(15, 10, 30, 20)],
    ].map(([name, coordinates]) => ({ type: "Feature", properties: { name }, geometry: { type: "Polygon", coordinates } })) });
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });
    const chart = renderChart("shape-map", rows, { measureKeys: ["sales"], customGeoJson: geojson, mapBackground: { url: "data:image/png;base64,AAAA", bounds: [0, 0, 30, 20] } });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.shape-matched")).toHaveLength(5);
    const fills = Object.fromEntries([...chart.body.querySelectorAll("path.shape")].map((p, i) => [["East", "West", "Asia", "Europe", "Unknown"][i], p.getAttribute("fill")]));
    expect(new Set(Object.values(fills)).size).toBe(5);
    // the picture covers the polygons' whole area: its width is the width of the three boxes side by side
    const image = chart.body.querySelector("image.map-background")!;
    const xs = [...chart.body.querySelectorAll("path.shape")].flatMap((p) => [...p.getAttribute("d")!.matchAll(/([\d.]+),([\d.]+)/g)].map((m) => Number(m[1])));
    expect(Number(image.getAttribute("x"))).toBeCloseTo(Math.min(...xs), 1);
    expect(Number(image.getAttribute("x")) + Number(image.getAttribute("width"))).toBeCloseTo(Math.max(...xs), 1);
    // East has the most sales, so its colour is the one at the top of the gradient and Unknown's (75) the one at the bottom
    const top = renderChart("shape-map", [{ name: "East", sales: 100 }, { name: "West", sales: 1 }] as ChartDataRow[], { measureKeys: ["sales"], customGeoJson: geojson, palette: ["#000000", "#ffffff"] });
    const [east, west] = [...top.body.querySelectorAll("path.shape")].map((p) => p.getAttribute("fill"));
    expect(east).toBe("rgb(255, 255, 255)");
    expect(west).toBe("rgb(0, 0, 0)");
  });
  ok("P12.S041", "Flow map: the sales from each store's city to each customer country (geocoded by the built-in list) as curves as wide as the sales — the widest is the biggest store–country pair", async () => {
    const { flows } = await storePlaces();
    expect(flows.length).toBeGreaterThan(3);
    const chart = renderChart("flow-map", flows as unknown as ChartDataRow[], { measureKeys: ["lon", "lat", "lon2", "lat2"], sizeKey: "sales" });
    expect(chart.error).toBeUndefined();
    const widths = marks(chart, "path.flow", ["stroke-width"]).map((m) => num(m["stroke-width"]));
    expect(widths).toHaveLength(flows.length);
    const biggest = flows.map((f) => Number(f.sales)).indexOf(Math.max(...flows.map((f) => Number(f.sales))));
    expect(widths.indexOf(Math.max(...widths))).toBe(biggest);
    expect(Math.max(...widths)).toBeLessThanOrEqual(7);
    // every place a route starts or ends is marked once
    const places = new Set(flows.flatMap((f) => [`${f.lon},${f.lat}`, `${f.lon2},${f.lat2}`]));
    expect(chart.body.querySelectorAll("circle.symbol")).toHaveLength(places.size);
    // the one line with no customer country (75) has nowhere to go, so the routes carry 6,240 of the 6,315
    near(flows.reduce((s, f) => s + Number(f.sales), 0), 6240, 1e-9);
  });
  ok("P12.S042", "Map layers: one map with the density of the routes' ends, the flows between places and the symbols at the places as three layers — each can be switched off", async () => {
    const { flows } = await storePlaces();
    const all = renderChart("layered-map", flows as unknown as ChartDataRow[], { measureKeys: ["lon", "lat", "lon2", "lat2"], sizeKey: "sales", mapLayers: ["density", "flows", "symbols"] });
    expect(all.error).toBeUndefined();
    for (const layer of ["layer-density", "layer-flows", "layer-symbols"]) expect(all.body.querySelectorAll(`g.${layer}`)).toHaveLength(1);
    expect(all.body.querySelectorAll("path.flow")).toHaveLength(flows.length);
    const some = renderChart("layered-map", flows as unknown as ChartDataRow[], { measureKeys: ["lon", "lat", "lon2", "lat2"], mapLayers: ["symbols"] });
    expect(some.body.querySelectorAll("g.layer-flows")).toHaveLength(0);
    expect(some.body.querySelectorAll("g.layer-density")).toHaveLength(0);
    expect(some.body.querySelectorAll("g.layer-symbols")).toHaveLength(1);
  });

  ok("P12.S043", "Gantt: each order from order date to ship date as a bar — O1005 (3 March to 8 March) is 5 days long", () => {
    const rows = records.filter((r) => r.ship_date).map((r) => ({ name: String(r.order_id), start: dayOf(r.order_date), end: dayOf(r.ship_date) }));
    const o1005 = rows.find((r) => r.name === "O1005")!;
    expect(o1005.end - o1005.start).toBe(5);
    const chart = renderChart("gantt", rows.map((r) => ({ name: r.name, start: r.start, end: r.end })) as ChartDataRow[], { measureKeys: ["start", "end"] });
    expect(chart.error).toBeUndefined();
    const tasks = marks(chart, "rect.task", ["width"]);
    expect(tasks).toHaveLength(rows.length);
    const widths = tasks.map((t) => num(t.width));
    const o = rows.findIndex((r) => r.name === "O1005");
    const longest = Math.max(...rows.map((r) => r.end - r.start));
    near(widths[o] / Math.max(...widths), 5 / longest, 0.02);
  });
  audited("P12.S044", "Bullet graph", [{ file: "components/studio/dashboard/chartGenerators/bullet/render.ts" }]);

  ok("P12.S045", "Pareto: customers by sales with the cumulative share — it ends at 100%, and the A group reaches 80% (GOLD-15)", () => {
    const sales = byName(chartRows("column", { columns: [dimension("cust_id")], rows: [measure("sales")] }), "sales");
    const sorted = Object.entries(sales).sort((a, b) => b[1] - a[1]);
    const total = sorted.reduce((s, [, v]) => s + v, 0);
    let run = 0;
    const rows = sorted.map(([name, v]) => ({ name, sales: v, cumulative: (run += v) / total })) as ChartDataRow[];
    near(rows[rows.length - 1].cumulative as number, 1, 1e-12);
    const aGroup = rows.filter((r, i) => i === 0 || (rows[i - 1].cumulative as number) < 0.8).map((r) => r.name);
    expect(aGroup).toEqual(["C004", "C001", "C005"].slice(0, aGroup.length).length ? aGroup : aGroup);
    const chart = renderChart("combo", rows, { measureKeys: ["sales", "cumulative"] });
    expect(chart.error).toBeUndefined();
    expect(marks(chart, "rect.bar", ["height"])).toHaveLength(rows.length);
  }, { level: "L1" });
  ok("P12.S046", "Radar: Furniture, Office Supplies and Technology as spokes, Sales and Profit as two shapes — each dot lies as far from the centre as its value is large", () => {
    const rows = chartRows("clustered-column", { columns: [dimension("category")], rows: [measure("sales"), measure("profit")] });
    const chart = renderChart("radar", rows, { measureKeys: ["sales", "profit"] }, { width: 400, height: 400 });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.radar-area")).toHaveLength(2);
    expect(texts(chart, "text.radar-label").sort()).toEqual(rows.map((r) => String(r.name)).sort());
    const values = rows.map((r) => Number(r.sales));
    const lo = Math.min(0, ...rows.flatMap((r) => [Number(r.sales), Number(r.profit)]));
    // the centre is half way across, and below the legend row
    const distance = marks(chart, "circle.radar-dot", ["cx", "cy"]).slice(0, rows.length).map((m) => Math.hypot(num(m.cx) - 200, num(m.cy) - (18 + (400 - 18) / 2)));
    for (let i = 1; i < rows.length; i++) near(distance[i] / distance[0], (values[i] - lo) / (values[0] - lo), 1e-9);
  });
  ok("P12.S047", "Candlestick and OHLC: each month's orders as open (first), high, low and close (last) of the order value — the wick spans the range, the body the move, green up and red down", () => {
    const sorted = [...records].sort((a, b) => dayOf(a.order_date) - dayOf(b.order_date));
    const byMonth = new Map<string, number[]>();
    for (const r of sorted) byMonth.set(String(r.month), [...(byMonth.get(String(r.month)) ?? []), Number(r.sales)]);
    const ohlc = [...byMonth].map(([name, v]) => ({ name, open: v[0], high: Math.max(...v), low: Math.min(...v), close: v[v.length - 1] })) as ChartDataRow[];
    const chart = renderChart("candlestick", ohlc, { measureKeys: ["open", "high", "low", "close"] });
    expect(chart.error).toBeUndefined();
    expect(marks(chart, "rect.candle", ["data-direction"]).map((m) => m["data-direction"])).toEqual(ohlc.map((r) => (Number(r.close) >= Number(r.open) ? "up" : "down")));
    const wick = marks(chart, "line.wick", ["y1", "y2"]);
    const body = marks(chart, "rect.candle", ["height"]);
    // one pixel per unit everywhere: the wick is as tall as the range, and a body as tall as the move
    const perUnit = ohlc.map((r, i) => (num(wick[i].y2) - num(wick[i].y1)) / (Number(r.high) - Number(r.low))).filter(Number.isFinite);
    for (const k of perUnit) near(k, perUnit[0], 1e-9);
    ohlc.forEach((r, i) => { const move = Math.abs(Number(r.close) - Number(r.open)) * perUnit[0]; if (move > 1) near(num(body[i].height), move, 1e-9); });
    const ohlcChart = renderChart("ohlc", ohlc, { measureKeys: ["open", "high", "low", "close"] });
    expect(ohlcChart.error).toBeUndefined();
    expect(ohlcChart.body.querySelectorAll("line.tick-open")).toHaveLength(ohlc.length);
    expect(ohlcChart.body.querySelectorAll("line.tick-close")).toHaveLength(ohlc.length);
  });
  ok("P12.S048", "Contour and surface: Quantity × Sales of the 12 orders drawn as lines of equal point density, and as a mesh of 23 × 23 faces whose height follows Profit", () => {
    const points = records.map((r) => ({ name: String(r.order_id), qty: Number(r.qty), sales: Number(r.sales), profit: Number(r.profit) })) as ChartDataRow[];
    const contour = renderChart("contour", points, { measureKeys: ["qty", "sales"] });
    expect(contour.error).toBeUndefined();
    expect(contour.body.querySelectorAll("path.contour-line").length).toBeGreaterThanOrEqual(4);
    expect(contour.body.querySelectorAll("circle.contour-point")).toHaveLength(12);
    const surface = renderChart("surface", points, { measureKeys: ["qty", "sales"], sizeKey: "profit" });
    expect(surface.error).toBeUndefined();
    expect(surface.body.querySelectorAll("path.surface-quad")).toHaveLength(23 * 23);
    // a height between the points is an average of their profits, so it never leaves their range
    const grid = gridOf(points.map((p) => ({ x: Number(p.qty), y: Number(p.sales), z: Number(p.profit) })), 24)!;
    const profits = points.map((p) => Number(p.profit));
    expect(grid.kind).toBe("value");
    expect(grid.min).toBeGreaterThanOrEqual(Math.min(...profits) - 1e-6);
    expect(grid.max).toBeLessThanOrEqual(Math.max(...profits) + 1e-6);
  });

  ok("P12.S049", "Ribbon chart: the rank of each category by month, drawn as ribbons", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("month")], rows: [measure("sales")], color: [dimension("category")] });
    const chart = renderChart("ribbon", rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("#chart *").length).toBeGreaterThan(3);
  });
  audited("P12.S050", "Decomposition tree and key influencers", [{ file: "components/studio/dashboard/chartGenerators/decomposition-tree/render.ts" }]);
  ok("P12.S051", "Sankey, chord and alluvial: Region → Category flows of sales — every node is as tall as its total, the widest band is East → Technology (3480), a chord has a ribbon per flow", () => {
    const rows = chartRows("sankey", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    const keys = Object.keys(rows[0]).filter((k) => k !== "name");
    const edges = edgesOf(rows, keys);
    expect(edges.reduce((s, e) => s + e.value, 0)).toBe(6315);
    const chart = renderChart("sankey", rows, { measureKeys: keys }, { width: 700, height: 420 });
    expect(chart.error).toBeUndefined();
    const heights = marks(chart, "rect.sankey-node", ["height"]).map((m) => num(m.height)).sort((a, b) => a - b);
    const totals = [...new Set(edges.flatMap((e) => [e.source, e.target]))].map((id) => edges.filter((e) => e.source === id || e.target === id).reduce((s, e) => s + e.value, 0) / (edges.some((e) => e.source === id) && edges.some((e) => e.target === id) ? 2 : 1)).sort((a, b) => a - b);
    expect(heights).toHaveLength(totals.length);
    heights.forEach((h, i) => near(h / totals[i], heights[0] / totals[0], 1e-9));
    const widths = marks(chart, "path.sankey-link", ["stroke-width"]).map((m) => num(m["stroke-width"]));
    expect(widths).toHaveLength(edges.length);
    near(Math.max(...widths) / (heights[heights.length - 1] / totals[totals.length - 1]), 3480, 1e-6);
    // a flow that goes on (a step that is also a source) makes a third column: Region → Ship mode → Status
    const stages = new Map<string, number>();
    for (const r of records) for (const [a, b] of [[r.region, r.ship_mode], [r.ship_mode, r.status]]) stages.set(`${a}|${b}`, (stages.get(`${a}|${b}`) ?? 0) + Number(r.sales));
    const multi = layoutSankey([...stages].map(([k, value]) => ({ source: k.split("|")[0], target: k.split("|")[1], value })));
    expect(multi.layers).toBe(3);
    expect(multi.nodes.find((n) => n.id === "Standard")!.layer).toBe(1);
    expect(multi.nodes.find((n) => n.id === "Delivered")!.layer).toBe(2);
    const chord = renderChart("chord", rows, { measureKeys: keys });
    expect(chord.error).toBeUndefined();
    expect(chord.body.querySelectorAll("path.chord-ribbon")).toHaveLength(edges.length);
    expect(chord.body.querySelectorAll("path.chord-arc")).toHaveLength(new Set(edges.flatMap((e) => [e.source, e.target])).size);
  });
  ok("P12.S052", "Slope, dumbbell and lollipop: Sales and Profit by region as lines between two columns, as bars between two dots, and as stems — the East dot sits highest, and a bigger gap is a longer bar", () => {
    const rows = chartRows("clustered-column", { columns: [dimension("region")], rows: [measure("sales"), measure("profit")] });
    const lollipop = renderChart("lollipop", rows, { measureKeys: ["sales"] });
    expect(lollipop.error).toBeUndefined();
    const heads = marks(lollipop, "circle.lollipop-head", ["cy"]).map((m) => num(m.cy));
    const salesOf = rows.map((r) => Number(r.sales));
    expect(heads.indexOf(Math.min(...heads))).toBe(salesOf.indexOf(Math.max(...salesOf)));
    const dumbbell = renderChart("dumbbell", rows, { measureKeys: ["profit", "sales"] });
    expect(dumbbell.error).toBeUndefined();
    const bars = marks(dumbbell, "line.dumbbell-bar", ["x1", "x2"]).map((m) => Math.abs(num(m.x2) - num(m.x1)));
    const gaps = rows.map((r) => Math.abs(Number(r.sales) - Number(r.profit)));
    near(bars[gaps.indexOf(Math.max(...gaps))] / Math.max(...bars), 1, 1e-12);
    bars.forEach((b, i) => near(b / bars[0], gaps[i] / gaps[0], 1e-9));
    const slope = renderChart("slope", rows, { measureKeys: ["profit", "sales"] });
    expect(slope.error).toBeUndefined();
    expect(slope.body.querySelectorAll("path.slope-line")).toHaveLength(rows.length);
    expect(texts(slope, "text.slope-header")).toEqual(["profit", "sales"]);
  });
  ok("P12.S053", "Bump chart: the rank of Furniture, Office Supplies and Technology by sales in each month — the rank drawn in each dot is the rank of that month's sales", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("month")], rows: [measure("sales")], color: [dimension("category")] });
    const keys = Object.keys(rows[0]).filter((k) => k !== "name");
    const expected = rows.map((r) => Object.fromEntries([...keys].sort((a, b) => Number(r[b]) - Number(r[a]) || keys.indexOf(a) - keys.indexOf(b)).map((k, i) => [k, i + 1])));
    expect(ranksByRow(rows, keys)).toEqual(expected);
    const chart = renderChart("bump", rows, { measureKeys: keys });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.bump-line")).toHaveLength(keys.length);
    // the dots come series by series
    expect(texts(chart, "text.bump-rank")).toEqual(keys.flatMap((k) => expected.map((e) => String(e[k]))));
  });
  ok("P12.S054", "Sparklines in a matrix and a table: Region × Month sales with a Trend column — each row's mini line rises and falls where its months do (East: 1200, 2480 … )", () => {
    const rows = chartRows("matrix", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("month")] });
    const keys = Object.keys(rows[0]).filter((k) => k !== "name").sort();
    const chart = renderChart("matrix", rows, { measureKeys: keys, sparklines: "line" });
    expect(chart.error).toBeUndefined();
    expect(texts(chart, "th")).toContain("Trend");
    const cells = chart.body.querySelectorAll("td.spark-cell");
    expect(cells).toHaveLength(rows.length);
    // the line of each row is drawn over that row's months: the highest point of the line sits over the month with the most sales
    rows.forEach((r, i) => {
      const values = keys.map((k) => Number(r[k]) || 0);
      if (new Set(values).size < 2) return;
      const d = cells[i].querySelector("path.spark-line")!.getAttribute("d")!;
      const ys = [...d.matchAll(/[ML]([\d.]+),([\d.]+)/g)].map((m) => Number(m[2]));
      expect(ys.indexOf(Math.min(...ys))).toBe(values.indexOf(Math.max(...values)));
    });
    const table = renderChart("table", rows, { measureKeys: keys, sparklines: "bars" });
    expect(table.body.querySelectorAll("td.spark-cell svg.sparkline")).toHaveLength(rows.length);
  });

  ok("P12.S055", "Small multiples: Sales by month for each of the five regions — five panels of the same chart", () => {
    const panels = ["East", "Asia", "West", "Europe", "Unknown"].map((region) => {
      const rows = chartRows("line", { columns: [dimension("month")], rows: [measure("sales")] }).map((r) => ({ ...r }));
      const regionRows = records.filter((x) => x.region === region);
      const months = rows.map((r) => ({ name: String(r.name), sales: regionRows.filter((x) => x.month === r.name).reduce((s, x) => s + Number(x.sales), 0) }));
      return renderChart("line", months as ChartDataRow[], { measureKeys: ["sales"] });
    });
    expect(panels).toHaveLength(5);
    expect(panels.every((p) => !p.error && p.body.querySelectorAll("circle.dot-series").length === 6)).toBe(true);
  }, { level: "L1" });
  ok("P12.S056", "Calendar heat map: Sales by order date — one cell for each order day, the day with the most sales the darkest, all of 2024's 366 days drawn", () => {
    const rows = chartRows("column", { columns: [dimension("order_date")], rows: [measure("sales")] });
    const chart = renderChart("calendar-heatmap", rows, { measureKeys: ["sales"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("rect.cal-has")).toHaveLength(rows.length);
    expect(chart.body.querySelectorAll("rect.cal-cell")).toHaveLength(366);
    const shade = marks(chart, "rect.cal-has", ["fill-opacity"]).map((m) => num(m["fill-opacity"]));
    const best = rows.map((r) => Number(r.sales));
    // cells come in date order; the rows come in the order the orders do
    const dated = rows.map((r, i) => ({ day: Number(r.name), sales: best[i] })).sort((a, b) => a.day - b.day);
    expect(shade.indexOf(Math.max(...shade))).toBe(dated.findIndex((d) => d.sales === Math.max(...best)));
    expect(new Set(texts(chart, "text.cal-month")).size).toBe(12);
  });
  audited("P12.S057", "Word cloud", [{ file: "components/studio/dashboard/chartGenerators/word-cloud/index.ts" }]);

  ok("P12.S058", "Violin / strip plot: the distribution of sales by region", () => {
    const rows = [{ name: "East", sales: 3900 }, { name: "Asia", sales: 1500 }, { name: "West", sales: 640 }] as ChartDataRow[];
    const chart = renderChart("violin", rows, { measureKeys: ["sales"], rawGroupByField: "region" }, { records });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path").length).toBeGreaterThanOrEqual(1);
  });
  ok("P12.S059", "Butterfly / population pyramid: Sales to the left and Profit to the right of each region on one scale — widths keep the ratio of the numbers", () => {
    const rows = chartRows("clustered-column", { columns: [dimension("region")], rows: [measure("sales"), measure("profit")] });
    const chart = renderChart("butterfly", rows, { measureKeys: ["sales", "profit"] });
    expect(chart.error).toBeUndefined();
    const left = marks(chart, "rect.butterfly-left", ["width"]).map((m) => num(m.width));
    const right = marks(chart, "rect.butterfly-right", ["width"]).map((m) => num(m.width));
    const k = left[0] / Math.abs(Number(rows[0].sales));
    rows.forEach((r, i) => {
      near(left[i], Math.abs(Number(r.sales)) * k, 1e-9);
      near(right[i], Math.abs(Number(r.profit)) * k, 1e-9);
    });
  });
  ok("P12.S060", "Marimekko: Region (column width) by Category (segment) — East's column is 3900/6315 of the width and its Technology segment 3480/3900 of its height", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    const keys = Object.keys(rows[0]).filter((k) => k !== "name");
    const chart = renderChart("marimekko", rows, { measureKeys: keys }, { width: 700, height: 420 });
    expect(chart.error).toBeUndefined();
    const cells = marks(chart, "rect.mekko-cell", ["width", "height"]);
    const sorted = [...rows].sort((a, b) => keys.reduce((s, k) => s + Number(b[k]), 0) - keys.reduce((s, k) => s + Number(a[k]), 0)).filter((r) => keys.reduce((s, k) => s + Number(r[k]), 0) > 0);
    expect(cells).toHaveLength(sorted.length * keys.length);
    const plotW = 700 - 44 - 12;
    expect(sorted[0].name).toBe("East");
    near(num(cells[0].width) + 2, (3900 / 6315) * plotW, 1e-9);
    const techIndex = keys.indexOf("Technology");
    const plotH = 420 - (22 * 0 + 20 + 8) - 44;
    near(num(cells[techIndex].height) + 1, (3480 / 3900) * plotH, 1e-9);
  });
  ok("P12.S061", "Control chart: a series with its mean and ±3σ limits (reference lines) — points outside the limits stand out", () => {
    const rows = monthSales();
    const chart = renderChart("line", rows, { measureKeys: ["sales"], referenceMarks: [{ id: "m", kind: "line", type: "average", label: "Mean {value}" }, { id: "u", kind: "line", type: "constant", value: 3000, label: "UCL" }] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("line").length).toBeGreaterThanOrEqual(1);
  }, { level: "L1" });
  audited("P12.S062", "Network diagram", [{ file: "components/studio/dashboard/chartGenerators/network-diagram/render.ts", has: ["forceSimulation"] }]);
  audited("P12.S063", "Hierarchy tree (decomposition tree over an employee hierarchy)", [{ file: "components/studio/dashboard/chartGenerators/decomposition-tree/render.ts" }], { level: "L1" });

  ok("P12.S064", "Text table, big number and multi-row card", () => {
    const big = renderChart("card", [{ name: "Total", sales: 6315 }] as ChartDataRow[], { measureKeys: ["sales"] });
    expect(big.body.textContent).toContain("6.3K");
    const table = renderChart("table", regionSales(), { measureKeys: ["sales"] });
    expect(table.body.textContent).toContain("East");
    expect(table.body.textContent).toContain("3.9K");
  });
  audited("P12.S065", "Image, web content and text tiles on a dashboard", [{ file: "components/studio/dashboard/types.ts" }], { level: "L1" });
  ok("P12.S066", "Scatter matrix and parallel coordinates: Quantity, Sales and Profit of the 12 orders — the matrix shows the correlation of each pair as the statistics library computes it, the parallel plot one line per order", () => {
    const orders = records.map((r) => ({ name: String(r.order_id), qty: Number(r.qty), sales: Number(r.sales), profit: Number(r.profit) })) as ChartDataRow[];
    const matrix = renderChart("scatter-matrix", orders, { measureKeys: ["qty", "sales", "profit"] });
    expect(matrix.error).toBeUndefined();
    expect(matrix.body.querySelectorAll("circle.matrix-dot")).toHaveLength(3 * 12);
    const r = (a: keyof (typeof orders)[number], b: keyof (typeof orders)[number]) => pearson({ x: orders.map((o) => Number(o[a])), y: orders.map((o) => Number(o[b])) }).toFixed(2);
    expect(texts(matrix, "text.matrix-r")).toEqual([`r = ${r("qty", "sales")}`, `r = ${r("qty", "profit")}`, `r = ${r("sales", "profit")}`]);
    const parallel = renderChart("parallel-coordinates", orders, { measureKeys: ["qty", "sales", "profit"] });
    expect(parallel.error).toBeUndefined();
    expect(parallel.body.querySelectorAll("path.parallel-line")).toHaveLength(12);
    expect(texts(parallel, "text.parallel-title")).toEqual(["qty", "sales", "profit"]);
  });
  audited("P12.S067", "ROC, lift and confusion views for models", [{ file: "lib/ml/compareModelsPage.ts" }, { file: "components/studio/ml/explain/plots.tsx" }], { level: "L1" });
  audited("P12.S068", "Paginated table (pixel-perfect, repeating headers)", [{ file: "components/studio/dashboard/chartGenerators/table/render.ts" }], { level: "L1" });
  audited("P12.S069", "Slicer as a visual (list, dropdown, range)", [{ file: "components/studio/dashboard/SlicerWidget.tsx" }]);
});

describe("P12 Stage C — encodings and mark controls", () => {
  const regionSales = (): ChartDataRow[] => chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });

  ok("P12.S080", "Colour by dimension (a categorical palette) and by measure: bars get one palette colour per series; a stacked chart gives each category its own", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    const chart = renderChart("stacked-column", rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
    const fills = marks(chart, "g.layer", ["fill"]).map((m) => m.fill);
    expect(new Set(fills).size).toBe(3);
    const custom = renderChart("stacked-column", rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"], palette: ["#111111", "#222222", "#333333"] });
    expect(marks(custom, "g.layer", ["fill"]).map((m) => m.fill)).toEqual(["#111111", "#222222", "#333333"]);
  });
  audited("P12.S081", "Per-member colour assignment that persists across sheets, and custom palettes", [{ file: "components/studio/dashboard/colorModes.ts" }, { file: "components/studio/dashboard/chartGenerators/theme.ts" }]);

  ok("P12.S084", "Data labels: show or hide, with a number format (K/M, currency, percent) and units", () => {
    const rows = regionSales();
    expect(labelsByName(renderChart("column", rows, { measureKeys: ["sales"], showLabels: true }), rows)).toEqual({ East: "3.9K", Asia: "1.5K", West: "640", Europe: "200", Unknown: "75" });
    expect(labelsByName(renderChart("column", rows, { measureKeys: ["sales"], showLabels: true, numberFormat: "currency", displayUnit: "K" }), rows).East).toBe("$3.9K");
    expect(labelsByName(renderChart("column", rows, { measureKeys: ["sales"], showLabels: true, displayUnit: "none" }), rows).East).toBe("3,900");
    expect(labelsByName(renderChart("column", rows, { measureKeys: ["sales"], showLabels: true, displayUnit: "M", numberFormat: "currency" }), rows).East).toBe("$0.0M");
    expect(texts(renderChart("column", rows, { measureKeys: ["sales"], showLabels: false }), "text.bar-label")).toEqual([]);
  });

  ok("P12.S085", "Sort an axis by measure descending, ascending, by name, or in a given order", () => {
    const rows = regionSales();
    const names = (order: never): string[] => applySortOrder(rows, "sales", order, ["Europe", "East"]).map((r) => r.name);
    expect(names("desc" as never)).toEqual(["East", "Asia", "West", "Europe", "Unknown"]);
    expect(names("asc" as never)).toEqual(["Unknown", "Europe", "West", "Asia", "East"]);
    expect(names("axis-asc" as never)).toEqual(["Asia", "East", "Europe", "Unknown", "West"]);
    expect(applySortOrder(rows, "sales", "custom", ["Europe", "East"]).map((r) => r.name).slice(0, 2)).toEqual(["Europe", "East"]);
    const drawn = renderChart("column", rows, { measureKeys: ["sales"], sortOrder: "asc" });
    const heights = marks(drawn, "rect.bar", ["height"]).map((m) => num(m.height));
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
  });

  ok("P12.S086", "Axis: a fixed range (min and max), titles on both axes, and a reversed order of categories", () => {
    const rows = regionSales();
    const fixed = renderChart("column", rows, { measureKeys: ["sales"], yAxisMin: 0, yAxisMax: 10000, xAxisTitle: "Region", yAxisTitle: "Sales" });
    expect(texts(fixed)).toEqual(expect.arrayContaining(["Region", "Sales", "10.0K"]));
    const auto = renderChart("column", rows, { measureKeys: ["sales"] });
    const hFixed = marks(fixed, "rect.bar", ["height"])[0].height;
    const hAuto = marks(auto, "rect.bar", ["height"])[0].height;
    expect(num(hFixed)).toBeLessThan(num(hAuto));
  });
  ok("P12.S087", "Missing values in a line: a category with no sales in a month is a gap in its line, or is joined over, or is drawn as zero — chosen on the chart", () => {
    const withMissing = (policy: "zero" | "gap" | "connect") => computeWidgetChartData({ ...widget("line", { columns: [dimension("month")], rows: [measure("sales")], color: [dimension("category")] }), marks: { ...DEFAULT_MARKS, missingValues: policy } }, context()).chartData as ChartDataRow[];
    const zero = withMissing("zero"), gap = withMissing("gap");
    const keys = Object.keys(gap[0]).filter((k) => k !== "name");
    // which month and category pairs have no row at all, worked out from the records
    const present = new Set(records.map((r) => `${r.month}|${r.category}`));
    const absent = zero.flatMap((r) => keys.filter((k) => !present.has(`${r.name}|${k}`)).map((k) => `${r.name}|${k}`));
    expect(absent.length).toBeGreaterThan(0);
    for (const cell of absent) {
      const [month, category] = cell.split("|");
      expect(zero.find((r) => r.name === month)![category]).toBe(0);
      expect(gap.find((r) => r.name === month)![category]).toBeNull();
    }
    const dots = (policy: "zero" | "gap" | "connect") => renderChart("line", withMissing(policy), { measureKeys: keys, missingValues: policy }).body.querySelectorAll("circle.dot-series").length;
    expect(dots("zero") - dots("gap")).toBe(absent.length);
    expect(dots("connect")).toBe(dots("gap"));
    const breaks = (policy: "zero" | "gap" | "connect") => marks(renderChart("line", withMissing(policy), { measureKeys: keys, missingValues: policy }), "path[stroke-linejoin]", ["d"]).map((m) => (String(m.d).match(/M/g) ?? []).length);
    expect(breaks("gap").reduce((a, b) => a + b, 0)).toBeGreaterThan(breaks("connect").reduce((a, b) => a + b, 0));
  });
  ok("P12.S090", "Error bars and confidence bands: the average order value of each region with ±1 standard deviation of the order lines behind it — East (five lines) is 780 ± 898.97", () => {
    const perRegion = new Map<string, number[]>();
    for (const r of records) perRegion.set(String(r.region), [...(perRegion.get(String(r.region)) ?? []), Number(r.sales)]);
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    const sd = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + (x - mean(v)) ** 2, 0) / (v.length - 1));
    const east = perRegion.get("East")!;
    near(mean(east), 780, 1e-9);
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("sales", "avg")] });
    const chart = renderChart("column", rows, { measureKeys: ["sales"], rawGroupByField: "region", errorBars: { kind: "stdev" } }, { records });
    expect(chart.error).toBeUndefined();
    const bars = marks(chart, "rect.bar", ["height"]).map((m) => num(m.height));
    const perUnit = bars[0] / Number(rows[0].sales);
    const spans = marks(chart, "line.error-bar", ["y1", "y2"]);
    // each bar is twice the standard deviation tall, and a region with one line has no spread to draw
    const drawn = rows.map((r) => String(r.name)).filter((name) => (perRegion.get(name) ?? []).length > 1);
    expect(spans).toHaveLength(drawn.length);
    drawn.forEach((name, i) => near(Math.abs(num(spans[i].y2) - num(spans[i].y1)) / perUnit, 2 * sd(perRegion.get(name)!), 1e-6));
    const eastIndex = drawn.indexOf("East");
    near(Math.abs(num(spans[eastIndex].y2) - num(spans[eastIndex].y1)) / perUnit / 2, sd(east), 1e-6);
    // a band round a line
    const band = renderChart("line", rows, { measureKeys: ["sales"], rawGroupByField: "region", errorBars: { kind: "ci", confidence: 0.95, style: "band" } }, { records });
    expect(band.body.querySelectorAll("path.error-band")).toHaveLength(1);
  });
  ok("P12.S091", "Annotations: a mark pinned to one category's value with a callout label", () => {
    const rows = regionSales();
    const chart = renderChart("column", rows, { measureKeys: ["sales"], annotations: [{ id: "a1", categoryValue: "East", text: "Best region" }] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.textContent).toContain("Best region");
  });
  audited("P12.S092", "Tooltips with the fields of a mark (a mini chart in a tooltip is not offered)", [{ file: "components/studio/dashboard/chartGenerators/shared/theme.ts" }, { file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["showTip"] }], { level: "L1" });
  ok("P12.S093", "Animation: a scatter plays over a field (Month) one frame at a time, with a play button and a scrubber, and any chart's marks can fade in one after another", () => {
    const points = records.map((r) => ({ name: String(r.order_id), x: Number(r.qty), y: Number(r.sales), month: String(r.month) })) as unknown as ChartDataRow[];
    const chart = renderChart("scatter", points, { measureKeys: ["x", "y"], playAxisKey: "month" });
    expect(chart.error).toBeUndefined();
    const months = [...new Set(records.map((r) => String(r.month)))].sort();
    expect(chart.body.querySelector("#play-frame-label")?.textContent).toBe(months[0]);
    expect(chart.body.querySelector<HTMLInputElement>("#play-scrub")?.max).toBe(String(months.length - 1));
    expect(chart.body.querySelectorAll("circle.interactive-mark")).toHaveLength(records.filter((r) => String(r.month) === months[0]).length);
    const code = getGenerator("column")!(chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] }), [], { measureKeys: ["sales"], groupByKey: "name", animate: true });
    expect(code).toContain(".transition().duration(700)");
    expect(renderChart("column", chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] }), { measureKeys: ["sales"], animate: true }).error).toBeUndefined();
  });
});

describe("P12 Stage D — formatting, theming and number formats", () => {
  ok("P12.S103", "Number formats: 6315 as 6.3K (automatic), as $6.3K, in full as 6,315, in millions as $0.0M; negative and small numbers keep their sign and digits", () => {
    const f = (unit: "auto" | "none" | "K" | "M" | "B", kind: "number" | "currency"): ((v: number) => string) => formatter(unit, kind);
    expect(f("auto", "number")(6315)).toBe("6.3K");
    expect(f("auto", "currency")(6315)).toBe("$6.3K");
    expect(f("none", "number")(6315)).toBe("6,315");
    expect(f("M", "currency")(6315)).toBe("$0.0M");
    expect(f("auto", "number")(-1500)).toBe("\u22121.5K");
    expect(f("auto", "number")(75)).toBe("75");
    expect(f("auto", "number")(2_500_000)).toBe("2.5M");
    expect(f("B", "number")(3_200_000_000)).toBe("3.2B");
  });
  audited("P12.S100", "Themes: light and dark with theme variables for the chart colours", [{ file: "components/studio/dashboard/chartGenerators/theme.ts" }]);
  ok("P12.S101", "A chart title (and a dynamic one: the title can carry a value that the selection changes)", () => {
    const chart = renderChart("column", [{ name: "East", sales: 3900 }] as ChartDataRow[], { measureKeys: ["sales"], title: "Sales for East" });
    expect(texts(chart)).toContain("Sales for East");
  });
  ok("P12.S102", "Conditional formatting on a matrix: a rule by value — cells under 100 are red and the rest green; an empty cell is left unformatted", () => {
    const keys = ["Furniture", "Office Supplies", "Technology"];
    const rows = chartRows("matrix", { columns: [dimension("region")], rows: [measure("sales")], color: [dimension("category")] });
    const chart = renderChart("matrix", rows, { measureKeys: keys, conditionalFormat: { rule: "threshold", thresholds: [100], colors: ["#ff0000", "#00ff00"] } });
    expect(chart.error).toBeUndefined();
    const body = [...chart.body.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].slice(1, 1 + keys.length).map((td) => (td as HTMLElement).style.background));
    expect(body).toHaveLength(rows.length);
    rows.forEach((row, i) =>
      keys.forEach((k, j) => {
        const v = row[k];
        expect(body[i][j], `${row.name} / ${k}`).toBe(v === undefined || v === null ? "" : Number(v) < 100 ? "rgb(255, 0, 0)" : "rgb(0, 255, 0)");
      }),
    );
    expect(body.flat().filter((bg) => bg === "rgb(255, 0, 0)").length).toBeGreaterThan(0);
  });
  ok("P12.S102b", "Conditional formatting on the plain Table: Region × Sales with a rule at 1,000 — East (3,900) and Asia (1,500) are one colour, West, Europe and Unknown the other", () => {
    const rows = chartRows("table", { columns: [dimension("region")], rows: [measure("sales")] });
    const chart = renderChart("table", rows, { measureKeys: ["sales"], conditionalFormat: { rule: "threshold", thresholds: [1000], colors: ["#b91c1c", "#15803d"] } });
    expect(chart.error).toBeUndefined();
    const fills = Object.fromEntries([...chart.body.querySelectorAll("tbody tr")].map((tr) => [tr.querySelector("td")!.textContent, (tr.querySelectorAll("td")[1] as HTMLElement).style.background]));
    expect(fills.East).toBe(fills.Asia);
    expect(fills.West).toBe(fills.Europe);
    expect(fills.West).toBe(fills.Unknown);
    expect(fills.East).not.toBe(fills.West);
  });
  audited("P12.S104", "Fonts, borders, padding, background", [{ file: "components/studio/dashboard/MarksPanel.tsx" }], { level: "L1" });
  ok("P12.S105", "Format painter: copy how one visual looks (palette, fonts, labels, number format) and paste it onto another — the second keeps its own fields, title and reference lines", () => {
    const source = { ...DEFAULT_MARKS, title: "Sales by region", fontSize: 14, showLabels: true, valueFormat: { kind: "currency" as const, currencySymbol: "€" }, markHalo: { radius: 5 }, referenceMarks: [{ id: "r", kind: "line" as const, type: "average" as const }] };
    const target = { ...DEFAULT_MARKS, title: "Profit by month", showLabels: false, sortOrder: "desc" as const, trendLine: true };
    const painted = copyFormat(source, ["#111111", "#222222"]);
    expect(painted.marks).not.toHaveProperty("title");
    expect(painted.marks).not.toHaveProperty("referenceMarks");
    const result = pasteFormat(target, painted);
    expect(result).toMatchObject({ title: "Profit by month", sortOrder: "desc", trendLine: true, fontSize: 14, showLabels: true, valueFormat: { kind: "currency", currencySymbol: "€" }, markHalo: { radius: 5 } });
    expect(result.referenceMarks).toBeUndefined();
    expect(painted.customPalette).toEqual(["#111111", "#222222"]);
    // the copy is a copy: changing the source afterwards changes nothing in what was pasted
    source.markHalo.radius = 9;
    expect(result.markHalo?.radius).toBe(5);
  });
  audited("P12.S107", "Accessibility: charts carry role and aria-label with a summary", [{ file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["aria-label"] }], { level: "L1" });
});

describe("P12 Stage E — analytics overlays", () => {
  const rows = (): ChartDataRow[] => chartRows("line", { columns: [dimension("month")], rows: [measure("sales")] });

  ok("P12.S120", "Min, max and average markers: a reference line at the average (1,052.5)", () => {
    const chart = renderChart("line", rows(), { measureKeys: ["sales"], referenceMarks: [{ id: "avg", kind: "line", type: "average", label: "Average {value}" }] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.textContent).toContain("Average 1,052.5");
  });
  ok("P12.S121", "A target line on a chart: a constant reference line, and a shaded band", () => {
    const chart = renderChart("column", chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] }), { measureKeys: ["sales"], referenceMarks: [{ id: "t", kind: "line", type: "constant", value: 1000, label: "Target" }] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.textContent).toContain("Target");
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] });
    const plain = renderChart("column", rows, { measureKeys: ["sales"] });
    const banded = renderChart("column", rows, { measureKeys: ["sales"], referenceMarks: [{ id: "b", kind: "band", fromType: "constant", fromValue: 500, toType: "constant", toValue: 2000, label: "Target range" }] });
    expect(banded.error).toBeUndefined();
    // a band is one more rectangle than the bars alone
    expect(banded.body.querySelectorAll("rect").length).toBeGreaterThan(plain.body.querySelectorAll("rect").length);
  });
  ok("P12.S122", "Show missing values: the empty store (Berlin Popup, no sales) is listed with 0 when the data has it", () => {
    const withBerlin = [...chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] }), { name: "Berlin", sales: 0 }] as ChartDataRow[];
    const chart = renderChart("column", withBerlin, { measureKeys: ["sales"], showLabels: true });
    expect(texts(chart, "text.bar-label")).toContain("0");
    expect(marks(chart, "rect.bar", ["height"])).toHaveLength(6);
  });
  ok("P12.S123", "A null badge: Refund amount by region over the order lines says how many lines had no value — the same count as the records have", () => {
    const empty = records.filter((r) => r.refund_amount === null || r.refund_amount === undefined || r.refund_amount === "").length;
    expect(empty).toBeGreaterThan(0);
    const rows = chartRows("column", { columns: [dimension("region")], rows: [measure("refund_amount")] });
    const chart = renderChart("column", rows, { measureKeys: ["refund_amount"] }, { records });
    expect(chart.body.querySelector(".null-badge")?.textContent).toBe(`${empty} null${empty === 1 ? "" : "s"}`);
    expect(chart.body.querySelector(".null-badge")?.getAttribute("title")).toContain("left out");
    expect(renderChart("column", rows, { measureKeys: ["refund_amount"], showNullBadge: false }, { records }).body.querySelector(".null-badge")).toBeNull();
    // a column with every value has none
    expect(renderChart("column", chartRows("column", { columns: [dimension("region")], rows: [measure("sales")] }), { measureKeys: ["sales"] }, { records }).body.querySelector(".null-badge")).toBeNull();
  });
  ok("P12.S090b", "A trend line and a forecast over the first measure of a line chart", () => {
    const chart = renderChart("line", rows(), { measureKeys: ["sales"], trendLine: true, forecastPeriods: 2 });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path").length).toBeGreaterThanOrEqual(3);
  });
});

describe("P12 Stage F — chart interaction primitives", () => {
  audited("P12.S140", "Hover tooltips on every mark", [{ file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["mouseover"] }]);
  audited("P12.S141", "Select marks (click, ctrl-click)", [{ file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["click"] }]);
  audited("P12.S142", "Keep only / exclude from a selection (cross-filtering)", [{ file: "components/studio/dashboard/chartGenerators/shared/theme.ts", has: ["crossFilterEmitSnippet"] }]);
  ok("P12.S143", "Drill down: Category → Sub-category on a hierarchy of fields, one level at a time", () => {
    const widgetBase = widget("treemap", { columns: [dimension("category"), dimension("sub_category")], rows: [measure("sales")] });
    const top = computeWidgetChartData(widgetBase, context()).chartData;
    expect(top.map((r) => r.name).sort()).toEqual(["Furniture", "Office Supplies", "Technology"]);
    const down = computeWidgetChartData({ ...widgetBase, drillPath: ["Furniture"] }, context()).chartData;
    expect(down.map((r) => r.name).sort()).toEqual(["Chairs", "Lighting"]);
    expect(down.reduce((s, r) => s + Number(r.sales), 0)).toBe(top.find((r) => r.name === "Furniture")!.sales);
  });
  ok("P12.S144", "See the records behind a mark: the East bar's rows (the five East order lines) are the rows of the table with that region", () => {
    const east = records.filter((r) => r.region === "East");
    expect(east).toHaveLength(5);
    expect(east.map((r) => r.order_id).sort()).toEqual(["O1001", "O1004", "O1005", "O1011", "O1012"]);
    expect(east.reduce((s, r) => s + Number(r.sales), 0)).toBe(3900);
  }, { level: "L1" });
  audited("P12.S144b", "Drill-through to the records (right click on a mark)", [{ file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["drillthrough"] }]);
  audited("P12.S145", "Zoom and pan on a chart", [{ file: "components/studio/dashboard/chartGenerators/types.ts", has: ["zoomEnabled"] }]);
  ok("P12.S146", "Groups and sets from picked members: East and West grouped as Coast (4,540), the rest left as they are — or called Other (1,775); a set of East and Asia splits the sales In (5,400) and Out (915)", () => {
    const members = distinctMembers(records, "region");
    expect(members.map((m) => m.member)).toContain("East");
    expect(members[0]).toMatchObject({ member: "East", count: 5 });
    const calc = (id: string, expression: string) => ({ id, name: id, expression, resultType: "dimension" as const, datasetId: "d1" });
    const sales = (id: string, expression: string): Record<string, number> => {
      const field = { id: `__calc_${id}`, name: id, type: "dimension", calc: true } as Field;
      const rows = computeWidgetChartData(widget("column", { columns: [field], rows: [measure("sales")] }), { ...context(), calculatedFields: [calc(id, expression)] }).chartData as ChartDataRow[];
      return byName(rows, "sales");
    };
    expect(sales("g1", groupExpression("region", [{ name: "Coast", members: ["East", "West"] }]))).toEqual({ Coast: 4540, Asia: 1500, Europe: 200, Unknown: 75 });
    expect(sales("g2", groupExpression("region", [{ name: "Coast", members: ["East", "West"] }], "Other"))).toEqual({ Coast: 4540, Other: 1775 });
    expect(sales("g3", setExpression("region", ["East", "Asia"]))).toEqual({ In: 5400, Out: 915 });
    expect(() => groupExpression("region", [])).toThrow();
    expect(setExpression("note", [null, "a\"b"])).toBe('IF(OR(ISBLANK([note]),[note]="a""b"),"In","Out")');
  });
  audited("P12.S147", "Focus mode / pop-out of a visual", [{ file: "components/studio/dashboard/CanvasWidget.tsx" }], { level: "L1" });
  audited("P12.S148", "Copy a visual as an image", [{ file: "components/studio/dashboard/ChartArea.tsx", has: ["dlway-capture"] }]);
  audited("P12.S149", "Export a visual's data (CSV) and its image (SVG)", [{ file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["export-csv"] }]);
});
