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
  key: string;
  label: string;
  category: ChartCategory;
  templateKey: string;
  iconName: string;
  description: string;
  comingSoon?: boolean;
}

export const CHART_REGISTRY: ChartTypeMeta[] = [
  // ── Tabular ────────────────────────────────────────────────────────────────
  {
    key: "table",
    label: "Table",
    category: "tabular",
    templateKey: "table",
    iconName: "table",
    description: "Raw data in rows and columns.",
    comingSoon: true,
  },
  {
    key: "matrix",
    label: "Matrix",
    category: "tabular",
    templateKey: "matrix",
    iconName: "matrix",
    description: "Cross-tabulation of two dimensions.",
    comingSoon: true,
  },
  {
    key: "highlight-table",
    label: "Highlight Table",
    category: "tabular",
    templateKey: "highlight_table",
    iconName: "highlight-table",
    description: "Table with color-encoded cell values.",
    comingSoon: true,
  },

  // ── Comparison ─────────────────────────────────────────────────────────────
  {
    key: "column",
    label: "Column",
    category: "comparison",
    templateKey: "bar",
    iconName: "column",
    description: "Vertical bars for comparing categories.",
    comingSoon: true,
  },
  {
    key: "bar",
    label: "Bar",
    category: "comparison",
    templateKey: "bar_horizontal",
    iconName: "bar",
    description: "Horizontal bars; good for long category labels.",
    comingSoon: true,
  },
  {
    key: "line",
    label: "Line",
    category: "comparison",
    templateKey: "line",
    iconName: "line",
    description: "Trend over continuous axis.",
  },
  {
    key: "clustered-column",
    label: "Clustered Column",
    category: "comparison",
    templateKey: "clustered_column",
    iconName: "clustered-column",
    description: "Grouped vertical bars for multi-series comparison.",
    comingSoon: true,
  },
  {
    key: "clustered-bar",
    label: "Clustered Bar",
    category: "comparison",
    templateKey: "clustered_bar",
    iconName: "clustered-bar",
    description: "Grouped horizontal bars for multi-series comparison.",
    comingSoon: true,
  },
  {
    key: "dual-line",
    label: "Dual Line",
    category: "comparison",
    templateKey: "dual_line",
    iconName: "dual-line",
    description: "Two line series on independent Y-axes.",
    comingSoon: true,
  },
  {
    key: "combo",
    label: "Combo",
    category: "comparison",
    templateKey: "combo",
    iconName: "combo",
    description: "Overlays a line series on bar columns.",
    comingSoon: true,
  },
  {
    key: "bullet",
    label: "Bullet",
    category: "comparison",
    templateKey: "bullet",
    iconName: "bullet",
    description: "Compact bar vs target vs qualitative range.",
    comingSoon: true,
  },

  // ── Distribution ───────────────────────────────────────────────────────────
  {
    key: "scatter",
    label: "Scatter",
    category: "distribution",
    templateKey: "scatter",
    iconName: "scatter",
    description: "X/Y scatter with optional bubble size encoding.",
    comingSoon: true,
  },
  {
    key: "histogram",
    label: "Histogram",
    category: "distribution",
    templateKey: "histogram",
    iconName: "histogram",
    description: "Frequency distribution of a numeric variable.",
    comingSoon: true,
  },
  {
    key: "boxplot",
    label: "Box Plot",
    category: "distribution",
    templateKey: "boxplot",
    iconName: "boxplot",
    description: "Five-number summary of distributions.",
    comingSoon: true,
  },
  {
    key: "packed-bubble",
    label: "Packed Bubble",
    category: "distribution",
    templateKey: "packed_bubble",
    iconName: "packed-bubble",
    description: "Circles sized by value, packed together.",
    comingSoon: true,
  },

  // ── Composition ────────────────────────────────────────────────────────────
  {
    key: "donut",
    label: "Donut",
    category: "composition",
    templateKey: "pie",
    iconName: "donut",
    description: "Part-to-whole proportions in a ring.",
    comingSoon: true,
  },
  {
    key: "stacked-column",
    label: "Stacked Column",
    category: "composition",
    templateKey: "stacked_column",
    iconName: "stacked-column",
    description: "Stacked vertical bars showing part-to-whole.",
    comingSoon: true,
  },
  {
    key: "stacked-bar-100",
    label: "100% Stacked Bar",
    category: "composition",
    templateKey: "stacked_bar_100",
    iconName: "stacked-bar-100",
    description: "Horizontal bars normalized to 100%.",
    comingSoon: true,
  },
  {
    key: "stacked-column-100",
    label: "100% Stacked Col",
    category: "composition",
    templateKey: "stacked_column_100",
    iconName: "stacked-column-100",
    description: "Vertical bars normalized to 100%.",
    comingSoon: true,
  },
  {
    key: "stacked-area",
    label: "Area",
    category: "composition",
    templateKey: "area",
    iconName: "stacked-area",
    description: "Stacked layers showing volume over time.",
    comingSoon: true,
  },
  {
    key: "treemap",
    label: "Treemap",
    category: "composition",
    templateKey: "treemap",
    iconName: "treemap",
    description: "Nested rectangles sized by measure.",
    comingSoon: true,
  },
  {
    key: "funnel",
    label: "Funnel",
    category: "composition",
    templateKey: "funnel",
    iconName: "funnel",
    description: "Progressive reduction through stages.",
    comingSoon: true,
  },
  {
    key: "waterfall",
    label: "Waterfall",
    category: "composition",
    templateKey: "waterfall",
    iconName: "waterfall",
    description: "Running total with positive/negative increments.",
    comingSoon: true,
  },

  // ── Relationship ───────────────────────────────────────────────────────────
  {
    key: "scatter-plot",
    label: "Scatter Plot",
    category: "relationship",
    templateKey: "scatter",
    iconName: "scatter",
    description: "Correlations between two numeric variables.",
    comingSoon: true,
  },
  {
    key: "heatmap",
    label: "Heatmap",
    category: "relationship",
    templateKey: "heatmap",
    iconName: "heatmap",
    description: "Color-encoded matrix of two dimensions.",
    comingSoon: true,
  },
  {
    key: "decomposition-tree",
    label: "Decomp. Tree",
    category: "relationship",
    templateKey: "decomposition_tree",
    iconName: "decomposition-tree",
    description: "Drill-down tree for root-cause analysis.",
    comingSoon: true,
  },

  // ── Flow ───────────────────────────────────────────────────────────────────
  {
    key: "gantt",
    label: "Gantt",
    category: "flow",
    templateKey: "gantt",
    iconName: "gantt",
    description: "Task durations on a timeline.",
    comingSoon: true,
  },
  {
    key: "ribbon",
    label: "Ribbon",
    category: "flow",
    templateKey: "ribbon",
    iconName: "ribbon",
    description: "Flow between categories.",
    comingSoon: true,
  },

  // ── Geographic ─────────────────────────────────────────────────────────────
  {
    key: "symbol-map",
    label: "Symbol Map",
    category: "geographic",
    templateKey: "symbol_map",
    iconName: "symbol-map",
    description: "Sized / colored symbols at geographic coordinates.",
    comingSoon: true,
  },
  {
    key: "choropleth",
    label: "Choropleth",
    category: "geographic",
    templateKey: "choropleth",
    iconName: "choropleth",
    description: "Regions filled by measure value.",
    comingSoon: true,
  },
  {
    key: "density-map",
    label: "Density Map",
    category: "geographic",
    templateKey: "density_map",
    iconName: "density-map",
    description: "Heatmap overlay on a geographic base.",
    comingSoon: true,
  },

  // ── KPI ────────────────────────────────────────────────────────────────────
  {
    key: "card",
    label: "Card",
    category: "kpi",
    templateKey: "card",
    iconName: "card",
    description: "Single large KPI value.",
    comingSoon: true,
  },
  {
    key: "kpi",
    label: "KPI",
    category: "kpi",
    templateKey: "kpi",
    iconName: "kpi",
    description: "Value with comparison to a target or prior period.",
    comingSoon: true,
  },
  {
    key: "gauge",
    label: "Gauge",
    category: "kpi",
    templateKey: "gauge",
    iconName: "gauge",
    description: "Arc dial showing progress toward a target.",
    comingSoon: true,
  },
  {
    key: "multi-row-card",
    label: "Multi-row Card",
    category: "kpi",
    templateKey: "multi_row_card",
    iconName: "multi-row-card",
    description: "Grid of KPI tiles.",
    comingSoon: true,
  },
];

export const CHART_BY_KEY = Object.fromEntries(
  CHART_REGISTRY.map((c) => [c.key, c])
) as Record<string, ChartTypeMeta>;

export const CHART_CATEGORIES = [
  "comparison",
  "distribution",
  "composition",
  "relationship",
  "flow",
  "geographic",
  "kpi",
  "tabular",
] as const;

export function chartsByCategory(cat: ChartCategory): ChartTypeMeta[] {
  return CHART_REGISTRY.filter((c) => c.category === cat);
}

export function getAllChartTypes(): ChartTypeMeta[] {
  return CHART_REGISTRY;
}