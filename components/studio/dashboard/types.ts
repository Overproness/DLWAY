// dashboard/types.ts
import type { ChartTypeMeta } from "@/components/studio/chart-registry"; // adjust path
import type { ReferenceLineSpec } from "./chartGenerators/shared/referenceLines";
import type { AnnotationSpec } from "./chartGenerators/shared/annotations";
import type { TrendLineModel, ForecastModel } from "./chartGenerators/shared/trend";
import type { GeoScope } from "./chartGenerators/shared/geo";
import type { DisplayUnit, NumberFormatKind } from "./chartGenerators/shared/format";
import type { ColumnFormatSpec } from "@/lib/ml/preprocessing/columnFormat";
import type { ConditionalFormatConfig } from "./chartGenerators/shared/conditionalFormat";
import { DEFAULT_CANVAS } from "./canvasView";

export type ChartType = ChartTypeMeta["key"]; // union of all registry keys

/** "none" is Power BI's "Don't summarize": the field's own values are drawn, one per row of the data, instead of one number per bar. */
export type AggFn = "sum" | "avg" | "count" | "distinct" | "min" | "max" | "median" | "countYes" | "percentYes" | "countNo" | "none";

export interface Field {
  name: string;
  type: "dimension" | "measure";
  id: string;
  /** True when this field is backed by a CalculatedField rather than a raw dataset column. */
  calc?: boolean;
  /** A formula measure (a formula over whole columns, such as a rate): worked out on the rows of each bar, slice or card, so it is never
   *  aggregated again and has no Sum / Average to pick. */
  formulaMeasure?: boolean;
  /** Aggregation function for measures (default "sum" when unset — preserves prior behavior). */
  agg?: AggFn;
  /** Set on the second and later copies of a column on one value well (an average and a median of the same field), to tell the copies apart on the
   *  shelf. The first copy has none and keeps the column's own id. Nothing but the shelf reads it: the data reads `id`. */
  uid?: string;
  /** Set on a true/false field: the words the data uses for true and false (Yes, No), for "Count of Yes" and the order No, Yes on an axis or legend. */
  booleanWords?: [string, string];
  /** How this field's numbers are written (a percentage, a currency). The first value field of a chart decides the chart's number format, after a format
   *  set on the chart itself and before the measure's own or the column's (lib/formula/datasetMeasures.ts `defaultFormatFor`). */
  format?: ColumnFormatSpec;
  /** When set, this field's actual column (id/name) is resolved at data-read time from a
   *  list-kind DashboardParameter's current value instead of being fixed — e.g. a "Measure"
   *  parameter listing Sales/Profit/Quantity lets the user swap which one drives this shelf
   *  slot without re-dragging fields. See resolveWidgetShelvesForParams in Dashboard.tsx. */
  paramId?: string;
}

// ── Calculated fields (Tableau-style formula fields) ──────────────────────────
export interface CalculatedField {
  id: string;
  name: string;
  expression: string;
  /** User-facing/-overridable result type; auto-inferred by calculatedFields.ts on save. */
  resultType: "measure" | "dimension";
  /** Calculated fields are scoped to the dataset they were authored against. */
  datasetId: string;
}

export function createCalculatedFieldId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `calc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ── Parameters (Tableau/Power BI-style user-controlled values) ────────────────
// Minimal version: a named number-range or list value with a live control,
// usable in chart titles/axis titles via a "{paramName}" template token
// (see ChartArea.tsx). Not yet bound to shelf fields, filter values, or bin
// sizes — see DASHBOARD plan Phase 7 for the fuller design.
export interface DashboardParameter {
  id: string;
  name: string;
  kind: "number" | "list";
  numberRange?: { min: number; max: number; step: number };
  listValues?: string[];
  currentValue: number | string;
}

export function createParameterId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `param-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Replaces every "{paramName}" occurrence in a string with that parameter's
 *  current value — used for dynamic chart titles/axis titles. */
export function applyParameterTemplate(text: string | undefined, parameters: DashboardParameter[]): string | undefined {
  if (!text || !text.includes("{")) return text;
  return parameters.reduce((acc, p) => acc.split(`{${p.name}}`).join(String(p.currentValue)), text);
}

