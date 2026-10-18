import { describe, it, expect } from "vitest";
import { marks, renderChart } from "../../parity/harness/chartRender";
import { chosenColor, overrideSeriesColors, resolveChartColors, simulateChosenColors } from "../../../components/studio/dashboard/dataColors";
import { getColorTarget } from "../../../components/studio/dashboard/colorModes";
import { CATEGORICAL_PALETTES, resolvePalette } from "../../../components/studio/dashboard/chartGenerators/shared/palettes";
import { DEFAULT_PALETTE, categoryColorsSnippet } from "../../../components/studio/dashboard/chartGenerators/shared/theme";
import { buildColumnCode } from "../../../components/studio/dashboard/chartGenerators/column/render";
import { buildBarCode } from "../../../components/studio/dashboard/chartGenerators/bar/render";
import { buildDonutCode } from "../../../components/studio/dashboard/chartGenerators/donut/render";
import { buildTreemapCode } from "../../../components/studio/dashboard/chartGenerators/treemap/render";
import { buildFunnelCode } from "../../../components/studio/dashboard/chartGenerators/funnel/render";

/** The hue of a #rrggbb colour, in degrees. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
/** How far apart two hues are on the colour wheel, 0 to 180. */
const hueGap = (a: string, b: string) => {
  const gap = Math.abs(hue(a) - hue(b));
  return Math.min(gap, 360 - gap);
};

describe("the default palette", () => {
  it("is the one palette: the named preset and the one a chart falls back on are the same colours", () => {
    expect(CATEGORICAL_PALETTES.find((p) => p.id === "default")!.colors).toEqual(DEFAULT_PALETTE);
    expect(resolvePalette(undefined, undefined)).toEqual(DEFAULT_PALETTE);
  });

  it("gives a Yes/No chart two colours that are far apart on the colour wheel, not two blues", () => {
    expect(hueGap(DEFAULT_PALETTE[0], DEFAULT_PALETTE[1])).toBeGreaterThan(120);
  });

  it("keeps every neighbour among the first few colours clearly different, so three or four series read apart too", () => {
    for (let i = 0; i < 3; i++) expect(hueGap(DEFAULT_PALETTE[i], DEFAULT_PALETTE[i + 1])).toBeGreaterThan(60);
  });

  it("has no colour twice", () => {
    expect(new Set(DEFAULT_PALETTE).size).toBe(DEFAULT_PALETTE.length);
  });
});

describe("what a chart can pick colours for", () => {
  it("categories on a column, bar, funnel, donut or treemap; series on a legend chart; nothing on a gradient or a value", () => {
    for (const type of ["column", "bar", "funnel", "donut", "treemap"]) expect(getColorTarget(type, 1)).toBe("categories");
    for (const type of ["clustered-column", "stacked-bar-100", "line", "combo", "stacked-area"]) expect(getColorTarget(type, 2)).toBe("series");
    for (const type of ["heatmap", "card", "table", "scatter"]) expect(getColorTarget(type, 2)).toBeNull();
  });
});

describe("colours picked for particular names", () => {
  it("reads only a name that was given a colour, never a property of the lookup", () => {
    expect(chosenColor({ Yes: "#ff0000" }, "Yes")).toBe("#ff0000");
    expect(chosenColor({ Yes: "#ff0000" }, "No")).toBeUndefined();
    expect(chosenColor({ Yes: "#ff0000" }, "constructor")).toBeUndefined();
    expect(chosenColor(undefined, "Yes")).toBeUndefined();
  });

  it("puts a series' colour at that series' own place in the palette", () => {
    const palette = ["#111111", "#222222", "#333333"];
    expect(overrideSeriesColors(palette, ["No", "Yes"], { Yes: "#ff0000" })).toEqual(["#111111", "#ff0000", "#333333"]);
    expect(overrideSeriesColors(palette, ["No", "Yes"], undefined)).toBe(palette);
    expect(overrideSeriesColors(palette, ["No", "Yes"], { Maybe: "#ff0000" })).toBe(palette);
  });

  it("does not lose a chosen colour to the wrap-around when there are more series than palette colours", () => {
    const palette = ["#111111", "#222222"];
    const keys = ["a", "b", "c", "d"];
    const result = overrideSeriesColors(palette, keys, { d: "#ff0000" });
    expect(result).toHaveLength(4);
    expect(result[3]).toBe("#ff0000");
    expect(result.slice(0, 3)).toEqual(["#111111", "#222222", "#111111"]);
  });

  it("passes through the colour-vision preview", () => {
    expect(simulateChosenColors({ Yes: "#ff0000" }, "normal")).toEqual({ Yes: "#ff0000" });
    expect(simulateChosenColors({ Yes: "#ff0000" }, "grayscale")!.Yes).not.toBe("#ff0000");
    expect(simulateChosenColors({}, "grayscale")).toBeUndefined();
  });
});

