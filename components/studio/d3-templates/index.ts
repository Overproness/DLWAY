// d3-templates/index.ts
// Aggregates every template into a single D3_TEMPLATES record.
// Import this wherever you need to look up template code by key.

import * as comparison from "./comparison";
import * as distribution from "./distribution";
import * as composition from "./composition";
import * as relationship from "./relationship";
import * as geographic from "./geographic";
import * as kpi from "./kpi";
import * as tabular from "./tabular";

export interface D3Template {
  label: string;
  code: string;
  /** Hint shown in the editor about what hubData columns are expected */
  dataHint?: string;
}

export const D3_TEMPLATES: Record<string, D3Template> = {
  // ── blank ──────────────────────────────────────────────────────────────────
  blank: {
    label: "Blank Slate",
    code: "",
    dataHint: "Start from scratch, svg, width, height, d3, and hubData are all available.",
  },

  // ── comparison ─────────────────────────────────────────────────────────────
  bar: {
    label: "Column Chart",
    code: comparison.bar,
    dataHint: "col[0]: category label  |  col[1]: numeric value",
  },
  bar_horizontal: {
    label: "Horizontal Bar Chart",
    code: comparison.bar_horizontal,
    dataHint: "col[0]: category label  |  col[1]: numeric value",
  },
  clustered_bar: {
    label: "Clustered Bar Chart",
    code: comparison.clustered_bar,
    dataHint: "col[0]: category  |  col[1..4]: series values",
  },
  clustered_column: {
    label: "Clustered Column Chart",
    code: comparison.clustered_column,
    dataHint: "col[0]: category  |  col[1..4]: series values",
  },
  dual_line: {
    label: "Dual Line Chart",
    code: comparison.dual_line,
    dataHint: "col[1]: left-axis series  |  col[2]: right-axis series",
  },
  bullet: {
    label: "Bullet Graph",
    code: comparison.bullet,
    dataHint: "col[0]: metric label  |  col[1]: actual value  |  col[2]: target",
  },
  combo: {
    label: "Combo (Line + Column)",
    code: comparison.combo,
    dataHint: "col[0]: category  |  col[1]: bar value  |  col[2]: line value",
  },
  line: {
    label: "Line Chart",
    code: comparison.line,
    dataHint: "col[1]: numeric value (plotted in sequence)",
  },

  // ── distribution ───────────────────────────────────────────────────────────
  histogram: {
    label: "Histogram",
    code: distribution.histogram,
    dataHint: "col[0]: numeric value to bin",
  },
  boxplot: {
    label: "Box & Whisker Plot",
    code: distribution.boxplot,
    dataHint: "col[0]: category group  |  col[1]: numeric value",
  },
  scatter: {
    label: "Bubble / Scatter",
    code: distribution.scatter,
    dataHint: "col[0]: X value  |  col[1]: Y value  |  col[2]: bubble radius (optional)",
  },
  packed_bubble: {
    label: "Packed Bubble Chart",
    code: distribution.packed_bubble,
    dataHint: "col[0]: label  |  col[1]: size value",
  },
  circle_view: {
    label: "Circle View",
    code: distribution.circle_view,
    dataHint: "col[0]: label  |  col[1]: value (controls circle size)",
  },
  side_by_side_circle: {
    label: "Side-by-Side Circle Chart",
    code: distribution.side_by_side_circle,
    dataHint: "col[0]: group  |  col[1]: value",
  },

  // ── composition ────────────────────────────────────────────────────────────
  stacked_column: {
    label: "Stacked Column Chart",
    code: composition.stacked_column,
    dataHint: "col[0]: category  |  col[1..5]: stacked series values",
  },
  stacked_bar_100: {
    label: "100% Stacked Bar",
    code: composition.stacked_bar_100,
    dataHint: "col[0]: category  |  col[1..4]: series (auto-normalized to 100%)",
  },
  stacked_column_100: {
    label: "100% Stacked Column",
    code: composition.stacked_column_100,
    dataHint: "col[0]: category  |  col[1..4]: series (auto-normalized to 100%)",
  },
  area: {
    label: "Stacked Area Chart",
    code: composition.area,
    dataHint: "col[1], col[2], col[3]: numeric series values (one per area layer)",
  },
  treemap: {
    label: "Treemap",
    code: composition.treemap,
    dataHint: "col[0]: category label  |  col[1]: size value",
  },
  pie: {
    label: "Donut Chart",
    code: composition.pie,
    dataHint: "col[0]: segment label  |  col[1]: numeric value",
  },
  ribbon: {
    label: "Ribbon / Chord Chart",
    code: composition.ribbon,
    dataHint: "col[0]: group name (uses random flow matrix on demo data)",
  },
  funnel: {
    label: "Funnel Chart",
    code: composition.funnel,
    dataHint: "col[0]: stage label  |  col[1]: stage count (sorted descending)",
  },
  waterfall: {
    label: "Waterfall Chart",
    code: composition.waterfall,
    dataHint: "col[0]: label  |  col[1]: delta (positive = increase, negative = decrease)",
  },

  // ── relationship ───────────────────────────────────────────────────────────
  heatmap: {
    label: "Heat Map",
    code: relationship.heatmap,
    dataHint: "col[0]: row label  |  col[1]: col label  |  col[2]: cell value",
  },
  gantt: {
    label: "Gantt Chart",
    code: relationship.gantt,
    dataHint: "col[0]: task name  |  col[1]: start  |  col[2]: end",
  },
  decomposition_tree: {
    label: "Decomposition Tree",
    code: relationship.decomposition_tree,
    dataHint: "col[0]: category  |  col[1]: value (builds two-level hierarchy)",
  },

  // ── geographic ─────────────────────────────────────────────────────────────
  symbol_map: {
    label: "Symbol Map",
    code: geographic.symbol_map,
    dataHint: "col[0]: name  |  col[1]: latitude  |  col[2]: longitude  |  col[3]: value",
  },
  choropleth: {
    label: "Choropleth Map (US)",
    code: geographic.choropleth,
    dataHint: "col[0]: state name  |  col[1]: value",
  },
  density_map: {
    label: "Density Map",
    code: geographic.density_map,
    dataHint: "col[0]: longitude  |  col[1]: latitude  |  col[2]: weight",
  },
  polygon_map: {
    label: "Polygon Map",
    code: geographic.polygon_map,
    dataHint: "Loads from GEOJSON_URL, replace with your own endpoint.",
  },

  // ── KPI ────────────────────────────────────────────────────────────────────
  card: {
    label: "Card",
    code: kpi.card,
    dataHint: "col[1]: numeric value (summed for display)",
  },
  multi_row_card: {
    label: "Multi-row Card",
    code: kpi.multi_row_card,
    dataHint: "col[0]: KPI label  |  col[1]: value  |  col[2]: % change (optional)",
  },
  kpi: {
    label: "KPI",
    code: kpi.kpi,
    dataHint: "col[0]: label  |  col[1]: actual  |  col[2]: target",
  },
  gauge: {
    label: "Gauge",
    code: kpi.gauge,
    dataHint: "col[0]: gauge label  |  col[1]: value 0-100",
  },

  // ── tabular ────────────────────────────────────────────────────────────────
  table: {
    label: "Table",
    code: tabular.table,
    dataHint: "All columns rendered as-is.",
  },
  matrix: {
    label: "Matrix / Crosstab",
    code: tabular.matrix,
    dataHint: "col[0]: row key  |  col[1]: col key  |  col[2]: cell value",
  },
  highlight_table: {
    label: "Highlight Table",
    code: tabular.highlight_table,
    dataHint: "col[0]: row key  |  col[1..N]: numeric values (color-coded)",
  },
};

// ── Grouped for the template picker UI ──────────────────────────────────────
export const TEMPLATE_GROUPS: { label: string; keys: string[] }[] = [
  {
    label: "Start",
    keys: ["blank"],
  },
  {
    label: "Comparison",
    keys: ["bar", "bar_horizontal", "line", "dual_line", "combo", "clustered_column", "clustered_bar", "bullet"],
  },
  {
    label: "Distribution",
    keys: ["histogram", "boxplot", "scatter", "packed_bubble", "circle_view", "side_by_side_circle"],
  },
  {
    label: "Composition",
    keys: ["pie", "treemap", "stacked_column", "area", "stacked_bar_100", "stacked_column_100", "ribbon", "funnel", "waterfall"],
  },
  {
    label: "Relationship",
    keys: ["heatmap", "gantt", "decomposition_tree"],
  },
  {
    label: "Geographic",
    keys: ["symbol_map", "choropleth", "density_map", "polygon_map"],
  },
  {
    label: "KPI",
    keys: ["card", "multi_row_card", "kpi", "gauge"],
  },
  {
    label: "Tabular",
    keys: ["table", "matrix", "highlight_table"],
  },
];