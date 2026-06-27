// dashboard/chartGenerators/index.ts
import { CHART_REGISTRY, type ChartTypeMeta } from "@/components/studio/chart-registry";
import type { ChartGenerator } from "./types";

// Import every generator
import * as comparison from "./comparison";
import * as composition from "./composition";
import * as distribution from "./distribution";
import * as geographic from "./geographic";
import * as kpi from "./kpi";
import * as relationship from "./relationship";
import * as placeholders from "./placeholders";

// Map each registry key to its generator function
const generatorMap: Record<string, ChartGenerator> = {
  "column": comparison.column,
  "bar": comparison.bar,
  "clustered-bar": comparison.clusteredBar,
  "clustered-column": comparison.clusteredColumn,
  "dual-line": comparison.dualLine,
  "bullet": comparison.bullet,
  "combo": comparison.combo,
  "line": comparison.line,

  "stacked-column": composition.stackedColumn,
  "stacked-bar-100": composition.stackedBar100,
  "stacked-column-100": composition.stackedColumn100,
  "stacked-area": composition.area,
  "treemap": composition.treemap,
  "donut": composition.donut,
  "ribbon": composition.ribbon,
  "funnel": composition.funnel,
  "waterfall": composition.waterfall,

  "histogram": distribution.histogram,
  "boxplot": distribution.boxplot,
  "scatter": distribution.scatter,
  "scatter-plot": distribution.scatter,   // alias
  "packed-bubble": distribution.packedBubble,
  "circle-view": distribution.circleView,
  "side-by-side-circle": distribution.sideBySideCircle,

  "symbol-map": geographic.symbolMap,
  "choropleth": geographic.choropleth,
  "density-map": geographic.densityMap,
  "polygon-map": geographic.polygonMap,

  "card": kpi.card,
  "multi-row-card": kpi.multiRowCard,
  "kpi": kpi.kpi,
  "gauge": kpi.gauge,
  "table": kpi.table,
  "matrix": kpi.matrix,

  "heatmap": relationship.heatmap,
  "highlight-table": relationship.highlightTable,
  "gantt": relationship.gantt,
  "decomposition-tree": relationship.decompositionTree,

  // Placeholder stubs for missing charts
  "shape-map": placeholders.shapeMap,
  "azure-maps": placeholders.azureMaps,
  "key-influencers": placeholders.keyInfluencers,
  "qa-visual": placeholders.qaVisual,
  "smart-narrative": placeholders.smartNarrative,
};

export function getGenerator(key: string): ChartGenerator | undefined {
  return generatorMap[key];
}

export function getAllChartTypes(): ChartTypeMeta[] {
  return CHART_REGISTRY;
}