describe("resolveChartColors", () => {
  const marks = (patch: object = {}) => ({ paletteId: "default", ...patch }) as never;

  it("a chart of series draws the chosen colour for that series and the palette's for the rest", () => {
    const { palette, categoryColors } = resolveChartColors({ chartType: "stacked-bar-100", measureKeys: ["No", "Yes"], marks: marks({ categoryColors: { Yes: "#00ff00" } }) });
    expect(palette[0]).toBe(DEFAULT_PALETTE[0]);
    expect(palette[1]).toBe("#00ff00");
    expect(categoryColors).toBeUndefined();
  });

  it("a chart of categories reads the chosen colours by name and leaves the palette alone", () => {
    const { palette, categoryColors } = resolveChartColors({ chartType: "column", measureKeys: ["Total Customers"], marks: marks({ categoryColors: { No: "#112233" } }) });
    expect(palette).toEqual(DEFAULT_PALETTE);
    expect(categoryColors).toEqual({ No: "#112233" });
  });

  it("the colour picked for a chart of one colour is used even though the palette is not Custom", () => {
    const { palette } = resolveChartColors({ chartType: "column", measureKeys: ["a"], marks: marks(), customPalette: ["#abcdef"] });
    expect(palette[0]).toBe("#abcdef");
    expect(palette.slice(1)).toEqual(DEFAULT_PALETTE.slice(1));
  });

  it("a Custom palette is still the whole palette", () => {
    const { palette } = resolveChartColors({ chartType: "clustered-column", measureKeys: ["a", "b"], marks: marks({ paletteId: "custom" }), customPalette: ["#aa0000", "#00aa00"] });
    expect(palette).toEqual(["#aa0000", "#00aa00"]);
  });
});

describe("the chart code", () => {
  const data = [
    { name: "No", Total: 5174 },
    { name: "Yes", Total: 1869 },
  ];
  const base = { measureKeys: ["Total"], groupByKey: "name" };

  it("a column chart draws a bar in its chosen colour and the rest in the palette's first", () => {
    const code = buildColumnCode(data, { ...base, categoryColors: { Yes: "#ef4444" } } as never);
    expect(code).toContain('const CATEGORY_COLORS = {"Yes":"#ef4444"};');
    expect(code).toContain("categoryColor(d.name, COLORS[0])");
  });

  it("a different colour for each bar gives each bar the palette's next colour", () => {
    const code = buildColumnCode(data, { ...base, varyColors: true } as never);
    expect(code).toContain("categoryColor(d.name, COLORS[i % COLORS.length])");
    expect(buildBarCode(data, { ...base, varyColors: true } as never)).toContain("categoryColor(d.name, COLORS[i % COLORS.length])");
  });

  it("a bar chart, a donut, a treemap and a funnel read the chosen colours too", () => {
    const cfg = { ...base, categoryColors: { No: "#112233" } } as never;
    for (const code of [buildBarCode(data, cfg), buildDonutCode(data, cfg), buildTreemapCode(data, cfg), buildFunnelCode(data, cfg)]) {
      expect(code).toContain('const CATEGORY_COLORS = {"No":"#112233"};');
      expect(code).toContain("categoryColor(");
    }
  });

  it("with nothing chosen the lookup is empty, so every bar keeps the palette's colour", () => {
    expect(categoryColorsSnippet(undefined)).toContain("const CATEGORY_COLORS = {};");
  });
});

