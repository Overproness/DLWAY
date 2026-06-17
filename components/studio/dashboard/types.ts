export type FieldType = "dimension" | "measure";

export interface Field {
  name: string;
  type: FieldType;
  id: string;
}

export type ChartType =
  | "bar"
  | "stacked-bar"
  | "line"
  | "area"
  | "scatter"
  | "pie"
  | "radar"
  | "composed";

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
