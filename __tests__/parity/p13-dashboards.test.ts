// P13 — Dashboards, interactivity & storytelling. A dashboard is state (pages, widgets, filters, a cross-filter, slicer selections, bookmarks, parameters) and the numbers its widgets draw from that state. Here the state is set up the
// way the screen sets it, the dashboard's own data layer (effectiveConditionsFor → computeWidgetChartData) works out each widget's numbers from GlobalMart Mini, and they are held to the golden values; what a click, a bookmark or a
// story step does to the state is run through the same functions the component calls (dashboard/interactions.ts); and the chart frames are run in a DOM (harness/chartRender.ts) to see what a click on a mark sends to the page.
// What lives only inside the React component (menus, the layout surface, the slicer controls) is listed as audited, and what the tool does not have as a gap.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, scalar } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { audited, gap, near, ok, MONEY, RATIO } from "./harness/parity";
import { renderChart, texts, marks } from "./harness/chartRender";
import { asMap, calculated, calculatedField, card, chart, condition, conditionsOf, dataset, dimension, handSum, measure, recordsOf, round, slicer, total, widget, type Scene } from "./harness/dashboardScene";
import { conditionsForWidget, getDistinctValues, slicerRecords } from "../../components/studio/dashboard/filterEngine";
import { applyBookmarkToPages, bookmarkOfPage, drillthroughCondition, drillthroughTargets, nextCrossFilter, storyStep, withoutDrillthrough } from "../../components/studio/dashboard/interactions";
import { CANVAS_PRESETS, DEFAULT_CANVAS, clampCanvasSize, fitWidgetsToCanvas, fitZoom, presetIdFor } from "../../components/studio/dashboard/canvasView";
import { applyParameterTemplate, createDashboardPage, type CrossFilterState, type DashboardBookmark, type DashboardPage, type DashboardParameter, type DashboardStory, type DashboardWidget, type Field, type FilterCondition } from "../../components/studio/dashboard/types";
import { ROWS_FIELD } from "../../components/studio/dashboard/aggFns";
import { computeMovingAverage } from "../../components/studio/dashboard/chartGenerators/shared/trend";
import { evaluateRules } from "../../lib/pipelines/data/validateRules";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
let enriched: Enriched;
let targetTotal: number;
let orderRows: { headers: string[]; rows: (string | number | boolean | null)[][] };
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  dataset.records = recordsOf(enriched.df);
  targetTotal = Number(await scalar(engine, `SELECT SUM("2024-Q1") + SUM("2024-Q2") FROM ${t.targets}`));
  const all = await engine.query(`SELECT * FROM ${t.orders}`);
  orderRows = { headers: all.columns.map((c) => c.name), rows: all.rows as (string | number | boolean | null)[][] };
}, 120_000);
afterAll(async () => {
  await engine.close();
});

// ── the way a dashboard is put together ────────────────────────────────────────────────────────────────────────────
const regionBars = widget("w-region", "column", { columns: [dimension("region")], rows: [measure("sales")] });
const monthLine = widget("w-month", "line", { columns: [dimension("month")], rows: [measure("sales")] });

/** A click on a mark in a chart frame: what the frame sends up to the page. */
async function clickMark(chartDom: ReturnType<typeof renderChart>, selector: string, index: number): Promise<Record<string, unknown>[]> {
  const win = chartDom.body.ownerDocument.defaultView as unknown as Window & typeof globalThis;
  const received: Record<string, unknown>[] = [];
  win.addEventListener("message", (e: MessageEvent) => {
    if (e.data && typeof e.data === "object" && (e.data as { source?: string }).source === "dlway-chart") received.push(e.data as Record<string, unknown>);
  });
  chartDom.body.querySelectorAll(selector)[index].dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  return received;
}

// ── Stage A — layout ───────────────────────────────────────────────────────────────────────────────────────────────
describe("P13 Stage A — layout & containers", () => {
  ok("P13.S001", "A page has a size: presets (16:9 is 1280 × 720, letter portrait 816 × 1056) or a custom one kept inside the limits; a new page is 16:9, and the view zooms to fit the window", () => {
    expect(CANVAS_PRESETS.find((p) => p.id === "16:9")?.size).toEqual({ width: 1280, height: 720 });
    expect(CANVAS_PRESETS.find((p) => p.id === "letter")?.size).toEqual({ width: 816, height: 1056 });
    expect(clampCanvasSize({ width: 100, height: 99999 })).toEqual({ width: 320, height: 4000 });
    expect(presetIdFor({ width: 1280, height: 720 })).toBe("16:9");
    expect(presetIdFor({ width: 1000, height: 600 })).toBe("custom");
    expect(createDashboardPage("Executive Overview").canvas).toEqual(DEFAULT_CANVAS);
    // a window 640 × 360 wide inside its padding shows a 1280 × 720 page at half size; a roomy window never enlarges it
    expect(fitZoom({ width: 688, height: 408 }, DEFAULT_CANVAS)).toBeCloseTo(0.5, 5);
    expect(fitZoom({ width: 4000, height: 4000 }, DEFAULT_CANVAS)).toBe(1);
  });
  gap("P13.S001b", "Automatic and range page sizes (the page follows the window)", "a page has one fixed size; only the view zooms to fit it");

  ok("P13.S002", "Visuals are floating objects placed anywhere on the page; making the page smaller pulls each one back inside it", () => {
    const placed = [{ x: 1200, y: 700, width: 400, height: 300 }, { x: 10, y: 10, width: 200, height: 100 }];
    const { widgets, moved } = fitWidgetsToCanvas(placed, DEFAULT_CANVAS);
    expect(moved).toBe(1);
    expect(widgets[0]).toEqual({ x: 880, y: 420, width: 400, height: 300 });
    expect(widgets[1]).toBe(placed[1]);
  });
  gap("P13.S002b", "Tiled layout, z-order commands, snap-to-grid, align and distribute tools", "visuals are dragged and resized freely; there is no grid, no tiled mode and no alignment tools");
  gap("P13.S003", "Layout containers (horizontal / vertical) that distribute evenly and reflow", "no container objects");
  gap("P13.S004", "Group visuals, a selection pane, layer visibility", "no grouping and no layers list");
  audited("P13.S005", "A Button visual that jumps to a bookmark (page, filters, selection) is the navigation button", [{ file: "components/studio/dashboard/CanvasWidget.tsx", has: ["buttonBookmarkId", "onApplyBookmark"] }, { file: "components/studio/chart-registry/index.ts", has: ['key: "button"'] }], { level: "L1" });
  gap("P13.S005b", "Text boxes, images, shapes, web page objects, spacers and download buttons", "a dashboard holds charts, slicers and buttons; titles belong to a chart and there are no free text or image objects");
  gap("P13.S007", "A phone layout that shows three KPIs and the trend only", "one layout per page");
  audited("P13.S008", "Custom visuals written in D3 code and a template library stand in for dashboard extensions", [{ file: "components/studio/d3-templates/index.ts" }, { file: "components/studio/dashboard/ChartArea.tsx", has: ["buildD3Iframe"] }], { level: "L1" });
  gap("P13.S009", "A button that shows or hides a container (a collapsible filter panel)", "bookmarks keep filters and selection, not what is visible");
  gap("P13.S010", "Dashboard templates", "no template library for whole dashboards");
});

