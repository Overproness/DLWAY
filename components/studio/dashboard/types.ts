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
  /** Legend/Color shelf — a single dimension field that breaks each category
   *  into its own series (a true second-dimension legend, à la Tableau's
   *  Color shelf), instead of the implicit "one series per measure" legend. */
  color: Field[];
}

export type SortOrder = "none" | "asc" | "desc";

export interface MarksConfig {
  barSize: number;
  opacity: number;
  showLabels: boolean;
  showTooltip: boolean;
  /** Chart title rendered on the tile itself (header bar + inside the chart). */
  title?: string;
  /** Base font size (px) for labels/ticks/title; chart-type specific scaling is
   *  applied on top of this. */
  fontSize?: number;
  xAxisTitle?: string;
  yAxisTitle?: string;
  showLegend?: boolean;
  /** Comparison/composition families: order categories by value. */
  sortOrder?: SortOrder;
  /** Line / dual-line / combo / stacked-area: curve smoothing (0-1). */
  smoothing?: number;
  /** Histogram: number of bins. */
  bins?: number;
  /** Donut: show the center total + caption. */
  showCenterTotal?: boolean;
  /** Named palette preset id (see chartGenerators/shared/palettes.ts), or "custom" to use customPalette. */
  paletteId?: string;
  titleColor?: string;
  /** Applies to axis tick labels + axis titles. */
  axisLabelColor?: string;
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
  /** Only used when chartType === "slicer" — the field's currently selected values. */
  sliceSelection?: (string | number)[];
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
  /** If set, this page is a drill-through target for the given field — other
   *  pages' marks offer "Drill through to <page.name>" when that field is available. */
  drillthroughField?: string | null;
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
    drillthroughField: null,
  };
}

export function createFilterId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `filter-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}