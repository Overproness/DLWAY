// _stubs.ts – placeholder generators for charts not yet refactored
import type { ChartGenerator } from "./types";

const stub = (name: string): ChartGenerator => () =>
  `// ${name} – coming soon
const g = d3.select(svg);
g.append("rect").attr("width", width).attr("height", height).attr("fill", "#1e293b").attr("rx", 8);
g.append("text").attr("x", width/2).attr("y", height/2 - 10).attr("text-anchor", "middle")
  .style("fill", "#94a3b8").style("font-size", "16px").text("${name}");
g.append("text").attr("x", width/2).attr("y", height/2 + 16).attr("text-anchor", "middle")
  .style("fill", "#64748b").style("font-size", "12px").text("Coming soon");
`;

// Export all legacy chart generators as stubs.
// Names must match the keys expected in index.ts.
export const column              = stub("Column Chart");
export const bar                 = stub("Bar Chart");
export const clusteredBar        = stub("Clustered Bar");
export const clusteredColumn     = stub("Clustered Column");
export const dualLine            = stub("Dual Line");
export const bullet              = stub("Bullet");
export const combo               = stub("Combo");

export const stackedColumn       = stub("Stacked Column");
export const stackedBar100       = stub("100% Stacked Bar");
export const stackedColumn100    = stub("100% Stacked Column");
export const area                = stub("Stacked Area");
export const treemap             = stub("Treemap");
export const donut               = stub("Donut");
export const ribbon              = stub("Ribbon");
export const funnel              = stub("Funnel");
export const waterfall           = stub("Waterfall");

export const histogram           = stub("Histogram");
export const boxplot             = stub("Box Plot");
export const scatter             = stub("Scatter / Bubble");
export const packedBubble        = stub("Packed Bubble");
export const circleView          = stub("Circle View");
export const sideBySideCircle    = stub("Side‑by‑Side Circle");

export const symbolMap           = stub("Symbol Map");
export const choropleth          = stub("Choropleth Map");
export const densityMap          = stub("Density Map");
export const polygonMap          = stub("Polygon Map");

export const card                = stub("Card");
export const multiRowCard        = stub("Multi‑row Card");
export const kpi                 = stub("KPI");
export const gauge               = stub("Gauge");
export const table               = stub("Table");
export const matrix              = stub("Matrix");

export const heatmap             = stub("Heatmap");
export const highlightTable      = stub("Highlight Table");
export const gantt               = stub("Gantt");
export const decompositionTree   = stub("Decomposition Tree");

export const shapeMap            = stub("Shape Map");
export const azureMaps           = stub("Azure Maps");
export const keyInfluencers      = stub("Key Influencers");
export const qaVisual            = stub("Q&A Visual");
export const smartNarrative      = stub("Smart Narrative");