// ── Stage B — filtering ────────────────────────────────────────────────────────────────────────────────────────────
describe("P13 Stage B — filtering", () => {
  ok("P13.S020", "Filter scopes: a visual filter changes that visual only, a page filter every visual on the page, an all-pages (report) filter every page — non-cancelled sales 6115, East and Asia in one bar chart", () => {
    const visual = condition({ field: "region", op: "in", values: ["East", "Asia"], scope: "visual", widgetId: "w-region" });
    const scene: Scene = { widgets: [regionBars, monthLine], page: [visual] };
    expect(asMap(chart(regionBars, scene), "sales")).toEqual({ East: 3900, Asia: 1500 });
    expect(total(chart(monthLine, scene), "sales")).toBe(6315);
    const report = condition({ field: "status", op: "not_in", values: ["Cancelled"], scope: "all_pages" });
    expect(card(measure("sales"), { global: [report] })).toBe(6115);
    const page = condition({ field: "region", op: "in", values: ["East"] });
    expect(total(chart(monthLine, { widgets: [monthLine], page: [page], global: [report] }), "sales")).toBe(3900);
    // the filters one visual receives are the all-pages ones, then the page's, then its own
    expect(conditionsForWidget("w-region", [visual, page], [report]).map((c) => c.scope)).toEqual(["all_pages", "visual", "page"]);
    expect(conditionsForWidget("w-month", [visual, page], [report]).map((c) => c.scope)).toEqual(["all_pages", "page"]);
  });
  gap("P13.S020b", "Filter scopes 'selected sheets' and 'all using related data sources'", "a filter is for one visual, the page or all pages");

  ok("P13.S021", "Filter types: pick values, exclude values, contains (any case), and Top N by a measure — the top two regions by sales are East and Asia", () => {
    const run = (conds: FilterCondition[], fields = { columns: [dimension("region")], rows: [measure("sales")] }) => chart(widget("w", "column", fields), { page: conds });
    expect(Object.keys(asMap(run([condition({ field: "region", op: "in", values: ["East", "West"] })]), "sales")).sort()).toEqual(["East", "West"]);
    expect(Object.keys(asMap(run([condition({ field: "region", op: "not_in", values: ["Unknown"] })]), "sales")).sort()).toEqual(["Asia", "East", "Europe", "West"]);
    const byProduct = { columns: [dimension("product_name")], rows: [measure("sales")] };
    expect(asMap(run([condition({ field: "product_name", op: "contains", values: ["mouse"] })], byProduct), "sales")).toEqual({ "Wireless Mouse": 300 });
    const top2 = run([condition({ field: "region", op: "top_n", topN: 2, topNMeasure: "sales" })]);
    expect(top2.map((r) => r.name)).toEqual(["East", "Asia"]);
    expect(asMap(top2, "sales")).toEqual({ East: 3900, Asia: 1500 });
  });
  gap("P13.S021b", "Filter types starts with, is blank, relative date, relative time, wildcard and a condition on another field", "the conditions are is-one-of, is-not, contains, comparisons on a measure and Top N");

  ok("P13.S022", "A Region slicer set to East filters every other visual on the page: the Sales card shows 3900; two regions add up (East + Asia 5400); a range slicer on a measure picks rows between its two ends", () => {
    const sales = widget("k", "card", { rows: [measure("sales")] });
    const east = slicer("s-region", dimension("region"), ["East"]);
    expect(card(measure("sales"), { widgets: [sales, east] }, "k")).toBe(3900);
    expect(card(measure("sales"), { widgets: [sales, slicer("s-region", dimension("region"), ["East", "Asia"], { slicerStyle: "tile" })] }, "k")).toBe(5400);
    // the slicer does not filter itself: it still lists every region
    expect(conditionsOf(east, { widgets: [sales, east] })).toEqual([]);
    const qtyRange = slicer("s-qty", measure("qty"), [1, 2]);
    expect(card(measure("sales"), { widgets: [sales, qtyRange] }, "k")).toBe(handSum("sales", (r) => Number(r.qty) >= 1 && Number(r.qty) <= 2));
  });
  gap("P13.S022b", "Dropdown, hierarchy and relative-date slicers, single-select mode and a Select all box", "slicers are a checkbox list or tiles, with a search box, or a range slider for a measure");

  ok("P13.S023", "A slicer on the Month field with February and March ticked gives Sales 2730", () => {
    const sales = widget("k", "card", { rows: [measure("sales")] });
    expect(card(measure("sales"), { widgets: [sales, slicer("s-month", dimension("month"), ["2024-02", "2024-03"])] }, "k")).toBe(2730);
  }, { level: "L1" });
  gap("P13.S023b", "A timeline slicer: drag over a time bar to choose a date range", "dates are picked as a list of months, not on a time bar");
  gap("P13.S024", "Slicers synced across pages", "a slicer filters its own page; an all-pages filter in the Filters well is the only way across pages");

  ok("P13.S025", "A Segment slicer set to 'only relevant values' after Region = Europe lists only Corporate; the default lists every segment in the table", () => {
    const region = slicer("s-region", dimension("region"), ["Europe"]);
    const relevant = slicer("s-segment", dimension("segment"), [], { slicerRelevantOnly: true });
    const everything = slicer("s-segment", dimension("segment"), []);
    const scene = (segment: DashboardWidget): Scene => ({ widgets: [region, segment] });
    expect(getDistinctValues(slicerRecords(relevant, dataset.records, conditionsOf(relevant, scene(relevant))), "segment")).toEqual(["Corporate"]);
    expect(getDistinctValues(slicerRecords(everything, dataset.records, conditionsOf(everything, scene(everything))), "segment").sort()).toEqual(["Consumer", "Corporate", "Home Office", "Unknown"]);
  });
  gap("P13.S025b", "Quick-filter display modes: single-value list / dropdown / slider, custom list, wildcard match, 'all values in context'", "a slicer is one control (list or tiles) with a search box");

  ok("P13.S026", "Context: Top 1 product within Region = West is Office Chair (540) — the region filter is applied to the rows first, the Top N is worked out on what is left", () => {
    const products = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    const rows = chart(products, { page: [condition({ field: "region", op: "in", values: ["West"] }), condition({ field: "product_name", op: "top_n", topN: 1, topNMeasure: "sales" })] });
    expect(asMap(rows, "sales")).toEqual({ "Office Chair": 540 });
  });
  gap("P13.S026b", "Choose the order of filters: a Top N worked out first on all data, then the region filter (an empty view, Laptop Pro 14 removed)", "row filters always run before Top N, as context filters do; there is no way to rank first");
  gap("P13.S027", "Data-source filters and extract filters on the dashboard", "a dataset is filtered with a Filter rows step in Data Hub; the dashboard filters are visual, page and all pages");

  ok("P13.S028", "Cascading filters: with Category = Furniture chosen, a Sub-category slicer set to relevant values lists Chairs and Lighting only", () => {
    const category = slicer("s-category", dimension("category"), ["Furniture"]);
    const sub = slicer("s-sub", dimension("sub_category"), [], { slicerRelevantOnly: true });
    const offered = getDistinctValues(slicerRecords(sub, dataset.records, conditionsOf(sub, { widgets: [category, sub] })), "sub_category").sort();
    expect(offered).toEqual(["Chairs", "Lighting"]);
    // and the chain goes on: Chairs chosen narrows a chart of products to Office Chair
    const chosen = slicer("s-sub", dimension("sub_category"), ["Chairs"], { slicerRelevantOnly: true });
    const products = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    expect(Object.keys(asMap(chart(products, { widgets: [category, chosen, products] }), "sales"))).toEqual(["Office Chair"]);
  });

  ok("P13.S029", "Filter on a measure: customers whose total Sales is above 1000 are C004 (2380), C001 (1520) and C003 (1350) — the total of the bar, not each order line", () => {
    const customers = widget("w", "column", { columns: [dimension("cust_id")], rows: [measure("sales")] });
    const rows = chart(customers, { page: [condition({ field: "sales", fieldType: "measure", op: "gt", numValue: 1000 })] });
    expect(rows.map((r) => [r.name, r.sales]).sort((a, b) => Number(b[1]) - Number(a[1]))).toEqual([["C004", 2380], ["C001", 1520], ["C003", 1350]]);
    // a filter on a measure the chart does not show still picks rows (order lines with qty above 5)
    const regionsByQty = chart(regionBars, { page: [condition({ field: "qty", fieldType: "measure", op: "gt", numValue: 5 })] });
    expect(total(regionsByQty, "sales")).toBe(handSum("sales", (r) => Number(r.qty) > 5));
  });
  gap("P13.S030", "Locked and hidden filters that viewers cannot change", "every filter can be changed by whoever opens the dashboard");
  gap("P13.S031", "An Apply button that holds filter changes until pressed", "filters apply at once");
  gap("P13.S032", "Filters remembered for each viewer", "the dashboard (with its filters) is saved with the project; there are no per-viewer views");
  gap("P13.S033", "Filter by URL parameters (?Region=East)", "a dashboard has no address parameters");
});

