// dashboard/colorModes.ts
// Classifies each chart type's color needs so the Marks panel only shows the
// palette UI that actually does something — a single-measure column chart
// doesn't need 8 swatches, a heatmap needs a gradient rather than discrete
// colors, and everything else gets the full categorical palette picker.
export type ColorMode = "single" | "categorical" | "sequential" | "fixed";

// Always exactly one color regardless of how many measures are on the shelf
// (the extra measures become axis/size roles, not separate series colors).
const ALWAYS_SINGLE = new Set([
  "column", "bar", "histogram", "boxplot", "violin",
  "gauge", "card", "kpi", "waterfall", "gantt", "symbol-map", "ribbon", "funnel",
  "calendar-heatmap", "contour", "surface", "density-map",
]);
// Colours that mean something (up is green, down is red) and so are not the palette's to change.
const FIXED_COLORS = new Set(["candlestick", "ohlc", "slope"]);
// scatter/scatter-plot/packed-bubble default to "single" (via the seriesCount
// fallback below) but switch to "categorical" the moment a Color field is
// bound — Dashboard.tsx reports seriesCount=2 whenever shelves.color[0] is set.

// Always a real multi-color palette — these encode categories (or fixed
// dual roles like combo's bar+line) regardless of measure count.
const ALWAYS_CATEGORICAL = new Set([
  "donut", "treemap", "packed-bubble", "decomposition-tree",
  "multi-row-card", "table", "matrix", "dual-line", "combo",
  "dumbbell", "butterfly", "bump", "marimekko", "sunburst", "sankey", "chord",
]);

// Intensity/value-encoded — needs a gradient, not discrete swatches.
const SEQUENTIAL = new Set(["heatmap", "highlight-table", "choropleth", "shape-map"]);

/** `seriesCount` = number of active series (measures, or color-shelf values post-pivot). */
export function getColorMode(chartType: string, seriesCount: number): ColorMode {
  if (SEQUENTIAL.has(chartType)) return "sequential";
  if (FIXED_COLORS.has(chartType)) return "fixed";
  if (ALWAYS_CATEGORICAL.has(chartType)) return "categorical";
  if (ALWAYS_SINGLE.has(chartType)) return "single";
  // clustered-*/stacked-*/line: single color when there's only one series,
  // otherwise a full palette so each series reads distinctly.
  return seriesCount > 1 ? "categorical" : "single";
}
