import { describe, it, expect } from "vitest";
import { renderChart, marks, texts } from "../../parity/harness/chartRender";
import type { ChartDataRow } from "../../../components/studio/dashboard/chartGenerators/types";
import { boxOf, distributionBand, referenceStat, resolveReferenceMarks } from "../../../components/studio/dashboard/chartGenerators/shared/referenceLines";
import { errorHalfWidth, resolveErrorBars } from "../../../components/studio/dashboard/chartGenerators/shared/errorBars";
import { trendFit } from "../../../components/studio/dashboard/chartGenerators/shared/trendFit";
import { nullCounts } from "../../../components/studio/dashboard/chartGenerators/overlays";
import { dayNumber } from "../../../components/studio/dashboard/chartGenerators/shared/dates";

const rows = (list: Record<string, string | number | null>[]): ChartDataRow[] => list as ChartDataRow[];
const MONTHS = rows([
  { name: "Jan", sales: 1740 }, { name: "Feb", sales: 250 }, { name: "Mar", sales: 2480 },
  { name: "Apr", sales: 250 }, { name: "May", sales: 1225 }, { name: "Jun", sales: 370 },
]);
const VALUES = [1740, 250, 2480, 250, 1225, 370];

/** The value a y position stands for on a column chart: bars start at zero, so a bar's top and height give the scale. */
function yScaleOf(chart: ReturnType<typeof renderChart>): (y: number) => number {
  const bars = marks(chart, "rect.bar", ["y", "height"]);
  const bottom = Number(bars[0].y) + Number(bars[0].height);
  const perUnit = Number(bars[0].height) / VALUES[0];
  return (y) => (bottom - y) / perUnit;
}

describe("reference statistics", () => {
  it("constant, average, median, min, max and a percentile", () => {
    expect(referenceStat(VALUES, "constant", 1000)).toBe(1000);
    expect(referenceStat(VALUES, "average")).toBeCloseTo(1052.5, 12);
    expect(referenceStat(VALUES, "median")).toBeCloseTo(797.5, 12);
    expect(referenceStat(VALUES, "min")).toBe(250);
    expect(referenceStat(VALUES, "max")).toBe(2480);
    // PERCENTILE.INC: the 90th is 4.5 steps along the sorted values, half way from 1740 to 2480
    expect(referenceStat(VALUES, "percentile", undefined, 90)).toBeCloseTo(2110, 12);
    expect(referenceStat(VALUES, "percentile", undefined, 0)).toBe(250);
    expect(referenceStat(VALUES, "percentile", undefined, 100)).toBe(2480);
  });
  it("distribution bands: ±k standard deviations, a confidence interval and two percentiles", () => {
    const sd = Math.sqrt(4293987.5 / 5);
    const [lo, hi] = distributionBand(VALUES, "stdev", { k: 2 });
    expect(lo).toBeCloseTo(1052.5 - 2 * sd, 9);
    expect(hi).toBeCloseTo(1052.5 + 2 * sd, 9);
    const [clo, chi] = distributionBand(VALUES, "ci", { confidence: 0.95 });
    const half = 2.5705818366 * sd / Math.sqrt(6);
    expect(chi - clo).toBeCloseTo(2 * half, 4);
    expect((clo + chi) / 2).toBeCloseTo(1052.5, 9);
    expect(distributionBand(VALUES, "quantile", {})).toEqual([280, 1611.25]);
    expect(distributionBand(VALUES, "quantile", { lowQuantile: 10, highQuantile: 90 })[1]).toBeCloseTo(2110, 12);
  });
  it("a box: quartiles, whiskers within 1.5 × the interquartile range, the rest as outliers", () => {
    const box = boxOf(VALUES);
    expect([box.q1, box.median, box.q3]).toEqual([280, 797.5, 1611.25]);
    expect([box.low, box.high, box.outliers.length]).toEqual([250, 2480, 0]);
    const wild = boxOf([...VALUES, 9000]);
    expect(wild.outliers).toEqual([9000]);
    expect(wild.high).toBe(2480);
  });
  it("resolves every kind from the marks' values", () => {
    const marksOut = resolveReferenceMarks(MONTHS, [
      { id: "a", kind: "line", type: "percentile", percentile: 90 },
      { id: "b", kind: "band", bandMode: "quantile" },
      { id: "c", kind: "box" },
      { id: "d", kind: "band", fromType: "min", toType: "average" },
    ], "sales");
    expect(marksOut.map((m) => m.kind)).toEqual(["line", "band", "box", "band"]);
    expect(marksOut[0]).toMatchObject({ value: 2110, axis: "y" });
    expect(marksOut[1]).toMatchObject({ from: 280, to: 1611.25 });
    expect(marksOut[3]).toMatchObject({ from: 250, to: 1052.5 });
  });
  it("a label template takes the number", () => {
    const [line] = resolveReferenceMarks(MONTHS, [{ id: "a", kind: "line", type: "average", label: "Avg {value}" }], "sales");
    expect(line).toMatchObject({ label: "Avg 1,052.5" });
  });
});

