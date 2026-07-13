// dashboard/chartGenerators/types.ts
// Shared types for all D3 chart generators in visual mode.
import type { ReferenceLineSpec } from "./shared/referenceLines";
import type { DisplayUnit, NumberFormatKind } from "./shared/format";
import type { ConditionalFormatConfig } from "./shared/conditionalFormat";

export interface VisualChartConfig {
  measureKeys: string[];       // selected measure field names
  groupByKey: string | null;   // primary dimension (x-axis / category)
  colorKey?: string | null;    // optional secondary dimension (or measure, for diverging) for color
  sizeKey?: string | null;     // optional measure for bubble size
  shapeKey?: string | null;    // optional dimension for marker shape (scatter)
  detailKey?: string | null;   // optional dimension for real point names/granularity without encoding
  tooltipKeys?: string[];      // optional extra fields appended to the tooltip only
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
  sortOrder?: "none" | "asc" | "desc" | "axis-asc" | "axis-desc" | "custom";
  /** Explicit category order, used when sortOrder === "custom". */
  customSortValues?: string[];
  /** matrix/highlight-table/heatmap only: orders the COLUMN axis (the
   *  Color-shelf pivot), independent of sortOrder's row ordering. */
  columnSortOrder?: "none" | "asc" | "desc" | "axis-asc" | "axis-desc" | "custom";
  /** Explicit column order, used when columnSortOrder === "custom". */
  customColumnSortValues?: string[];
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
  /** Overrides the auto-computed value-axis domain. */
  yAxisMin?: number;
  yAxisMax?: number;
  /** Overrides the default K/M/B compact formatter. */
  displayUnit?: DisplayUnit;
  numberFormat?: NumberFormatKind;
  /** Constant/average/min/max reference lines + shaded bands. */
  referenceMarks?: ReferenceLineSpec[];
  /** Linear-regression trend line overlay for the first measure (line chart). */
  trendLine?: boolean;
  /** Rolling-window mean overlay for the first measure; 0/undefined = off. */
  movingAverageWindow?: number;
  /** Naive linear extrapolation past the last point, ± 1 stdev band; 0/undefined = off. */
  forecastPeriods?: number;
  /** Cell background rule for table/matrix/highlight-table. */
  conditionalFormat?: ConditionalFormatConfig;
  /** Templated URL opened on mark click instead of cross-filtering, e.g. "https://example.com/{field}". */
  urlAction?: string;
  /** Scatter: color points by k-means cluster (over x/y) instead of a Color field; 0/undefined = off. */
  clusterK?: number;
  /** Scatter: auto-label + ring points where the Y (or X, if no Y) value falls
   *  outside mean ± N·stdev. 0/undefined = off. */
  outlierStdev?: number;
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