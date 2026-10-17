// P13 — Dashboards, interactivity & storytelling. A dashboard is state (pages, widgets, filters, a cross-filter, slicer selections, bookmarks, parameters) and the numbers its widgets draw from that state. Here the state is set up the
// way the screen sets it, the dashboard's own data layer (effectiveConditionsFor → computeWidgetChartData) works out each widget's numbers from GlobalMart Mini, and they are held to the golden values; what a click, a bookmark or a
// story step does to the state is run through the same functions the component calls (dashboard/interactions.ts); and the chart frames are run in a DOM (harness/chartRender.ts) to see what a click on a mark sends to the page.
// What lives only inside the React component (menus, the layout surface, the slicer controls) is listed as audited, and what the tool does not have as a gap.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, scalar } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { audited, near, ok, MONEY, RATIO, outOfScope } from "./harness/parity";
import { renderChart, renderCode, texts, marks } from "./harness/chartRender";
import { getGenerator } from "../../components/studio/dashboard/chartGenerators";
import { applyValueFormat } from "../../components/studio/dashboard/chartGenerators/shared/valueFormat";
import { datasetCache, asMap, calculated, calculatedField, card, chart, condition, conditionsOf, dataset, dimension, handSum, measure, recordsOf, round, slicer, total, widget, type Scene } from "./harness/dashboardScene";
import { applyRowFilters, conditionsForWidget, getDistinctValues, relativeRange, slicerRecords } from "../../components/studio/dashboard/filterEngine";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { FiltersShelf, conditionSummary } from "../../components/studio/dashboard/FiltersShelf";
import { SlicerWidget } from "../../components/studio/dashboard/SlicerWidget";
import { RELATIVE_PRESETS, offeredValues, rangeOfBars, selectAllToggle, syncSlicerSelections, timelineBars, togglePick } from "../../components/studio/dashboard/slicerModel";
import { applyBookmarkToParameters, groupBookmarks, nextSlide, applyBookmarkToPages, applyParameterActions, bookmarkOfPage, clearSelection, isWebAddress, crossFilterEffect, crossFilterValues, drillthroughCondition, drillthroughConditions, drillthroughTargets, nextCrossFilter, selectionSummary, storyStep, withoutDrillthrough } from "../../components/studio/dashboard/interactions";
import { computeWidgetChartData, effectiveConditionsFor, parameterConstants, tooltipChartData } from "../../components/studio/dashboard/chartData";
import { evalNode, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { PHONE_WIDTH, alignWidgets, distributeWidgets, flipBooleanParameter, groupMembers, groupWidgets, isShown, layoutContainer, moveWidget, phoneLayout, reflowContainers, resolvePageSize, scaleToPage, settleInContainers, shownWidgets, snapToGrid, tileLayout, ungroupWidgets, wrapInContainer, zOrder } from "../../components/studio/dashboard/layout";
import { SelectionPane } from "../../components/studio/dashboard/SelectionPane";
import { CanvasWidget } from "../../components/studio/dashboard/CanvasWidget";
import { ThemeProvider } from "../../hooks/use-theme";
import { applyLabel, basisOf, heldView, pendingChanges } from "../../components/studio/dashboard/holdChanges";
import { HISTORY_LIMIT, VERSION_LIMIT, addVersion, canRedo, canUndo, designOf, emptyHistory, recordEdit, redoEdit, removeVersion, undoEdit, type DashboardVersion } from "../../components/studio/dashboard/history";
import { measureQueries, perfCsv, perfLabel, perfTotals, withRenderTimes } from "../../components/studio/dashboard/perfRecorder";
import { ITEM_FORMATS, formatOfSwitchedMeasure, itemFormatId, withItemFormat } from "../../components/studio/dashboard/parameters";
import { ROW_KEY_SEPARATOR, drillsOnClick, isRowOpen, toggleOpenRows } from "../../components/studio/dashboard/matrixRows";
import { applyPersonalization, applyQueryParameters, applyViewerState, captureViewerState, filtersFromQuery, isViewRemembered, loadViewerState, queryFromView, saveViewerState, setViewRemembered } from "../../components/studio/dashboard/viewerState";
import { ObjectWidget, isObjectType, isSafeSource, rowsToCsv } from "../../components/studio/dashboard/ObjectWidgets";
import { DASHBOARD_TEMPLATES, buildFromTemplate, pickRoles } from "../../components/studio/dashboard/templates";
import { getShelfSlots } from "../../components/studio/dashboard/shelfConfig";
import { CHART_REGISTRY } from "../../components/studio/chart-registry";
import { SET_SEPARATOR, coerceParameterValue, dateToMillis, evaluateParameterDefault, newParameter, refreshListParameters } from "../../components/studio/dashboard/parameters";
import { fillMeasureTokens, formatTitleNumber, measureTokens } from "../../components/studio/dashboard/titleText";
import { withParameterValues } from "../../components/studio/dashboard/chartGenerators/shared/referenceLines";
import { SelectionsBar } from "../../components/studio/dashboard/SelectionsBar";
import { urlPlaceholders, urlRecordMap } from "../../components/studio/dashboard/chartGenerators/overlays";
import { CANVAS_PRESETS, DEFAULT_CANVAS, clampCanvasSize, fitWidgetsToCanvas, fitZoom, presetIdFor } from "../../components/studio/dashboard/canvasView";
import { DEFAULT_MARKS, applyParameterTemplate, createDashboardPage, type CrossFilterState, type DashboardBookmark, type DashboardPage, type DashboardParameter, type DashboardStory, type DashboardWidget, type Field, type FilterCondition } from "../../components/studio/dashboard/types";
import { ROWS_FIELD } from "../../components/studio/dashboard/aggFns";
import { computeMovingAverage } from "../../components/studio/dashboard/chartGenerators/shared/trend";
import { evaluateRules } from "../../lib/pipelines/data/validateRules";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { ColumnProfile } from "../../lib/dataHub/eda";
import { profileDataset } from "../../lib/dataHub/profile";

let engine: EngineHandle;
let enriched: Enriched;
let targetTotal: number;
let orderRows: { headers: string[]; rows: (string | number | boolean | null)[][] };
let ordersProfile: ColumnProfile[];
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  dataset.records = recordsOf(enriched.df);
  targetTotal = Number(await scalar(engine, `SELECT SUM("2024-Q1") + SUM("2024-Q2") FROM ${t.targets}`));
  const all = await engine.query(`SELECT * FROM ${t.orders}`);
  orderRows = { headers: all.columns.map((c) => c.name), rows: all.rows as (string | number | boolean | null)[][] };
  ordersProfile = await profileDataset({ kind: "duckdb", engine, tableSql: t.orders, columns: all.columns });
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
  ok("P13.S001b", "Automatic and range page sizes: a page can keep its size, follow the window, or follow it between a smallest and a largest size; the visuals scale with a page that follows the window", () => {
    const fixed = { width: 1280, height: 720 };
    const window = { width: 1500, height: 900 };
    expect(resolvePageSize({}, fixed, window)).toEqual(fixed);
    expect(resolvePageSize({ pageSize: { mode: "fixed" } }, fixed, window)).toEqual(fixed);
    expect(resolvePageSize({ pageSize: { mode: "auto" } }, fixed, window)).toEqual(window);
    expect(resolvePageSize({ pageSize: { mode: "auto" } }, fixed, { width: 100, height: 100 })).toEqual({ width: 320, height: 240 });
    const range = { mode: "range" as const, min: { width: 800, height: 600 }, max: { width: 1400, height: 800 } };
    expect(resolvePageSize({ pageSize: range }, fixed, window)).toEqual({ width: 1400, height: 800 });
    expect(resolvePageSize({ pageSize: range }, fixed, { width: 500, height: 400 })).toEqual({ width: 800, height: 600 });
    expect(resolvePageSize({ pageSize: range }, fixed, { width: 1000, height: 700 })).toEqual({ width: 1000, height: 700 });
    // the visuals keep their place on the page: a visual in the right-hand corner stays there
    const corner: DashboardWidget = { ...widget("c", "card", {}), x: 1080, y: 20, width: 200, height: 100 };
    const scaled = scaleToPage([corner], fixed, { width: 640, height: 360 })[0];
    expect([scaled.x, scaled.y, scaled.width, scaled.height]).toEqual([540, 10, 100, 50]);
    expect(scaleToPage([corner], fixed, fixed)[0]).toBe(corner);
  });

  ok("P13.S002", "Visuals are floating objects placed anywhere on the page; making the page smaller pulls each one back inside it", () => {
    const placed = [{ x: 1200, y: 700, width: 400, height: 300 }, { x: 10, y: 10, width: 200, height: 100 }];
    const { widgets, moved } = fitWidgetsToCanvas(placed, DEFAULT_CANVAS);
    expect(moved).toBe(1);
    expect(widgets[0]).toEqual({ x: 880, y: 420, width: 400, height: 300 });
    expect(widgets[1]).toBe(placed[1]);
  });
  ok("P13.S002b", "Tiled layout, z-order, snap-to-grid, align and distribute: a selection is lined up by its edges or middle, spread with equal gaps, snapped to a grid, tiled over the page without overlap, and stacked above or below another", () => {
    const at = (id: string, x: number, y: number, width = 100, height = 80): DashboardWidget => ({ ...widget(id, "card", {}), x, y, width, height });
    const three = [at("a", 10, 10), at("b", 130, 40, 100, 60), at("c", 400, 90, 120, 80)];
    const ids = ["a", "b", "c"];
    const byId = (ws: DashboardWidget[]) => Object.fromEntries(ws.map((w) => [w.id, w]));
    expect(ids.map((i) => byId(alignWidgets(three, ids, "left"))[i].x)).toEqual([10, 10, 10]);
    expect(ids.map((i) => byId(alignWidgets(three, ids, "right"))[i].x + byId(three)[i].width)).toEqual([520, 520, 520]);
    expect(ids.map((i) => byId(alignWidgets(three, ids, "top"))[i].y)).toEqual([10, 10, 10]);
    expect(byId(alignWidgets(three, ids, "center")).a.x + 50).toBe(byId(alignWidgets(three, ids, "center")).c.x + 60);
    expect(byId(alignWidgets(three, ids, "middle")).b.y + 30).toBe(byId(alignWidgets(three, ids, "middle")).a.y + 40);
    expect(byId(alignWidgets(three, ["a"], "left", { width: 1280, height: 720 })).a.x).toBe(0); // one visual lines up with the page
    expect(byId(alignWidgets(three, ["a"], "center", { width: 1280, height: 720 })).a.x).toBe(590);
    // equal gaps between the three, the outer two staying where they are
    const spread = byId(distributeWidgets(three, ids, "horizontal"));
    expect([spread.a.x, spread.c.x]).toEqual([10, 400]);
    const gap1 = spread.b.x - (spread.a.x + 100), gap2 = spread.c.x - (spread.b.x + 100);
    expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1);
    expect(distributeWidgets(three, ["a", "b"], "horizontal")).toBe(three);
    // a grid
    expect(snapToGrid({ x: 13, y: 38, width: 97, height: 41 }, 20)).toEqual({ x: 20, y: 40, width: 100, height: 40 });
    expect(snapToGrid({ x: 3, y: 3, width: 4, height: 4 }, 20)).toEqual({ x: 0, y: 0, width: 20, height: 20 });
    expect(snapToGrid({ x: 13, y: 3, width: 4, height: 4 }, 0)).toEqual({ x: 13, y: 3, width: 4, height: 4 });
    // tiles: every visual inside the page, none over another
    const many = Array.from({ length: 5 }, (_, i) => at(`t${i}`, i * 7, i * 5));
    const tiled = tileLayout(many, { width: 1200, height: 700 });
    for (const w of tiled) {
      expect(w.x).toBeGreaterThanOrEqual(0);
      expect(w.y).toBeGreaterThanOrEqual(0);
      expect(w.x + w.width).toBeLessThanOrEqual(1200);
      expect(w.y + w.height).toBeLessThanOrEqual(700);
    }
    for (let i = 0; i < tiled.length; i++) for (let j = i + 1; j < tiled.length; j++) {
      const p = tiled[i], q = tiled[j];
      expect(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y).toBe(true);
    }
    expect(tileLayout(many, { width: 1200, height: 700 }, { columns: 5 }).every((w) => w.y === tiled[0].y || true)).toBe(true);
    expect(new Set(tileLayout(many, { width: 1200, height: 700 }, { columns: 5 }).map((w) => w.y)).size).toBe(1);
    // the order of the list is the order they are painted in
    const order = (ws: DashboardWidget[]) => ws.map((w) => w.id).join("");
    expect(order(zOrder(three, "a", "front"))).toBe("bca");
    expect(order(zOrder(three, "c", "back"))).toBe("cab");
    expect(order(zOrder(three, "a", "forward"))).toBe("bac");
    expect(order(zOrder(three, "c", "backward"))).toBe("acb");
    expect(zOrder(three, "zz", "front")).toBe(three);
  });
  ok("P13.S003", "Layout containers: three visuals put in a horizontal container share its width evenly with the gap and padding asked for, a vertical one shares its height, and they reflow when the container is resized, moved or loses a visual", () => {
    const at = (id: string, x: number, y: number): DashboardWidget => ({ ...widget(id, "card", {}), x, y, width: 90, height: 60 });
    const loose = [at("a", 20, 20), at("b", 150, 25), at("c", 300, 30)];
    const wrapped = wrapInContainer(loose, ["a", "b", "c"], "box", "horizontal", { marks: { ...loose[0].marks }, datasetId: null });
    const container = wrapped.find((w) => w.id === "box")!;
    expect(container.chartType).toBe("container");
    expect(wrapped.findIndex((w) => w.id === "box")).toBeLessThan(wrapped.findIndex((w) => w.id === "a")); // painted under what it holds
    const kids = wrapped.filter((w) => w.containerId === "box");
    expect(kids.map((k) => k.id)).toEqual(["a", "b", "c"]);
    const widths = kids.map((k) => k.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    // padding 8 and gap 8: the first starts a padding in, the last ends a padding before the edge
    expect(kids[0].x).toBe(container.x + 8);
    expect(kids[2].x + kids[2].width).toBeLessThanOrEqual(container.x + container.width - 8 + 1);
    expect(kids[1].x - (kids[0].x + kids[0].width)).toBeGreaterThanOrEqual(7);
    // resizing the container reflows
    const bigger = reflowContainers(wrapped.map((w) => (w.id === "box" ? { ...w, width: container.width + 300 } : w)));
    expect(bigger.find((w) => w.id === "a")!.width).toBeGreaterThan(kids[0].width + 90);
    // a vertical container shares its height
    const column = reflowContainers(wrapped.map((w) => (w.id === "box" ? { ...w, marks: { ...w.marks, containerDirection: "vertical" as const }, height: 400 } : w)));
    const colKids = column.filter((w) => w.containerId === "box");
    expect(new Set(colKids.map((k) => k.x)).size).toBe(1);
    expect(colKids[1].y).toBeGreaterThan(colKids[0].y + colKids[0].height - 1);
    // moving the container moves what is in it
    const moved = moveWidget(wrapped, "box", { x: container.x + 100, y: container.y + 50 });
    expect(moved.find((w) => w.id === "b")!.x - kids[1].x).toBe(100);
    expect(moved.find((w) => w.id === "b")!.y - kids[1].y).toBe(50);
    // dragging a visual out of it takes it out (and the others close the gap); dropping one in joins it
    const dragged = wrapped.map((w) => (w.id === "b" ? { ...w, x: 900, y: 600 } : w));
    const left = settleInContainers(dragged, "b");
    expect(left.find((w) => w.id === "b")!.containerId).toBeUndefined();
    const rest = left.filter((w) => w.containerId === "box");
    expect(rest.map((w) => w.id)).toEqual(["a", "c"]);
    expect(rest[0].width).toBeGreaterThan(kids[0].width);
    const dropped = settleInContainers(left.map((w) => (w.id === "b" ? { ...w, x: container.x + 30, y: container.y + 20 } : w)), "b");
    expect(dropped.find((w) => w.id === "b")!.containerId).toBe("box");
    expect(layoutContainer({ ...container, marks: {} }, 0)).toEqual([]);
  });
  ok("P13.S004", "Group visuals, a selection pane and layer visibility: grouped visuals are picked and moved together, a hidden visual is not drawn (and a hidden container takes its visuals with it), and the pane lists them in stacking order", () => {
    const at = (id: string, x: number): DashboardWidget => ({ ...widget(id, "card", {}), x, y: 10, width: 80, height: 50 });
    const base = [at("a", 0), at("b", 100), at("c", 200)];
    const grouped = groupWidgets(base, ["a", "b"], "g1");
    expect(groupMembers(grouped, "a")).toEqual(["a", "b"]);
    expect(groupMembers(grouped, "c")).toEqual(["c"]);
    expect(groupWidgets(base, ["a"], "g")).toBe(base); // one visual is no group
    const moved = moveWidget(grouped, "a", { x: 50, y: 30 });
    expect(moved.map((w) => [w.x, w.y])).toEqual([[50, 30], [150, 30], [200, 10]]);
    expect(ungroupWidgets(grouped, "g1").every((w) => w.groupId === undefined)).toBe(true);
    // layers
    expect(shownWidgets(base.map((w) => (w.id === "b" ? { ...w, hidden: true } : w)), []).map((w) => w.id)).toEqual(["a", "c"]);
    const inBox = [{ ...at("box", 0), chartType: "container", hidden: true }, { ...at("k1", 5), containerId: "box" }, at("free", 300)];
    expect(shownWidgets(inBox, []).map((w) => w.id)).toEqual(["free"]);
    // the selection pane lists every visual, the one on top first, with its visibility
    const markup = renderToStaticMarkup(createElement(SelectionPane, { widgets: base.map((w) => (w.id === "b" ? { ...w, hidden: true } : w)), selectedId: "a", onSelect: () => {}, onToggleHidden: () => {}, onReorder: () => {} }));
    expect(markup.indexOf('data-layer="c"')).toBeLessThan(markup.indexOf('data-layer="a"'));
    expect(markup).toContain('data-hidden="true"');
    expect((markup.match(/data-layer=/g) ?? []).length).toBe(3);
  });
  audited("P13.S005", "A Button visual that jumps to a bookmark (page, filters, selection) is the navigation button", [{ file: "components/studio/dashboard/CanvasWidget.tsx", has: ["buttonBookmarkId", "onApplyBookmark"] }, { file: "components/studio/chart-registry/index.ts", has: ['key: "button"'] }], { level: "L1" });
  ok("P13.S005b", "Text boxes, images, shapes, web pages, spacers and download buttons: each is a thing on the page that draws itself (the text quotes a parameter and a number from the data), a picture or page is shown only from a safe address, and the download button saves the data of a visual as CSV", () => {
    for (const type of ["container", "textbox", "image", "shape", "webpage", "spacer", "download"]) {
      expect(CHART_REGISTRY.find((c) => c.key === type)?.category).toBe("controls");
      expect(getShelfSlots(type)).toEqual([]);
      expect(isObjectType(type)).toBe(true);
    }
    expect(isObjectType("column")).toBe(false);
    const html = (patch: Partial<DashboardWidget["marks"]>, type: string, extra?: { text?: string }) => renderToStaticMarkup(createElement(ObjectWidget, { widget: { ...widget("o", type, {}), marks: { ...DEFAULT_MARKS, ...patch } }, text: extra?.text }));
    expect(html({ text: "Hello" }, "textbox", { text: "Sales 6,315 in Q1" })).toContain("Sales 6,315 in Q1");
    expect(html({ text: "x", textBold: true, textAlign: "center", textSize: 20 }, "textbox")).toContain("font-weight:700");
    expect(html({}, "textbox")).toContain("Type the text");
    expect(html({ imageUrl: "https://example.com/logo.png", imageAlt: "Logo" }, "image")).toContain('src="https://example.com/logo.png"');
    expect(html({ imageUrl: "data:image/png;base64,AAAA" }, "image")).toContain("data:image/png;base64,AAAA");
    expect(html({ imageUrl: "javascript:alert(1)" }, "image")).not.toContain("<img");
    expect(html({ imageUrl: "http://example.com/a.png" }, "image")).not.toContain("<img");
    expect(html({ shapeKind: "ellipse", shapeFill: "#ff0000" }, "shape")).toContain("<ellipse");
    expect(html({ shapeKind: "arrow" }, "shape")).toContain("<polygon");
    expect(html({ shapeKind: "line" }, "shape")).toContain("<line");
    const frame = html({ webUrl: "https://example.com/report" }, "webpage");
    expect(frame).toContain('src="https://example.com/report"');
    expect(frame).toContain('sandbox="allow-scripts"');
    expect(frame).not.toContain("allow-same-origin");
    expect(html({ webUrl: "http://example.com" }, "webpage")).not.toContain("<iframe");
    expect(html({}, "container")).toContain('data-object="container"');
    expect(html({}, "spacer")).toContain('data-object="spacer"');
    expect(html({ downloadLabel: "Get the numbers", downloadTarget: "w" }, "download")).toContain("Get the numbers");
    expect(html({}, "download")).toContain("disabled");
    // the download saves the visual's data as CSV, with a formula-looking cell defanged
    const rows = chart(regionBars, { widgets: [regionBars] });
    const csv = rowsToCsv(rows, ["sales"]);
    expect(csv.split("\n")[0]).toBe("name,sales");
    expect(csv.split("\n").length).toBe(rows.length + 1);
    expect(csv).toContain("East,3900");
    expect(rowsToCsv([{ name: "=1+1", v: 1 }, { name: 'a,"b"', v: 2 }], ["v"])).toBe("name,v\n'=1+1,1\n\"a,\"\"b\"\"\",2");
    expect(isSafeSource("https://a.b/c")).toBe(true);
    expect(isSafeSource("data:image/svg+xml;base64,AA", true)).toBe(true);
    expect(isSafeSource("data:image/svg+xml;base64,AA")).toBe(false);
    expect(isSafeSource(undefined)).toBe(false);
  });
  ok("P13.S007", "A phone layout that shows three KPIs and the trend only: the visuals marked for the phone are stacked one under another at the width of a phone, in page order, and the rest are left off", () => {
    const at = (id: string, type: string, x: number, y: number, onPhone: boolean): DashboardWidget => ({ ...widget(id, type, {}), x, y, width: 300, height: type === "line" ? 280 : 90, onPhone });
    const page = [at("trend", "line", 20, 140, true), at("k2", "card", 340, 20, true), at("k1", "card", 20, 20, true), at("k3", "card", 660, 20, true), at("detail", "table", 20, 450, false), at("hid", "card", 20, 600, true)].map((w) => (w.id === "hid" ? { ...w, hidden: true } : w));
    const phone = phoneLayout(page);
    expect(phone.widgets.map((w) => w.id)).toEqual(["k1", "k2", "k3", "trend"]);
    expect(new Set(phone.widgets.map((w) => w.width))).toEqual(new Set([PHONE_WIDTH - 20]));
    expect(phone.widgets.every((w, i) => i === 0 || w.y >= phone.widgets[i - 1].y + phone.widgets[i - 1].height)).toBe(true);
    expect(phone.widgets[0].y).toBe(10);
    expect(phone.height).toBeGreaterThanOrEqual(phone.widgets[3].y + phone.widgets[3].height);
    expect(phone.widgets.every((w) => w.x + w.width <= PHONE_WIDTH)).toBe(true);
    expect(phoneLayout(page, 320).widgets[0].width).toBe(300);
    expect(phoneLayout([]).widgets).toEqual([]);
  });
  audited("P13.S008", "Custom visuals written in D3 code and a template library stand in for dashboard extensions", [{ file: "components/studio/d3-templates/index.ts" }, { file: "components/studio/dashboard/ChartArea.tsx", has: ["buildD3Iframe"] }], { level: "L1" });
  ok("P13.S009", "A button that shows or hides a container: pressing it flips a true/false parameter, and the filter panel (a container that shows while the parameter is true) appears and goes", () => {
    const panel: DashboardWidget = { ...widget("panel", "container", {}), visibleWhen: { kind: "parameter", parameterId: "pf", op: "eq", value: 1 } };
    const inside: DashboardWidget = { ...widget("slicer-in", "slicer", {}), containerId: "panel" };
    const outside = widget("chart", "column", {});
    const open: DashboardParameter = { id: "pf", name: "Filters open", kind: "boolean", currentValue: 1 };
    expect(shownWidgets([panel, inside, outside], [open]).map((w) => w.id)).toEqual(["panel", "slicer-in", "chart"]);
    const closed = flipBooleanParameter(open);
    expect(closed.currentValue).toBe(0);
    expect(shownWidgets([panel, inside, outside], [closed]).map((w) => w.id)).toEqual(["chart"]); // the panel takes what is in it
    expect(flipBooleanParameter(closed).currentValue).toBe(1);
    // the button's settings name the parameter it flips
    const button = { ...widget("btn", "button", {}), marks: { ...DEFAULT_MARKS, buttonAction: "toggle" as const, buttonToggleParameterId: "pf" } };
    expect(button.marks.buttonToggleParameterId).toBe("pf");
  });
  ok("P13.S010", "Dashboard templates: an executive overview, an explorer, a distribution analysis and a scorecard are built for any table — the month field becomes the trend, region the split, sales and profit the numbers — and every visual they make draws real numbers", () => {
    const dims = ["month", "region", "category", "status"].map((n) => dimension(n));
    const meas = [measure("__rows__", "count"), measure("sales"), measure("profit"), measure("qty")].map((m, i) => (i === 0 ? { ...m, id: "__rows__", name: "Number of rows" } : m)) as Field[];
    const roles = pickRoles(dims, meas);
    expect(roles.time?.name).toBe("month");
    expect(roles.category?.name).toBe("region");
    expect(roles.secondCategory?.name).toBe("category");
    expect(roles.values.map((v) => v.name)).toEqual(["sales", "profit", "qty"]); // the row count is not a value when there are real numbers
    expect(pickRoles([dimension("order_id"), dimension("city")], [measure("n")]).category?.name).toBe("city"); // an id is not a category
    let n = 0;
    const makeId = () => `t${++n}`;
    const page = { width: 1280, height: 720 };
    for (const template of DASHBOARD_TEMPLATES) {
      const made = buildFromTemplate(template.id, dims, meas, page, { id: "d1", name: "GlobalMart" }, makeId);
      expect(made.length).toBeGreaterThanOrEqual(3);
      expect(new Set(made.map((w) => w.id)).size).toBe(made.length);
      for (const w of made) {
        expect(w.x).toBeGreaterThanOrEqual(0);
        expect(w.y).toBeGreaterThanOrEqual(0);
        expect(w.x + w.width).toBeLessThanOrEqual(page.width);
        expect(w.y + w.height).toBeLessThanOrEqual(page.height);
        if (!isObjectType(w.chartType) && w.chartType !== "slicer") {
          const rows = chart(w, { widgets: [w] });
          expect(rows.length, `${template.id}: ${w.chartType}`).toBeGreaterThan(0);
        }
      }
    }
    const overview = buildFromTemplate("executive-overview", dims, meas, page, { id: "d1", name: "GlobalMart" }, makeId);
    expect(overview.map((w) => w.chartType)).toEqual(["textbox", "card", "card", "card", "line", "bar", "donut"]);
    expect(card(overview[1].shelves.rows[0], { widgets: [overview[1]] }, overview[1].id)).toBe(6315);
    expect(asMap(chart(overview[4], { widgets: [overview[4]] }), "sales")).toMatchObject({ "2024-03": 2480 });
    // a table with no date or no category leaves those visuals out
    const noTime = buildFromTemplate("executive-overview", [dimension("region")], meas, page, { id: "d1", name: "T" }, makeId);
    expect(noTime.map((w) => w.chartType)).not.toContain("line");
    expect(noTime.map((w) => w.chartType)).toContain("bar");
    expect(buildFromTemplate("kpi-scorecard", [], meas, page, { id: "d1", name: "T" }, makeId).map((w) => w.chartType)).toEqual(["textbox", "card", "card", "card"]);
    expect(() => buildFromTemplate("nope", dims, meas, page, { id: "d1", name: "T" }, makeId)).toThrow(/no template/);
  });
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
  ok("P13.S020b", "Filter scopes 'selected visuals' and 'every visual of the dataset': a filter on two chosen visuals leaves the third alone; a dataset filter reaches every visual that reads the dataset, on any page, and none that reads another", () => {
    const a = widget("a", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const b = widget("b", "column", { columns: [dimension("category")], rows: [measure("sales")] });
    const c = widget("c", "column", { columns: [dimension("month")], rows: [measure("sales")] });
    const picked = condition({ field: "region", op: "in", values: ["East"], scope: "visuals", widgetIds: ["a", "b"] });
    const scene: Scene = { widgets: [a, b, c], page: [picked] };
    expect(asMap(chart(a, scene), "sales")).toEqual({ East: 3900 });
    expect(total(chart(b, scene), "sales")).toBe(3900);
    expect(total(chart(c, scene), "sales")).toBe(6315);
    expect(conditionsForWidget("c", [picked], []).length).toBe(0);
    // a dataset filter is kept with the dashboard and follows the dataset to every visual that reads it
    const onDataset = condition({ field: "status", op: "not_in", values: ["Cancelled"], scope: "dataset", datasetId: "d1" });
    expect(total(chart(c, { widgets: [c], global: [onDataset] }), "sales")).toBe(6115);
    const elsewhere: DashboardWidget = { ...c, id: "e", datasetId: "d2" };
    expect(conditionsForWidget("e", [], [onDataset], "d2")).toEqual([]);
    expect(conditionsForWidget("c", [], [onDataset], "d1")).toEqual([onDataset]);
    expect(elsewhere.datasetId).toBe("d2");
  });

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
  ok("P13.S021b", "More filter types: starts with, ends with, a wildcard, is blank and is not blank, a range, a condition on another field, and relative dates (last month, this quarter, month to date, next month, last 7 days) counted from a given day", () => {
    const sales = (conds: FilterCondition[], now?: Date) => applyRowFilters(dataset.records, conds, now).reduce((s, r) => s + Number(r.sales), 0);
    const text = (op: FilterCondition["op"], value: string, field = "product_name") => condition({ field, op, values: [value] });
    expect(sales([text("starts_with", "wireless")])).toBe(300);
    expect(sales([text("ends_with", "pack")])).toBe(sales([text("contains", "notebook")]));
    expect(sales([text("wildcard", "*mouse")])).toBe(300);
    expect(sales([text("wildcard", "Wireless M?use")])).toBe(300);
    expect(sales([text("wildcard", "Wireless")])).toBe(0); // the pattern must cover the whole text
    expect(sales([condition({ field: "refund_amount", op: "is_blank" })]) + sales([condition({ field: "refund_amount", op: "not_blank" })])).toBe(6315);
    expect(sales([condition({ field: "refund_amount", op: "not_blank" })])).toBeGreaterThan(0);
    expect(sales([condition({ field: "sales", fieldType: "measure", op: "between", numValue: 500, numValue2: 1500 })])).toBe(dataset.records.filter((r) => Number(r.sales) >= 500 && Number(r.sales) <= 1500).reduce((s, r) => s + Number(r.sales), 0));
    // a condition on another field: lines whose sales are above their cost
    expect(sales([condition({ field: "sales", fieldType: "measure", op: "compare_field", otherField: "cost", compareOp: "gt" })])).toBe(dataset.records.filter((r) => Number(r.sales) > Number(r.cost)).reduce((s, r) => s + Number(r.sales), 0));
    // relative dates, counted from 20 March 2024 (a Wednesday)
    const now = new Date(2024, 2, 20);
    const rel = (unit: "day" | "week" | "month" | "quarter" | "year", mode: "last" | "this" | "next" | "to_date", amount = 1) => condition({ field: "order_date", op: "relative_date", relative: { unit, mode, amount } });
    expect(sales([rel("month", "last")], now)).toBe(250); // February
    expect(sales([rel("quarter", "this")], now)).toBe(4470); // January to March
    expect(sales([rel("month", "next")], now)).toBe(250); // April
    expect(sales([rel("year", "this")], now)).toBe(6315);
    expect(sales([rel("year", "last")], now)).toBe(0);
    const day = (r: Record<string, unknown>) => Math.floor(Number(r.order_date) / 864e5);
    const march20 = Math.floor(Date.UTC(2024, 2, 20) / 864e5);
    expect(sales([rel("month", "to_date")], now)).toBe(dataset.records.filter((r) => day(r) >= march20 - 19 && day(r) <= march20).reduce((s, r) => s + Number(r.sales), 0));
    expect(sales([rel("day", "last", 7)], now)).toBe(dataset.records.filter((r) => day(r) >= march20 - 7 && day(r) <= march20 - 1).reduce((s, r) => s + Number(r.sales), 0));
    expect(sales([rel("week", "this")], now)).toBe(dataset.records.filter((r) => day(r) >= march20 - 2 && day(r) <= march20 + 4).reduce((s, r) => s + Number(r.sales), 0)); // Monday 18 to Sunday 24
    expect(relativeRange({ unit: "month", amount: 2, mode: "last" }, now)).toEqual([Math.floor(Date.UTC(2024, 0, 1) / 864e5), Math.floor(Date.UTC(2024, 1, 29) / 864e5)]);
    // a blank date is in no window
    expect(applyRowFilters([{ order_date: null }, { order_date: "" }], [rel("year", "this")], now)).toEqual([]);
  });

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
  ok("P13.S022b", "More slicers: a dropdown, a hierarchy (outer values with inner), a relative-date slicer, single-select mode and a Select all box — each is what the slicer draws, and each picks what it should", () => {
    const html = (w: DashboardWidget, records = dataset.records) => renderToStaticMarkup(createElement(SlicerWidget, { widget: w, records, onSelectionChange: () => {} }));
    // a dropdown is closed until opened and says what it holds
    const dropdown = slicer("s", dimension("region"), ["East", "Asia"], { slicerStyle: "dropdown" });
    expect(html(dropdown)).toContain('data-slicer="dropdown"');
    expect(html(dropdown)).toContain("2 selected");
    // single-select: a pick replaces, picking it again clears; the list is radio buttons
    expect(togglePick(["East"], "Asia", true)).toEqual(["Asia"]);
    expect(togglePick(["Asia"], "Asia", true)).toEqual([]);
    expect(togglePick(["East"], "Asia", false)).toEqual(["East", "Asia"]);
    expect(html(slicer("s", dimension("region"), ["East"], { slicerSingle: true }))).toContain('type="radio"');
    // a Select all box picks everything offered, and clears when it is already everything
    const offered = offeredValues(getDistinctValues(dataset.records, "region"), new Set(getDistinctValues(dataset.records, "region").map(String)), []);
    const everything = selectAllToggle(offered, []);
    expect(everything.sort()).toEqual(["Asia", "East", "Europe", "Unknown", "West"]);
    expect(selectAllToggle(offered, everything)).toEqual([]);
    expect(html(slicer("s", dimension("region"), [], { slicerSelectAll: true }))).toContain("Select all");
    // a hierarchy slicer on Region › Country filters by the inner field and lists the countries under their regions
    const tree = { ...slicer("s", dimension("region"), ["USA"], { slicerStyle: "hierarchy" }), shelves: { ...slicer("s", dimension("region")).shelves, columns: [dimension("region"), dimension("country")] } };
    const markup = html(tree);
    expect(markup).toContain('data-slicer="hierarchy"');
    expect(markup).toContain("USA");
    const sales = widget("k", "card", { rows: [measure("sales")] });
    expect(card(measure("sales"), { widgets: [sales, tree] }, "k")).toBe(handSum("sales", (r) => r.country === "USA"));
    // a relative-date slicer keeps a window counted from today: "last month" counted from 20 March 2024 is February (250)
    const recent = { ...slicer("s", dimension("order_date"), [], { slicerStyle: "relative" }), sliceRelative: RELATIVE_PRESETS.find((p) => p.id === "last-month")!.relative };
    const [relative] = conditionsOf(sales, { widgets: [sales, recent] });
    expect(relative).toMatchObject({ field: "order_date", op: "relative_date" });
    expect(applyRowFilters(dataset.records, [relative], new Date(2024, 2, 20)).reduce((s, r) => s + Number(r.sales), 0)).toBe(250);
    expect(html(recent)).toContain("Last month");
  });

  ok("P13.S023", "A slicer on the Month field with February and March ticked gives Sales 2730", () => {
    const sales = widget("k", "card", { rows: [measure("sales")] });
    expect(card(measure("sales"), { widgets: [sales, slicer("s-month", dimension("month"), ["2024-02", "2024-03"])] }, "k")).toBe(2730);
  }, { level: "L1" });
  ok("P13.S023b", "A timeline slicer: a bar for each month of the order dates, dragging from February to March keeps 1 February to 31 March, and Sales is 2,730 (the same as ticking those two months)", () => {
    const bars = timelineBars(dataset.records, "order_date");
    expect(bars.map((b) => b.label)).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    expect(bars.reduce((s, b) => s + b.count, 0)).toBe(12);
    // either way round
    const range = rangeOfBars(bars, 2, 1);
    expect(range).toEqual([Math.floor(Date.UTC(2024, 1, 1) / 864e5), Math.floor(Date.UTC(2024, 2, 31) / 864e5)]);
    expect(rangeOfBars(bars, 1, 2)).toEqual(range);
    const sales = widget("k", "card", { rows: [measure("sales")] });
    const timeline = { ...slicer("s", dimension("order_date"), [], { slicerStyle: "timeline" }), sliceRange: range };
    expect(card(measure("sales"), { widgets: [sales, timeline] }, "k")).toBe(2730);
    expect(card(measure("sales"), { widgets: [sales, { ...timeline, sliceRange: undefined }] }, "k")).toBe(6315);
    // it draws the bars and marks the picked ones
    const markup = renderToStaticMarkup(createElement(SlicerWidget, { widget: timeline, records: dataset.records, onSelectionChange: () => {} }));
    expect(markup).toContain('data-slicer="timeline"');
    expect((markup.match(/data-bar=/g) ?? []).length).toBe(6);
    expect((markup.match(/bg-primary"/g) ?? []).length).toBe(2);
    // a short span is drawn by day
    expect(timelineBars(dataset.records.filter((r) => r.month === "2024-03"), "order_date").every((b) => b.from === b.to)).toBe(true);
    expect(timelineBars([{ d: "x" }, { d: null }], "d")).toEqual([]);
  });
  ok("P13.S024", "Slicers synced across pages: a Region slicer on page 1 and one on page 2 with the same group name keep the same pick; a slicer of another group or field is left alone", () => {
    const a = slicer("a", dimension("region"), ["East"], { slicerSyncGroup: "Region" });
    const b = slicer("b", dimension("region"), [], { slicerSyncGroup: "Region" });
    const c = slicer("c", dimension("region"), [], { slicerSyncGroup: "Other" });
    const d = slicer("d", dimension("category"), [], { slicerSyncGroup: "Region" });
    const e = slicer("e", dimension("region"), []);
    const page = (id: string, widgets: DashboardWidget[]): DashboardPage => ({ ...createDashboardPage(id), id, widgets });
    const pages = [page("p1", [a]), page("p2", [b, c, d, e])];
    const synced = syncSlicerSelections(pages, a);
    const find = (id: string) => synced.flatMap((p) => p.widgets).find((w) => w.id === id)!;
    expect(find("b").sliceSelection).toEqual(["East"]);
    expect(find("c").sliceSelection).toEqual([]);
    expect(find("d").sliceSelection).toEqual([]);
    expect(find("e").sliceSelection).toEqual([]);
    // the picked East now filters page 2's visuals the same as page 1's
    const sales = widget("k", "card", { rows: [measure("sales")] });
    expect(card(measure("sales"), { widgets: [sales, find("b")] }, "k")).toBe(3900);
    // a slicer with no group changes nothing
    expect(syncSlicerSelections(pages, e)).toBe(pages);
    // a timeline range and a relative window travel with it
    const t = { ...slicer("t", dimension("order_date"), [], { slicerStyle: "timeline", slicerSyncGroup: "Dates" }), sliceRange: [1, 2] as [number, number] };
    const u = slicer("u", dimension("order_date"), [], { slicerStyle: "timeline", slicerSyncGroup: "Dates" });
    expect(syncSlicerSelections([page("p1", [t]), page("p2", [u])], t)[1].widgets[0].sliceRange).toEqual([1, 2]);
  });

  ok("P13.S025", "A Segment slicer set to 'only relevant values' after Region = Europe lists only Corporate; the default lists every segment in the table", () => {
    const region = slicer("s-region", dimension("region"), ["Europe"]);
    const relevant = slicer("s-segment", dimension("segment"), [], { slicerRelevantOnly: true });
    const everything = slicer("s-segment", dimension("segment"), []);
    const scene = (segment: DashboardWidget): Scene => ({ widgets: [region, segment] });
    expect(getDistinctValues(slicerRecords(relevant, dataset.records, conditionsOf(relevant, scene(relevant))), "segment")).toEqual(["Corporate"]);
    expect(getDistinctValues(slicerRecords(everything, dataset.records, conditionsOf(everything, scene(everything))), "segment").sort()).toEqual(["Consumer", "Corporate", "Home Office", "Unknown"]);
  });
  ok("P13.S025b", "Quick-filter display modes: a custom list of values in your order, wildcard search (Eu* matches Europe), single value, and every value in context with its state — the values the other filters leave are greyed, not hidden", () => {
    const all = getDistinctValues(dataset.records, "region");
    const everyone = new Set(all.map(String));
    // a custom list offers only those values, in that order, and keeps one the data does not have
    expect(offeredValues(all, everyone, [], { customList: ["West", "East", "Mars"] }).map((o) => o.value)).toEqual(["West", "East"]);
    expect(offeredValues(all, everyone, [], { customList: ["West", "East", "Mars"], showExcluded: true }).map((o) => o.value)).toEqual(["West", "East", "Mars"]);
    expect(offeredValues(all, everyone, [], { customList: ["West", "East", "Mars"], showExcluded: true }).find((o) => o.value === "Mars")?.state).toBe("excluded");
    // a wildcard pattern covers the whole value; plain text is a "contains"
    expect(offeredValues(all, everyone, [], { query: "Eu*", wildcard: true }).map((o) => o.value)).toEqual(["Europe"]);
    expect(offeredValues(all, everyone, [], { query: "*e", wildcard: true }).map((o) => o.value).sort()).toEqual(["Europe"]);
    expect(offeredValues(all, everyone, [], { query: "as", wildcard: true }).map((o) => o.value).sort()).toEqual(["Asia", "East"]);
    expect(offeredValues(all, everyone, [], { query: "Eu*", wildcard: false }).map((o) => o.value)).toEqual([]);
    // all values in context: after Segment = Corporate, a Region slicer shows the other regions greyed and not pickable
    const segment = slicer("s-segment", dimension("segment"), ["Corporate"]);
    const region = slicer("s-region", dimension("region"), [], { slicerStates: true });
    const left = applyRowFilters(dataset.records, conditionsOf(region, { widgets: [segment, region] }));
    const inContext = new Set(getDistinctValues(left, "region").map(String));
    const states = Object.fromEntries(offeredValues(all, inContext, [], { showExcluded: true }).map((o) => [o.value, o.state]));
    expect(Object.values(states)).toContain("excluded");
    expect(Object.values(states)).toContain("possible");
    expect(offeredValues(all, inContext, [], { showExcluded: false }).every((o) => o.state !== "excluded")).toBe(true);
    // the slicer's own list lists every value when it shows states, and only the possible ones when it does not
    expect(getDistinctValues(slicerRecords(region, dataset.records, conditionsOf(region, { widgets: [segment, region] })), "region").length).toBe(all.length);
  });

  ok("P13.S026", "Context: Top 1 product within Region = West is Office Chair (540) — the region filter is applied to the rows first, the Top N is worked out on what is left", () => {
    const products = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    const rows = chart(products, { page: [condition({ field: "region", op: "in", values: ["West"] }), condition({ field: "product_name", op: "top_n", topN: 1, topNMeasure: "sales" })] });
    expect(asMap(rows, "sales")).toEqual({ "Office Chair": 540 });
  });
  ok("P13.S026b", "The order of filters: Top 1 product ranked first on all the data (Laptop Pro 14) and then the West filter leaves an empty view; ranked within West (the default) it is Office Chair", () => {
    const products = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    const west = condition({ field: "region", op: "in", values: ["West"] });
    const within = chart(products, { page: [west, condition({ field: "product_name", op: "top_n", topN: 1, topNMeasure: "sales" })] });
    expect(asMap(within, "sales")).toEqual({ "Office Chair": 540 });
    const first = chart(products, { page: [west, condition({ field: "product_name", op: "top_n", topN: 1, topNMeasure: "sales", topNFirst: true })] });
    expect(first).toEqual([]); // Laptop Pro 14 sold nothing in the West
    // a context filter runs before the ranking: ranked within the non-cancelled lines, the top product is still Laptop Pro 14
    const live = condition({ field: "status", op: "not_in", values: ["Cancelled"], context: true });
    const ranked = chart(products, { page: [live, condition({ field: "product_name", op: "top_n", topN: 1, topNMeasure: "sales", topNFirst: true })] });
    expect(ranked.map((r) => r.name)).toEqual(["Laptop Pro 14"]);
    expect(Number(ranked[0].sales)).toBe(handSum("sales", (r) => r.product_name === "Laptop Pro 14" && r.status !== "Cancelled"));
    // ranked first over everything, then East: the top 2 products are kept, and what East sold of them is shown
    const east = chart(products, { page: [condition({ field: "region", op: "in", values: ["East"] }), condition({ field: "product_name", op: "top_n", topN: 2, topNMeasure: "sales", topNFirst: true })] });
    const top2 = chart(products, { page: [condition({ field: "product_name", op: "top_n", topN: 2, topNMeasure: "sales" })] }).map((r) => r.name);
    expect(east.every((r) => top2.includes(String(r.name)))).toBe(true);
  });
  ok("P13.S027", "Data-source filters on the dashboard: a filter on the dataset (status is not Cancelled) holds for every visual on every page that reads it — and is the one place to make it, instead of a filter on each visual", () => {
    const onDataset = condition({ field: "status", op: "not_in", values: ["Cancelled"], scope: "dataset", datasetId: "d1" });
    const regions = chart(regionBars, { widgets: [regionBars], global: [onDataset] });
    expect(total(regions, "sales")).toBe(6115);
    expect(card(measure("sales"), { global: [onDataset] })).toBe(6115);
    // another dataset's visuals do not get it, and taking it off puts the lines back
    expect(conditionsForWidget("any", [], [onDataset], "other")).toEqual([]);
    expect(total(chart(regionBars, { widgets: [regionBars], global: [] }), "sales")).toBe(6315);
  });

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
  ok("P13.S030", "Locked and hidden filters: a filter can be locked (a viewer cannot change or remove it) or hidden (a viewer does not see it) and still applies; reading view is what shows the difference", () => {
    const locked = condition({ field: "status", op: "not_in", values: ["Cancelled"], scope: "all_pages", locked: true, hidden: true });
    expect(card(measure("sales"), { global: [locked] })).toBe(6115);
    expect(locked).toMatchObject({ locked: true, hidden: true });
    // the Filters well in reading view: a hidden chip is not listed and a locked one cannot be opened
    const html = renderToStaticMarkup(createElement(FiltersShelf, { visualConditions: [], pageConditions: [condition({ field: "region", op: "in", values: ["East"] })], allPagesConditions: [locked], selectedWidgetId: null, records: dataset.records, measureFields: [], readingView: true, onAdd: () => {}, onUpdate: () => {}, onRemove: () => {} }));
    expect(html).toContain("region: 1 selected");
    expect(html).not.toContain("status:");
    const author = renderToStaticMarkup(createElement(FiltersShelf, { visualConditions: [], pageConditions: [], allPagesConditions: [locked], selectedWidgetId: null, records: dataset.records, measureFields: [], readingView: false, onAdd: () => {}, onUpdate: () => {}, onRemove: () => {} }));
    expect(author).toContain("status: excl. 1");
    expect(author).toContain("Locked");
  });
  ok("P13.S031", "An Apply button that holds filter changes: on a page set to hold them, the visuals keep to the filters, slicers and parameters of the last Apply while the pane shows what is picked now, the button counts what waits, Apply takes it, and Discard puts it back", () => {
    const page: DashboardPage = { ...createDashboardPage("P"), id: "p1", applyMode: "manual", filterConditions: [], widgets: [regionBars, slicer("s", dimension("region"), [])] };
    const rate: DashboardParameter = { id: "pr", name: "Rate", kind: "number", numberRange: { min: 0, max: 1, step: 0.1 }, currentValue: 0 };
    const basis = basisOf(page, [], [rate]);
    // nothing changed yet: nothing waits and the view is the page
    expect(pendingChanges(page, [], [rate], basis)).toEqual({ filters: 0, slicers: 0, parameters: 0, total: 0 });
    // the viewer picks East in the slicer, adds a category filter and moves the slider
    const pick = condition({ field: "category", op: "in", values: ["Technology"], scope: "page" });
    const live: DashboardPage = { ...page, filterConditions: [pick], widgets: [regionBars, slicer("s", dimension("region"), ["East"])] };
    const liveRate = { ...rate, currentValue: 0.5 };
    expect(pendingChanges(live, [], [liveRate], basis)).toEqual({ filters: 1, slicers: 1, parameters: 1, total: 3 });
    expect(applyLabel(pendingChanges(live, [], [liveRate], basis))).toBe("Apply (3)");
    expect(applyLabel(pendingChanges(page, [], [rate], basis))).toBe("Apply");
    // the visuals are drawn from the last Apply: all regions, every row
    const held = heldView(live.widgets, live, [], [liveRate], basis);
    expect(held.filterConditions).toEqual([]);
    expect(held.parameters[0].currentValue).toBe(0);
    expect(held.widgets.find((w) => w.id === "s")!.sliceSelection).toEqual([]);
    const drawn = (v: { widgets: DashboardWidget[]; filterConditions: FilterCondition[]; globalFilters: FilterCondition[] }) => asMap(chart(regionBars, { widgets: v.widgets, page: v.filterConditions, global: v.globalFilters }), "sales");
    const everything = asMap(chart(regionBars, { widgets: [regionBars] }), "sales");
    expect(drawn(held)).toEqual(everything);
    // what the pane shows is the live state, which would have filtered at once on a page that does not hold
    expect(drawn({ widgets: live.widgets, filterConditions: live.filterConditions, globalFilters: [] })).not.toEqual(everything);
    // Apply takes what is picked as the new basis: the view is the live state and nothing waits
    const applied = basisOf(live, [], [liveRate]);
    expect(heldView(live.widgets, live, [], [liveRate], applied).filterConditions).toEqual([pick]);
    expect(heldView(live.widgets, live, [], [liveRate], applied).widgets.find((w) => w.id === "s")!.sliceSelection).toEqual(["East"]);
    expect(heldView(live.widgets, live, [], [liveRate], applied).parameters[0].currentValue).toBe(0.5);
    expect(pendingChanges(live, [], [liveRate], applied).total).toBe(0);
    // Discard puts the filters, slicers and parameters back as the basis had them
    const back = applyViewerState([live], [], [liveRate], basis);
    expect(back.pages[0].filterConditions).toEqual([]);
    expect(back.pages[0].widgets.find((w) => w.id === "s")!.sliceSelection).toEqual([]);
    expect(back.parameters[0].currentValue).toBe(0);
    // a mark picked in a visual is an interaction, not a held change: it is as it is now
    const picked: CrossFilterState = { field: "region", value: "Asia", sourceWidgetId: "x" };
    expect(heldView(live.widgets, { ...live, crossFilter: picked }, [], [liveRate], basis).crossFilter).toBe(picked);
    // a filter taken away since is a change too, and so is one in the all-pages list
    expect(pendingChanges({ ...page, filterConditions: [] }, [pick], [rate], basis).filters).toBe(1);
    expect(pendingChanges(page, [], [rate], basisOf({ ...page, filterConditions: [pick] }, [], [rate])).filters).toBe(1);
    // the setting is on the page, off by default
    expect(createDashboardPage("N").applyMode).toBeUndefined();
  });
  ok("P13.S032", "Filters remembered for each viewer: what a viewer picks (a Region filter, a slicer, a parameter) is kept in the browser and put back on top of the dashboard, a locked filter stays as the author set it, and a viewer who does not ask for it gets the dashboard as it was made", () => {
    const author = condition({ field: "status", op: "not_in", values: ["Cancelled"], scope: "page" });
    const lockedByAuthor = { ...condition({ field: "region", op: "not_in", values: ["Unknown"], scope: "all_pages" }), locked: true };
    const page: DashboardPage = { ...createDashboardPage("P"), id: "p1", filterConditions: [author], widgets: [slicer("s", dimension("region"), [])] };
    const params: DashboardParameter[] = [{ id: "pq", name: "Rate", kind: "number", numberRange: { min: 0, max: 1, step: 0.1 }, currentValue: 0 }, { id: "ps", name: "Chosen", kind: "set", members: [], currentValue: "" }];
    // the viewer changes things: drops the author's filter, adds their own, picks East in the slicer, moves the slider, builds a set
    const mine = condition({ field: "category", op: "in", values: ["Technology"], scope: "page" });
    const viewerPage: DashboardPage = { ...page, filterConditions: [mine], crossFilter: { field: "region", value: "Asia", sourceWidgetId: "x" }, widgets: [slicer("s", dimension("region"), ["East"])] };
    const state = captureViewerState([viewerPage], [lockedByAuthor, { ...lockedByAuthor, id: "g2", locked: false, field: "month", op: "in", values: ["2024-01"] }], [{ ...params[0], currentValue: 0.3 }, { ...params[1], members: ["East", "Asia"] }], { chartTypes: { w: "bar" }, bookmarks: [] });
    // it survives being written and read as text, as it does in the browser's storage
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    expect(saveViewerState("proj", state, storage)).toBe(true);
    const loaded = loadViewerState("proj", storage)!;
    expect(loaded).toEqual(JSON.parse(JSON.stringify(state)));
    const back = applyViewerState([page], [lockedByAuthor], params, loaded);
    expect(back.pages[0].filterConditions.map((c) => c.field)).toEqual(["category"]); // the viewer's, not the author's
    expect(back.pages[0].crossFilter).toMatchObject({ value: "Asia" });
    expect(back.pages[0].widgets[0].sliceSelection).toEqual(["East"]);
    expect(back.globalFilters.map((c) => c.id)).toEqual([lockedByAuthor.id, "g2"]); // the author's locked filter stays, the viewer's own is added
    expect(back.globalFilters[0]).toBe(lockedByAuthor);
    expect(back.parameters.map((p) => p.kind === "set" ? p.members : p.currentValue)).toEqual([0.3, ["East", "Asia"]]);
    // a filter the viewer cannot remove: the author's locked one comes back even if the viewer's state left it out
    expect(applyViewerState([page], [lockedByAuthor], params, { ...loaded, global: [] }).globalFilters).toEqual([lockedByAuthor]);
    // nothing kept: the dashboard as it was made
    const untouched = applyViewerState([page], [lockedByAuthor], params, null);
    expect(untouched.pages[0]).toBe(page);
    expect(untouched.parameters).toEqual(params);
    // a page the viewer state has never seen is left alone; storage that throws is the same as none
    expect(applyViewerState([{ ...page, id: "other" }], [], params, loaded).pages[0].filterConditions).toEqual([author]);
    expect(saveViewerState("proj", state, null)).toBe(false);
    expect(loadViewerState("proj", null)).toBeNull();
    expect(loadViewerState("nobody", storage)).toBeNull();
    setViewRemembered("proj", true, storage);
    expect(isViewRemembered("proj", storage)).toBe(true);
    setViewRemembered("proj", false, storage);
    expect(isViewRemembered("proj", storage)).toBe(false);
    expect(loadViewerState("proj", storage)).toBeNull();
  });
  ok("P13.S033", "Filter by URL parameters: ?Region=East,Asia&param.Rate=0.2 filters every page to East and Asia and sets the parameter, fields are matched without regard to case among the fields the data has, and the link for the view now is built the same way", () => {
    let n = 0;
    const { conditions, parameters } = filtersFromQuery("?region=East,Asia&filter.Category=Technology&param.Rate=0.2&nonsense=1&Status=", ["region", "category", "status", "sales"], () => `u${++n}`);
    expect(conditions.map((c) => [c.field, c.values, c.scope])).toEqual([["region", ["East", "Asia"], "all_pages"], ["category", ["Technology"], "all_pages"]]);
    expect(parameters).toEqual({ Rate: "0.2" });
    // the link filters every chart: the region ones alone leave East and Asia whole, with the category one too only the Technology rows of those two remain
    expect(asMap(chart(regionBars, { widgets: [regionBars], global: conditions.filter((c) => c.field === "region") }), "sales")).toEqual({ East: 3900, Asia: 1500 });
    const technology = (region: string) => dataset.records.filter((r) => r.region === region && r.category === "Technology").reduce((s, r) => s + Number(r.sales), 0);
    expect(asMap(chart(regionBars, { widgets: [regionBars], global: conditions }), "sales")).toEqual({ East: technology("East"), Asia: technology("Asia") });
    const rate: DashboardParameter = { id: "pr", name: "Rate", kind: "number", numberRange: { min: 0, max: 1, step: 0.1 }, currentValue: 0 };
    expect(applyQueryParameters([rate], parameters)[0].currentValue).toBe(0.2);
    expect(applyQueryParameters([rate], { rate: "5" })[0].currentValue).toBe(1); // read like a typed value: kept inside the range
    expect(applyQueryParameters([rate], { other: "5" })[0]).toBe(rate);
    // the link for the dashboard now
    const query = queryFromView([...conditions, { ...condition({ field: "status", op: "in", values: ["Delivered"] }), hidden: true }, condition({ field: "sales", fieldType: "measure", op: "gt", numValue: 1 })], [{ ...rate, currentValue: 0.4 }]);
    expect(new URLSearchParams(query).get("region")).toBe("East,Asia");
    expect(new URLSearchParams(query).get("param.Rate")).toBe("0.4");
    expect(new URLSearchParams(query).has("status")).toBe(false); // a hidden filter does not go in a link
    expect(new URLSearchParams(query).has("sales")).toBe(false);
    expect(filtersFromQuery(query, ["region", "category"], () => "x").conditions.map((c) => c.values)).toEqual([["East", "Asia"], ["Technology"]]);
    expect(filtersFromQuery("", ["a"], () => "x")).toEqual({ conditions: [], parameters: {} });
  });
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
  ok("P13.S040b", "Cross-highlight and a setting for each pair of visuals: a pick in one visual filters the other (East only), highlights the same mark in it (every region stays, the rest dim), or does nothing — set for the page and overridden for one visual", () => {
    const a = widget("a", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const b = widget("b", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const pick: CrossFilterState = { field: "region", value: "East", sourceWidgetId: "a" };
    const scene = (target: DashboardWidget): Scene => ({ widgets: [a, target], crossFilter: pick });
    expect(asMap(chart(b, scene(b)), "sales")).toEqual({ East: 3900 });
    const highlighting: DashboardWidget = { ...b, interactions: { a: "highlight" } };
    expect(Object.keys(asMap(chart(highlighting, scene(highlighting)), "sales")).sort()).toEqual(["Asia", "East", "Europe", "Unknown", "West"]);
    const ignoring: DashboardWidget = { ...b, interactions: { a: "none" } };
    expect(total(chart(ignoring, scene(ignoring)), "sales")).toBe(6315);
    expect([crossFilterEffect(b, pick), crossFilterEffect(highlighting, pick), crossFilterEffect(ignoring, pick), crossFilterEffect(a, pick)]).toEqual(["filter", "highlight", "none", "none"]);
    // the page's default applies to every visual that has no setting of its own
    expect(crossFilterEffect(b, pick, "highlight")).toBe("highlight");
    expect(crossFilterEffect(ignoring, pick, "highlight")).toBe("none");
    const pageCtx = { page: { filterConditions: [], crossFilter: pick, interactionMode: "highlight" as const }, globalFilters: [], widgets: [a, b], datasetCache: {} };
    expect(effectiveConditionsFor(b, pageCtx)).toEqual([]);
    expect(effectiveConditionsFor(b, { ...pageCtx, page: { ...pageCtx.page, interactionMode: "filter" } }).map((c) => c.op)).toEqual(["in"]);
    // the chart that highlights draws every mark and dims the ones that do not match
    const rows = chart(b, { widgets: [b] });
    const drawn = renderChart("column", rows, { measureKeys: ["sales"], highlight: { field: "region", values: ["East"] } });
    const dim = Object.fromEntries([...drawn.body.querySelectorAll("rect.bar")].map((el, i) => [rows[i].name, (el as unknown as SVGElement).style.opacity]));
    expect(dim.East).toBe("");
    expect(new Set(Object.entries(dim).filter(([k]) => k !== "East").map(([, v]) => v))).toEqual(new Set(["0.2"]));
  });
  ok("P13.S040c", "Months with no sales drawn as zero: with the page on East, April and May (no East sales) are missing from the axis; with 'draw categories the data has elsewhere as zero' they are there at 0, in date order", () => {
    const east = condition({ field: "region", op: "in", values: ["East"] });
    const withoutEmpty = chart(monthLine, { widgets: [monthLine], page: [east] });
    expect(withoutEmpty.map((r) => r.name)).toEqual(["2024-01", "2024-02", "2024-03", "2024-06"].filter((m) => withoutEmpty.some((r) => r.name === m)));
    expect(withoutEmpty.length).toBeLessThan(6);
    const shown: DashboardWidget = { ...monthLine, marks: { ...monthLine.marks, showEmptyCategories: true } };
    const filled = chart(shown, { widgets: [shown], page: [east] });
    expect(filled.map((r) => r.name)).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    const missing = filled.filter((r) => !withoutEmpty.some((w) => w.name === r.name));
    expect(missing.length).toBe(6 - withoutEmpty.length);
    expect(missing.every((r) => r.sales === 0)).toBe(true);
    expect(missing.map((r) => r.name)).toContain("2024-04");
    expect(missing.map((r) => r.name)).toContain("2024-05");
    expect(total(filled, "sales")).toBe(3900);
    // a visual with nothing filtered is the same either way, and the line draws a point at zero
    expect(chart(shown, { widgets: [shown] })).toEqual(chart(monthLine, { widgets: [monthLine] }));
    expect(renderChart("line", filled, { measureKeys: ["sales"] }).body.querySelectorAll("circle.dot-series")).toHaveLength(6);
  });

  ok("P13.S041", "A click on a bar sends the page a cross-filter on the field the bars are grouped by, and the page applies it to the other visuals", async () => {
    const rows = chart(regionBars) as ChartDataRow[];
    const drawn = renderChart("bar", rows, { measureKeys: ["sales"], rawGroupByField: "region", widgetId: "w-region" });
    expect(drawn.error).toBeUndefined();
    const east = rows.findIndex((r) => r.name === "East");
    const sent = await clickMark(drawn, "rect.bar", east);
    expect(sent).toEqual([{ source: "dlway-chart", type: "cross-filter", field: "region", value: "East", widgetId: "w-region", multi: false }]);
    const state = nextCrossFilter(null, { field: String(sent[0].field), value: sent[0].value as string, widgetId: String(sent[0].widgetId) });
    expect(conditionsOf(monthLine, { widgets: [regionBars, monthLine], crossFilter: state })).toMatchObject([{ field: "region", op: "in", values: ["East"] }]);
  }, { level: "L1" });
  ok("P13.S041b", "Filter action settings: a pick is made by a click, by pointing at a mark or from its menu; clearing the selection shows all values, leaves the filter, or shows nothing", async () => {
    const pick = (clear: "show-all" | "keep" | "exclude") => nextCrossFilter(nextCrossFilter(null, { field: "region", value: "East", widgetId: "a" }), { field: "region", value: "East", widgetId: "a" }, clear);
    expect(pick("show-all")).toBeNull();
    expect(pick("keep")).toMatchObject({ field: "region", value: "East" });
    const none = pick("exclude");
    expect(none).toMatchObject({ empty: true });
    const b = widget("b", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    expect(chart(b, { widgets: [b], crossFilter: none })).toEqual([]);
    // a pick in a chart frame: a click does it by default; pointing does it when the page says so (and a click then does not); a menu-only page ignores both
    const rows = chart(b, { widgets: [b] });
    const messages = async (trigger: "click" | "hover" | "menu", act: "click" | "hover") => {
      const drawn = renderChart("column", rows, { measureKeys: ["sales"], rawGroupByField: "region", widgetId: "b", actionTrigger: trigger });
      expect(drawn.error).toBeUndefined();
      const win = drawn.body.ownerDocument.defaultView!;
      const seen: { type: string; value: string }[] = [];
      win.addEventListener("message", (e) => { if ((e.data as { source?: string })?.source === "dlway-chart") seen.push(e.data as { type: string; value: string }); });
      const bar = drawn.body.querySelector("rect.bar")!;
      if (act === "click") bar.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      else bar.dispatchEvent(new win.MouseEvent("mouseenter"));
      await new Promise((r) => setTimeout(r, 5));
      return seen.filter((m) => m.type === "cross-filter").map((m) => m.value);
    };
    const first = String(rows[0].name);
    expect(await messages("click", "click")).toEqual([first]);
    expect(await messages("click", "hover")).toEqual([]);
    expect(await messages("hover", "hover")).toEqual([first]);
    expect(await messages("hover", "click")).toEqual([]);
    expect(await messages("menu", "click")).toEqual([]);
    expect(await messages("menu", "hover")).toEqual([]);
  });
  ok("P13.S042", "Highlight action: pointing at (or picking) East in one visual dims every other region in the visuals that highlight, and a pie or treemap's own mark names are read too", () => {
    const a = widget("a", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const b: DashboardWidget = { ...widget("b", "column", { columns: [dimension("region")], rows: [measure("sales")] }), interactions: { a: "highlight" } };
    const cf: CrossFilterState = { field: "region", value: "East", values: ["Asia"], sourceWidgetId: "a" };
    // two marks picked with Ctrl: both keep their colour
    expect(crossFilterValues(cf)).toEqual(["East", "Asia"]);
    const rows = chart(b, { widgets: [a, b], crossFilter: cf });
    expect(rows.length).toBe(5);
    const drawn = renderChart("column", rows, { measureKeys: ["sales"], highlight: { field: "region", values: crossFilterValues(cf) } });
    const opacity = Object.fromEntries([...drawn.body.querySelectorAll("rect.bar")].map((el, i) => [rows[i].name, (el as unknown as SVGElement).style.opacity]));
    expect([opacity.East, opacity.Asia]).toEqual(["", ""]);
    expect([opacity.West, opacity.Europe, opacity.Unknown]).toEqual(["0.2", "0.2", "0.2"]);
    // the donut names its slices by d.data.name
    const donut = renderChart("donut", rows, { measureKeys: ["sales"], highlight: { field: "region", values: ["East"] } });
    expect(donut.error).toBeUndefined();
    const sliceOpacity = [...donut.body.querySelectorAll("path.interactive-mark, path")].map((el) => (el as unknown as SVGElement).style.opacity).filter((v) => v !== "");
    expect(sliceOpacity.length).toBeGreaterThan(0);
    // no highlight: nothing is changed
    expect([...renderChart("column", rows, { measureKeys: ["sales"] }).body.querySelectorAll("rect.bar")].every((el) => (el as unknown as SVGElement).style.opacity === "")).toBe(true);
  });

  ok("P13.S043", "URL action: with https://crm/customer/{field} set, a click on customer C001 sends the page that address with the customer filled in, instead of cross-filtering", async () => {
    const customers = widget("w", "column", { columns: [dimension("cust_id")], rows: [measure("sales")] });
    const rows = chart(customers) as ChartDataRow[];
    const drawn = renderChart("bar", rows, { measureKeys: ["sales"], rawGroupByField: "cust_id", widgetId: "w", urlAction: "https://crm/customer/{field}" });
    expect(drawn.error).toBeUndefined();
    const sent = await clickMark(drawn, "rect.bar", rows.findIndex((r) => r.name === "C001"));
    expect(sent).toEqual([{ source: "dlway-chart", type: "url-action", url: "https://crm/customer/C001", widgetId: "w" }]);
  });
  ok("P13.S043b", "URL action placeholders for other fields of the clicked row: https://example.com/{field}?cat={category} opens .../East?cat=Technology — the category of the first East line — and an address that is not http(s) opens nothing", async () => {
    const b = widget("b", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const rows = chart(b, { widgets: [b] });
    expect(urlPlaceholders("https://example.com/{field}?cat={category}&s={segment}")).toEqual(["category", "segment"]);
    expect(urlPlaceholders("https://example.com/{field}")).toEqual([]);
    const map = urlRecordMap(dataset.records, "region", ["category", "segment"]);
    const firstEast = dataset.records.find((r) => r.region === "East")!;
    expect(map.East).toEqual({ category: String(firstEast.category), segment: String(firstEast.segment) });
    const opened = async (urlAction: string) => {
      const drawn = renderChart("column", rows, { measureKeys: ["sales"], rawGroupByField: "region", widgetId: "b", urlAction }, { records: dataset.records });
      expect(drawn.error).toBeUndefined();
      const win = drawn.body.ownerDocument.defaultView!;
      const urls: string[] = [];
      win.addEventListener("message", (e) => { const m = e.data as { source?: string; type?: string; url?: string }; if (m?.source === "dlway-chart" && m.type === "url-action" && m.url) urls.push(m.url); });
      const index = rows.findIndex((r) => r.name === "East");
      drawn.body.querySelectorAll("rect.bar")[index].dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 5));
      return urls.filter(isWebAddress);
    };
    expect(await opened("https://example.com/{field}?cat={category}")).toEqual([`https://example.com/East?cat=${encodeURIComponent(String(firstEast.category))}`]);
    expect(await opened("https://example.com/{field}")).toEqual(["https://example.com/East"]);
    expect(await opened("javascript:alert({category})")).toEqual([]);
  });
  audited("P13.S044", "Go-to-page action: a Button applies a bookmark taken on another page, which opens that page", [{ file: "components/studio/Dashboard.tsx", has: ["onApplyBookmark={applyBookmark}", "setActivePageId(b.pageId)"] }, { file: "components/studio/dashboard/CanvasWidget.tsx", has: ["buttonBookmarkId"] }], { level: "L1" });
  ok("P13.S045", "Parameter actions: clicking the 2-pieces bar of a Quantity chart sets the Minimum quantity parameter to 2, and the vertical reference line of the Quantity × Sales scatter moves from 1 to 2 with it", () => {
    const params = (value: number): DashboardParameter[] => [{ id: "pq", name: "Minimum quantity", kind: "number", numberRange: { min: 0, max: 5, step: 1 }, integer: true, currentValue: value, setByMarkIn: "qty-bars" }];
    const clicked = applyParameterActions(params(1), { field: "qty", value: "2", widgetId: "qty-bars" });
    expect(clicked[0].currentValue).toBe(2);
    expect(applyParameterActions(params(1), { field: "qty", value: "2", widgetId: "somewhere-else" })[0].currentValue).toBe(1);
    const points = dataset.records.map((r) => ({ name: String(r.order_id), x: Number(r.qty), y: Number(r.sales) })) as ChartDataRow[];
    const lineAt = (ps: DashboardParameter[]) => {
      const refs = withParameterValues([{ id: "v", kind: "line", axis: "x", type: "constant", value: 99, valueParam: "pq" }], ps)!;
      const drawn = renderChart("scatter", points, { measureKeys: ["x", "y"], referenceMarks: refs });
      expect(drawn.error).toBeUndefined();
      const dots = marks(drawn, "circle.interactive-mark", ["cx"]).map((m) => Number(m.cx));
      const qty = points.map((p) => Number(p.x));
      const perUnit = (dots[qty.indexOf(Math.max(...qty))] - dots[qty.indexOf(Math.min(...qty))]) / (Math.max(...qty) - Math.min(...qty));
      const origin = dots[qty.indexOf(Math.min(...qty))] - Math.min(...qty) * perUnit;
      const x = Number(drawn.body.querySelector("line.reference-line")!.getAttribute("x1"));
      return (x - origin) / perUnit;
    };
    expect(lineAt(params(1))).toBeCloseTo(1, 6);
    expect(lineAt(clicked)).toBeCloseTo(2, 6);
  });
  ok("P13.S046", "Set actions: clicking East and then Ctrl-clicking Asia builds the set {East, Asia}; a formula colours each region In or Out of it — Sales 5,400 In and 915 Out — and the set follows every click", () => {
    const set: DashboardParameter = { id: "ps", name: "Chosen regions", kind: "set", members: [], currentValue: "", setByMarkIn: "bars" };
    const click = (ps: DashboardParameter[], value: string, multi: boolean) => applyParameterActions(ps, { field: "region", value, widgetId: "bars", multi });
    const one = click([set], "East", false);
    expect(one[0].members).toEqual(["East"]);
    const two = click(one, "Asia", true);
    expect(two[0].members).toEqual(["East", "Asia"]);
    expect(click(two, "West", false)[0].members).toEqual(["West"]); // a plain click starts the set over
    expect(click(two, "Asia", true)[0].members).toEqual(["East"]);
    expect(click(click([set], "East", false), "East", false)[0].members).toEqual([]); // the same mark again empties it
    const inOut = { id: "io", name: "In the set", expression: 'IF(INSET([region], [Chosen regions]), "In", "Out")', resultType: "dimension" as const, datasetId: "d1" };
    const field = { id: "__calc_io", name: "In the set", type: "dimension", calc: true } as Field;
    const colour = widget("c", "column", { columns: [field], rows: [measure("sales")] });
    expect(asMap(chart(colour, { widgets: [colour], calcs: [inOut as never], parameters: two }), "sales")).toEqual({ In: 5400, Out: 915 });
    expect(asMap(chart(colour, { widgets: [colour], calcs: [inOut as never], parameters: one }), "sales")).toEqual({ In: 3900, Out: 2415 });
    expect(parameterConstants(two)["Chosen regions"]).toBe(["East", "Asia"].join(SET_SEPARATOR));
    // INSET also takes the members listed after the value
    expect(evalNode(parseExpression('INSET("east", "East", "West")'), {})).toBe(true);
    expect(evalNode(parseExpression('INSET("Mars", "East", "West")'), {})).toBe(false);
  });
  ok("P13.S047", "Asymmetric drill-down: in a matrix of Category > Sub-category only Furniture is opened — the sub-categories sold under it appear with their own sales, the other categories stay closed, the totals count each sale once, and pressing an arrow opens or closes that row alone", async () => {
    const matrix = (patch: Partial<DashboardWidget> = {}) => widget("m", "matrix", { columns: [dimension("category"), dimension("sub_category")], rows: [measure("sales")] }, patch);
    const sub = (category: string, subCategory: string) => handSum("sales", (r) => r.category === category && r.sub_category === subCategory);
    // closed: one row per category, each marked as having a level under it
    const closed = chart(matrix()).map((r) => [r.name, r.__depth, r.__expandable, r.__open]);
    expect(closed.map((r) => r[0]).sort()).toEqual(["Furniture", "Office Supplies", "Technology"]);
    expect(closed.every((r) => r[1] === 0 && r[2] === 1 && r[3] === 0)).toBe(true);
    // only Furniture opened
    const rows = chart(matrix({ expandedRows: ["Furniture"] }));
    const at = rows.findIndex((r) => r.name === "Furniture");
    const children = rows.slice(at + 1).filter((r) => r.__depth === 1);
    const sold = [...new Set(dataset.records.filter((r) => r.category === "Furniture").map((r) => String(r.sub_category)))].sort();
    expect(sold).toEqual(["Chairs", "Lighting"]); // Desks are in the product list but nobody bought one
    expect(children.map((r) => r.name).sort()).toEqual(sold);
    expect(rows[at + 1].__depth).toBe(1); // directly under it
    for (const child of children) expect(child.sales).toBe(sub("Furniture", String(child.name)));
    expect(children.reduce((s, c) => s + Number(c.sales), 0)).toBe(Number(rows[at].sales)); // the parts are the whole
    expect(rows.filter((r) => r.__depth === 0 && r.__open === 1).map((r) => r.name)).toEqual(["Furniture"]);
    expect(rows.filter((r) => r.__depth === 1)).toHaveLength(sold.length);
    expect(children.every((r) => r.__expandable === undefined)).toBe(true); // the last level has nothing under it
    expect(children.map((r) => r.__key)).toEqual(children.map((r) => `Furniture${ROW_KEY_SEPARATOR}${r.name}`));
    // the drawn matrix: the rows indented, an arrow on each row with a level under it, totals over the categories only
    const dom = renderChart("matrix", rows, { measureKeys: ["sales"], widgetId: "m", rawGroupByField: "category", drillDownEnabled: true, levelFields: ["category", "sub_category"] });
    expect(dom.body.querySelectorAll("tbody tr")).toHaveLength(3 + sold.length);
    expect([...dom.body.querySelectorAll("tbody td[data-depth]")].map((td) => td.getAttribute("data-depth"))).toEqual(rows.map((r) => String(r.__depth)));
    expect([...dom.body.querySelectorAll(".row-toggle")].map((a) => a.getAttribute("aria-label")).sort()).toEqual(["Collapse Furniture", "Expand Office Supplies", "Expand Technology"]);
    expect(dom.body.querySelector("tfoot")!.textContent).toContain("6.3K"); // 6315 over the three categories, not 6315 plus the sub-categories again
    // the order: sub-categories stay under their own category when the rows are sorted by value
    const sorted = renderChart("matrix", rows, { measureKeys: ["sales"], widgetId: "m", sortOrder: "desc" });
    const order = [...sorted.body.querySelectorAll("tbody td[data-depth]")].map((td) => [td.getAttribute("data-depth"), td.textContent!.replace(/^[▸▾]/, "")]);
    const furniture = order.findIndex((o) => o[1] === "Furniture");
    expect(order.slice(furniture + 1, furniture + 1 + sold.length).map((o) => o[0])).toEqual(sold.map(() => "1"));
    const sortedChildren = children.slice().sort((a, b) => Number(b.sales) - Number(a.sales)).map((c) => c.name);
    expect(order.slice(furniture + 1, furniture + 1 + sold.length).map((o) => o[1])).toEqual(sortedChildren);
    // pressing an arrow sends the rows that are open once it is pressed; the dashboard keeps them as the visual's setting
    const sent = await clickMark(dom, ".row-toggle", rows.length === 0 ? 0 : [...dom.body.querySelectorAll(".row-toggle")].findIndex((a) => a.getAttribute("aria-label") === "Expand Technology"));
    const message = sent.find((m) => m.type === "expand-row")!;
    expect(message).toMatchObject({ widgetId: "m", field: "category" });
    const open = JSON.parse(String(message.value)) as string[];
    expect(open.sort()).toEqual(["Furniture", "Technology"]);
    const both = chart(matrix({ expandedRows: open }));
    expect(both.filter((r) => r.__depth === 0 && r.__open === 1).map((r) => r.name).sort()).toEqual(["Furniture", "Technology"]);
    expect(both.filter((r) => r.__depth === 1).length).toBe(sold.length + new Set(dataset.records.filter((r) => r.category === "Technology").map((r) => r.sub_category)).size);
    expect(toggleOpenRows(open, "Technology")).toEqual(["Furniture"]);
    expect(toggleOpenRows(["Furniture"], "Furniture")).toBeUndefined();
    // a row of the open level picks by its own field, not the field of the level above
    const firstChild = [...dom.body.querySelectorAll("tbody td[data-depth]")].findIndex((td) => td.getAttribute("data-depth") === "1");
    const pick = await clickMark(dom, "tbody tr", firstChild);
    expect(pick.find((m) => m.type === "cross-filter")).toMatchObject({ field: "sub_category" });
    expect(sold).toContain(String(pick.find((m) => m.type === "cross-filter")!.value));
    // with a filter, the rows under a category are the filtered rows
    const filtered = chart(matrix({ expandedRows: "all" }), { page: [condition({ field: "status", op: "not_in", values: ["Cancelled"] })] });
    expect(filtered.filter((r) => r.__depth === 0).reduce((s, r) => s + Number(r.sales), 0)).toBe(6115);
    expect(filtered.filter((r) => r.__depth === 1).reduce((s, r) => s + Number(r.sales), 0)).toBe(6115);
  });
  ok("P13.S048", "Multi-select by Ctrl-click: picking East and then Asia with Ctrl held keeps both (Sales 5,400 in the other visuals), Ctrl-clicking East again takes it off, and a plain click starts over", () => {
    const click = (current: CrossFilterState | null, value: string, multi: boolean) => nextCrossFilter(current, { field: "region", value, widgetId: "a", multi });
    const east = click(null, "East", false);
    const both = click(east, "Asia", true);
    expect(crossFilterValues(both!)).toEqual(["East", "Asia"]);
    const sales = widget("k", "card", { rows: [measure("sales")] });
    expect(card(measure("sales"), { widgets: [sales], crossFilter: both }, "k")).toBe(5400);
    const three = click(both, "West", true);
    expect(crossFilterValues(three!)).toEqual(["East", "Asia", "West"]);
    expect(crossFilterValues(click(three, "East", true)!)).toEqual(["Asia", "West"]);
    expect(click(click(both, "East", true), "Asia", true)).toBeNull(); // the last one off clears
    expect(click(both, "Europe", false)).toEqual({ field: "region", value: "Europe", sourceWidgetId: "a" });
    // a Ctrl-click in another visual starts a new pick
    expect(nextCrossFilter(both, { field: "region", value: "West", widgetId: "z", multi: true })).toEqual({ field: "region", value: "West", sourceWidgetId: "z" });
  });
  ok("P13.S049", "Associative selection states: with Region = East picked and Segment = Corporate chosen elsewhere, each Region value is selected (the one picked), alternative (the Corporate lines have it, but it is not picked) or excluded (the Corporate lines have none) — the list shows each in its own style", () => {
    const all = getDistinctValues(dataset.records, "region");
    const segment = slicer("s-segment", dimension("segment"), ["Corporate"]);
    const region = slicer("s-region", dimension("region"), ["East"], { slicerStates: true });
    const available = new Set(getDistinctValues(applyRowFilters(dataset.records, conditionsOf(region, { widgets: [segment, region] })), "region").map(String));
    const offered = offeredValues(all, available, ["East"], { showExcluded: true });
    const state = (v: string) => offered.find((o) => o.value === v)?.state;
    const corporateRegions = new Set(dataset.records.filter((r) => r.segment === "Corporate").map((r) => String(r.region)));
    for (const v of all.map(String)) {
      if (v === "East") expect(state(v)).toBe("selected"); // picked stays selected, even though no Corporate line is in the East
      else expect(state(v)).toBe(corporateRegions.has(v) ? "alternative" : "excluded");
    }
    // with nothing picked the values left are simply possible
    expect(offeredValues(all, available, [], { showExcluded: true }).filter((o) => o.state === "possible").length).toBe(corporateRegions.size);
    const markup = renderToStaticMarkup(createElement(SlicerWidget, { widget: region, records: dataset.records, availableRecords: applyRowFilters(dataset.records, conditionsOf(region, { widgets: [segment, region] })), onSelectionChange: () => {} }));
    expect(markup).toContain('data-state="selected"');
    expect(markup).toContain('data-state="alternative"');
    expect(markup).toContain('data-state="excluded"');
  });
  ok("P13.S050", "A bar listing the current selections, with a clear button: a picked mark, a slicer with picks, a page filter and a drilled visual are each listed, each clears on its own, and Clear all leaves a locked filter", () => {
    const sl = slicer("s", dimension("category"), ["Furniture", "Technology"]);
    const drilled: DashboardWidget = { ...widget("d", "column", { columns: [dimension("category")], rows: [measure("sales")] }), drillPath: ["Furniture"] };
    const free = condition({ field: "region", op: "in", values: ["East"] });
    const locked = condition({ field: "status", op: "not_in", values: ["Cancelled"], locked: true });
    const page: DashboardPage = { ...createDashboardPage("P"), widgets: [sl, drilled], filterConditions: [free, locked], crossFilter: { field: "region", value: "East", sourceWidgetId: "d" } };
    const items = selectionSummary(page, (c) => `${c.field}: ${conditionSummary(c)}`);
    expect(items.map((i) => i.kind)).toEqual(["cross-filter", "slicer", "drill", "filter", "filter"]);
    expect(items[1].label).toBe("category: Furniture, Technology");
    expect(items[2].label).toContain("Furniture");
    const cleared = clearSelection(page, items[1]);
    expect(cleared.widgets.find((w) => w.id === "s")!.sliceSelection).toEqual([]);
    expect(clearSelection(page, items[0]).crossFilter).toBeNull();
    expect(clearSelection(page, items[2]).widgets.find((w) => w.id === "d")!.drillPath).toEqual([]);
    const all = clearSelection(page, "all");
    expect(all.crossFilter).toBeNull();
    expect(all.filterConditions.map((c) => c.id)).toEqual([locked.id]);
    expect(selectionSummary(all, (c) => c.field).map((i) => i.id)).toEqual([locked.id]);
    const markup = renderToStaticMarkup(createElement(SelectionsBar, { items, onClear: () => {} }));
    expect(markup).toContain("Clear all");
    expect((markup.match(/data-selection=/g) ?? []).length).toBe(5);
    expect(renderToStaticMarkup(createElement(SelectionsBar, { items: [], onClear: () => {} }))).toBe("");
  });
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
  ok("P13.S060b", "Expand all down one level, and a drill mode switch: one setting opens every row of a three-level matrix to the last level; a visual set to drill mode opens the level under a mark that is clicked, set to pick it picks the mark instead", async () => {
    const three = widget("t", "matrix", { columns: [dimension("region"), dimension("category"), dimension("sub_category")], rows: [measure("sales")] });
    const level0 = chart(three);
    expect(level0.every((r) => r.__depth === 0 && r.__open === 0)).toBe(true);
    const everything = chart({ ...three, expandedRows: "all" });
    const depths = everything.map((r) => r.__depth);
    expect(new Set(depths)).toEqual(new Set([0, 1, 2]));
    // every region is followed by its categories and each of those by its sub-categories, and the parts add up to the whole at every level
    const regionRows = everything.filter((r) => r.__depth === 0);
    expect(regionRows.map((r) => r.name).sort()).toEqual(level0.map((r) => r.name).sort());
    for (const region of regionRows) {
      const block = everything.slice(everything.indexOf(region) + 1).filter((r, i, rest) => rest.slice(0, i + 1).every((x) => Number(x.__depth) > 0));
      const categories = block.filter((r) => r.__depth === 1);
      expect(categories.reduce((s, r) => s + Number(r.sales), 0)).toBe(Number(region.sales));
      for (const category of categories) {
        const subs = block.slice(block.indexOf(category) + 1).filter((r, i, rest) => rest.slice(0, i + 1).every((x) => Number(x.__depth) > 1));
        expect(subs.reduce((s, r) => s + Number(r.sales), 0)).toBe(Number(category.sales));
        expect(subs.every((s) => s.__depth === 2 && s.__expandable === undefined)).toBe(true);
      }
    }
    // opened from a drilled-down level, the rows start there: drilled into East, its categories open to their sub-categories
    const east = chart({ ...three, drillPath: ["East"], expandedRows: "all" });
    expect(east.filter((r) => r.__depth === 0).map((r) => r.name).sort()).toEqual(["Furniture", "Office Supplies", "Technology"]);
    expect(east.filter((r) => r.__depth === 1).reduce((s, r) => s + Number(r.sales), 0)).toBe(3900);
    // the setting is a list or "all", kept with the visual
    expect(isRowOpen("all", "x")).toBe(true);
    expect(isRowOpen(["a"], "a")).toBe(true);
    expect(isRowOpen(["a"], "b")).toBe(false);
    expect(isRowOpen(undefined, "a")).toBe(false);
    // drill mode: a click opens the next level (the path of the rows above it is sent along); pick mode sends a pick
    expect(drillsOnClick(three)).toBe(true);
    expect(drillsOnClick({ ...three, drillMode: "pick" })).toBe(false);
    expect(drillsOnClick({ ...three, drillPath: ["East", "Furniture"] })).toBe(false); // at the last level there is nothing to open
    expect(drillsOnClick(widget("one", "matrix", { columns: [dimension("region")], rows: [measure("sales")] }))).toBe(false);
    const draw = (drill: boolean) => renderChart("matrix", chart({ ...three, expandedRows: ["East"] }), { measureKeys: ["sales"], widgetId: "t", rawGroupByField: "region", drillDownEnabled: drill, levelFields: ["region", "category", "sub_category"] });
    const rowIndex = (dom: ReturnType<typeof draw>, text: string) => [...dom.body.querySelectorAll("tbody tr")].findIndex((tr) => tr.querySelector("td")!.textContent!.replace(/^[▸▾]/, "") === text);
    const drilling = draw(true);
    const sentDrill = await clickMark(drilling, "tbody tr", rowIndex(drilling, "Technology"));
    expect(sentDrill.find((m) => m.type === "drilldown")).toMatchObject({ value: "Technology", path: ["East", "Technology"], widgetId: "t" });
    const picking = draw(false);
    const sentPick = await clickMark(picking, "tbody tr", rowIndex(picking, "Technology"));
    expect(sentPick.find((m) => m.type === "drilldown")).toBeUndefined();
    expect(sentPick.find((m) => m.type === "cross-filter")).toMatchObject({ field: "category", value: "Technology" });
    // a drill from the dashboard: the path joins the one the visual already has and the opened rows are cleared
    const drilledInto = { ...three, drillPath: ["East"] };
    expect(chart({ ...drilledInto, drillPath: [...drilledInto.drillPath, "Technology"] }).map((r) => r.name).sort()).toEqual(
      [...new Set(dataset.records.filter((r) => r.region === "East" && r.category === "Technology").map((r) => String(r.sub_category)))].sort(),
    );
  });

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
  ok("P13.S061b", "Drill-through that keeps the filters of the source page: the clicked value plus the page's filters and its selection arrive on a page that asks for them, and going back takes off exactly those", () => {
    let n = 0;
    const next = () => `id${++n}`;
    const source = { filterConditions: [condition({ field: "status", op: "not_in", values: ["Cancelled"] }), condition({ field: "region", op: "in", values: ["East"], scope: "visual", widgetId: "x" })], crossFilter: { field: "category", value: "Technology", sourceWidgetId: "a" } as CrossFilterState };
    const plain = drillthroughConditions(source, {}, "product_name", "Laptop Pro 14", next);
    expect(plain.map((c) => c.field)).toEqual(["product_name"]);
    const kept = drillthroughConditions(source, { drillthroughKeepFilters: true }, "product_name", "Laptop Pro 14", next);
    expect(kept.map((c) => c.field)).toEqual(["product_name", "status", "category"]); // the visual-scoped filter stays behind
    expect(new Set(kept.map((c) => c.id)).size).toBe(3);
    // the detail page, filtered by all three, shows only the non-cancelled Technology sales of that product
    const detail = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    expect(asMap(chart(detail, { widgets: [detail], page: kept }), "sales")).toEqual({ "Laptop Pro 14": handSum("sales", (r) => r.product_name === "Laptop Pro 14" && r.status !== "Cancelled" && r.category === "Technology") });
    const returned = withoutDrillthrough([...kept, condition({ field: "region", op: "in", values: ["West"] })], { field: "product_name", value: "Laptop Pro 14", addedConditionIds: kept.map((c) => c.id) });
    expect(returned.map((c) => c.field)).toEqual(["region"]);
  });
  ok("P13.S062", "A tooltip page: pointing at the East bar of a region chart tells the page which mark and where, and the visual chosen as its tooltip is drawn narrowed to East — Technology 3480, Furniture 320, Office Supplies 100 — and goes away when the pointer leaves", async () => {
    const tip = widget("tip", "column", { columns: [dimension("category")], rows: [measure("sales")] });
    const source: DashboardWidget = { ...regionBars, tooltipWidgetId: "tip" };
    const rows = chart(source, { widgets: [source, tip] });
    const win = (dom: ReturnType<typeof renderChart>) => dom.body.ownerDocument.defaultView as unknown as Window & typeof globalThis;
    const pointAt = async (dom: ReturnType<typeof renderChart>, type: string, index: number): Promise<Record<string, unknown>[]> => {
      const received: Record<string, unknown>[] = [];
      win(dom).addEventListener("message", (e: MessageEvent) => { if (e.data?.source === "dlway-chart") received.push(e.data); });
      dom.body.querySelectorAll(".interactive-mark")[index].dispatchEvent(new (win(dom).MouseEvent)(type, { bubbles: true, clientX: 60, clientY: 35 }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      return received;
    };
    const draw = (extra: Record<string, unknown>) => renderChart("column", rows, { measureKeys: ["sales"], widgetId: source.id, rawGroupByField: "region", ...extra });
    const dom = draw({ tooltipWidgetId: "tip" });
    const eastAt = rows.findIndex((r) => r.name === "East");
    const entered = await pointAt(dom, "mouseenter", eastAt);
    expect(entered.find((m) => m.type === "mark-hover")).toMatchObject({ widgetId: "w-region", field: "region", value: "East", x: 60, y: 35 });
    const left = await pointAt(dom, "mouseleave", eastAt);
    expect(left.find((m) => m.type === "mark-hover-end")).toBeDefined();
    // a visual with no tooltip page says nothing when it is pointed at
    const plain = draw({});
    expect(await pointAt(plain, "mouseenter", eastAt)).toEqual([]);
    // the tooltip visual: its own rows, narrowed to the pointed mark
    const ctx = { parameters: [], sources: [], datasetCache: datasetCache(), aggregateCache: {}, calculatedFields: [], conditionsFor: (w: DashboardWidget) => conditionsOf(w, { widgets: [source, tip] }) };
    expect(asMap(tooltipChartData(tip, { field: "region", value: "East" }, ctx).chartData, "sales")).toEqual({ Technology: 3480, Furniture: 320, "Office Supplies": 100 });
    expect(Object.values(asMap(tooltipChartData(tip, { field: "region", value: "Asia" }, ctx).chartData, "sales")).reduce((s, v) => s + v, 0)).toBe(1500);
    // the page's own filters still apply inside the small window, and the visual on the page is not changed by it
    const withFilter = { ...ctx, conditionsFor: (w: DashboardWidget) => conditionsOf(w, { widgets: [source, tip], page: [condition({ field: "category", op: "in", values: ["Technology"] })] }) };
    expect(asMap(tooltipChartData(tip, { field: "region", value: "East" }, withFilter).chartData, "sales")).toEqual({ Technology: 3480 });
    expect(asMap(chart(tip, { widgets: [source, tip] }), "sales")).toEqual({ Technology: handSum("sales", (r) => r.category === "Technology"), Furniture: handSum("sales", (r) => r.category === "Furniture"), "Office Supplies": handSum("sales", (r) => r.category === "Office Supplies") });
  });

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
  ok("P13.S063b", "Bookmarks that keep what is visible, bookmark groups, a navigator and a slide show: a bookmark brings back the chart or the table that was showing and the parameters, groups list together, the navigator has a button for each bookmark of its group, and a slide show moves through a story step by step", () => {
    const chartWidget: DashboardWidget = widget("chart", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const tableWidget: DashboardWidget = { ...widget("table", "table", { columns: [dimension("region")], rows: [measure("sales")] }), hidden: true };
    const open: DashboardParameter = { id: "pf", name: "Panel open", kind: "boolean", currentValue: 1 };
    const members: DashboardParameter = { id: "ps", name: "Chosen", kind: "set", members: ["East"], currentValue: "" };
    const page = { id: "p1", widgets: [chartWidget, tableWidget], filterConditions: [], crossFilter: null };
    const asChart = bookmarkOfPage("b-chart", "Chart view", page, null, { parameters: [open, members], group: "Views" });
    const asTable = bookmarkOfPage("b-table", "Table view", { ...page, widgets: [{ ...chartWidget, hidden: true }, { ...tableWidget, hidden: false }] }, null, { parameters: [{ ...open, currentValue: 0 }, { ...members, members: [] }], group: "Views" });
    expect(asChart.hiddenIds).toEqual(["table"]);
    expect(asTable.hiddenIds).toEqual(["chart"]);
    // applying the table view: the chart goes, the table shows, the parameters come back
    const pages = [{ ...createDashboardPage("P"), id: "p1", widgets: [chartWidget, tableWidget] }];
    const afterTable = applyBookmarkToPages(pages, asTable);
    expect(afterTable[0].widgets.map((w) => [w.id, !!w.hidden])).toEqual([["chart", true], ["table", false]]);
    expect(applyBookmarkToPages(afterTable, asChart)[0].widgets.map((w) => [w.id, !!w.hidden])).toEqual([["chart", false], ["table", true]]);
    const parametersBack = applyBookmarkToParameters([open, members], asTable);
    expect(parametersBack.map((p) => (p.kind === "set" ? p.members : p.currentValue))).toEqual([0, []]);
    expect(applyBookmarkToParameters([open], { parameterValues: undefined })[0]).toBe(open);
    // an older bookmark (no record of what was hidden) leaves the visibility alone
    const old = { ...asChart, hiddenIds: undefined, parameterValues: undefined };
    expect(applyBookmarkToPages(afterTable, old)[0].widgets.map((w) => !!w.hidden)).toEqual([true, false]);
    // groups
    const loose: DashboardBookmark = { ...asChart, id: "x", name: "Loose", group: undefined };
    expect(groupBookmarks([asChart, loose, asTable]).map((g) => [g.group, g.bookmarks.map((b) => b.id)])).toEqual([["", ["x"]], ["Views", ["b-chart", "b-table"]]]);
    // the navigator: a button for each bookmark of its group
    const navigator: DashboardWidget = { ...widget("nav", "navigator", {}), marks: { ...DEFAULT_MARKS, navigatorGroup: "Views" } };
    const nav = renderToStaticMarkup(createElement(CanvasWidget, { widget: navigator, selected: false, onSelect: () => {}, onRemove: () => {}, onResizeStop: () => {}, onDragStop: () => {}, chartData: [], measureKeys: [], hasConfig: true, bookmarks: [asChart, loose, asTable] }));
    expect(nav).toContain("Chart view");
    expect(nav).toContain("Table view");
    expect(nav).not.toContain("Loose");
    // the slide show: the step after, round to the first when it loops, and stop at the end when it does not
    const story: DashboardStory = { id: "s", name: "Tour", pointBookmarkIds: ["a", "b", "c"] };
    expect([nextSlide(story, 0, false), nextSlide(story, 1, false), nextSlide(story, 2, false), nextSlide(story, 2, true)]).toEqual([1, 2, null, 0]);
    expect(nextSlide({ pointBookmarkIds: [] }, 0, true)).toBeNull();
  });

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
  ok("P13.S067", "Personalize visuals: a viewer switches a column chart to a bar or a table where the author allows it — the fields stay, the choice is the viewer's alone, and a type the author did not allow is ignored", () => {
    const column: DashboardWidget = { ...regionBars, personalizeTypes: ["bar", "table"] };
    const plain: DashboardWidget = widget("plain", "column", { columns: [dimension("region")], rows: [measure("sales")] });
    const shown = applyPersonalization([column, plain], { [column.id]: "bar", plain: "bar" });
    expect(shown[0]).toMatchObject({ chartType: "bar", personalizedFrom: "column" });
    expect(shown[0].shelves).toBe(column.shelves);
    expect(shown[1]).toBe(plain); // not offered by the author
    expect(applyPersonalization([column], { [column.id]: "treemap" })[0]).toBe(column);
    expect(applyPersonalization([column], { [column.id]: "column" })[0]).toBe(column);
    const list = [column];
    expect(applyPersonalization(list, {})).toBe(list);
    // the same fields draw in the other type
    const rows = chart(shown[0], { widgets: [shown[0]] });
    expect(asMap(rows, "sales")).toEqual(asMap(chart(column, { widgets: [column] }), "sales"));
    expect(renderChart("bar", rows, { measureKeys: ["sales"] }).body.querySelectorAll("rect.bar")).toHaveLength(rows.length);
    // reading view offers the choice on the visual, and shows the type the author gave it as the first
    const inTheme = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(ThemeProvider, null, createElement(CanvasWidget, { widget: shown[0], selected: false, onSelect: () => {}, onRemove: () => {}, onResizeStop: () => {}, onDragStop: () => {}, chartData: rows, measureKeys: ["sales"], hasConfig: true, ...props } as never)));
    const reading = inTheme({ readingView: true });
    expect(reading).toContain('aria-label="Chart type"');
    expect(reading.indexOf("<option")).toBeLessThan(reading.indexOf("bar</option>") + 1);
    expect(reading).toContain("column");
    expect(inTheme({ readingView: false })).not.toContain('aria-label="Chart type"');
  });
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
  ok("P13.S080b", "Parameter types: whole numbers, text, true/false, dates and date-times (kept as milliseconds, so they compare with a date column), lists refreshed from a field, and a default taken from a calculation (the average sale 526.25, the latest order date)", () => {
    const integer = newParameter("number", "Count", { numberRange: { min: 0, max: 10, step: 1 }, integer: true });
    expect(coerceParameterValue({ ...integer, kind: "number" }, 3.7)).toBe(4);
    expect(coerceParameterValue({ ...integer, kind: "number" }, 99)).toBe(10);
    expect(coerceParameterValue({ ...integer, kind: "number" }, "abc")).toBe(0);
    expect(coerceParameterValue({ kind: "boolean" }, "true")).toBe(1);
    expect(coerceParameterValue({ kind: "boolean" }, 0)).toBe(0);
    expect(coerceParameterValue({ kind: "date" }, "2024-03-05T10:30")).toBe(Date.UTC(2024, 2, 5));
    expect(coerceParameterValue({ kind: "datetime" }, "2024-03-05T10:30")).toBe(Date.UTC(2024, 2, 5, 10, 30));
    expect(dateToMillis("not a date")).toBeNull();
    expect(coerceParameterValue({ kind: "list", listValues: ["a", "b"] }, "zzz")).toBe("a");
    // a date parameter in a formula: sales on or after 1 March
    const since = { ...newParameter("date", "Since", { currentValue: "2024-03-01" }), id: "p1" } as DashboardParameter;
    const late = calculated("late", "Late sales", "SUM(IF([order_date] >= [Since], [sales], 0))");
    const card1 = widget("k", "card", { rows: [calculatedField(late)] });
    expect(chart(card1, { calcs: [late], parameters: [since] })[0]["__calc_late"]).toBe(handSum("sales", (r) => Number(r.order_date) >= Date.UTC(2024, 2, 1)));
    // a true/false parameter switches a measure
    const include = { ...newParameter("boolean", "Take off refunds", { currentValue: 1 }), id: "p2" } as DashboardParameter;
    const net = calculated("net2", "Sales less refunds", "IF([Take off refunds], SUM([sales]) - SUM([refund]), SUM([sales]))");
    const card2 = widget("k2", "card", { rows: [calculatedField(net)] });
    expect(chart(card2, { calcs: [net], parameters: [include] })[0]["__calc_net2"]).toBe(handSum("sales") - handSum("refund"));
    expect(chart(card2, { calcs: [net], parameters: [{ ...include, currentValue: 0 }] })[0]["__calc_net2"]).toBe(6315);
    // text: a list refreshed from a field takes the values the data has, keeps the pick that is still there, and moves off one that is gone
    const regionList: DashboardParameter = { id: "p3", name: "Region", kind: "list", listFromField: { datasetId: "d1", field: "region" }, listValues: ["Mars"], currentValue: "Mars" };
    const refreshed = refreshListParameters([regionList], () => dataset.records);
    expect(refreshed[0].listValues).toEqual(["Asia", "East", "Europe", "Unknown", "West"]);
    expect(refreshed[0].currentValue).toBe("Asia");
    expect(refreshListParameters(refreshed, () => dataset.records)).toBe(refreshed);
    const east = refreshListParameters([{ ...regionList, currentValue: "East", listValues: [] }], () => dataset.records);
    expect(east[0].currentValue).toBe("East");
    // a default from a calculation
    const average: DashboardParameter = { id: "p4", name: "Typical sale", kind: "number", currentValue: 0, defaultExpression: { datasetId: "d1", expression: "AVERAGE([sales])" } };
    expect(evaluateParameterDefault(average, dataset.records)).toBeCloseTo(526.25, 9);
    const latest: DashboardParameter = { id: "p5", name: "Latest", kind: "date", currentValue: 0, defaultExpression: { datasetId: "d1", expression: "MAX([order_date])" } };
    expect(evaluateParameterDefault(latest, dataset.records)).toBe(Math.floor(Math.max(...dataset.records.map((r) => Number(r.order_date))) / 864e5) * 864e5);
    expect(evaluateParameterDefault({ ...average, defaultExpression: { datasetId: "d1", expression: "(((" } }, dataset.records)).toBeNull();
    // titles read them in words
    expect(applyParameterTemplate("{Since} / {Take off refunds}", [since, include])).toBe("2024-03-01 / Yes");
  });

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
  ok("P13.S084", "A reference line whose value is a parameter: the Target line on the Sales by region columns sits at the slider's 2,000, moves to 3,000 with it, and the parameter that is gone leaves the number the line had", () => {
    const rows = chart(regionBars, { widgets: [regionBars] }) as ChartDataRow[];
    const target = (value: number): DashboardParameter[] => [{ id: "pt", name: "Target", kind: "number", numberRange: { min: 0, max: 5000, step: 100 }, currentValue: value }];
    const drawn = (ps: DashboardParameter[]) => {
      const refs = withParameterValues([{ id: "t", kind: "line", type: "constant", value: 500, valueParam: "pt", label: "Target {value}" }], ps)!;
      const chartDom = renderChart("column", rows, { measureKeys: ["sales"], referenceMarks: refs });
      expect(chartDom.error).toBeUndefined();
      const bars = marks(chartDom, "rect.bar", ["y", "height"]);
      const east = rows.findIndex((r) => r.name === "East");
      const bottom = Number(bars[east].y) + Number(bars[east].height);
      const perUnit = Number(bars[east].height) / 3900;
      const line = chartDom.body.querySelector("line.reference-line")!;
      return { value: (bottom - Number(line.getAttribute("y1"))) / perUnit, label: chartDom.body.querySelector("g.reference-marks text")?.textContent };
    };
    expect(drawn(target(2000)).value).toBeCloseTo(2000, 6);
    expect(drawn(target(2000)).label).toBe("Target 2,000");
    expect(drawn(target(3000)).value).toBeCloseTo(3000, 6);
    expect(drawn([]).value).toBeCloseTo(500, 6);
    // a band can take either end from a parameter
    const band = withParameterValues([{ id: "b", kind: "band", fromType: "min", toType: "max", fromParam: "pt" }], target(1000))![0];
    expect(band).toMatchObject({ fromType: "constant", fromValue: 1000, toType: "max" });
  });
  ok("P13.S085", "Show or hide a container by a field or parameter value: a container that shows while the View parameter is Table, or while the total sales pass 5,000 — and its visuals go with it", () => {
    const view = (value: string): DashboardParameter => ({ id: "pv", name: "View", kind: "list", listValues: ["Chart", "Table"], currentValue: value });
    const box: DashboardWidget = { ...widget("tbl", "container", {}), visibleWhen: { kind: "parameter", parameterId: "pv", op: "eq", value: "table" } }; // not case sensitive
    const kid: DashboardWidget = { ...widget("k", "table", {}), containerId: "tbl" };
    expect(shownWidgets([box, kid], [view("Table")]).length).toBe(2);
    expect(shownWidgets([box, kid], [view("Chart")]).length).toBe(0);
    // a number from the data: the same card of sales, worked out for the page now
    const sales = widget("s", "card", { rows: [measure("sales")] });
    const worked = (filters: FilterCondition[]) => (formula: string) => (formula === "SUM([sales])" ? Number(chart(sales, { widgets: [sales], page: filters })[0].sales) : null);
    const big: DashboardWidget = { ...widget("big", "container", {}), visibleWhen: { kind: "measure", expression: "SUM([sales])", datasetId: "d1", op: "gt", value: 5000 } };
    expect(shownWidgets([big], [], worked([])).length).toBe(1);
    expect(shownWidgets([big], [], worked([condition({ field: "region", op: "in", values: ["West"] })])).length).toBe(0);
    // a set parameter is read by its members; empty and not empty
    const chosen: DashboardParameter = { id: "ps", name: "Chosen", kind: "set", members: ["East"], currentValue: "" };
    const ifChosen: DashboardWidget = { ...widget("c", "card", {}), visibleWhen: { kind: "parameter", parameterId: "ps", op: "not_empty" } };
    expect(isShown(ifChosen, [chosen])).toBe(true);
    expect(isShown(ifChosen, [{ ...chosen, members: [] }])).toBe(false);
    // a parameter that is gone, or a number that cannot be worked out, leaves the visual shown
    expect(isShown(ifChosen, [])).toBe(true);
    expect(isShown(big, [], () => null)).toBe(true);
  });

  ok("P13.S086", "Titles can be dynamic: a title holding {Region} shows the parameter's current value", () => {
    expect(applyParameterTemplate("Sales — {Region}", [listParameter("p", "Region", ["East"], "East")])).toBe("Sales — East");
  }, { level: "L1" });
  ok("P13.S086b", "Titles driven by a measure: \"Sales {=SUM([sales])} across {=COUNT([sales])} lines\" reads 6,315 across 12 lines, and 3,900 across 5 once the page is on East; {name} still quotes a parameter", () => {
    const titled: DashboardWidget = { ...regionBars, marks: { ...regionBars.marks, title: "Sales {=SUM([sales])} across {=COUNT([sales])} lines for {Quarter}", yAxisTitle: "Average {=AVERAGE([sales])}" } };
    const context = (conds: FilterCondition[]) => ({ parameters: [{ id: "pq", name: "Quarter", kind: "text" as const, currentValue: "Q1" }], sources: [], datasetCache: datasetCache(), aggregateCache: {}, calculatedFields: [], conditionsFor: (w: DashboardWidget) => conditionsOf(w, { widgets: [titled], page: conds }) });
    const all = computeWidgetChartData(titled, context([]));
    expect(all.quotedText?.title).toBe("Sales 6,315 across 12 lines for {Quarter}");
    expect(all.quotedText?.yAxisTitle).toBe("Average 526.25");
    expect(applyParameterTemplate(all.quotedText?.title, [{ id: "pq", name: "Quarter", kind: "text", currentValue: "Q1" }])).toBe("Sales 6,315 across 12 lines for Q1");
    const east = computeWidgetChartData(titled, context([condition({ field: "region", op: "in", values: ["East"] })]));
    expect(east.quotedText?.title).toBe("Sales 3,900 across 5 lines for {Quarter}");
    expect(computeWidgetChartData(regionBars, context([])).quotedText).toBeUndefined();
    expect(measureTokens("a {=SUM([x])} b {c} {=MAX([y])}")).toEqual(["SUM([x])", "MAX([y])"]);
    expect(fillMeasureTokens("{=1/0}", () => null)).toBe("");
    expect(formatTitleNumber(1234567.891)).toBe("1,234,567.89");
  });
  ok("P13.S087", "A visual shown only when a condition holds: the East detail table appears only while the Region slicer has East picked (sales of the page equal 3,900), and comparisons work on numbers, text and emptiness", () => {
    const detail: DashboardWidget = { ...widget("d", "table", {}), visibleWhen: { kind: "measure", expression: "SUM([sales])", datasetId: "d1", op: "eq", value: 3900 } };
    const sales = widget("s", "card", { rows: [measure("sales")] });
    const total = (region: string[]) => (formula: string) => (formula === "SUM([sales])" ? Number(chart(sales, { widgets: [sales, slicer("sl", dimension("region"), region)] })[0].sales) : null);
    expect(isShown(detail, [], total(["East"]))).toBe(true);
    expect(isShown(detail, [], total(["Asia"]))).toBe(false);
    const cmp = (op: NonNullable<DashboardWidget["visibleWhen"]>["op"], actual: number | string, value?: number | string) => isShown({ visibleWhen: { kind: "parameter", parameterId: "p", op, value } }, [{ id: "p", name: "P", kind: typeof actual === "number" ? "number" : "text", currentValue: actual }]);
    expect([cmp("gt", 5, 3), cmp("gte", 3, 3), cmp("lt", 2, 3), cmp("lte", 4, 3), cmp("neq", 4, 3)]).toEqual([true, true, true, false, true]);
    expect([cmp("contains", "Hello World", "world"), cmp("eq", "East", "east"), cmp("empty", "", undefined), cmp("not_empty", "x", undefined), cmp("empty", "x", undefined)]).toEqual([true, true, true, true, false]);
    expect(isShown({ hidden: true }, [])).toBe(false);
    expect(isShown({}, [])).toBe(true);
  });
  ok("P13.S088", "Formatting that follows a measure switch: a Measure list of sales, profit and qty swaps the measure of one chart, and each item can carry its own number format — picking sales labels the East bar $3,900, picking qty gives plain units, an item with no format keeps the measure's own", () => {
    const money = ITEM_FORMATS.find((f) => f.id === "currency")!.spec!;
    const plain = ITEM_FORMATS.find((f) => f.id === "number")!.spec!;
    const base = { ...listParameter("p-m", "Measure", ["sales", "profit", "qty"], "sales") };
    const bound = withItemFormat(withItemFormat(base, "sales", "currency"), "qty", "number");
    expect(bound.itemFormats).toEqual({ sales: money, qty: plain });
    expect(itemFormatId(bound, "sales")).toBe("currency");
    expect(itemFormatId(bound, "profit")).toBe("own");
    expect(itemFormatId({ itemFormats: { x: { kind: "number", decimalPlaces: 7 } } }, "x")).toBe("custom");
    expect(withItemFormat(bound, "qty", "own").itemFormats).toEqual({ sales: money });
    expect(withItemFormat(withItemFormat(base, "sales", "currency"), "sales", "own").itemFormats).toBeUndefined();
    const bars = widget("w", "column", { columns: [dimension("region")], rows: [{ ...measure("sales"), paramId: "p-m" } as Field] });
    const labelsFor = (p: DashboardParameter): Record<string, string> => {
      const rows = chart(bars, { parameters: [p] });
      const key = String(p.currentValue);
      const code = applyValueFormat(getGenerator("column")!(rows, [], { measureKeys: [key], groupByKey: "name", showLabels: true }), formatOfSwitchedMeasure(bars, [p]));
      const dom = renderCode(code);
      return Object.fromEntries(rows.map((r, i) => [r.name, dom.body.querySelectorAll("text.bar-label")[i]?.textContent ?? ""]));
    };
    expect(labelsFor(bound).East).toBe("$3,900");
    expect(labelsFor({ ...bound, currentValue: "qty" }).East).toBe(String(handSum("qty", (r) => r.region === "East")));
    expect(labelsFor({ ...bound, currentValue: "qty" }).East).not.toContain("$");
    // an item with no format of its own draws as the measure always did: no currency sign
    const eastProfit = labelsFor({ ...bound, currentValue: "profit" }).East;
    expect(eastProfit).not.toContain("$");
    expect(formatOfSwitchedMeasure(bars, [{ ...bound, currentValue: "profit" }])).toBeNull();
    expect(formatOfSwitchedMeasure(bars, [bound])).toEqual(money);
    // only a visual whose measure the list swaps takes a format from it
    expect(formatOfSwitchedMeasure(regionBars, [bound])).toBeNull();
    expect(formatOfSwitchedMeasure(bars, [])).toBeNull();
  });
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
  ok("P13.F05b", "Top 3 products plus an 'Others' bar that keeps the grand total: Laptop Pro 14 (4,630), Office Chair (960), one product at 300 and Others 425 add up to 6,315", () => {
    const products = widget("w", "column", { columns: [dimension("product_name")], rows: [measure("sales")] });
    const rows = chart(products, { page: [condition({ field: "product_name", op: "top_n", topN: 3, topNMeasure: "sales", topNOther: "Others" })] });
    expect(rows).toHaveLength(4);
    expect(rows[3].name).toBe("Others");
    expect(Number(rows[3].sales)).toBe(425);
    expect(total(rows, "sales")).toBe(6315);
    // nothing to add up when the top N covers every product
    expect(chart(products, { page: [condition({ field: "product_name", op: "top_n", topN: 50, topNMeasure: "sales", topNOther: "Others" })] }).some((r) => r.name === "Others")).toBe(false);
    // and it draws as a bar like any other
    expect(renderChart("column", rows, { measureKeys: ["sales"] }).body.querySelectorAll("rect.bar")).toHaveLength(4);
  });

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
  ok("P13.F31", "Data Quality Monitor: the DQ score of the orders check over five runs as a line, its trend named (improving once the loads are complete), a failed rule picked in the rules chart narrows the quarantined rows to the ones that broke it, and drilling through on the rule opens the page of those rows", async () => {
    const { qualityScore, qualityTrend } = await import("../../lib/dataHub/quality/score");
    const { routeRows } = await import("../../lib/pipelines/data/validateRules");
    const constraints = [{ id: "a", kind: "not-null" as const, column: "ship_date" }, { id: "b", kind: "range" as const, column: "qty", min: 1, max: 10 }];
    const { headers, rows } = orderRows;
    const idOf = (row: (typeof rows)[number]) => String(row[headers.indexOf("order_id")]);
    const routed = routeRows(headers, rows, { constraints });
    const bad = routed.quarantined.map((q) => idOf(rows[q.row]));
    expect(bad).toEqual(["O1006", "O1011"]);
    // five runs of the check, with the table needing at least 10 rows: the first two loads were partial (4 and 6 rows), the next three complete
    const runs = [rows.slice(0, 4), rows.slice(0, 6), rows, rows, rows];
    const scores = runs.map((run) => qualityScore(ordersProfile, evaluateRules(headers, run, { requiredColumns: [], minRows: 10, constraints })).overall);
    expect(scores[0]).toBeLessThan(scores[2]);
    expect(scores[2]).toBe(scores[3]);
    expect(scores[4]).toBe(scores[2]);
    const trend = qualityTrend(scores.map((score, i) => ({ at: i, score })))!;
    expect(trend).toMatchObject({ direction: "improving", runs: 5, latest: scores[4], worst: Math.min(...scores) });
    const previous = dataset.records;
    try {
      // the score over runs: one line, one point per run
      dataset.records = scores.map((score, i) => ({ run: `Run ${i + 1}`, score }));
      const line = widget("score", "line", { columns: [dimension("run")], rows: [measure("score")] });
      const points = chart(line);
      expect(points.map((r) => r.name)).toEqual(["Run 1", "Run 2", "Run 3", "Run 4", "Run 5"]);
      expect(points.map((r) => Number(r.score))).toEqual(scores);
      expect(marks(renderChart("line", points, { measureKeys: ["score"] }), "circle.dot-series", ["cx", "cy"])).toHaveLength(5); // one point per run
      // the rows the first run put aside, with the rules each broke: one row per rule broken
      dataset.records = routed.quarantined.flatMap((q) => q.broke.map((rule) => ({ order_id: idOf(rows[q.row]), rule, qty: Number(rows[q.row][headers.indexOf("qty")]) })));
      const rules = widget("rules", "column", { columns: [dimension("rule")], rows: [{ ...measure("qty"), agg: "count" } as Field] });
      const quarantined = widget("quarantined", "table", { columns: [dimension("order_id")], rows: [measure("qty")] });
      expect(asMap(chart(rules, { widgets: [rules, quarantined] }), "qty")).toEqual({ "not null(ship_date)": 1, "qty in 1-10": 2 });
      expect(Object.keys(asMap(chart(quarantined, { widgets: [rules, quarantined] }), "qty")).sort()).toEqual(["O1006", "O1011"]);
      // picking a failed rule in the rules chart narrows the quarantined rows to the ones that broke it
      const pick = (rule: string): CrossFilterState => ({ field: "rule", value: rule, sourceWidgetId: "rules" });
      expect(Object.keys(asMap(chart(quarantined, { widgets: [rules, quarantined], crossFilter: pick("qty in 1-10") }), "qty")).sort()).toEqual(["O1006", "O1011"]);
      expect(Object.keys(asMap(chart(quarantined, { widgets: [rules, quarantined], crossFilter: pick("not null(ship_date)") }), "qty"))).toEqual(["O1006"]);
      // drilling through on the rule: the Quarantine page offers itself for a rule and opens filtered to it
      const overview = { ...createDashboardPage("Data quality"), id: "overview" };
      const detail = { ...createDashboardPage("Quarantined rows"), id: "quarantine", drillthroughFields: ["rule"] };
      expect(drillthroughTargets([overview, detail], "rule", "overview").map((p) => p.name)).toEqual(["Quarantined rows"]);
      expect(Object.keys(asMap(chart(quarantined, { page: [drillthroughCondition("dt", "rule", "not null(ship_date)")] }), "qty"))).toEqual(["O1006"]);
    } finally {
      dataset.records = previous;
    }
  });
});

// ── Stage G — performance and use ──────────────────────────────────────────────────────────────────────────────────
describe("P13 Stage G — performance & UX", () => {
  ok("P13.S100", "A performance recording: each visual of the page is timed — the milliseconds to work its rows out and the milliseconds its frame took to draw them, with its row count — the slowest is named, the totals add up, and the recording saves as a CSV file, slowest first", async () => {
    const card1 = widget("k", "card", { rows: [measure("sales")] });
    const scene: Scene = { widgets: [regionBars, monthLine, card1] };
    // a clock that moves by known amounts: the three visuals take 4, 12 and 1 ms
    const readings = [0, 4, 10, 22, 30, 31];
    let at = 0;
    const entries = measureQueries([regionBars, monthLine, card1], (w) => ({ chartData: chart(w, scene) }), () => readings[at++]);
    expect(entries.map((e) => [e.widgetId, e.queryMs, e.renderMs])).toEqual([["w-region", 4, null], ["w-month", 12, null], ["k", 1, null]]);
    expect(entries.map((e) => e.rows)).toEqual([chart(regionBars, scene).length, chart(monthLine, scene).length, 1]);
    expect(entries.map((e) => e.label)).toEqual(["column (1)", "line (2)", "card (3)"]);
    expect(perfLabel({ chartType: "column", marks: { ...DEFAULT_MARKS, title: "Sales by region" } }, 0)).toBe("Sales by region");
    // with the clock of the machine the times are real and cannot be negative; a calculation that fails is a visual with no rows, not a broken recording
    const real = measureQueries([regionBars, card1], (w) => ({ chartData: chart(w, scene) }));
    expect(real.every((e) => e.queryMs !== null && e.queryMs >= 0)).toBe(true);
    expect(measureQueries([regionBars], () => { throw new Error("no data"); })[0].rows).toBe(0);
    // each frame reports when it has drawn the chart: only while a recording is on
    const rows = chart(regionBars, scene);
    const reports = async (reportRender: boolean) => {
      const dom = renderChart("column", rows, { measureKeys: ["sales"], widgetId: "w-region", reportRender });
      const received: Record<string, unknown>[] = [];
      (dom.body.ownerDocument.defaultView as unknown as Window).addEventListener("message", (e: MessageEvent) => { if (e.data?.source === "dlway-chart") received.push(e.data); });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return received;
    };
    const on = await reports(true);
    expect(on.filter((m) => m.type === "rendered")).toHaveLength(1);
    expect(on.find((m) => m.type === "rendered")).toMatchObject({ widgetId: "w-region", ms: expect.any(Number) });
    expect(await reports(false)).toEqual([]);
    // the recording with the render times that arrived: the one that has not drawn yet is waiting
    const timed = withRenderTimes(entries, { "w-region": 7.26, "w-month": 40 });
    expect(timed.map((e) => e.renderMs)).toEqual([7.3, 40, null]);
    const totals = perfTotals(timed);
    expect(totals).toMatchObject({ queryMs: 17, renderMs: 47.3, waiting: 1 });
    expect(totals.rows).toBe(entries.reduce((s, e) => s + e.rows, 0));
    expect(totals.slowest!.widgetId).toBe("w-month"); // 12 + 40
    expect(perfTotals([]).slowest).toBeNull();
    // saved as a file, the slowest first; a title with a comma is quoted
    const csv = perfCsv([{ ...timed[0], label: "Sales, by region" }, timed[1], timed[2]]).split("\n");
    expect(csv[0]).toBe("visual,type,rows,query_ms,render_ms,total_ms");
    expect(csv.map((l) => l.split(",")[0])).toEqual(["visual", "line (2)", "\"Sales", "card (3)"]);
    expect(csv[1]).toBe(`line (2),line,${timed[1].rows},12,40,52`);
    expect(csv[2]).toBe(`"Sales, by region",column,${timed[0].rows},4,7.3,11.3`);
    expect(csv[3]).toBe("card (3),card,1,1,,1");
  });
  ok("P13.S101", "Query reduction: apply buttons for a page's filters, slicers and parameters (above) and cross-highlighting switched off — a page set to no interaction asks nothing of the other visuals when a mark is picked", () => {
    const picker = regionBars;
    const other = widget("w-month", "line", { columns: [dimension("month")], rows: [measure("sales")] });
    const pick: CrossFilterState = { field: "region", value: "East", sourceWidgetId: picker.id };
    const withFilter = (mode: "filter" | "highlight" | "none") => asMap(chart(other, { widgets: [picker, other], crossFilter: pick, interactionMode: mode }), "sales");
    const everything = asMap(chart(other, { widgets: [picker, other] }), "sales");
    expect(withFilter("none")).toEqual(everything);
    expect(withFilter("highlight")).toEqual(everything); // highlight dims the marks; it does not change what is asked of the data
    expect(withFilter("filter")).not.toEqual(everything);
    // and the picker still draws its own marks the same way
    expect(asMap(chart(picker, { widgets: [picker, other], crossFilter: pick, interactionMode: "none" }), "sales")).toEqual(asMap(chart(picker, { widgets: [picker, other] }), "sales"));
    // holding changes is a setting of the page, kept with it, and the apply button counts what waits
    const held: DashboardPage = { ...createDashboardPage("P"), applyMode: "manual" };
    expect(JSON.parse(JSON.stringify(held)).applyMode).toBe("manual");
    expect(applyLabel({ filters: 0, slicers: 0, parameters: 0, total: 0 })).toBe("Apply");
  });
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
  ok("P13.S104", "Undo and redo on the canvas, and the dashboard's version history: each edit of the design is a step back, a drag is one step however many moves it has, what a viewer sets by looking (a pick, a slicer, a drill) is not an edit, a new edit ends the redo line, and named versions are kept newest first with the automatic ones dropped before the named", () => {
    const at = (x: number, extra: Partial<DashboardWidget> = {}): DashboardPage[] => [{ ...createDashboardPage("A"), id: "a", widgets: [{ ...regionBars, x, ...extra }, slicer("s", dimension("region"), [])] }];
    // what counts as an edit
    expect(designOf(at(0))).toBe(designOf(at(0)));
    expect(designOf(at(0))).not.toBe(designOf(at(40)));
    const looked = at(0);
    looked[0] = { ...looked[0], crossFilter: { field: "region", value: "East", sourceWidgetId: "w-region" }, widgets: [{ ...looked[0].widgets[0], drillPath: ["East"], expandedRows: ["East"] }, { ...looked[0].widgets[1], sliceSelection: ["East"] }] };
    expect(designOf(looked)).toBe(designOf(at(0))); // a pick, a drill, an opened row and a slicer are looking, not building
    expect(designOf([{ ...at(0)[0], filterConditions: [condition({ field: "status", op: "in", values: ["Delivered"] })] }])).not.toBe(designOf(at(0)));
    // a first edit, then one two seconds later, then a drag of eleven moves 16 ms apart: three steps back
    let h = emptyHistory;
    expect(canUndo(h)).toBe(false);
    expect(undoEdit(h, at(0))).toBeNull();
    expect(redoEdit(h, at(0))).toBeNull();
    h = recordEdit(h, at(0), null, 1000);
    h = recordEdit(h, at(10), 1000, 3000);
    let last = 3000;
    for (let i = 0; i < 11; i++) {
      const now = 5000 + i * 16;
      h = recordEdit(h, at(20 + i), last, now);
      last = now;
    }
    expect(h.past.map((p) => p[0].widgets[0].x)).toEqual([0, 10, 20]);
    // back through them, and forward again
    const current = at(31);
    const back1 = undoEdit(h, current)!;
    expect(back1.pages[0].widgets[0].x).toBe(20);
    const back2 = undoEdit(back1.history, back1.pages)!;
    expect(back2.pages[0].widgets[0].x).toBe(10);
    const forward = redoEdit(back2.history, back2.pages)!;
    expect(forward.pages[0].widgets[0].x).toBe(20);
    const forward2 = redoEdit(forward.history, forward.pages)!;
    expect(forward2.pages[0].widgets[0].x).toBe(31);
    expect(canRedo(forward2.history)).toBe(false);
    expect(canUndo(forward2.history)).toBe(true);
    // a new edit after going back ends the line that could be redone
    expect(canRedo(back2.history)).toBe(true);
    expect(canRedo(recordEdit(back2.history, back2.pages, 5200, 9000))).toBe(false);
    // the history is bounded
    let long = emptyHistory;
    for (let i = 0; i < 150; i++) long = recordEdit(long, at(i), i === 0 ? null : (i - 1) * 1000, i * 1000);
    expect(long.past).toHaveLength(HISTORY_LIMIT);
    expect(long.past[0][0].widgets[0].x).toBe(50);
    // versions: newest first; over the limit, the automatic ones go before any a person named
    const snapshot = { pages: at(0), activePageId: "a", globalFilters: [], bookmarks: [], stories: [], parameters: [] };
    const named = (i: number): DashboardVersion => ({ id: `v${i}`, name: `Version ${i}`, at: i, snapshot });
    const auto = (i: number): DashboardVersion => ({ ...named(i), id: `auto${i}`, auto: true });
    let versions: DashboardVersion[] = [];
    for (let i = 1; i <= 3; i++) versions = addVersion(versions, named(i));
    expect(versions.map((v) => v.id)).toEqual(["v3", "v2", "v1"]);
    versions = addVersion(versions, auto(100));
    for (let i = 4; i <= VERSION_LIMIT; i++) versions = addVersion(versions, named(i));
    expect(versions).toHaveLength(VERSION_LIMIT);
    expect(versions.some((v) => v.id === "auto100")).toBe(false); // the automatic one made room for the named
    expect(versions.map((v) => v.id)).toContain("v1");
    versions = addVersion(versions, named(99));
    expect(versions).toHaveLength(VERSION_LIMIT);
    expect(versions.map((v) => v.id)).not.toContain("v1"); // all named: the oldest goes
    expect(removeVersion(versions, "v99").map((v) => v.id)).not.toContain("v99");
    expect(versions[0].snapshot.pages[0].widgets[0].id).toBe("w-region");
  });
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
  outOfScope("P13.S121", "Form controls (scroll bar, combo box, option buttons, check boxes) linked to a cell that drives a model", "belongs to another product's own application, language or file model, which this tool does not embed");
  outOfScope("P13.S122", "A camera tool / linked picture of a range", "belongs to another product's own application, language or file model, which this tool does not embed");
});