// ── Stage C — interactions between visuals ────────────────────────────────────────────────────────────────────────
describe("P13 Stage C — interactions", () => {
  ok("P13.S040", "Clicking East in the region bars filters the line chart to East by month — Jan 1200, Feb 50, Mar 2280, Jun 370 — while the bars keep every region; clicking East again clears it", () => {
    const first = nextCrossFilter(null, { field: "region", value: "East", widgetId: "w-region" });
    expect(first).toEqual({ field: "region", value: "East", sourceWidgetId: "w-region" });
    const scene: Scene = { widgets: [regionBars, monthLine], crossFilter: first };
    expect(asMap(chart(monthLine, scene), "sales")).toEqual({ "2024-01": 1200, "2024-02": 50, "2024-03": 2280, "2024-06": 370 });
    expect(Object.keys(asMap(chart(regionBars, scene), "sales"))).toHaveLength(5);
    expect(nextCrossFilter(first, { field: "region", value: "East", widgetId: "w-region" })).toBeNull();
    expect(nextCrossFilter(first, { field: "region", value: "Asia", widgetId: "w-region" })?.value).toBe("Asia");
  });
  gap("P13.S040b", "Cross-highlight, and a setting for each pair of visuals (filter / highlight / none)", "a click always filters the other visuals; only slicers can be switched off for a visual");
  gap("P13.S040c", "Months with no sales (April, May for East) drawn as zero", "a month with no rows is not on the axis");

  ok("P13.S041", "A click on a bar sends the page a cross-filter on the field the bars are grouped by, and the page applies it to the other visuals", async () => {
    const rows = chart(regionBars) as ChartDataRow[];
    const drawn = renderChart("bar", rows, { measureKeys: ["sales"], rawGroupByField: "region", widgetId: "w-region" });
    expect(drawn.error).toBeUndefined();
    const east = rows.findIndex((r) => r.name === "East");
    const sent = await clickMark(drawn, "rect.bar", east);
    expect(sent).toEqual([{ source: "dlway-chart", type: "cross-filter", field: "region", value: "East", widgetId: "w-region" }]);
    const state = nextCrossFilter(null, { field: String(sent[0].field), value: sent[0].value as string, widgetId: String(sent[0].widgetId) });
    expect(conditionsOf(monthLine, { widgets: [regionBars, monthLine], crossFilter: state })).toMatchObject([{ field: "region", op: "in", values: ["East"] }]);
  }, { level: "L1" });
  gap("P13.S041b", "Filter action settings: source and target sheets, run on hover or from a menu, what happens when the selection is cleared", "one kind of filter action: a click filters all other visuals on the page");
  gap("P13.S042", "Highlight action", "no highlight (a clicked bar is outlined; other visuals are filtered, not dimmed)");

  ok("P13.S043", "URL action: with https://crm/customer/{field} set, a click on customer C001 sends the page that address with the customer filled in, instead of cross-filtering", async () => {
    const customers = widget("w", "column", { columns: [dimension("cust_id")], rows: [measure("sales")] });
    const rows = chart(customers) as ChartDataRow[];
    const drawn = renderChart("bar", rows, { measureKeys: ["sales"], rawGroupByField: "cust_id", widgetId: "w", urlAction: "https://crm/customer/{field}" });
    expect(drawn.error).toBeUndefined();
    const sent = await clickMark(drawn, "rect.bar", rows.findIndex((r) => r.name === "C001"));
    expect(sent).toEqual([{ source: "dlway-chart", type: "url-action", url: "https://crm/customer/C001", widgetId: "w" }]);
  });
  gap("P13.S043b", "URL action placeholders for other fields of the clicked row", "the address takes the value of the clicked mark only");
  audited("P13.S044", "Go-to-page action: a Button applies a bookmark taken on another page, which opens that page", [{ file: "components/studio/Dashboard.tsx", has: ["onApplyBookmark={applyBookmark}", "setActivePageId(b.pageId)"] }, { file: "components/studio/dashboard/CanvasWidget.tsx", has: ["buttonBookmarkId"] }], { level: "L1" });
  gap("P13.S045", "Parameter actions: clicking a month sets a parameter that moves a reference line", "a click cross-filters; it cannot set a parameter");
  gap("P13.S046", "Set actions: clicking regions builds a set used for in/out colouring", "no sets");
  gap("P13.S047", "Asymmetric drill-down (expand only Furniture)", "a visual drills one path at a time");
  gap("P13.S048", "Multi-select by Ctrl-click across visuals", "a click selects one mark; several values are picked in a slicer");
  gap("P13.S049", "Associative selection states (selected / possible / excluded / alternative) on a dashboard", "the semantic model works them out (P07.S106) but a dashboard filters its visuals and does not grey out values; slicers show every value, or only the values left by the other filters when that is set (P13.S025)");
  gap("P13.S050", "A bar listing the current selections, with a clear button", "each slicer has its own Clear; there is no summary of the selections on the page");
});