describe("reference marks drawn", () => {
  it("lines: each at the height of its statistic", () => {
    const specs = [
      { id: "c", kind: "line" as const, type: "constant" as const, value: 1000 },
      { id: "m", kind: "line" as const, type: "median" as const },
      { id: "p", kind: "line" as const, type: "percentile" as const, percentile: 90 },
      { id: "x", kind: "line" as const, type: "max" as const },
    ];
    const chart = renderChart("column", MONTHS, { measureKeys: ["sales"], referenceMarks: specs });
    expect(chart.error).toBeUndefined();
    const at = yScaleOf(chart);
    const drawn = marks(chart, "line.reference-line", ["y1", "y2"]).map((m) => at(Number(m.y1)));
    expect(drawn[0]).toBeCloseTo(1000, 6);
    expect(drawn[1]).toBeCloseTo(797.5, 6);
    expect(drawn[2]).toBeCloseTo(2110, 6);
    expect(drawn[3]).toBeCloseTo(2480, 6);
  });
  it("a distribution band covers its interval", () => {
    const chart = renderChart("column", MONTHS, { measureKeys: ["sales"], referenceMarks: [{ id: "q", kind: "band", bandMode: "quantile" }, { id: "s", kind: "band", bandMode: "stdev", k: 1 }] });
    const at = yScaleOf(chart);
    const [q, s] = marks(chart, "rect.reference-band", ["y", "height"]);
    expect(at(Number(q.y))).toBeCloseTo(1611.25, 6);
    expect(at(Number(q.y) + Number(q.height))).toBeCloseTo(280, 6);
    const sd = Math.sqrt(4293987.5 / 5);
    expect(at(Number(s.y))).toBeCloseTo(1052.5 + sd, 6);
  });
  it("a box overlay stands at the end of the value axis", () => {
    const chart = renderChart("column", MONTHS, { measureKeys: ["sales"], referenceMarks: [{ id: "b", kind: "box" }] });
    expect(chart.error).toBeUndefined();
    const at = yScaleOf(chart);
    const box = chart.body.querySelector("g.reference-box")!;
    const rect = box.querySelector("rect")!;
    expect(at(Number(rect.getAttribute("y")))).toBeCloseTo(1611.25, 6);
    expect(at(Number(rect.getAttribute("y")) + Number(rect.getAttribute("height")))).toBeCloseTo(280, 6);
    const lines = [...box.querySelectorAll("line")].map((l) => at(Number(l.getAttribute("y1"))));
    expect(lines.some((v) => Math.abs(v - 797.5) < 1e-6)).toBe(true); // the median
  });
  it("scatter: a vertical line on the X axis, and a quadrant that cuts the points in four", () => {
    const pts = rows(Array.from({ length: 10 }, (_, i) => ({ name: `p${i}`, x: i + 1, y: (i % 4) * 10 })));
    const chart = renderChart("scatter", pts, { measureKeys: ["x", "y"], referenceMarks: [{ id: "q", kind: "quadrant", xType: "average", yType: "median", quadrantLabels: ["A", "B", "C", "D"] }, { id: "v", kind: "line", axis: "x", type: "constant", value: 3 }] });
    expect(chart.error).toBeUndefined();
    const dots = marks(chart, "circle.interactive-mark", ["cx", "cy"]);
    const cx = dots.map((d) => Number(d.cx));
    const perX = (cx[9] - cx[0]) / 9;
    const xAt = (v: number) => cx[0] + (v - 1) * perX;
    const qx = Number(chart.body.querySelector("line.quadrant-x")!.getAttribute("x1"));
    expect(qx).toBeCloseTo(xAt(5.5), 6);
    const ref = marks(chart, "line.reference-line", ["x1", "x2", "y1", "y2"])[0];
    expect(Number(ref.x1)).toBeCloseTo(xAt(3), 6);
    expect(Number(ref.x1)).toBe(Number(ref.x2));
    expect(texts(chart, "text.quadrant-label")).toEqual(["A", "B", "C", "D"]);
  });
});

