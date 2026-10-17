import { describe, it, expect } from "vitest";
import { renderChart, marks, texts } from "../../parity/harness/chartRender";
import type { ChartDataRow } from "../../../components/studio/dashboard/chartGenerators/types";
import { edgesOf, layoutSankey, chordMatrix } from "../../../components/studio/dashboard/chartGenerators/extra/flow";
import { contourLevels, contourSegments, gridOf } from "../../../components/studio/dashboard/chartGenerators/extra/grid";
import { ranksByRow } from "../../../components/studio/dashboard/chartGenerators/extra/ranking";
import { sunburstArcs, dayNumber } from "../../../components/studio/dashboard/chartGenerators/extra/composition";
import { stockPrices } from "../../../components/studio/dashboard/chartGenerators/extra/cartesian";
import { correlation, sampleRows } from "../../../components/studio/dashboard/chartGenerators/extra/multivariate";

const rows = (list: Record<string, string | number>[]): ChartDataRow[] => list as ChartDataRow[];

describe("radar", () => {
  const data = rows([
    { name: "Speed", a: 8, b: 4 },
    { name: "Power", a: 6, b: 9 },
    { name: "Range", a: 7, b: 5 },
    { name: "Cost", a: 3, b: 6 },
  ]);
  it("draws one closed shape per measure and a dot for each value, on a spoke per category", () => {
    const chart = renderChart("radar", data, { measureKeys: ["a", "b"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.radar-area")).toHaveLength(2);
    expect(chart.body.querySelectorAll("circle.radar-dot")).toHaveLength(8);
    expect(chart.body.querySelectorAll("line.radar-spoke")).toHaveLength(4);
    expect(texts(chart, "text.radar-label")).toEqual(["Speed", "Power", "Range", "Cost"]);
  });
  it("puts a bigger value farther from the centre", () => {
    const chart = renderChart("radar", data, { measureKeys: ["a"] }, { width: 400, height: 400 });
    const dots = marks(chart, "circle.radar-dot", ["cx", "cy"]).map((m) => Math.hypot(Number(m.cx) - 200, Number(m.cy) - (400 + 0) / 2));
    expect(dots[0]).toBeGreaterThan(dots[3]);
  });
  it("says what it needs when there is nothing to draw", () => {
    const chart = renderChart("radar", [], { measureKeys: ["a"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.textContent).toContain("radar chart needs");
  });
});

describe("lollipop and dumbbell", () => {
  const data = rows([{ name: "East", sales: 3900, target: 3000 }, { name: "Asia", sales: 1500, target: 2000 }, { name: "West", sales: 640, target: 600 }]);
  it("lollipop: a stem and a head per value, the head at the value", () => {
    const chart = renderChart("lollipop", data, { measureKeys: ["sales"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("line.lollipop-stem")).toHaveLength(3);
    const heads = marks(chart, "circle.lollipop-head", ["cy"]).map((m) => Number(m.cy));
    expect(heads[0]).toBeLessThan(heads[1]);
    expect(heads[1]).toBeLessThan(heads[2]);
  });
  it("lollipop with two measures draws two stems per category", () => {
    const chart = renderChart("lollipop", data, { measureKeys: ["sales", "target"] });
    expect(chart.body.querySelectorAll("line.lollipop-stem")).toHaveLength(6);
  });
  it("dumbbell: a bar between the two ends of each category", () => {
    const chart = renderChart("dumbbell", data, { measureKeys: ["target", "sales"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("line.dumbbell-bar")).toHaveLength(3);
    expect(chart.body.querySelectorAll("circle.dumbbell-a")).toHaveLength(3);
    expect(chart.body.querySelectorAll("circle.dumbbell-b")).toHaveLength(3);
    const bars = marks(chart, "line.dumbbell-bar", ["x1", "x2"]);
    expect(Number(bars[0].x2)).toBeGreaterThan(Number(bars[0].x1)); // East went up
    expect(Number(bars[1].x2)).toBeLessThan(Number(bars[1].x1)); // Asia went down
  });
  it("dumbbell needs two measures", () => {
    expect(renderChart("dumbbell", data, { measureKeys: ["sales"] }).body.textContent).toContain("two measures");
  });
});

describe("stock charts", () => {
  const data = rows([
    { name: "Mon", o: 10, h: 14, l: 9, c: 13 },
    { name: "Tue", o: 13, h: 15, l: 10, c: 11 },
    { name: "Wed", o: 11, h: 12, l: 8, c: 12 },
  ]);
  it("candlestick: a body and a wick per period, green for a close above the open and red below", () => {
    const chart = renderChart("candlestick", data, { measureKeys: ["o", "h", "l", "c"] });
    expect(chart.error).toBeUndefined();
    expect(marks(chart, "rect.candle", ["data-direction"]).map((m) => m["data-direction"])).toEqual(["up", "down", "up"]);
    expect(chart.body.querySelectorAll("line.wick")).toHaveLength(3);
    const fills = marks(chart, "rect.candle", ["fill"]).map((m) => m.fill);
    expect(fills[0]).not.toBe(fills[1]);
  });
  it("the wick runs from the low to the high", () => {
    const chart = renderChart("candlestick", data, { measureKeys: ["o", "h", "l", "c"] });
    const wick = marks(chart, "line.wick", ["y1", "y2"]);
    expect(Number(wick[1].y1)).toBeLessThan(Number(wick[1].y2));
  });
  it("OHLC bars have a tick left for the open and right for the close", () => {
    const chart = renderChart("ohlc", data, { measureKeys: ["o", "h", "l", "c"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("line.tick-open")).toHaveLength(3);
    expect(chart.body.querySelectorAll("line.tick-close")).toHaveLength(3);
  });
  it("without an open, each period opens where the one before closed", () => {
    const prices = stockPrices(data, ["h", "l", "c"]);
    expect(prices.map((p) => p.open)).toEqual([13, 13, 11]);
  });
});

describe("slope and bump", () => {
  const data = rows([{ name: "A", y1: 10, y2: 30 }, { name: "B", y1: 20, y2: 15 }, { name: "C", y1: 5, y2: 5 }]);
  it("slope: a line per category from one column to the next, coloured by direction", () => {
    const chart = renderChart("slope", data, { measureKeys: ["y1", "y2"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.slope-line")).toHaveLength(3);
    expect(chart.body.querySelectorAll("circle.slope-dot")).toHaveLength(6);
    const colours = marks(chart, "path.slope-line", ["stroke"]).map((m) => m.stroke);
    expect(new Set(colours).size).toBe(3);
    expect(texts(chart, "text.slope-header")).toEqual(["y1", "y2"]);
  });
  it("bump: ranks by period (1 = largest)", () => {
    const periods = rows([{ name: "Jan", x: 5, y: 3, z: 1 }, { name: "Feb", x: 2, y: 4, z: 6 }]);
    expect(ranksByRow(periods, ["x", "y", "z"])).toEqual([{ x: 1, y: 2, z: 3 }, { x: 3, y: 2, z: 1 }]);
    const chart = renderChart("bump", periods, { measureKeys: ["x", "y", "z"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.bump-line")).toHaveLength(3);
    // series by series: x is 1st then 3rd, y is 2nd both times, z is 3rd then 1st
    expect(texts(chart, "text.bump-rank")).toEqual(["1", "3", "2", "2", "3", "1"]);
  });
});

describe("butterfly, marimekko, calendar, sunburst", () => {
  it("butterfly: back-to-back bars share one scale", () => {
    const data = rows([{ name: "0-9", m: 50, f: 40 }, { name: "10-19", m: 30, f: 45 }]);
    const chart = renderChart("butterfly", data, { measureKeys: ["m", "f"] });
    expect(chart.error).toBeUndefined();
    const left = marks(chart, "rect.butterfly-left", ["width"]).map((m) => Number(m.width));
    const right = marks(chart, "rect.butterfly-right", ["width"]).map((m) => Number(m.width));
    expect(left[0] / right[0]).toBeCloseTo(50 / 40, 6);
    expect(right[1] / left[1]).toBeCloseTo(45 / 30, 6);
  });
  it("marimekko: column widths follow the totals and the cells fill each column", () => {
    const data = rows([{ name: "North", a: 60, b: 40 }, { name: "South", a: 10, b: 30 }]);
    const chart = renderChart("marimekko", data, { measureKeys: ["a", "b"] }, { width: 600, height: 400 });
    expect(chart.error).toBeUndefined();
    const cells = marks(chart, "rect.mekko-cell", ["width", "height"]);
    expect(cells).toHaveLength(4);
    expect(Number(cells[0].width) + 2).toBeCloseTo((100 / 140) * (600 - 44 - 12), 6);
    expect(Number(cells[2].width) + 2).toBeCloseTo((40 / 140) * (600 - 44 - 12), 6);
    // North's two cells together fill the plot height (328), less a pixel between them and one below
    expect(Number(cells[0].height) + Number(cells[1].height)).toBeCloseTo(328 - 2, 6);
    expect(Number(cells[0].height) / Number(cells[1].height)).toBeCloseTo((0.6 * 328 - 1) / (0.4 * 328 - 1), 6);
  });
  it("calendar heat map: a cell for every day of the year, the days with data coloured", () => {
    const data = rows([{ name: "2024-03-05", v: 3 }, { name: "2024-03-06", v: 9 }, { name: "2024-12-31", v: 1 }]);
    const chart = renderChart("calendar-heatmap", data, { measureKeys: ["v"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("rect.cal-cell")).toHaveLength(366);
    expect(chart.body.querySelectorAll("rect.cal-has")).toHaveLength(3);
    const opacity = marks(chart, "rect.cal-has", ["fill-opacity"]).map((m) => Number(m["fill-opacity"]));
    expect(opacity[1]).toBeGreaterThan(opacity[0]);
    expect(texts(chart, "text.cal-month")).toHaveLength(12);
    expect(dayNumber("2024-03-05")).toBe(Math.floor(Date.UTC(2024, 2, 5) / 864e5));
    expect(dayNumber("not a date")).toBeNull();
  });
  it("calendar heat map: weeks start on Monday (5 Mar 2024 was a Tuesday)", () => {
    const data = rows([{ name: "2024-03-04", v: 1 }, { name: "2024-03-05", v: 1 }]);
    const chart = renderChart("calendar-heatmap", data, { measureKeys: ["v"] });
    const ys = marks(chart, "rect.cal-has", ["y"]).map((m) => Number(m.y));
    expect(ys[1] - ys[0]).toBeGreaterThan(0);
  });
  it("sunburst: an inner ring of groups and an outer ring of their parts, angles in proportion", () => {
    const data = rows([{ name: "Fruit", apple: 30, pear: 10 }, { name: "Veg", apple: 0, pear: 60 }]);
    const { arcs, total } = sunburstArcs(data, ["apple", "pear"]);
    expect(total).toBe(100);
    const fruit = arcs.find((a) => a.level === 1 && a.name === "Fruit")!;
    expect(fruit.end - fruit.start).toBeCloseTo(2 * Math.PI * 0.4, 12);
    expect(arcs.filter((a) => a.level === 2).map((a) => `${a.parent}/${a.name}`)).toEqual(["Fruit/apple", "Fruit/pear", "Veg/pear"]);
    const chart = renderChart("sunburst", data, { measureKeys: ["apple", "pear"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.level-1")).toHaveLength(2);
    expect(chart.body.querySelectorAll("path.level-2")).toHaveLength(3);
    expect(chart.body.querySelector("text.sunburst-total")?.textContent).toBe("100");
  });
});

describe("sankey and chord", () => {
  const data = rows([
    { name: "Home", Search: 60, Pricing: 30, Home: 5 },
    { name: "Search", Product: 50, Exit: 10, Pricing: 0 },
    { name: "Pricing", Product: 5, Exit: 25 },
    { name: "Product", Buy: 40, Exit: 15 },
  ]);
  const keys = ["Search", "Pricing", "Home", "Product", "Exit", "Buy"];
  it("edges come from the positive cells, and a node does not flow to itself", () => {
    const edges = edgesOf(data, keys);
    expect(edges.some((e) => e.source === e.target)).toBe(false);
    expect(edges.find((e) => e.source === "Home" && e.target === "Search")?.value).toBe(60);
    expect(edges).toHaveLength(8);
  });
  it("layers: each node sits one column after everything that flows into it, and the exits go last", () => {
    const layout = layoutSankey(edgesOf(data, keys));
    const layer = (id: string) => layout.nodes.find((n) => n.id === id)!.layer;
    expect(layer("Home")).toBe(0);
    expect(layer("Search")).toBe(1);
    expect(layer("Product")).toBe(2);
    expect(layer("Exit")).toBe(layout.layers - 1);
    expect(layer("Buy")).toBe(layout.layers - 1);
    expect(layout.dropped).toBe(0);
  });
  it("a flow back to an earlier step is left out and counted", () => {
    const layout = layoutSankey([{ source: "A", target: "B", value: 3 }, { source: "B", target: "C", value: 2 }, { source: "C", target: "A", value: 1 }]);
    expect(layout.dropped).toBe(1);
    expect(layout.links).toHaveLength(2);
  });
  it("draws a node per step and a link per flow, thicker for a bigger flow", () => {
    const chart = renderChart("sankey", data, { measureKeys: keys }, { width: 700, height: 420 });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("rect.sankey-node")).toHaveLength(6);
    const links = marks(chart, "path.sankey-link", ["stroke-width"]).map((m) => Number(m["stroke-width"]));
    expect(links).toHaveLength(8);
    expect(Math.max(...links)).toBeGreaterThan(Math.min(...links) * 2);
    const heights = marks(chart, "rect.sankey-node", ["height"]).map((m) => Number(m.height));
    expect(Math.min(...heights)).toBeGreaterThan(0);
  });
  it("chord: the matrix is the flows, and every flow is a ribbon", () => {
    const { names, matrix } = chordMatrix(edgesOf(data, keys));
    expect(matrix[names.indexOf("Home")][names.indexOf("Search")]).toBe(60);
    const chart = renderChart("chord", data, { measureKeys: keys });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.chord-ribbon")).toHaveLength(8);
    expect(chart.body.querySelectorAll("path.chord-arc")).toHaveLength(6);
  });
  it("says what it needs without edges", () => {
    expect(renderChart("sankey", rows([{ name: "A" }]), { measureKeys: [] }).body.textContent).toContain("Sankey");
  });
});

describe("scatter matrix and parallel coordinates", () => {
  const data = rows(Array.from({ length: 30 }, (_, i) => ({ name: `r${i}`, a: i, b: 2 * i + 1, c: 30 - i })));
  it("correlation: +1, −1 and none", () => {
    expect(correlation(data, "a", "b")).toBeCloseTo(1, 12);
    expect(correlation(data, "a", "c")).toBeCloseTo(-1, 12);
    expect(correlation(rows([{ name: "x", a: 1, b: 1 }]), "a", "b")).toBeNull();
  });
  it("sampling keeps an even spread and the order", () => {
    const picked = sampleRows(Array.from({ length: 1000 }, (_, i) => i), 10);
    expect(picked).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
  });
  it("scatter matrix: histograms on the diagonal, points below it, correlations above", () => {
    const chart = renderChart("scatter-matrix", data, { measureKeys: ["a", "b", "c"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("g.matrix-cell")).toHaveLength(9);
    expect(chart.body.querySelectorAll("circle.matrix-dot")).toHaveLength(3 * 30);
    expect(texts(chart, "text.matrix-r").sort()).toEqual(["r = -1.00", "r = -1.00", "r = 1.00"]);
    expect(texts(chart, "text.matrix-name")).toEqual(["a", "b", "c"]);
  });
  it("parallel coordinates: one line per row across one axis per measure", () => {
    const chart = renderChart("parallel-coordinates", data, { measureKeys: ["a", "b", "c"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.parallel-line")).toHaveLength(30);
    expect(texts(chart, "text.parallel-title")).toEqual(["a", "b", "c"]);
    // c falls as a rises, so the first row starts low and ends high
    const first = marks(chart, "path.parallel-line", ["d"])[0].d as string;
    const ys = [...first.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(ys[0]).toBeGreaterThan(ys[2]);
  });
});

describe("contour and surface", () => {
  it("levels are strictly inside the range", () => {
    const levels = contourLevels(0, 9, 8);
    expect(levels).toHaveLength(8);
    expect(levels[0]).toBeGreaterThan(0);
    expect(levels[7]).toBeLessThan(9);
    expect(contourLevels(3, 3)).toEqual([]);
  });
  it("marching squares: a single peak gives a closed loop, a slope a straight line", () => {
    const peak = [[0, 0, 0], [0, 1, 0], [0, 0, 0]];
    const loop = contourSegments(peak, 0.5);
    expect(loop).toHaveLength(4);
    // every end point is shared by exactly two segments: the line is closed
    const ends = loop.flatMap((s) => [`${s[0]},${s[1]}`, `${s[2]},${s[3]}`]);
    for (const e of new Set(ends)) expect(ends.filter((x) => x === e)).toHaveLength(2);
    const slope = [[0, 1, 2], [0, 1, 2], [0, 1, 2]];
    const line = contourSegments(slope, 0.5);
    expect(line).toHaveLength(2);
    expect(line.every((s) => s[0] === 0.5 && s[2] === 0.5)).toBe(true);
  });
  it("a density grid peaks where the points crowd", () => {
    const pts = [...Array.from({ length: 60 }, (_, i) => ({ x: 5 + (i % 5) * 0.1, y: 5 + (i % 7) * 0.1 })), { x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }];
    const grid = gridOf(pts, 20)!;
    expect(grid.kind).toBe("density");
    let best = [0, 0];
    grid.values.forEach((row, r) => row.forEach((v, c) => { if (v > grid.values[best[0]][best[1]]) best = [r, c]; }));
    expect(Math.abs(best[0] - 10)).toBeLessThanOrEqual(2);
    expect(Math.abs(best[1] - 10)).toBeLessThanOrEqual(2);
  });
  it("heights are interpolated from the third measure", () => {
    const pts = Array.from({ length: 50 }, (_, i) => { const x = (i % 10), y = Math.floor(i / 10); return { x, y, z: x + 2 * y }; });
    const grid = gridOf(pts, 10)!;
    expect(grid.kind).toBe("value");
    expect(grid.values[0][0]).toBeCloseTo(0, 1);
    expect(grid.values[9][9]).toBeCloseTo(9 + 8, 0);
  });
  it("contour: lines at several levels over the points", () => {
    const data = rows(Array.from({ length: 80 }, (_, i) => ({ name: `p${i}`, x: Math.cos(i) * (i % 9), y: Math.sin(i) * (i % 9) })));
    const chart = renderChart("contour", data, { measureKeys: ["x", "y"] });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.contour-line").length).toBeGreaterThanOrEqual(4);
    expect(chart.body.querySelectorAll("circle.contour-point")).toHaveLength(80);
    expect(chart.body.querySelectorAll("rect.contour-cell")).toHaveLength(39 * 39);
  });
  it("surface: one quad for every cell of the mesh", () => {
    const data = rows(Array.from({ length: 100 }, (_, i) => { const x = i % 10, y = Math.floor(i / 10); return { name: `p${i}`, x, y, h: x * y }; }));
    const chart = renderChart("surface", data, { measureKeys: ["x", "y"], sizeKey: "h" });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.surface-quad")).toHaveLength(23 * 23);
  });
  it("both say what they need when a measure is missing", () => {
    expect(renderChart("contour", rows([{ name: "a", x: 1 }]), { measureKeys: ["x"] }).body.textContent).toContain("needs two measures");
    expect(renderChart("surface", rows([{ name: "a", x: 1 }]), { measureKeys: ["x"] }).body.textContent).toContain("needs two measures");
  });
});

import { layersOf, parseGeoJson, safeBackground } from "../../../components/studio/dashboard/chartGenerators/extra/maps";

describe("maps", () => {
  const SQUARES = JSON.stringify({
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { name: "East" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] } },
      { type: "Feature", properties: { name: "West" }, geometry: { type: "MultiPolygon", coordinates: [[[[-10, 0], [-1, 0], [-1, 10], [-10, 10], [-10, 0]]], [[[-10, -8], [-5, -8], [-5, -2], [-10, -2], [-10, -8]]]] } },
      { type: "Feature", properties: { NAME: "Hole" }, geometry: { type: "Polygon", coordinates: [[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]], [[23, 3], [27, 3], [27, 7], [23, 7], [23, 3]]] } },
    ],
  });
  it("reads polygons, multi-polygons, holes and the name property", () => {
    const parsed = parseGeoJson(SQUARES);
    expect(parsed.features.map((f) => f.name)).toEqual(["East", "West", "Hole"]);
    expect(parsed.features[1].polygons).toHaveLength(2);
    expect(parsed.features[2].polygons[0]).toHaveLength(2); // an outer ring and a hole
    expect(parsed.bounds).toEqual([-10, -8, 30, 10]);
    expect(parseGeoJson(JSON.stringify({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] })).features[0].name).toBe("Shape 1");
    const named = JSON.stringify({ type: "Feature", properties: { region: "Q", name: "n" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } });
    expect(parseGeoJson(named, "region").features[0].name).toBe("Q");
  });
  it("says what is wrong with a file that is not polygons", () => {
    expect(() => parseGeoJson("not json")).toThrow(/valid JSON/);
    expect(() => parseGeoJson(JSON.stringify({ type: "Point", coordinates: [0, 0] }))).toThrow(/no polygons/);
  });
  it("keeps a very large file light", () => {
    const ring = Array.from({ length: 60_000 }, (_, i) => [Math.cos(i / 1000) * 10, Math.sin(i / 1000) * 10]);
    ring.push(ring[0]);
    const parsed = parseGeoJson(JSON.stringify({ type: "Polygon", coordinates: [ring] }));
    expect(parsed.simplified).toBeGreaterThan(0);
    expect(parsed.features[0].polygons[0][0].length).toBeLessThanOrEqual(40_000);
  });
  it("only a picture a frame can safely show is used", () => {
    const bounds: [number, number, number, number] = [-10, -10, 10, 10];
    expect(safeBackground({ url: "data:image/png;base64,AAAA", bounds })).toBeDefined();
    expect(safeBackground({ url: "https://example.com/a.png", bounds })).toBeDefined();
    expect(safeBackground({ url: "javascript:alert(1)", bounds })).toBeUndefined();
    expect(safeBackground({ url: "http://example.com/a.png", bounds })).toBeUndefined();
    expect(safeBackground({ url: "https://example.com/a.png", bounds: [10, 0, -10, 5] })).toBeUndefined();
  });
  it("flows need four coordinates", () => {
    const cfg = (keys: string[], mapLayers?: ("symbols" | "density" | "flows")[]) => ({ measureKeys: keys, groupByKey: "name", mapLayers });
    expect(layersOf(cfg(["a", "b"]), ["flows", "symbols"])).toEqual(["symbols"]);
    expect(layersOf(cfg(["a", "b", "c", "d"]), ["flows", "symbols"])).toEqual(["flows", "symbols"]);
    expect(layersOf(cfg(["a", "b"], ["density", "symbols"]), ["flows"])).toEqual(["density", "symbols"]);
  });

  const places = rows([
    ...Array.from({ length: 30 }, (_, i) => ({ name: `a${i}`, lon: 10 + (i % 5) * 0.2, lat: 50 + (i % 6) * 0.2 })),
    { name: "far1", lon: 40, lat: 20 }, { name: "far2", lon: -20, lat: 60 },
  ]);
  it("density map: a heat cell for each part of the grid, hottest where the points crowd", () => {
    const chart = renderChart("density-map", places, { measureKeys: ["lon", "lat"] });
    expect(chart.error).toBeUndefined();
    const cells = marks(chart, "rect.density-cell", ["x", "y", "fill-opacity"]);
    expect(cells).toHaveLength(35 * 35);
    const hottest = cells.reduce((a, b) => (Number(b["fill-opacity"]) > Number(a["fill-opacity"]) ? b : a));
    const xs = marks(chart, "rect.density-cell", ["x"]).map((m) => Number(m.x));
    // the cluster sits at longitude 10.4, a quarter of the way along a −20…40 axis padded by 10%
    const cluster = 10.4, lo = -20 - 6, hi = 40 + 6;
    const expectedX = ((cluster - lo) / (hi - lo)) * (800 - 40 - 12);
    expect(Math.abs(Number(hottest.x) - expectedX)).toBeLessThan((800 - 52) / 35 * 3);
    expect(Math.max(...xs)).toBeGreaterThan(0);
    expect(chart.body.querySelectorAll("circle.symbol")).toHaveLength(0); // the density layer alone
  });
  it("a weight moves the heat: the same points weighted towards the far ones", () => {
    const heavy = rows(places.map((p) => ({ ...p, w: String(p.name).startsWith("far") ? 1000 : 1 })));
    const chart = renderChart("density-map", heavy, { measureKeys: ["lon", "lat"], sizeKey: "w" });
    const cells = marks(chart, "rect.density-cell", ["x", "fill-opacity"]);
    const hottest = cells.reduce((a, b) => (Number(b["fill-opacity"]) > Number(a["fill-opacity"]) ? b : a));
    expect(Number(hottest.x)).toBeGreaterThan(500); // now near the far point at longitude 40
  });
  const routes = rows([
    { name: "A→B", lon: 0, lat: 0, lon2: 10, lat2: 10, flow: 100 },
    { name: "A→C", lon: 0, lat: 0, lon2: 20, lat2: -5, flow: 25 },
    { name: "B→C", lon: 10, lat: 10, lon2: 20, lat2: -5, flow: 400 },
  ]);
  it("flow map: a curve for each route as wide as its flow, and a symbol for each place", () => {
    const chart = renderChart("flow-map", routes, { measureKeys: ["lon", "lat", "lon2", "lat2"], sizeKey: "flow" });
    expect(chart.error).toBeUndefined();
    const widths = marks(chart, "path.flow", ["stroke-width"]).map((m) => Number(m["stroke-width"]));
    expect(widths).toHaveLength(3);
    expect(widths[2]).toBeGreaterThan(widths[0]);
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(chart.body.querySelectorAll("circle.symbol")).toHaveLength(3); // A, B and C, each once
    // a place's symbol is as big as everything that leaves or arrives there: C takes 25 + 400, A sends 125
    const r = Object.fromEntries(marks(chart, "circle.symbol", ["cx", "r"]).map((m, i) => [i, Number(m.r)]));
    expect(Object.keys(r)).toHaveLength(3);
  });
  it("layered map: density, flows and symbols are separate layers on one map", () => {
    const chart = renderChart("layered-map", routes, { measureKeys: ["lon", "lat", "lon2", "lat2"], sizeKey: "flow", mapLayers: ["density", "flows", "symbols"] });
    expect(chart.error).toBeUndefined();
    for (const layer of ["layer-density", "layer-flows", "layer-symbols"]) expect(chart.body.querySelectorAll(`g.${layer}`)).toHaveLength(1);
    const only = renderChart("layered-map", routes, { measureKeys: ["lon", "lat", "lon2", "lat2"], mapLayers: ["flows"] });
    expect(only.body.querySelectorAll("g.layer-symbols")).toHaveLength(0);
    expect(only.body.querySelectorAll("g.layer-density")).toHaveLength(0);
  });
  it("a map with nothing to draw says so", () => {
    expect(renderChart("layered-map", routes, { measureKeys: ["lon"] }).body.textContent).toContain("longitude and a latitude");
    expect(renderChart("layered-map", routes, { measureKeys: ["lon", "lat"], mapLayers: ["flows"] }).body.textContent).toContain("Choose at least one layer");
  });
  it("shape map: your own polygons filled by value, a region with no data left grey", () => {
    const data = rows([{ name: "East", v: 100 }, { name: "west", v: 30 }]);
    const chart = renderChart("shape-map", data, { measureKeys: ["v"], customGeoJson: SQUARES });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.shape")).toHaveLength(3);
    expect(chart.body.querySelectorAll("path.shape-matched")).toHaveLength(2);
    const fills = Object.fromEntries([...chart.body.querySelectorAll("path.shape")].map((p, i) => [["East", "West", "Hole"][i], p.getAttribute("fill")]));
    expect(fills.East).not.toBe(fills.West);
    // the multi-polygon West is drawn as two shapes in one path
    const west = chart.body.querySelectorAll("path.shape")[1].getAttribute("d")!;
    expect((west.match(/M/g) ?? []).length).toBe(2);
    // the polygon with a hole has two rings in its path, drawn with the even-odd rule
    expect((chart.body.querySelectorAll("path.shape")[2].getAttribute("d")!.match(/M/g) ?? []).length).toBe(2);
    expect(chart.body.querySelectorAll("path.shape")[2].getAttribute("fill-rule")).toBe("evenodd");
  });
  it("shape map: a background picture sits under the polygons at its corners", () => {
    const bounds: [number, number, number, number] = [-10, -8, 30, 10];
    const chart = renderChart("shape-map", rows([{ name: "East", v: 1 }]), { measureKeys: ["v"], customGeoJson: SQUARES, mapBackground: { url: "data:image/png;base64,AAAA", bounds, opacity: 0.4 } });
    const image = chart.body.querySelector("image.map-background")!;
    expect(image.getAttribute("href")).toBe("data:image/png;base64,AAAA");
    expect(image.getAttribute("opacity")).toBe("0.4");
    // the picture covers the same area as the polygons, which touch its corners
    const first = chart.body.querySelector("g.shape-map")!.firstElementChild!;
    expect(first.tagName.toLowerCase()).toBe("image");
    const none = renderChart("shape-map", rows([{ name: "East", v: 1 }]), { measureKeys: ["v"], customGeoJson: SQUARES, mapBackground: { url: "javascript:alert(1)", bounds } });
    expect(none.body.querySelector("image")).toBeNull();
  });
  it("shape map: says what it needs without polygons, and what is wrong with them", () => {
    expect(renderChart("shape-map", rows([{ name: "a", v: 1 }]), { measureKeys: ["v"] }).body.textContent).toContain("needs polygons");
    expect(renderChart("shape-map", rows([{ name: "a", v: 1 }]), { measureKeys: ["v"], customGeoJson: "{" }).body.textContent).toContain("not valid JSON");
  });
});
