import { CHART_REGISTRY } from "@/components/studio/chart-registry";
import type { ChartGenerator } from "./types";

// ── refactored charts ────────────────────────────────────────────────────────
import { line } from "./line";

// ── all other charts – placeholder until refactored ──────────────────────────
import * as stubs from "./_stubs";

const generatorMap: Record<string, ChartGenerator> = {
  "line": line,

  "column":           stubs.column,
  "bar":              stubs.bar,
  "clustered-bar":    stubs.clusteredBar,
  "clustered-column": stubs.clusteredColumn,
  "dual-line":        stubs.dualLine,
  "bullet":           stubs.bullet,
  "combo":            stubs.combo,

  "stacked-column":     stubs.stackedColumn,
  "stacked-bar-100":    stubs.stackedBar100,
  "stacked-column-100": stubs.stackedColumn100,
  "stacked-area":       stubs.area,
  "treemap":            stubs.treemap,
  "donut":              stubs.donut,
  "ribbon":             stubs.ribbon,
  "funnel":             stubs.funnel,
  "waterfall":          stubs.waterfall,

  "histogram":         stubs.histogram,
  "boxplot":           stubs.boxplot,
  "scatter":           stubs.scatter,
  "scatter-plot":      stubs.scatter,
  "packed-bubble":     stubs.packedBubble,
  "circle-view":       stubs.circleView,
  "side-by-side-circle": stubs.sideBySideCircle,

  "symbol-map":   stubs.symbolMap,
  "choropleth":   stubs.choropleth,
  "density-map":  stubs.densityMap,
  "polygon-map":  stubs.polygonMap,

  "card":           stubs.card,
  "multi-row-card": stubs.multiRowCard,
  "kpi":            stubs.kpi,
  "gauge":          stubs.gauge,
  "table":          stubs.table,
  "matrix":         stubs.matrix,

  "heatmap":            stubs.heatmap,
  "highlight-table":    stubs.highlightTable,
  "gantt":              stubs.gantt,
  "decomposition-tree": stubs.decompositionTree,

  "shape-map":       stubs.shapeMap,
  "azure-maps":      stubs.azureMaps,
  "key-influencers": stubs.keyInfluencers,
  "qa-visual":       stubs.qaVisual,
  "smart-narrative": stubs.smartNarrative,
};

export function getGenerator(key: string): ChartGenerator | undefined {
  return generatorMap[key];
}