export interface ShelfState {
  columns: Field[];
  rows: Field[];
  /** Legend/Color shelf — a single dimension field that breaks each category
   *  into its own series (a true second-dimension legend, à la Tableau's
   *  Color shelf), instead of the implicit "one series per measure" legend. */
  color: Field[];
  /** Size shelf — a single measure driving bubble/point size (scatter, packed-bubble). */
  size: Field[];
  /** Shape shelf — a single dimension driving point marker shape (scatter). */
  shape: Field[];
  /** Detail shelf — dimensions that add row granularity / real point labels
   *  without any visual encoding (Tableau's Detail well). */
  detail: Field[];
  /** Tooltip shelf — extra fields appended to the tooltip only. */
  tooltip: Field[];
  /** Play Axis shelf (scatter only) — a dimension whose distinct sorted values become
   *  animation frames (Gapminder-style "Play" button + scrubber), e.g. Year. Kept separate
   *  from Detail/Color since a proper animated scatter needs point identity (Detail), a color
   *  group (Color), AND a time dimension (this) all at once. */
  playAxis: Field[];
}

export function createShelfState(): ShelfState {
  return { columns: [], rows: [], color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [] };
}

export type ShelfRole = keyof ShelfState;
/** Shelves that hold at most one field — a new drop replaces whatever was there. */
export const SINGLE_FIELD_SHELVES = new Set<ShelfRole>(["color", "size", "shape", "playAxis"]);

// "asc"/"desc" sort by the measure's value (Tableau's "sort by field"); the
// "axis-*" variants sort by the category/dimension itself — numerically when
// every value parses as a number (e.g. a Year column), lexicographically
// otherwise — matching Tableau/PowerBI's separate "sort axis" control.
export type SortOrder = "none" | "asc" | "desc" | "axis-asc" | "axis-desc" | "custom";

export type ColorVisionMode = "normal" | "deuteranomaly" | "protanomaly" | "tritanomaly" | "grayscale";

