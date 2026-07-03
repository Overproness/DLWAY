// dashboard/types.ts
import type { ChartTypeMeta } from "@/components/studio/chart-registry"; // adjust path

export type ChartType = ChartTypeMeta["key"]; // union of all registry keys

export interface Field {
  name: string;
  type: "dimension" | "measure";
  id: string;
}

export interface ShelfState {
  columns: Field[];
  rows: Field[];
}

export interface MarksConfig {
  barSize: number;
  opacity: number;
  showLabels: boolean;
  showTooltip: boolean;
}

export interface DashboardWidget {
  id: string;
  datasetId: string | null;
  chartType: ChartType;
  shelves: ShelfState;
  marks: MarksConfig;
  customPalette?: string[];   // user-defined colors
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DashboardFilters {
  segments: Record<string, boolean>;
  regions: Record<string, boolean>;
  dateRange: [number, number];
}