describe("error bars", () => {
  const raw = [
    ...[10, 12, 14].map((v) => ({ g: "a", v })),
    ...[20, 30, 40, 50].map((v) => ({ g: "b", v })),
  ];
  const data = rows([{ name: "a", v: 12 }, { name: "b", v: 35 }]);
  it("half widths: fixed, percent, a field, standard deviation, standard error, confidence interval", () => {
    expect(errorHalfWidth({ kind: "fixed", value: 5 }, 100, [], {})).toBe(5);
    expect(errorHalfWidth({ kind: "percent", value: 10 }, -200, [], {})).toBe(20);
    expect(errorHalfWidth({ kind: "field", field: "e" }, 1, [], { e: -3 })).toBe(3);
    expect(errorHalfWidth({ kind: "stdev" }, 0, [10, 12, 14], {})).toBeCloseTo(2, 12);
    expect(errorHalfWidth({ kind: "stdev", value: 2 }, 0, [10, 12, 14], {})).toBeCloseTo(4, 12);
    expect(errorHalfWidth({ kind: "stderr" }, 0, [10, 12, 14], {})).toBeCloseTo(2 / Math.sqrt(3), 12);
    expect(errorHalfWidth({ kind: "ci", confidence: 0.95 }, 0, [10, 12, 14], {})).toBeCloseTo(4.302652729911 * 2 / Math.sqrt(3), 6);
    expect(errorHalfWidth({ kind: "stdev" }, 0, [5], {})).toBe(0);
  });
  it("is worked out from the rows behind each mark", () => {
    const out = resolveErrorBars(data, raw, "g", "v", { kind: "stdev" });
    expect(out[0]).toMatchObject({ name: "a", value: 12 });
    expect(out[0].high - out[0].low).toBeCloseTo(4, 12);
    expect(out[1].high - out[1].low).toBeCloseTo(2 * Math.sqrt((225 + 25 + 25 + 225) / 3), 12);
  });
  it("column: a bar with caps at each mark, as tall as twice the spread", () => {
    const chart = renderChart("column", data, { measureKeys: ["v"], rawGroupByField: "g", errorBars: { kind: "stdev" } }, { records: raw });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("line.error-bar")).toHaveLength(2);
    expect(chart.body.querySelectorAll("line.error-cap")).toHaveLength(4);
    const bars = marks(chart, "rect.bar", ["height"]).map((m) => Number(m.height));
    const perUnit = bars[0] / 12;
    const spans = marks(chart, "line.error-bar", ["y1", "y2"]).map((m) => (Number(m.y1) - Number(m.y2)) * -1);
    expect(Math.abs(spans[0]) / perUnit).toBeCloseTo(4, 6);
  });
  it("line: a band between the lower and upper limits", () => {
    const chart = renderChart("line", data, { measureKeys: ["v"], errorBars: { kind: "percent", value: 10, style: "band" } });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.error-band")).toHaveLength(1);
  });
  it("bar: horizontal bars", () => {
    const chart = renderChart("bar", data, { measureKeys: ["v"], errorBars: { kind: "fixed", value: 3 } });
    expect(chart.body.querySelectorAll("line.error-bar")).toHaveLength(2);
    const [first] = marks(chart, "line.error-bar", ["x1", "x2", "y1", "y2"]);
    expect(first.y1).toBe(first.y2);
  });
});