export interface MarksConfig {
  /** Preserve numeric spacing, gaps and the entire class vocabulary. */
  scientific?: { numericX: boolean; sharedDomain?: [number, number]; normalization?: string; classLabels?: Record<string, string>; xDomain?: [number, number]; step?: 'before'; logX?: boolean; logY?: boolean };
  barSize: number;
  opacity: number;
  showLabels: boolean;
  /** bar/column only: also append the 2nd shelved measure's formatted value to the label
   *  (e.g. "$1.2K (18%)") when 2+ measures are on Rows. */
  showSecondaryLabel?: boolean;
  showTooltip: boolean;
  /** Chart title rendered on the tile itself (header bar + inside the chart). */
  title?: string;
  /** Base font size (px) for labels/ticks/title; chart-type specific scaling is
   *  applied on top of this. */
  fontSize?: number;
  xAxisTitle?: string;
  yAxisTitle?: string;
  showLegend?: boolean;
  /** Comparison/composition families: order categories by value. For
   *  matrix/highlight-table/heatmap this orders the ROW axis (Columns
   *  shelf); the COLUMN axis (Color shelf's pivot) is ordered separately
   *  by columnSortOrder below — the two axes are independent, like
   *  Tableau/PowerBI's separate row/column sort on a crosstab. */
  sortOrder?: SortOrder;
  /** Explicit category order, used when sortOrder === "custom". */
  customSortValues?: string[];
  /** matrix/highlight-table/heatmap only: orders the COLUMN axis (the
   *  Color-shelf pivot), independent of sortOrder's row ordering. */
  columnSortOrder?: SortOrder;
  /** Explicit column order, used when columnSortOrder === "custom". */
  customColumnSortValues?: string[];
  /** Line / dual-line / combo / stacked-area: curve smoothing (0-1). */
  smoothing?: number;
  /** Histogram: number of bins. */
  bins?: number;
  /** Histogram: drive bin count from a number-range parameter's current value instead of the
   *  fixed `bins` field — resolved in ChartArea.tsx before the generator sees it. */
  binsParamId?: string;
  /** Donut: show the center total + caption. */
  showCenterTotal?: boolean;
  /** Matrix: whether to add a Total row and column. On unless set to false; off suits a table of ratios or scores, where a sum means nothing. */
  showTotals?: boolean;
  /** Named palette preset id (see chartGenerators/shared/palettes.ts), or "custom" to use customPalette. */
  paletteId?: string;
  /** Colours the person chose for particular categories (the bars of a column chart, the slices of a donut) or series (the lines of a line chart), by name: the
   *  category's value, or the series' key in the chart's data. A name without one takes the palette's colour. */
  categoryColors?: Record<string, string>;
  /** Column, bar and funnel: a different palette colour for each bar, instead of one colour for all of them. */
  varyColors?: boolean;
  titleColor?: string;
  /** Applies to axis tick labels + axis titles. */
  axisLabelColor?: string;
  /** Accessibility preview: simulates a color-vision deficiency (or grayscale)
   *  by transforming the resolved palette before it's injected into the D3 code. */
  colorVisionMode?: ColorVisionMode;
  /** Choropleth/symbol-map: which bundled basemap topology to render — default "world". */
  geoScope?: GeoScope;
  /** Azure Map: which layer to render on the interactive tile basemap — default "bubble". */
  azureMapLayer?: "bubble" | "heatmap";
  /** Overrides the auto-computed value-axis domain (Power BI's fixed axis min/max). */
  yAxisMin?: number;
  yAxisMax?: number;
  /** Overrides the default K/M/B compact formatter. */
  displayUnit?: DisplayUnit;
  numberFormat?: NumberFormatKind;
  /** How every number in this visual is written: labels, axes, tooltips and totals. The same description the data grids use, so a percentage or
   *  currency set here reads like one set on a column. Supersedes displayUnit and numberFormat, which older visuals still carry. */
  valueFormat?: ColumnFormatSpec;
  /** Constant/average/min/max reference lines + shaded bands. */
  referenceMarks?: ReferenceLineSpec[];
  /** Point annotations — a marker + callout label pinned to one category's value. */
  annotations?: AnnotationSpec[];
  /** Adds a bottom-pinned zoom/scroll slider once the chart is wider than its tile. */
  zoomEnabled?: boolean;
  /** Trend line overlay for the first measure (line chart). */
  trendLine?: boolean;
  /** Trend line regression model — default "linear". */
  trendLineModel?: TrendLineModel;
  /** Rolling-window mean overlay for the first measure; 0/undefined = off. */
  movingAverageWindow?: number;
  /** Forecast projection past the last point, ± confidence band; 0/undefined = off. */
  forecastPeriods?: number;
  /** Forecast model — default "linear". */
  forecastModel?: ForecastModel;
  /** Forecast confidence-band width, as a multiple of the residual stdev (1 = ~68%, ~2 = ~95%). */
  forecastConfidence?: number;
  /** Cell background rule for table/matrix/highlight-table. */
  conditionalFormat?: ConditionalFormatConfig;
  /** Slicer layout — checkbox list (default) or a tile/button grid. */
  slicerStyle?: "list" | "tile";
  /** Slicer: list only the values that remain once every other filter on the page is applied (cascading slicers; Tableau's "only relevant values"), not every value of the table. */
  slicerRelevantOnly?: boolean;
  /** Templated URL opened on mark click, e.g. "https://example.com/{field}". */
  urlAction?: string;
  /** Bookmark id this Button widget applies when clicked. */
  buttonBookmarkId?: string;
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
}

export interface DashboardWidget {
  research?: { sessionId: string; runId: string; figureId: string; specHash: string; figureSpecHash?: string; dataHash: string; generatedAt: number; baseline?: Omit<DashboardWidget, 'research'>; overrides?: string[] };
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
  /** Only used when chartType === "slicer" — the field's currently selected values. */
  sliceSelection?: (string | number)[];
  /** Slicers (by widget id) that do not filter this visual, as Power BI's "Edit interactions" turns one off for a chart: a train against validation chart ignores a slicer that picks one part. */
  slicerExclusions?: string[];
  /** Background image behind the chart (tile chrome, not the chart's own SVG). */
  customBackground?: { url: string; opacity: number };
  /** Drill-down state (treemap/matrix/bar/column): when Columns holds 2+ dimension fields
   *  (outer->inner hierarchy), this is the chain of category values already drilled into —
   *  e.g. ["USA"] while hierarchy is [Country, Age] groups by Age within USA only. Distinct
   *  from drill-through (DrillthroughContext below), which navigates to a whole other page. */
  drillPath?: string[];
}

