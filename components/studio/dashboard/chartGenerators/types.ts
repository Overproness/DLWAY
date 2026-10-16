// dashboard/chartGenerators/types.ts
// Shared types for all D3 chart generators in visual mode.
import type { ReferenceLineSpec } from "./shared/referenceLines";
import type { AnnotationSpec } from "./shared/annotations";
import type { TrendLineModel, ForecastModel } from "./shared/trend";
import type { GeoScope } from "./shared/geo";
import type { DisplayUnit, NumberFormatKind } from "./shared/format";
import type { ConditionalFormatConfig } from "./shared/conditionalFormat";

export interface VisualChartConfig {
  scientific?: import('../types').MarksConfig['scientific'];
  measureKeys: string[];       // selected measure field names
  groupByKey: string | null;   // primary dimension (x-axis / category)
  colorKey?: string | null;    // optional secondary dimension (or measure, for diverging) for color
  sizeKey?: string | null;     // optional measure for bubble size
  shapeKey?: string | null;    // optional dimension for marker shape (scatter)
  detailKey?: string | null;   // optional dimension for real point names/granularity without encoding
  playAxisKey?: string | null; // scatter: animate over this dimension's distinct sorted values
  tooltipKeys?: string[];      // optional extra fields appended to the tooltip only
  labelKey?: string | null;    // optional label dimension
  barSize?: number;
  opacity?: number;            // 0–100
  showLabels?: boolean;
  /** bar/column only: append the 2nd measure key's formatted value to the label. */
  showSecondaryLabel?: boolean;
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
  /** Colours the person chose for particular categories (the bars of a column chart, the slices of a donut), by category name. A category without one takes the palette's. */
  categoryColors?: Record<string, string>;
  /** Column, bar and funnel: a different palette colour for each bar instead of one for all of them. */
  varyColors?: boolean;
  /** Matrix: add a Total row and column (default true). */
  showTotals?: boolean;
  /** Matrix: the Total row as worked out over every row of each column (null: nothing sensible to show), and whether the values can also be added across a row (a
   *  sum or a count can; an average or a median cannot). Without it the totals are sums of what is shown. */
  totals?: { values: Record<string, number | null>; additive: boolean };
  /** What each measure is called, by the key it has in the data, for captions. */
  measureLabels?: Record<string, string>;
  /** The data is a correlation matrix (r between each pair of fields), not a value per category. */
  correlationMatrix?: boolean;
  /** Constant/average/min/max reference lines + shaded bands. */
  referenceMarks?: ReferenceLineSpec[];
  /** Point annotations — a marker + callout label pinned to one category's value. */
  annotations?: AnnotationSpec[];
  /** Adds a bottom-pinned zoom/scroll slider once the chart is wider than its tile. */
  zoomEnabled?: boolean;
  /** Trend line overlay for the first measure (line chart). */
  trendLine?: boolean;
  trendLineModel?: TrendLineModel;
  /** Rolling-window mean overlay for the first measure; 0/undefined = off. */
  movingAverageWindow?: number;
  /** Forecast projection past the last point, ± confidence band; 0/undefined = off. */
  forecastPeriods?: number;
  forecastModel?: ForecastModel;
  forecastConfidence?: number;
  /** Cell background rule for table/matrix/highlight-table. */
  conditionalFormat?: ConditionalFormatConfig;
  /** Templated URL opened on mark click instead of cross-filtering, e.g. "https://example.com/{field}". */
  urlAction?: string;
  /** Scatter: color points by k-means cluster (over x/y) instead of a Color field; 0/undefined = off. */
  clusterK?: number;
  /** Scatter: when clusterK is active, also mark each cluster's centroid with a distinct symbol. */
  showClusterCentroids?: boolean;
  /** Scatter: auto-label + ring points where the Y (or X, if no Y) value falls
   *  outside mean ± N·stdev. 0/undefined = off. */
  outlierStdev?: number;
  /** Histogram: overlay a fitted Gaussian (normal) PDF curve, scaled so its area matches the
   *  histogram's total count — the standard "does this look normally distributed" EDA check. */
  showGaussianOverlay?: boolean;
  /** Histogram: draw a kernel density estimate (KDE) curve over the bars. */
  showKde?: boolean;
  /** Histogram: multiplier on the KDE's automatic bandwidth (1 = Silverman's rule). */
  kdeBandwidth?: number;
  /** Choropleth/symbol-map basemap — which bundled topology to render regions/outlines from. */
  geoScope?: GeoScope;
  /** Azure Map: "bubble" (sized/colored markers) or "heatmap" (weighted density) layer. */
  azureMapLayer?: "bubble" | "heatmap";
  /** Treemap/matrix: Columns holds 2+ dimension fields (a hierarchy) and there's a level below
   *  the one currently shown — a click should drill down (emit "drilldown") instead of
   *  cross-filtering. Computed in CanvasWidget.tsx, which has the widget's shelves + drillPath. */
  drillDownEnabled?: boolean;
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