describe("trend lines", () => {
  const fit = (values: number[], model: Parameters<typeof trendFit>[1], options?: Parameters<typeof trendFit>[2]) => trendFit(values, model, options);
  it("linear: the month totals fall by 175.86 a month from 1668", () => {
    const f = fit(VALUES, "linear");
    expect(f.coefficients[1]).toBeCloseTo(-3077.5 / 17.5, 9);
    expect(f.coefficients[0]).toBeCloseTo(1052.5 + (3077.5 / 17.5) * 3.5, 9);
    expect(f.r2).toBeCloseTo(3077.5 ** 2 / (17.5 * 4293987.5), 9);
    expect(f.equation).toBe("y = −175.86x + 1668");
  });
  it("polynomials of degree 2 to 6 recover a polynomial exactly", () => {
    const y = (x: number) => 2 + x - 0.5 * x ** 2 + 0.1 * x ** 3 + 0.01 * x ** 4 - 0.002 * x ** 5 + 0.0005 * x ** 6;
    const values = Array.from({ length: 10 }, (_, i) => y(i + 1));
    for (const [model, degree] of [["polynomial2", 2], ["polynomial3", 3], ["polynomial4", 4], ["polynomial5", 5], ["polynomial6", 6]] as const) {
      const f = fit(values, model);
      expect(f.coefficients).toHaveLength(degree + 1);
      if (degree === 6) {
        expect(f.r2).toBeCloseTo(1, 9);
        [2, 1, -0.5, 0.1, 0.01, -0.002, 0.0005].forEach((c, p) => expect(f.coefficients[p]).toBeCloseTo(c, 6));
      }
      expect(f.fitted).toHaveLength(10);
    }
    expect(fit(values, "polynomial6").at(11)).toBeCloseTo(y(11), 5);
  });
  it("power and exponential: exact on exact data, R² on the logarithms", () => {
    const power = fit([1, 2, 3, 4, 5, 6].map((x) => 3 * x ** 0.5), "power");
    expect(power.coefficients[0]).toBeCloseTo(3, 9);
    expect(power.coefficients[1]).toBeCloseTo(0.5, 9);
    expect(power.r2).toBeCloseTo(1, 12);
    const growth = fit([1, 2, 3, 4, 5].map((x) => 2 * Math.exp(0.3 * x)), "exponential");
    expect(growth.coefficients[0]).toBeCloseTo(2, 9);
    expect(growth.coefficients[1]).toBeCloseTo(0.3, 9);
    expect(fit([1, 0, 3], "power").supported).toBe(false);
    expect(fit([1, -1, 3], "exponential").supported).toBe(false);
  });
  it("logarithmic: y = a + b·ln x", () => {
    const f = fit([1, 2, 3, 4, 5].map((x) => 4 + 2 * Math.log(x)), "logarithmic");
    expect(f.coefficients[0]).toBeCloseTo(4, 9);
    expect(f.coefficients[1]).toBeCloseTo(2, 9);
  });
  it("set intercept: the line is held to pass through it (slope = Σ x(y−c) / Σ x²)", () => {
    const ys = [12, 13, 17, 18, 21, 23];
    const xs = [1, 2, 3, 4, 5, 6];
    const f = fit(ys, "linear", { intercept: 10 });
    expect(f.coefficients[0]).toBe(10);
    const slope = xs.reduce((s, x, i) => s + x * (ys[i] - 10), 0) / xs.reduce((s, x) => s + x * x, 0);
    expect(f.coefficients[1]).toBeCloseTo(slope, 12);
    const origin = fit(ys, "linear", { intercept: 0 });
    expect(origin.coefficients[1]).toBeCloseTo(xs.reduce((s, x, i) => s + x * ys[i], 0) / 91, 12);
    expect(origin.at(0)).toBe(0);
  });
  it("forward and backward: the same curve carried past either end", () => {
    const f = fit([12, 14, 16, 18], "linear", { forward: 2, backward: 2 });
    expect(f.forward).toEqual([20, 22].map((v) => expect.closeTo(v, 9)));
    expect(f.backward.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([10, 8]); // x = 0 and x = −1, nearest first
  });
  it("draws the curve, the equation and R² on a line chart, and a curve per series", () => {
    const two = rows(VALUES.map((v, i) => ({ name: `m${i}`, a: v, b: 3000 - v })));
    const chart = renderChart("line", two, { measureKeys: ["a", "b"], trendLine: true, trendLineModel: "polynomial2", trendLineEquation: true, trendLineR2: true, trendPerSeries: true, trendLineForward: 2, trendLineBackward: 1 });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.trend-line")).toHaveLength(2);
    const labels = texts(chart, "text.trend-label");
    expect(labels).toHaveLength(2);
    expect(labels[0]).toContain("R² =");
    expect(labels[0]).toContain("y =");
    const single = renderChart("line", two, { measureKeys: ["a", "b"], trendLine: true });
    expect(single.body.querySelectorAll("path.trend-line")).toHaveLength(1);
  });
});

describe("line: missing values and the date axis", () => {
  const gappy = rows([{ name: "Jan", v: 4 }, { name: "Feb", v: null }, { name: "Mar", v: 8 }, { name: "Apr", v: 6 }]);
  const path = (chart: ReturnType<typeof renderChart>) => marks(chart, "path[stroke-linejoin]", ["d"]).map((m) => String(m.d));
  it("zero draws the point at zero; gap leaves the line broken; connect joins across", () => {
    const zero = renderChart("line", gappy, { measureKeys: ["v"], missingValues: "zero" });
    const gap = renderChart("line", gappy, { measureKeys: ["v"], missingValues: "gap" });
    const connect = renderChart("line", gappy, { measureKeys: ["v"], missingValues: "connect" });
    for (const chart of [zero, gap, connect]) expect(chart.error).toBeUndefined();
    expect(zero.body.querySelectorAll("circle.dot-series")).toHaveLength(4);
    expect(gap.body.querySelectorAll("circle.dot-series")).toHaveLength(3);
    expect(connect.body.querySelectorAll("circle.dot-series")).toHaveLength(3);
    const subpaths = (d: string) => (d.match(/M/g) ?? []).length;
    expect(subpaths(path(zero)[0])).toBe(1);
    expect(subpaths(path(gap)[0])).toBeGreaterThanOrEqual(2);
    expect(subpaths(path(connect)[0])).toBe(1);
  });
  it("a continuous time axis puts points where their dates fall", () => {
    const dated = rows([{ name: "2024-01-01", v: 1 }, { name: "2024-01-02", v: 2 }, { name: "2024-03-01", v: 3 }]);
    const even = renderChart("line", dated, { measureKeys: ["v"], xAxisMode: "categorical" });
    const continuous = renderChart("line", dated, { measureKeys: ["v"], xAxisMode: "continuous" });
    expect(continuous.error).toBeUndefined();
    const cx = (c: ReturnType<typeof renderChart>) => marks(c, "circle.dot-series", ["cx"]).map((m) => Number(m.cx));
    const e = cx(even), c = cx(continuous);
    expect(e[1] - e[0]).toBeCloseTo(e[2] - e[1], 6);
    expect((c[1] - c[0]) / (c[2] - c[1])).toBeCloseTo(1 / 59, 3); // 1 day, then 59 days
    expect(dayNumber("2024-03-01")! - dayNumber("2024-01-02")!).toBe(59);
  });
  it("labels that are not dates keep the even spacing", () => {
    const words = rows([{ name: "one", v: 1 }, { name: "two", v: 2 }, { name: "three", v: 3 }]);
    const chart = renderChart("line", words, { measureKeys: ["v"], xAxisMode: "continuous" });
    const cx = marks(chart, "circle.dot-series", ["cx"]).map((m) => Number(m.cx));
    expect(cx[1] - cx[0]).toBeCloseTo(cx[2] - cx[1], 6);
  });
});

describe("grouped axis labels", () => {
  const data = rows([
    { name: "East › Furniture", v: 3 }, { name: "East › Technology", v: 9 },
    { name: "West › Furniture", v: 5 }, { name: "West › Technology", v: 2 },
  ]);
  it("shows the last level under each bar and each outer level once", () => {
    const chart = renderChart("column", data, { measureKeys: ["v"], axisLabelMode: "grouped" });
    expect(chart.error).toBeUndefined();
    expect(texts(chart, "text.axis-group-label")).toEqual(["East", "West"]);
    expect(texts(chart, "g.tick text").slice(0, 4)).toEqual(["Furniture", "Technology", "Furniture", "Technology"]);
  });
  it("flat labels stay whole", () => {
    const chart = renderChart("column", data, { measureKeys: ["v"] });
    expect(chart.body.querySelectorAll("text.axis-group-label")).toHaveLength(0);
    expect(texts(chart, "g.tick text")).toContain("East › Furniture");
  });
});

describe("sparklines and conditional format in tables", () => {
  const data = rows([{ name: "East", q1: 1, q2: 3, q3: 2, q4: 6 }, { name: "West", q1: 5, q2: 4, q3: 3, q4: 1 }]);
  it("table: a trend cell per row, line or columns, over the measures in order", () => {
    const line = renderChart("table", data, { measureKeys: ["q1", "q2", "q3", "q4"], sparklines: "line" });
    expect(line.error).toBeUndefined();
    expect(line.body.querySelectorAll("td.spark-cell")).toHaveLength(2);
    expect(line.body.querySelectorAll("svg.sparkline path.spark-line")).toHaveLength(2);
    const bars = renderChart("table", data, { measureKeys: ["q1", "q2", "q3", "q4"], sparklines: "bars" });
    expect(bars.body.querySelectorAll("svg.sparkline rect.spark-bar")).toHaveLength(8);
    const none = renderChart("table", data, { measureKeys: ["q1", "q2", "q3", "q4"] });
    expect(none.body.querySelectorAll("svg.sparkline")).toHaveLength(0);
  });
  it("matrix: the same over the pivoted columns", () => {
    const chart = renderChart("matrix", data, { measureKeys: ["q1", "q2", "q3", "q4"], sparklines: "line" });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("td.spark-cell")).toHaveLength(2);
    expect(texts(chart, "th")).toContain("Trend");
  });
  it("the plain table takes the conditional format rule too", () => {
    const chart = renderChart("table", data, { measureKeys: ["q1", "q4"], conditionalFormat: { rule: "threshold", thresholds: [4], colors: ["#b91c1c", "#15803d"] } });
    expect(chart.error).toBeUndefined();
    const fills = [...chart.body.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].slice(1).map((td) => (td as HTMLElement).style.background));
    expect(fills[0][0]).not.toBe(fills[0][1]); // East: q1 = 1 is under 4, q4 = 6 is over
    expect(fills[0][0]).toBe(fills[1][1]); // both are the low colour (West q4 = 1)
  });
});

