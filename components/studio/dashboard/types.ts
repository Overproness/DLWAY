export type FieldType = "dimension" | "measure";

export interface Field {
  name: string;
  type: FieldType;
  id: string;
}

export type ChartType =
  // Tabular
  | "table"
  | "matrix"
  | "highlight-table"
  // Comparison
  | "column"
  | "bar"
  | "clustered-bar"
  | "clustered-column"
  | "dual-line"
  | "bullet"
  | "combo"
  | "line"
  // Distribution
  | "histogram"
  | "boxplot"
  | "scatter"
  | "packed-bubble"
  | "circle-view"
  | "side-by-side-circle"
  // Composition
  | "stacked-column"
  | "stacked-bar-100"
  | "stacked-column-100"
  | "stacked-area"
  | "treemap"
  | "donut"
  | "ribbon"
  | "funnel"
  | "waterfall"
  // Relationship
  | "heatmap"
  | "gantt"
  | "decomposition-tree"
  | "scatter-plot"
  // Geographic
  | "symbol-map"
  | "choropleth"
  | "density-map"
  | "polygon-map"
  // KPI
  | "card"
  | "multi-row-card"
  | "kpi"
  | "gauge";

export interface ShelfState {
  columns: Field[];
  rows: Field[];
}

export interface DashboardFilters {
  segments: Record<string, boolean>;
  regions: Record<string, boolean>;
  dateRange: [number, number];
}

export interface MarksConfig {
  chartType: ChartType;
  barSize: number;
  opacity: number;
  showLabels: boolean;
  showTooltip: boolean;
}

export interface DataRow {
  orderDate: string;
  region: string;
  category: string;
  subCategory: string;
  shipMode: string;
  segment: string;
  state: string;
  city: string;
  sales: number;
  profit: number;
  discount: number;
  quantity: number;
  shippingCost: number;
}
