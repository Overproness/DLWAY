// dashboard/chartGenerators/types.ts
// Shared types for all D3 chart generators in visual mode.

export interface VisualChartConfig {
  measureKeys: string[];       // selected measure field names
  groupByKey: string | null;   // primary dimension (x-axis / category)
  colorKey?: string | null;    // optional secondary dimension for color
  sizeKey?: string | null;     // optional measure for bubble size
  labelKey?: string | null;    // optional label dimension
  barSize?: number;
  opacity?: number;            // 0–100
  showLabels?: boolean;
  showTooltip?: boolean;
  isDark?: boolean;
  palette?: string[]; 
}

export interface ChartDataRow {
  name: string;
  [key: string]: string | number;
}

export type ChartGenerator = (
  data: ChartDataRow[],
  rawRecords: Record<string, unknown>[],
  config: VisualChartConfig
) => string;

export type ChartType = string;