describe("what every chart gets from its settings", () => {
  const data = rows([{ name: "a", v: 5 }, { name: "b", v: 8 }]);
  it("counts the rows with an empty value", () => {
    const raw = [{ v: 1 }, { v: null }, { v: "" }, { v: 4 }, { v: Number.NaN }];
    expect(nullCounts(raw, ["v"])).toEqual({ rows: 3, perKey: { v: 3 } });
    expect(nullCounts(raw, ["other"])).toEqual({ rows: 0, perKey: {} });
  });
  it("a badge says how many are missing, and can be switched off", () => {
    const raw = [{ v: 1 }, { v: null }, { v: 3 }];
    const on = renderChart("column", data, { measureKeys: ["v"] }, { records: raw });
    expect(on.body.querySelector(".null-badge")?.textContent).toBe("1 null");
    expect(on.body.querySelector(".null-badge")?.getAttribute("title")).toContain("left out");
    const off = renderChart("column", data, { measureKeys: ["v"], showNullBadge: false }, { records: raw });
    expect(off.body.querySelector(".null-badge")).toBeNull();
    const none = renderChart("column", data, { measureKeys: ["v"] }, { records: [{ v: 1 }] });
    expect(none.body.querySelector(".null-badge")).toBeNull();
    const many = renderChart("column", data, { measureKeys: ["v"] }, { records: [{ v: null }, { v: null }] });
    expect(many.body.querySelector(".null-badge")?.textContent).toBe("2 nulls");
  });
  it("an outline and a glow on the marks, without touching the stroke that shows a selection", () => {
    const chart = renderChart("column", data, { measureKeys: ["v"], markBorder: { color: "#ff0000", width: 2 }, markHalo: { color: "#00ff00", radius: 6 } });
    const css = chart.body.ownerDocument.getElementById("dlway-mark-style")?.textContent ?? "";
    expect(css).toContain("drop-shadow(2px 0 0 #ff0000)");
    expect(css).toContain("drop-shadow(0 0 6px #00ff00)");
    expect(chart.body.ownerDocument.querySelectorAll("#dlway-mark-style")).toHaveLength(1);
    expect(marks(chart, "rect.bar", ["stroke"])[0].stroke).toBeNull();
    const plain = renderChart("column", data, { measureKeys: ["v"] });
    expect(plain.body.ownerDocument.getElementById("dlway-mark-style")).toBeNull();
  });
  it("data labels drop away in a small visual and stay in a large one", () => {
    const big = renderChart("column", data, { measureKeys: ["v"], showLabels: true }, { width: 600, height: 400 });
    const small = renderChart("column", data, { measureKeys: ["v"], showLabels: true }, { width: 240, height: 150 });
    const hidden = (c: ReturnType<typeof renderChart>) => [...c.body.querySelectorAll("text.bar-label")].map((t) => (t as unknown as SVGElement).style.display);
    expect(hidden(big)).toEqual(["", ""]);
    expect(hidden(small)).toEqual(["none", "none"]);
    const kept = renderChart("column", data, { measureKeys: ["v"], showLabels: true, autoHideLabels: false }, { width: 240, height: 150 });
    expect(hidden(kept)).toEqual(["", ""]);
  });
  it("animation: the marks are given a fade-in", () => {
    const chart = renderChart("column", data, { measureKeys: ["v"], animate: true });
    expect(chart.error).toBeUndefined();
    const code = renderChartCode();
    expect(code).toContain(".transition().duration(700)");
  });
});

import { getGenerator } from "../../../components/studio/dashboard/chartGenerators";
function renderChartCode(): string {
  return getGenerator("column")!(rows([{ name: "a", v: 1 }]), [], { measureKeys: ["v"], groupByKey: "name", animate: true });
}