// ── Stage D — drill & navigation ───────────────────────────────────────────────────────────────────────────────────
describe("P13 Stage D — drill & navigation", () => {
  const hierarchy = (drillPath?: string[]) => widget("w", "column", { columns: [dimension("region"), dimension("category")], rows: [measure("sales")] }, { drillPath });

  ok("P13.S060", "Drill down and up: Region → Category, drilled into East shows Technology 3480, Furniture 320, Office Supplies 100, and drilling up shows the regions again", () => {
    expect(asMap(chart(hierarchy()), "sales")).toEqual({ East: 3900, West: 640, Asia: 1500, Europe: 200, Unknown: 75 });
    const east = hierarchy(["East"]);
    expect(asMap(chart(east), "sales")).toEqual({ Technology: 3480, Furniture: 320, "Office Supplies": 100 });
    expect(asMap(chart(hierarchy([])), "sales")).toEqual(asMap(chart(hierarchy()), "sales"));
  });
  gap("P13.S060b", "Expand all down one level, and a drill mode switch", "drilling is by clicking a bar, one value at a time");

  ok("P13.S061", "Drill-through: right-clicking customer C001 offers the Customer 360 page, which opens filtered to C001 — 3 orders, Sales 1520 — and going back removes the filter", () => {
    const overview = { ...createDashboardPage("Executive Overview"), id: "overview" };
    const detail = { ...createDashboardPage("Customer 360"), id: "c360", drillthroughFields: ["cust_id"] };
    expect(drillthroughTargets([overview, detail], "cust_id", "overview").map((p) => p.name)).toEqual(["Customer 360"]);
    expect(drillthroughTargets([overview, detail], "region", "overview")).toEqual([]);
    const orders = widget("w-orders", "column", { columns: [dimension("order_id")], rows: [measure("sales")] });
    const pageFilters = [drillthroughCondition("dt", "cust_id", "C001")];
    const rows = chart(orders, { page: pageFilters });
    expect(asMap(rows, "sales")).toEqual({ O1001: 1200, O1004: 50, O1012: 270 });
    expect(card(measure("sales"), { page: pageFilters })).toBe(1520);
    const back = withoutDrillthrough(pageFilters, { field: "cust_id", value: "C001" });
    expect(back).toEqual([]);
    expect(card(measure("sales"), { page: back })).toBe(6315);
  });
  gap("P13.S061b", "Drill-through that keeps the filters of the source page, and drill-through across reports", "the target page gets the clicked value only");
  gap("P13.S062", "A tooltip page: a chart shown when pointing at a mark", "tooltips are text");

  ok("P13.S063", "Bookmarks keep a page's filters, cross-filter and slicer selections: replaying one puts the page back (East 3900), and a slicer the bookmark was taken without is cleared", () => {
    const sales = widget("k", "card", { rows: [measure("sales")] });
    const page = (selection: (string | number)[], cross: CrossFilterState | null, filters: FilterCondition[] = []): DashboardPage => ({ ...createDashboardPage("Sales Explorer"), id: "p1", widgets: [sales, slicer("s-region", dimension("region"), selection)], crossFilter: cross, filterConditions: filters });
    const numbers = (p: DashboardPage): number => card(measure("sales"), { widgets: p.widgets, page: p.filterConditions, crossFilter: p.crossFilter }, "k");
    const untouched: DashboardPage = { ...page([], null), widgets: [sales, { ...slicer("s-region", dimension("region"), []), sliceSelection: undefined }] };
    const clean = bookmarkOfPage("b-all", "All regions", untouched, null);
    const eastPage = page(["East"], null);
    const east = bookmarkOfPage("b-east", "East", eastPage, "k");
    expect(east).toMatchObject({ name: "East", pageId: "p1", sliceSelections: { "s-region": ["East"] }, selectedWidgetId: "k" });
    expect(numbers(eastPage)).toBe(3900);
    // moving between bookmarks moves the page between the two states
    const afterEast = applyBookmarkToPages([untouched], east);
    expect(numbers(afterEast[0])).toBe(3900);
    const afterAll = applyBookmarkToPages(afterEast, clean);
    expect(numbers(afterAll[0])).toBe(6315);
    // a cross-filter and a page filter come back too
    const crossed = bookmarkOfPage("b-x", "Asia by click", page([], { field: "region", value: "Asia", sourceWidgetId: "other" }, [condition({ field: "status", op: "not_in", values: ["Cancelled"] })]), null);
    const restored = applyBookmarkToPages(afterAll, crossed)[0];
    expect(numbers(restored)).toBe(1500);
    expect(restored.filterConditions).toHaveLength(1);
  });
  gap("P13.S063b", "Bookmarks that keep what is visible (toggle chart ↔ table), bookmark groups, a bookmark navigator and slide show", "a bookmark keeps filters, cross-filter, slicers and the selected visual; stories play bookmarks in order");

  ok("P13.S064", "A story of five points — all regions, East, Asia, February–March, the top two regions — each replays its bookmark: 6315, 3900, 1500, 2730, 5400, with its caption", () => {
    const bars = widget("w-region", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const regionSlicer = (sel: string[] = []) => slicer("s-region", dimension("region"), sel);
    const monthSlicer = (sel: string[] = []) => slicer("s-month", dimension("month"), sel);
    const at = (sel: { region?: string[]; month?: string[]; top?: boolean }): DashboardPage => ({
      ...createDashboardPage("H1 2024 Review"),
      id: "p1",
      widgets: [bars, regionSlicer(sel.region), monthSlicer(sel.month)],
      filterConditions: sel.top ? [condition({ field: "region", op: "top_n", topN: 2, topNMeasure: "sales" })] : [],
    });
    const points: { caption: string; page: DashboardPage; expected: number }[] = [
      { caption: "H1 sales were 6,315 across five regions", page: at({}), expected: 6315 },
      { caption: "East alone is 3,900 of it", page: at({ region: ["East"] }), expected: 3900 },
      { caption: "Asia is second at 1,500", page: at({ region: ["Asia"] }), expected: 1500 },
      { caption: "February and March made 2,730", page: at({ month: ["2024-02", "2024-03"] }), expected: 2730 },
      { caption: "Two regions make up 5,400", page: at({ top: true }), expected: 5400 },
    ];
    const bookmarks: DashboardBookmark[] = points.map((p, i) => ({ ...bookmarkOfPage(`b${i + 1}`, `Point ${i + 1}`, p.page, null), caption: p.caption }));
    const story: DashboardStory = { id: "st1", name: "H1 2024 Review", pointBookmarkIds: bookmarks.map((b) => b.id) };
    // play the story from the first point to the last on one page: each step puts the page in the state its bookmark has
    let pages = [at({})];
    points.forEach((point, i) => {
      const step = storyStep(story, bookmarks, i);
      expect(step.bookmark?.caption).toBe(point.caption);
      pages = applyBookmarkToPages(pages, step.bookmark!);
      const p = pages[0];
      expect(total(chart(bars, { widgets: p.widgets, page: p.filterConditions }), "sales"), point.caption).toBe(point.expected);
    });
    // the step number stays inside the story
    expect(storyStep(story, bookmarks, 99).stepIndex).toBe(4);
    expect(storyStep(story, bookmarks, -3).stepIndex).toBe(0);
  });

  ok("P13.S065", "Show as a table: the same fields drawn as a Table give the rows behind a chart (region and its sales)", () => {
    const asTable = widget("w", "table", { columns: [dimension("region")], rows: [measure("sales")] });
    expect(asMap(chart(asTable), "sales")).toEqual(asMap(chart(regionBars), "sales"));
  }, { level: "L1" });
  gap("P13.S066", "A Q&A box on the dashboard (P19)", "the assistant is a Studio panel, not a dashboard object");
  gap("P13.S067", "Personalize visuals: viewers change a chart's type or fields", "dashboards are edited by their authors");
  gap("P13.S068", "Personal bookmarks and custom views", "bookmarks belong to the dashboard");
  audited("P13.S069", "Navigation: page tabs, a drill-through 'back' button and a Button visual for bookmarks", [{ file: "components/studio/Dashboard.tsx", has: ["goBackFromDrillthrough", "addPage", "setActivePageId"] }], { level: "L1" });
});

// ── Stage E — parameters ───────────────────────────────────────────────────────────────────────────────────────────
describe("P13 Stage E — parameters & dynamic content", () => {
  const listParameter = (id: string, name: string, values: string[], current: string): DashboardParameter => ({ id, name, kind: "list", listValues: values, currentValue: current });

  ok("P13.S080", "Parameters are a number with a range and step, or a list of values, each with a current value that titles can quote: 'Sales for {Region}' reads 'Sales for East'", () => {
    const region = listParameter("p-region", "Region", ["East", "Asia"], "East");
    const topN: DashboardParameter = { id: "p-n", name: "N", kind: "number", numberRange: { min: 1, max: 7, step: 1 }, currentValue: 2 };
    expect(applyParameterTemplate("Sales for {Region}, top {N}", [region, topN])).toBe("Sales for East, top 2");
    expect(applyParameterTemplate("Sales for {Region}", [{ ...region, currentValue: "Asia" }])).toBe("Sales for Asia");
  }, { level: "L1" });
  gap("P13.S080b", "Parameter types float / int / string / bool / date / datetime, a list refreshed from a field, a default taken from a calculation", "a parameter is a number (range and step) or a list of text values");

  ok("P13.S081", "Swap the measure with a parameter: a Measure list of sales, profit and qty drives one chart — the East bar reads 3900 for sales, then East's profit, then its units", () => {
    const parameter = listParameter("p-m", "Measure", ["sales", "profit", "qty"], "sales");
    const bars = widget("w", "column", { columns: [dimension("region")], rows: [{ ...measure("sales"), paramId: "p-m" } as Field] });
    const east = (p: DashboardParameter): number => asMap(chart(bars, { parameters: [p] }), p.currentValue as string).East;
    expect(east(parameter)).toBe(3900);
    expect(east({ ...parameter, currentValue: "profit" })).toBe(round(handSum("profit", (r) => r.region === "East")));
    expect(east({ ...parameter, currentValue: "qty" })).toBe(handSum("qty", (r) => r.region === "East"));
  });
  ok("P13.S082", "Swap the dimension with a parameter: Region (5 bars), Category (3 bars) or Segment (4 bars), same Sales on the bars", () => {
    const parameter = listParameter("p-d", "Axis", ["region", "category", "segment"], "region");
    const bars = widget("w", "column", { columns: [{ ...dimension("region"), paramId: "p-d" } as Field], rows: [measure("sales")] });
    const run = (value: string) => chart(bars, { parameters: [{ ...parameter, currentValue: value }] });
    expect(run("region")).toHaveLength(5);
    expect(run("category")).toHaveLength(3);
    expect(run("segment")).toHaveLength(4);
    for (const value of ["region", "category", "segment"]) expect(total(run(value), "sales")).toBe(6315);
    expect(asMap(run("category"), "sales")).toEqual(Object.fromEntries(["Technology", "Furniture", "Office Supplies"].map((c) => [c, handSum("sales", (r) => r.category === c)])));
  });
  ok("P13.S083", "Dynamic Top N through a parameter: with N = 2 the customer bars are C004 and C001; setting N to 3 adds C003", () => {
    const n = (value: number): DashboardParameter => ({ id: "p-n", name: "N", kind: "number", numberRange: { min: 1, max: 7, step: 1 }, currentValue: value });
    const customers = widget("w", "column", { columns: [dimension("cust_id")], rows: [measure("sales")] });
    const topN = condition({ field: "cust_id", op: "top_n", topN: 10, topNMeasure: "sales", topNParamId: "p-n" });
    expect(chart(customers, { page: [topN], parameters: [n(2)] }).map((r) => r.name)).toEqual(["C004", "C001"]);
    expect(chart(customers, { page: [topN], parameters: [n(3)] }).map((r) => r.name)).toEqual(["C004", "C001", "C003"]);
    // with no parameter to read, the filter keeps its own N
    expect(chart(customers, { page: [{ ...topN, topN: 1 }], parameters: [] })).toHaveLength(1);
  });
  gap("P13.S084", "A reference line whose value is a parameter", "reference lines take a fixed value or a statistic of the data");
  gap("P13.S085", "Show or hide containers by a field or parameter value", "no containers");

  ok("P13.S086", "Titles can be dynamic: a title holding {Region} shows the parameter's current value", () => {
    expect(applyParameterTemplate("Sales — {Region}", [listParameter("p", "Region", ["East"], "East")])).toBe("Sales — East");
  }, { level: "L1" });
  gap("P13.S086b", "Titles and text driven by a measure (a headline that quotes the total)", "a title quotes a parameter; the Smart narrative visual writes its own text");
  gap("P13.S087", "A visual shown only when a condition holds", "no conditional visibility");
  gap("P13.S088", "Calculation-group-driven formatting and measure switch", "a measure is switched with a field parameter; formatting does not follow a calculation group");
});

// ── Stage F — the dashboards of the brief ──────────────────────────────────────────────────────────────────────────
describe("P13 Stage F — Executive Overview, Sales Explorer, Customer 360, Data Quality Monitor", () => {
  const margin = calculated("m", "Margin %", "DIVIDE(SUM([profit]), SUM([sales]))");
  const aov = calculated("a", "AOV", "DIVIDE(SUM([sales]), DISTINCTCOUNT([order_id]))");

  ok("P13.F01", "Executive Overview KPI cards with no filters: Sales 6315 · Profit 2165 · Margin 34.28% · Orders 12 · Customers 7 · AOV 526.25", () => {
    const scene: Scene = { calcs: [margin, aov] };
    near(card(measure("sales"), scene), 6315, MONEY, "sales");
    near(card(measure("profit"), scene), 2165, MONEY, "profit");
    near(card(calculatedField(margin), scene), 0.3428, RATIO, "margin");
    expect(card(measure("order_id", "distinct"), scene)).toBe(12);
    expect(card(measure("cust_id", "distinct"), scene)).toBe(7);
    near(card(calculatedField(aov), scene), 526.25, MONEY, "aov");
  });

  ok("P13.F02", "KPI with a target: H1 net sales (non-cancelled, less refunds) 3795 against the sum of the targets 8900 reads 42.64% of target — the KPI shows the shortfall, ▼ 57.4%", () => {
    const net = card(measure("net_sales"), { page: [condition({ field: "status", op: "not_in", values: ["Cancelled"] })] });
    expect(net).toBe(3795);
    expect(targetTotal).toBe(8900);
    near(net / targetTotal, 0.4264, RATIO, "attainment");
    const kpi = renderChart("kpi", [{ name: "H1", net_sales: net, target: targetTotal }] as ChartDataRow[], { measureKeys: ["net_sales", "target"] });
    expect(kpi.error).toBeUndefined();
    expect(kpi.body.textContent).toMatch(/▼ 57\.4%/);
  }, { level: "L1" });

  ok("P13.F03", "Monthly sales with a 3-month moving average overlay: the average line is 1740, 995, 1490, 993.33, 1318.33, 615 (GOLD-08) and the line chart draws it", () => {
    const months = chart(monthLine);
    expect(months.map((r) => r.sales)).toEqual([1740, 250, 2480, 250, 1225, 370]);
    expect(computeMovingAverage(months, "sales", 3).map((v) => round(v))).toEqual([1740, 995, 1490, 993.33, 1318.33, 615]);
    const drawn = renderChart("line", months, { measureKeys: ["sales"], movingAverageWindow: 3 });
    expect(drawn.error).toBeUndefined();
    expect(texts(drawn).join(" ")).toContain("3-pt avg");
  });

  ok("P13.F04", "Store map: sales by store — S1 3900, S2 715, S3 1500, S4 200 — with S1 the largest bubble", () => {
    const stores = chart(widget("w", "symbol-map", { columns: [dimension("store_id")], rows: [measure("sales")] }));
    expect(asMap(stores, "sales")).toEqual({ S1: 3900, S2: 715, S3: 1500, S4: 200 });
    expect([...stores].sort((a, b) => Number(b.sales) - Number(a.sales))[0].name).toBe("S1");
  });

  ok("P13.F05", "Top 3 products by sales are Laptop Pro 14 (4630), Office Chair (960) and one of the two products tied at 300; a Top N filter keeps the first of the tie in data order and has no 'Others' bar", () => {
    const products = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    const rows = chart(products, { page: [condition({ field: "product_name", op: "top_n", topN: 3, topNMeasure: "sales" })] });
    expect(rows).toHaveLength(3);
    expect(rows.slice(0, 2).map((r) => [r.name, r.sales])).toEqual([["Laptop Pro 14", 4630], ["Office Chair", 960]]);
    expect(rows[2].sales).toBe(300);
    expect(["Notebook A5 Pack", "Wireless Mouse"]).toContain(rows[2].name);
  });
  gap("P13.F05b", "Top 3 products plus an 'Others' bar that keeps the grand total (GOLD-18: Others 425)", "Top N drops the other rows; there is no 'other' bucket");

  ok("P13.F06", "Waterfall Gross 6575 → discounts −260 → sales 6315 → cost −4150 → profit 2165: the numbers come from the dashboard and the waterfall ends at the profit", () => {
    const gross = card(measure("gross"));
    const sales = card(measure("sales"));
    const cost = card(measure("cost"));
    expect([gross, sales, cost, card(measure("profit"))]).toEqual([6575, 6315, 4150, 2165]);
    const steps = [{ name: "Gross", amount: gross }, { name: "Discounts", amount: sales - gross }, { name: "Cost", amount: -cost }] as ChartDataRow[];
    const drawn = renderChart("waterfall", steps, { measureKeys: ["amount"], showLabels: true });
    expect(drawn.error).toBeUndefined();
    const heights = marks(drawn, "rect.bar", ["height"]).map((m) => Number(m.height));
    expect(heights).toHaveLength(4);
    const k = 6575 / heights[0];
    expect(heights.map((h) => Math.round(h * k))).toEqual([6575, 260, 4150, 2165]);
  });

  ok("P13.F07", "Four slicers on a page — Region, Category, Segment and Month — work together: East + Technology gives 3480, adding Home Office or Consumer narrows it further", () => {
    const sales = widget("k", "card", { rows: [measure("sales")] });
    const slicers = (region: string[], category: string[], segment: string[], month: string[]) => [slicer("s1", dimension("region"), region), slicer("s2", dimension("category"), category), slicer("s3", dimension("segment"), segment), slicer("s4", dimension("month"), month)];
    const run = (...selections: string[][]) => card(measure("sales"), { widgets: [sales, ...slicers(selections[0], selections[1], selections[2], selections[3])] }, "k");
    expect(run([], [], [], [])).toBe(6315);
    expect(run(["East"], ["Technology"], [], [])).toBe(3480);
    expect(run(["East"], ["Technology"], ["Consumer"], [])).toBe(handSum("sales", (r) => r.region === "East" && r.category === "Technology" && r.segment === "Consumer"));
    expect(run(["East"], [], [], ["2024-01"])).toBe(1200);
  });

  ok("P13.F10", "Sales Explorer: a matrix of Region × Category with the totals of GOLD-05, and the scatter's click filters the matrix like any other chart", () => {
    const matrix = widget("w-matrix", "matrix", { columns: [dimension("region")], rows: [measure("sales")] });
    expect(asMap(chart(matrix), "sales")).toEqual({ East: 3900, West: 640, Asia: 1500, Europe: 200, Unknown: 75 });
    const technology: CrossFilterState = { field: "category", value: "Technology", sourceWidgetId: "w-scatter" };
    const scatter = widget("w-scatter", "scatter", { rows: [measure("qty"), measure("sales")] });
    const filtered = chart(matrix, { widgets: [scatter, matrix], crossFilter: technology });
    expect(total(filtered, "sales")).toBe(handSum("sales", (r) => r.category === "Technology"));
  });
  audited("P13.F11", "Sales Explorer: a decomposition tree of Sales by Region → Category → Product", [{ file: "components/studio/dashboard/chartGenerators/decomposition-tree/render.ts" }], { level: "L1" });

  ok("P13.F20", "Customer 360 for C001: the header takes Alice Brown / Consumer from the customer's rows, the orders list is O1001, O1004, O1012 (3 orders, 1520) and the running total reaches 1520", () => {
    const scene: Scene = { page: [drillthroughCondition("dt", "cust_id", "C001")] };
    const header = chart(widget("w", "table", { columns: [dimension("name"), dimension("segment")], rows: [ROWS_FIELD] }), scene);
    expect(header.map((r) => r.name)).toEqual(["Alice Brown"]);
    const orders = chart(widget("w", "column", { columns: [dimension("order_id")], rows: [measure("sales")] }), scene);
    expect(orders.map((r) => r.name)).toEqual(["O1001", "O1004", "O1012"]);
    const running = orders.reduce<number[]>((acc, r) => [...acc, (acc.at(-1) ?? 0) + Number(r.sales)], []);
    expect(running).toEqual([1200, 1250, 1520]);
  }, { level: "L1" });
  audited("P13.F21", "Customer 360: RFM tiles and the cohort heat map draw datasets made in Data Hub (GOLD-19 and GOLD-11 are checked in P08; the heat map drawing in P12)", [{ file: "components/studio/dashboard/chartGenerators/heatmap/render.ts" }, { file: "__tests__/parity/p08-analytical.test.ts", has: ["GOLD-19", "GOLD-11"] }], { level: "L1" });

  ok("P13.F30", "Data Quality Monitor: the rule results of a validation run (one row per rule with its violations) drawn as a table, and filtered to the failed rules by a slicer", () => {
    const outcome = evaluateRules(orderRows.headers, orderRows.rows, { requiredColumns: ["order_id"], minRows: 5, constraints: [{ id: "a", kind: "not-null", column: "ship_date" }, { id: "b", kind: "unique", column: "order_id" }] });
    const results = outcome.checks.map((c) => ({ rule: c.name, kind: c.kind, status: c.passed ? "pass" : "fail", violations: c.violations }));
    const previous = dataset.records;
    dataset.records = results;
    try {
      const table = widget("w", "table", { columns: [dimension("rule")], rows: [measure("violations")] });
      expect(asMap(chart(table), "violations")).toEqual({ 'has column "order_id"': 0, "at least 5 rows": 0, "not null(ship_date)": 1, "unique(order_id)": 0 });
      const failed = slicer("s", dimension("status"), ["fail"]);
      expect(asMap(chart(table, { widgets: [table, failed] }), "violations")).toEqual({ "not null(ship_date)": 1 });
    } finally {
      dataset.records = previous;
    }
  }, { level: "L1" });
  gap("P13.F31", "Data Quality Monitor: the DQ score over runs, and drill from a failed rule to its quarantined rows", "validation keeps counts per run (P02.S063, S064 and S061 are the missing pieces)");
});

// ── Stage G — performance and use ──────────────────────────────────────────────────────────────────────────────────
describe("P13 Stage G — performance & UX", () => {
  gap("P13.S100", "A performance recording: query and render time per visual (P18)", "no per-visual timing");
  gap("P13.S101", "Query reduction: apply buttons and switching off cross-highlight", "every change re-draws the visuals at once");
  audited("P13.S102", "A loading indicator while a source aggregates on the server; long queries cannot be cancelled", [{ file: "components/studio/Dashboard.tsx", has: ["isAggregating"] }], { level: "L1" });

  ok("P13.S103", "Charts are read by a screen reader and moved through with the keyboard: the bar chart has a role and a label naming what it shows, and the arrow keys step through the bars", () => {
    const rows = chart(regionBars) as ChartDataRow[];
    const drawn = renderChart("bar", rows, { measureKeys: ["sales"] });
    expect(drawn.svg?.getAttribute("role")).toBe("img");
    expect(drawn.svg?.getAttribute("aria-label")).toBe("Bar chart of sales across 5 categories");
    const win = drawn.body.ownerDocument.defaultView as unknown as Window & typeof globalThis;
    win.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }));
    expect(marks(drawn, "rect.bar", ["opacity"]).map((m) => m.opacity)).toEqual(["1", "0.25", "0.25", "0.25", "0.25"]);
  }, { level: "L1" });
  gap("P13.S104", "Undo / redo on the canvas and the dashboard's version history", "no undo for edits on the canvas");
  audited("P13.S105", "Dark and light themes", [{ file: "components/studio/Dashboard.tsx", has: ["useTheme"] }], { level: "L1" });
});

