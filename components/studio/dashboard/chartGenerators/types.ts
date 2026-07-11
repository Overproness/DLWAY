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
  /** Raw column name backing the Columns-shelf dimension (aggregated to `name` in `data`). Lets
   *  generators that need per-row detail (boxplot, gantt, packed-bubble) filter `rawRecords`
   *  by category without knowing the dataset's schema ahead of time. */
  rawGroupByField?: string | null;

  /** Chart title, rendered inside the chart itself (in addition to the tile's header bar). */
  title?: string;
  /** Base font size (px) for labels/ticks/title. */
  fontSize?: number;
  xAxisTitle?: string;
  yAxisTitle?: string;
  /** Whether to render the series legend (default true when there are multiple series). */
  showLegend?: boolean;
  sortOrder?: "none" | "asc" | "desc";
  /** Line / dual-line / combo / stacked-area: curve smoothing (0-1). */
  smoothing?: number;
  /** Histogram: number of bins. */
  bins?: number;
  /** Donut: show the center total + caption. */
  showCenterTotal?: boolean;
  /** This widget's id — lets click handlers post cross-filter/drill-through
   *  messages up to Dashboard.tsx without knowing anything about page state. */
  widgetId?: string;
  /** Overrides the default bright title color when set. */
  titleColor?: string;
  /** Overrides the default dim axis tick/title color when set. */
  axisLabelColor?: string;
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