describe("the chart drawn", () => {
  const rows = [
    { name: "No", Total: 5174 },
    { name: "Yes", Total: 1869 },
  ];
  const fills = (chart: ReturnType<typeof renderChart>, selector: string) => marks(chart, selector, ["fill"]).map((m) => m.fill);

  it("a column chart draws every bar in one colour by default, and a chosen bar in its own", () => {
    expect(renderChart("column", rows, { measureKeys: ["Total"] }).error).toBeUndefined();
    expect(fills(renderChart("column", rows, { measureKeys: ["Total"] }), "rect.bar")).toEqual([DEFAULT_PALETTE[0], DEFAULT_PALETTE[0]]);
    const chosen = renderChart("column", rows, { measureKeys: ["Total"], categoryColors: { Yes: "#ef4444" } });
    expect(chosen.error).toBeUndefined();
    expect(fills(chosen, "rect.bar")).toEqual([DEFAULT_PALETTE[0], "#ef4444"]);
  });

  it("a different colour for each bar draws the palette's colours in turn, and a chosen bar still wins", () => {
    const varied = renderChart("column", rows, { measureKeys: ["Total"], varyColors: true });
    expect(fills(varied, "rect.bar")).toEqual([DEFAULT_PALETTE[0], DEFAULT_PALETTE[1]]);
    const both = renderChart("column", rows, { measureKeys: ["Total"], varyColors: true, categoryColors: { No: "#000000" } });
    expect(fills(both, "rect.bar")).toEqual(["#000000", DEFAULT_PALETTE[1]]);
  });

  it("a bar chart and a funnel draw a chosen colour too", () => {
    expect(fills(renderChart("bar", rows, { measureKeys: ["Total"], categoryColors: { No: "#123456" } }), "rect.bar")).toEqual(["#123456", DEFAULT_PALETTE[0]]);
    const funnel = renderChart("funnel", rows, { measureKeys: ["Total"], categoryColors: { Yes: "#654321" } });
    expect(funnel.error).toBeUndefined();
    expect(fills(funnel, ".stage path")).toEqual([DEFAULT_PALETTE[0], "#654321"]);
  });

  it("a donut draws each slice in its chosen colour, and the others in the palette in turn", () => {
    const donut = renderChart("donut", rows, { measureKeys: ["Total"], categoryColors: { Yes: "#00ff88" } });
    expect(donut.error).toBeUndefined();
    expect(fills(donut, "path.interactive-mark")).toEqual([DEFAULT_PALETTE[0], "#00ff88"]);
  });

  it("a stacked 100% bar of a Yes/No split draws its two series in colours that are far apart", () => {
    const data = [
      { name: "Month-to-month", No: 57, Yes: 43 },
      { name: "One year", No: 89, Yes: 11 },
    ];
    const palette = resolveChartColors({ chartType: "stacked-bar-100", measureKeys: ["No", "Yes"], marks: { paletteId: "default" } }).palette;
    const chart = renderChart("stacked-bar-100", data, { measureKeys: ["No", "Yes"], palette });
    expect(chart.error).toBeUndefined();
    const drawn = new Set(marks(chart, "rect", ["fill"]).map((m) => m.fill).filter((f): f is string => !!f && f.startsWith("#")));
    expect(drawn.size).toBe(2);
    const [a, b] = [...drawn];
    expect(hueGap(a, b)).toBeGreaterThan(120);
  });

  it("a chosen series colour is the colour that series is drawn in", () => {
    const data = [{ name: "Month-to-month", No: 57, Yes: 43 }];
    const palette = resolveChartColors({ chartType: "stacked-bar-100", measureKeys: ["No", "Yes"], marks: { paletteId: "default", categoryColors: { Yes: "#00ffcc" } } }).palette;
    const chart = renderChart("stacked-bar-100", data, { measureKeys: ["No", "Yes"], palette });
    const drawn = marks(chart, "rect", ["fill"]).map((m) => m.fill);
    expect(drawn).toContain("#00ffcc");
    expect(drawn).toContain(DEFAULT_PALETTE[0]);
  });
});