// ── Filters (Power BI-style Filters well: field + condition + scope) ─────────
export type FilterOp = "in" | "not_in" | "contains" | "gt" | "gte" | "lt" | "lte" | "top_n";
export type FilterScope = "visual" | "page" | "all_pages";

export interface FilterCondition {
  id: string;
  field: string;
  fieldType: "dimension" | "measure";
  op: FilterOp;
  values?: (string | number)[]; // in / not_in / contains
  numValue?: number; // gt / gte / lt / lte
  topN?: number; // top_n
  topNMeasure?: string; // measure to rank by, for top_n
  /** A number parameter that gives N: the viewer changes the parameter and the visual shows that many (top_n only; `topN` is used when the parameter is gone). */
  topNParamId?: string;
  scope: FilterScope;
  /** Set when scope === "visual" — which widget this filter is scoped to. */
  widgetId?: string;
}

/** A single active cross-filter selection on a page, produced by clicking a
 *  mark in one visual — filters every other visual on the page (Power BI's
 *  cross-filtering). Clicking the same mark again clears it. */
export interface CrossFilterState {
  field: string;
  value: string | number;
  sourceWidgetId: string;
}

export interface DashboardFilters {
  segments: Record<string, boolean>;
  regions: Record<string, boolean>;
  dateRange: [number, number];
}

export interface DashboardPage {
  id: string;
  name: string;
  widgets: DashboardWidget[];
  filters: DashboardFilters;
  /** Page + visual scoped filter conditions (all-pages filters live at the DashboardView level). */
  filterConditions: FilterCondition[];
  crossFilter: CrossFilterState | null;
  /** If non-empty, this page is a drill-through target for any of these
   *  fields — other pages' marks offer "Drill through to <page.name>" when
   *  the clicked field matches one of them. */
  drillthroughFields?: string[];
  /** Size of the page in pixels. Pages saved before this existed have none, see canvasSizeFor(). */
  canvas?: { width: number; height: number };
}

export interface DrillthroughContext {
  field: string;
  value: string | number;
  returnPageId: string;
}

export interface DashboardBookmark {
  id: string;
  name: string;
  pageId: string;
  filterConditions: FilterCondition[];
  crossFilter: CrossFilterState | null;
  sliceSelections: Record<string, (string | number)[]>;
  selectedWidgetId: string | null;
  /** Story-point caption — set when this bookmark is used as a step in a DashboardStory.
   *  Optional so a bookmark can keep serving its original standalone purpose either way. */
  caption?: string;
}

// ── Stories (Tableau-style sequential narrative) ──────────────────────────────
// A story is literally "an ordered list of existing bookmarks" rather than a parallel
// snapshot system — each step replays a bookmark (via the existing applyBookmark()) and shows
// its caption, exactly like Tableau's story points are dashboard/sheet snapshots + text.
export interface DashboardStory {
  id: string;
  name: string;
  pointBookmarkIds: string[];
}

export function createStoryId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `story-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export const DEFAULT_MARKS: MarksConfig = {
  barSize: 40,
  opacity: 90,
  showLabels: false,
  showTooltip: true,
  title: "",
  fontSize: 11,
  xAxisTitle: "",
  yAxisTitle: "",
  showLegend: true,
  sortOrder: "none",
  smoothing: 0.5,
  bins: 12,
  showCenterTotal: true,
  paletteId: "default",
  titleColor: "",
  axisLabelColor: "",
};

export const DEFAULT_FILTERS: DashboardFilters = {
  segments: {},
  regions: {},
  dateRange: [0, 100],
};

export function createDashboardPage(name: string): DashboardPage {
  return {
    id:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `page-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name,
    widgets: [],
    filters: { ...DEFAULT_FILTERS },
    filterConditions: [],
    crossFilter: null,
    drillthroughFields: [],
    canvas: { ...DEFAULT_CANVAS },
  };
}

export function createFilterId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `filter-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