// ── Stage H — Excel-style dashboards and data apps ─────────────────────────────────────────────────────────────────
describe("P13 Stage H — Excel-style dashboards & data apps", () => {
  ok("P13.S120", "One slicer drives several visuals at once (a region chart, a month chart and a card) and a visual can be disconnected from it — as Report Connections on a slicer do", () => {
    const sales = widget("k", "card", { rows: [measure("sales")] });
    const east = slicer("s-region", dimension("region"), ["East"]);
    const widgets = [regionBars, monthLine, sales, east];
    expect(total(chart(monthLine, { widgets }), "sales")).toBe(3900);
    expect(Object.keys(asMap(chart(regionBars, { widgets }), "sales"))).toEqual(["East"]);
    expect(card(measure("sales"), { widgets }, "k")).toBe(3900);
    const disconnected = { ...monthLine, slicerExclusions: ["s-region"] };
    expect(total(chart(disconnected, { widgets: [regionBars, disconnected, sales, east] }), "sales")).toBe(6315);
  });
  gap("P13.S121", "Form controls (scroll bar, combo box, option buttons, check boxes) linked to a cell that drives a model", "a parameter's control changes titles, measures and dimensions on a dashboard, not a spreadsheet cell");
  gap("P13.S122", "A camera tool / linked picture of a range", "no linked pictures");
  gap("P13.S123", "A data app: a workflow's widgets (dropdown, slider, date, file upload, refresh) on a web page that runs it", "a dashboard can be refreshed by a pipeline (P15), but a viewer cannot set inputs and run a workflow from it");
  gap("P13.S124", "Widget nodes that set flow variables and re-run downstream nodes", "pipeline parameters are set when a run is started (P15)");
});
