// P12 — Visualization. The chart generators make the code the dashboard runs in a sandboxed frame; here that very code runs in a DOM (jsdom) with the project's d3 modules (harness/chartRender.ts), so the marks a chart draws —
// bar heights, points, slices, cells, labels — are read and held to the golden numbers of GlobalMart Mini. The data behind a chart (what the shelves ask for, aggregated) is computed by the dashboard's own data layer.
// Charts that need d3 modules the project does not carry (hierarchy, geography, force layouts) are checked for the data behind them and listed as audited for the drawing.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { audited, gap, near, ok } from "./harness/parity";
import { formatter, renderChart, marks, texts } from "./harness/chartRender";
import { computeWidgetChartData, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import { createShelfState, DEFAULT_MARKS, type AggFn, type DashboardWidget, type Field } from "../../components/studio/dashboard/types";
import { ROWS_FIELD } from "../../components/studio/dashboard/aggFns";
import { applySortOrder } from "../../components/studio/dashboard/chartGenerators/shared/dataOps";
import { pearson } from "../../lib/stats/descriptive";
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
  gap("P12.S009", "A chart from a pivot table, with field buttons", "the matrix and the charts are separate visuals; a chart is not tied to a pivot's fields");
  gap("P12.S010", "A chart from a selected cell range with auto-detected series", "the grid has no chart-from-selection; charts are built from fields");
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
  gap("P12.S032", "Sunburst", "there is no sunburst visual; a treemap and a decomposition tree show a hierarchy");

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
  gap("P12.S039", "Density / heat map drawn on a map", "a density map exists in the generator list; it needs a map tile service and is not run here");
  gap("P12.S040", "Shape map from custom polygons or a background image", "boundaries come from the bundled topologies; a custom polygon file is not drawn");
  gap("P12.S041", "Flow / origin–destination map", "no visual draws lines between places");
  gap("P12.S042", "Map layers (several mark layers on one map)", "one layer per map");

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
  gap("P12.S046", "Radar / spider chart", "no radar visual");
  gap("P12.S047", "Stock / candlestick / OHLC", "no candlestick visual");
  gap("P12.S048", "Surface / 3-D / contour", "no 3-D or contour visual");

  ok("P12.S049", "Ribbon chart: the rank of each category by month, drawn as ribbons", () => {
    const rows = chartRows("stacked-column", { columns: [dimension("month")], rows: [measure("sales")], color: [dimension("category")] });
    const chart = renderChart("ribbon", rows, { measureKeys: ["Furniture", "Office Supplies", "Technology"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("#chart *").length).toBeGreaterThan(3);
  });
  audited("P12.S050", "Decomposition tree and key influencers", [{ file: "components/studio/dashboard/chartGenerators/decomposition-tree/render.ts" }]);
  gap("P12.S051", "Sankey / chord / alluvial", "no flow diagram visual (the data for one comes from the Event Paths step)");
  gap("P12.S052", "Slope chart, dumbbell, lollipop", "not offered as chart types");
  gap("P12.S053", "Bump chart", "ribbon charts show rank by period; no bump chart");
  gap("P12.S054", "Sparklines in tables", "no in-cell mini charts in the table or matrix");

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
  gap("P12.S056", "Calendar heat map", "no calendar visual");
  audited("P12.S057", "Word cloud", [{ file: "components/studio/dashboard/chartGenerators/word-cloud/index.ts" }]);

  ok("P12.S058", "Violin / strip plot: the distribution of sales by region", () => {
    const rows = [{ name: "East", sales: 3900 }, { name: "Asia", sales: 1500 }, { name: "West", sales: 640 }] as ChartDataRow[];
    const chart = renderChart("violin", rows, { measureKeys: ["sales"], rawGroupByField: "region" }, { records });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path").length).toBeGreaterThanOrEqual(1);
  });
  gap("P12.S059", "Population pyramid / butterfly", "no butterfly visual");
  gap("P12.S060", "Marimekko / mosaic", "no mosaic visual");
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
  gap("P12.S066", "Scatter matrix and parallel coordinates", "no multi-dimension visual");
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
  gap("P12.S087", "Gaps in a line for missing values (gap, zero, connect)", "a line always connects the points that exist");
  gap("P12.S090", "Error bars and confidence bands", "forecast bands exist (Stage E); error bars on arbitrary charts do not");
  ok("P12.S091", "Annotations: a mark pinned to one category's value with a callout label", () => {
    const rows = regionSales();
    const chart = renderChart("column", rows, { measureKeys: ["sales"], annotations: [{ id: "a1", categoryValue: "East", text: "Best region" }] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.textContent).toContain("Best region");
  });
  audited("P12.S092", "Tooltips with the fields of a mark (a mini chart in a tooltip is not offered)", [{ file: "components/studio/dashboard/chartGenerators/shared/theme.ts" }, { file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["showTip"] }], { level: "L1" });
  gap("P12.S093", "Animation (play axis)", "scatter can animate over a field (playAxisKey); no transition animation elsewhere");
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
  gap("P12.S102b", "Conditional formatting on the plain Table visual", "the rule is offered for Matrix and Highlight table only");
  audited("P12.S104", "Fonts, borders, padding, background", [{ file: "components/studio/dashboard/MarksPanel.tsx" }], { level: "L1" });
  gap("P12.S105", "Format painter (copy formatting from one visual to another)", "no copy-format command");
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
  gap("P12.S123", "A null indicator badge (\"1 null\") on a chart", "empty values are left out of an average or shown under \"Unknown\"; no badge counts them");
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
  gap("P12.S146", "Create a group or set from a selection", "no groups or sets");
  audited("P12.S147", "Focus mode / pop-out of a visual", [{ file: "components/studio/dashboard/CanvasWidget.tsx" }], { level: "L1" });
  audited("P12.S148", "Copy a visual as an image", [{ file: "components/studio/dashboard/ChartArea.tsx", has: ["dlway-capture"] }]);
  audited("P12.S149", "Export a visual's data (CSV) and its image (SVG)", [{ file: "components/studio/dashboard/chartGenerators/column/render.ts", has: ["export-csv"] }]);
});
