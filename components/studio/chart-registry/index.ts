// chart-registry/index.ts
// Central registry for all supported chart types.
// Each entry maps a stable key → display label, category, D3 template key, and icon name.

export type ChartCategory =
  | "comparison"
  | "distribution"
  | "composition"
  | "relationship"
  | "geographic"
  | "flow"
  | "kpi"
  | "tabular";

export interface ChartTypeMeta {
  key: string;           // stable id used in state / URL
  label: string;         // human-readable name
  category: ChartCategory;
  templateKey: string;   // key into D3_TEMPLATES
  iconName: string;      // lucide icon name (used in ChartTypePicker)
  description: string;   // tooltip / helper text
}

export const CHART_REGISTRY: ChartTypeMeta[] = [
  // ── Tabular ────────────────────────────────────────────────────────────────
  {
    key: "table",
    label: "Table",
    category: "tabular",
    templateKey: "table",
    iconName: "Table",
    description: "Raw data in rows and columns.",
  },
  {
    key: "matrix",
    label: "Matrix / Crosstab",
    category: "tabular",
    templateKey: "matrix",
    iconName: "LayoutGrid",
    description: "Cross-tabulation of two dimensions.",
  },
  {
    key: "highlight-table",
    label: "Highlight Table",
    category: "tabular",
    templateKey: "highlight_table",
    iconName: "PaintBucket",
    description: "Table with color-encoded cell values.",
  },

  // ── Comparison ─────────────────────────────────────────────────────────────
  {
    key: "column",
    label: "Column Chart",
    category: "comparison",
    templateKey: "bar",
    iconName: "BarChart2",
    description: "Vertical bars for comparing categories.",
  },
  {
    key: "bar",
    label: "Side-by-Side Bar Chart",
    category: "comparison",
    templateKey: "bar_horizontal",
    iconName: "AlignLeft",
    description: "Horizontal bars; good for long category labels.",
  },
  {
    key: "clustered-bar",
    label: "Clustered Bar Chart",
    category: "comparison",
    templateKey: "clustered_bar",
    iconName: "BarChart",
    description: "Grouped horizontal bars for multi-series comparison.",
  },
  {
    key: "clustered-column",
    label: "Clustered Column Chart",
    category: "comparison",
    templateKey: "clustered_column",
    iconName: "BarChart2",
    description: "Grouped vertical bars for multi-series comparison.",
  },
  {
    key: "dual-line",
    label: "Dual Line Chart",
    category: "comparison",
    templateKey: "dual_line",
    iconName: "TrendingUp",
    description: "Two line series on independent Y-axes.",
  },
  {
    key: "bullet",
    label: "Bullet Graph",
    category: "comparison",
    templateKey: "bullet",
    iconName: "Minus",
    description: "Compact bar vs target vs qualitative range.",
  },
  {
    key: "combo",
    label: "Combo Chart (Line + Column)",
    category: "comparison",
    templateKey: "combo",
    iconName: "Activity",
    description: "Overlays a line series on bar columns.",
  },

  // ── Distribution ───────────────────────────────────────────────────────────
  {
    key: "histogram",
    label: "Histogram",
    category: "distribution",
    templateKey: "histogram",
    iconName: "BarChartHorizontal",
    description: "Frequency distribution of a numeric variable.",
  },
  {
    key: "boxplot",
    label: "Box-and-Whisker Plot",
    category: "distribution",
    templateKey: "boxplot",
    iconName: "BoxSelect",
    description: "Five-number summary of distributions.",
  },
  {
    key: "scatter",
    label: "Bubble Chart",
    category: "distribution",
    templateKey: "scatter",
    iconName: "Circle",
    description: "X/Y scatter with optional bubble size encoding.",
  },
  {
    key: "packed-bubble",
    label: "Packed Bubble Chart",
    category: "distribution",
    templateKey: "packed_bubble",
    iconName: "CircleDot",
    description: "Circles sized by value, packed together.",
  },
  {
    key: "circle-view",
    label: "Circle View",
    category: "distribution",
    templateKey: "circle_view",
    iconName: "Disc",
    description: "Equal-sized circles arranged by category.",
  },
  {
    key: "side-by-side-circle",
    label: "Side-by-Side Circle Chart",
    category: "distribution",
    templateKey: "side_by_side_circle",
    iconName: "Layers",
    description: "Circle views arranged side by side for comparison.",
  },

  // ── Composition ────────────────────────────────────────────────────────────
  {
    key: "stacked-column",
    label: "Stacked Column Chart",
    category: "composition",
    templateKey: "stacked_column",
    iconName: "LayoutList",
    description: "Stacked vertical bars showing part-to-whole.",
  },
  {
    key: "stacked-bar-100",
    label: "100% Stacked Bar Chart",
    category: "composition",
    templateKey: "stacked_bar_100",
    iconName: "Percent",
    description: "Horizontal bars normalized to 100%.",
  },
  {
    key: "stacked-column-100",
    label: "100% Stacked Column Chart",
    category: "composition",
    templateKey: "stacked_column_100",
    iconName: "Percent",
    description: "Vertical bars normalized to 100%.",
  },
  {
    key: "stacked-area",
    label: "Stacked Area Chart",
    category: "composition",
    templateKey: "area",
    iconName: "AreaChart",
    description: "Stacked layers showing volume over time.",
  },
  {
    key: "treemap",
    label: "Treemap",
    category: "composition",
    templateKey: "treemap",
    iconName: "SquareStack",
    description: "Nested rectangles sized by measure.",
  },
  {
    key: "donut",
    label: "Donut Chart",
    category: "composition",
    templateKey: "pie",
    iconName: "PieChart",
    description: "Part-to-whole proportions in a ring.",
  },
  {
    key: "ribbon",
    label: "Ribbon Chart",
    category: "composition",
    templateKey: "ribbon",
    iconName: "Share2",
    description: "Flow between categories (Chord / Sankey-lite).",
  },
  {
    key: "funnel",
    label: "Funnel Chart",
    category: "composition",
    templateKey: "funnel",
    iconName: "Filter",
    description: "Progressive reduction through stages.",
  },
  {
    key: "waterfall",
    label: "Waterfall Chart",
    category: "composition",
    templateKey: "waterfall",
    iconName: "TrendingDown",
    description: "Running total with positive/negative increments.",
  },

  // ── Relationship ───────────────────────────────────────────────────────────
  {
    key: "heatmap",
    label: "Heat Map",
    category: "relationship",
    templateKey: "heatmap",
    iconName: "Thermometer",
    description: "Color-encoded matrix of two dimensions.",
  },
  {
    key: "gantt",
    label: "Gantt Chart",
    category: "flow",
    templateKey: "gantt",
    iconName: "CalendarRange",
    description: "Task durations on a timeline.",
  },

  // ── Geographic ─────────────────────────────────────────────────────────────
  {
    key: "symbol-map",
    label: "Symbol Map",
    category: "geographic",
    templateKey: "symbol_map",
    iconName: "MapPin",
    description: "Sized / colored symbols at geographic coordinates.",
  },
  {
    key: "choropleth",
    label: "Filled Map (Choropleth)",
    category: "geographic",
    templateKey: "choropleth",
    iconName: "Map",
    description: "Regions filled by measure value.",
  },
  {
    key: "density-map",
    label: "Density Map",
    category: "geographic",
    templateKey: "density_map",
    iconName: "Waves",
    description: "Heatmap overlay on a geographic base.",
  },
  {
    key: "polygon-map",
    label: "Polygon Map",
    category: "geographic",
    templateKey: "polygon_map",
    iconName: "Pentagon",
    description: "Custom polygon regions drawn from GeoJSON.",
  },

  // ── KPI / Cards ────────────────────────────────────────────────────────────
  {
    key: "card",
    label: "Card",
    category: "kpi",
    templateKey: "card",
    iconName: "CreditCard",
    description: "Single large KPI value.",
  },
  {
    key: "multi-row-card",
    label: "Multi-row Card",
    category: "kpi",
    templateKey: "multi_row_card",
    iconName: "Rows",
    description: "Grid of KPI tiles.",
  },
  {
    key: "kpi",
    label: "KPI",
    category: "kpi",
    templateKey: "kpi",
    iconName: "TrendingUp",
    description: "Value with comparison to a target or prior period.",
  },
  {
    key: "gauge",
    label: "Gauge",
    category: "kpi",
    templateKey: "gauge",
    iconName: "Gauge",
    description: "Arc dial showing progress toward a target.",
  },

  // ── Analytical ─────────────────────────────────────────────────────────────
  {
    key: "decomposition-tree",
    label: "Decomposition Tree",
    category: "relationship",
    templateKey: "decomposition_tree",
    iconName: "GitBranch",
    description: "Drill-down tree for root-cause analysis.",
  },
  {
    key: "line",
    label: "Line Chart",
    category: "comparison",
    templateKey: "line",
    iconName: "TrendingUp",
    description: "Trend over continuous axis.",
  },
  {
    key: "scatter-plot",
    label: "Scatter Plot",
    category: "relationship",
    templateKey: "scatter",
    iconName: "ScatterChart",
    description: "Correlations between two numeric variables.",
  },
];

// Lookup helpers
export const CHART_BY_KEY = Object.fromEntries(
  CHART_REGISTRY.map((c) => [c.key, c])
) as Record<string, ChartTypeMeta>;

export const CHART_BY_TEMPLATE = Object.fromEntries(
  CHART_REGISTRY.map((c) => [c.templateKey, c])
) as Record<string, ChartTypeMeta>;

export const CHART_CATEGORIES = [
  "comparison",
  "distribution",
  "composition",
  "relationship",
  "geographic",
  "flow",
  "kpi",
  "tabular",
] as const;

export function chartsByCategory(cat: ChartCategory): ChartTypeMeta[] {
  return CHART_REGISTRY.filter((c) => c.category === cat);
}

export function getAllChartTypes(): ChartTypeMeta[] {
  return CHART_REGISTRY;
}