// The DataHub Transform window's transform allowlist — plain wrangling only
// (rename, cast, sort, filter, join, group-by, ...). Everything ML/DL-specific
// (encoders, scalers, imbalance handling, PCA, embeddings, imputation, custom
// code) stays PrepFlow-only. See lib/ml/preprocessing/types.ts's `surfaces`
// field for the per-transform escape hatch; this file is the reviewable,
// single-diff source of truth for what DataHub exposes.
//
// Note on imputation: impute-constant/impute-statistic look like "replace
// values" but are *fitted* transforms with train/inference semantics.
// Excluding them keeps every DataHub transform stateless w.r.t. training
// data, which is also what makes SQL folding (lib/dataHub/transform/compileSql.ts,
// chunk 9) tractable.

import { getAllTransforms } from "./registry";
import type { Transform, TransformSurface } from "./types";

export type DataHubGroup = "column" | "row" | "reduce" | "combine" | "quality";

export interface DataHubSurfaceEntry {
  transformId: string;
  group: DataHubGroup;
  /** Ribbon label — short enough for a ribbon button; falls back to Transform.name when absent. */
  label?: string;
  order: number;
}

export const DATA_HUB_TRANSFORMS: readonly DataHubSurfaceEntry[] = [
  // column
  { transformId: "rename-column", group: "column", label: "Rename", order: 0 },
  { transformId: "cast-type", group: "column", label: "Data type", order: 1 },
  { transformId: "column-select", group: "column", label: "Choose columns", order: 2 },
  { transformId: "reorder-columns", group: "column", label: "Reorder columns", order: 3 },
  { transformId: "split-column", group: "column", label: "Split column", order: 4 },
  { transformId: "merge-columns", group: "column", label: "Merge columns", order: 5 },
  { transformId: "format-column", group: "column", label: "Format", order: 6 },
  { transformId: "trim-whitespace", group: "column", label: "Trim", order: 7 },
  { transformId: "normalize-case", group: "column", label: "Change case", order: 8 },
  { transformId: "sanitize-column-names", group: "column", label: "Clean names", order: 9 },
  { transformId: "derive-column", group: "column", label: "Custom column", order: 10 },
  { transformId: "hash-column", group: "column", label: "Hash", order: 11 },
  { transformId: "bin", group: "column", label: "Bin", order: 12 },

  // row
  { transformId: "filter-rows", group: "row", label: "Filter rows", order: 0 },
  { transformId: "sort-rows", group: "row", label: "Sort rows", order: 1 },
  { transformId: "deduplicate-rows", group: "row", label: "Remove duplicates", order: 2 },
  { transformId: "drop-missing-rows", group: "row", label: "Remove missing", order: 3 },
  { transformId: "drop-empty-records", group: "row", label: "Remove empty", order: 4 },

  // reduce
  { transformId: "aggregate-group-by", group: "reduce", label: "Group by", order: 0 },
  { transformId: "drop-constant-columns", group: "reduce", label: "Drop constant", order: 1 },
  { transformId: "standardize-values", group: "reduce", label: "Replace values", order: 2 },
  { transformId: "regex-extract", group: "reduce", label: "Extract (regex)", order: 3 },

  // combine
  { transformId: "join", group: "combine", label: "Join", order: 0 },
  { transformId: "union", group: "combine", label: "Append", order: 1 },
  { transformId: "promote-header", group: "combine", label: "First row as header", order: 2 },
  { transformId: "melt", group: "combine", label: "Unpivot", order: 3 },
  { transformId: "pivot", group: "combine", label: "Pivot", order: 4 },

  // quality
  { transformId: "assert-not-null", group: "quality", label: "Not null", order: 0 },
  { transformId: "assert-range", group: "quality", label: "In range", order: 1 },
  { transformId: "assert-unique", group: "quality", label: "Unique", order: 2 },

  // more wrangling tools (Power Query's Home, Transform and Add column tabs)
  { transformId: "keep-rows", group: "row", label: "Keep rows", order: 5 },
  { transformId: "keep-duplicates", group: "row", label: "Keep duplicates", order: 6 },
  { transformId: "reverse-rows", group: "row", label: "Reverse rows", order: 7 },
  { transformId: "count-rows", group: "reduce", label: "Count rows", order: 4 },
  { transformId: "find-replace", group: "reduce", label: "Find and replace", order: 5 },
  { transformId: "round-numbers", group: "reduce", label: "Round", order: 6 },
  { transformId: "column-math", group: "reduce", label: "Arithmetic", order: 7 },
  { transformId: "fill-forward-backward", group: "reduce", label: "Fill down / up", order: 8 },
  { transformId: "transpose", group: "combine", label: "Transpose", order: 5 },
  { transformId: "demote-header", group: "combine", label: "Headers as first row", order: 6 },
  { transformId: "conditional-column", group: "column", label: "Conditional column", order: 13 },
  { transformId: "index-column", group: "column", label: "Index", order: 14 },
  { transformId: "duplicate-column", group: "column", label: "Duplicate column", order: 15 },
  { transformId: "extract-date-parts", group: "column", label: "Date parts", order: 16 },
  { transformId: "date-difference", group: "column", label: "Time between", order: 17 },
  { transformId: "rank-column", group: "column", label: "Rank", order: 18 },
  { transformId: "running-total", group: "column", label: "Running total", order: 19 },
  { transformId: "percent-of-total", group: "column", label: "Percent of total", order: 20 },
  { transformId: "remove-errors", group: "row", label: "Remove errors", order: 8 },
  { transformId: "replace-errors", group: "reduce", label: "Replace errors", order: 9 },

  // statistics and generated rows (Excel's Analysis ToolPak, KNIME's Statistics nodes, Alteryx's Generate Rows)
  { transformId: "describe-statistics", group: "reduce", label: "Describe", order: 10 },
  { transformId: "correlation-matrix", group: "reduce", label: "Correlation", order: 11 },
  { transformId: "statistical-test", group: "reduce", label: "Statistical test", order: 12 },
  { transformId: "regression-analysis", group: "reduce", label: "Regression", order: 13 },
  { transformId: "forecast-series", group: "reduce", label: "Forecast", order: 14 },
  { transformId: "adjust-p-values", group: "reduce", label: "Correct p-values", order: 15 },
  { transformId: "bootstrap-interval", group: "reduce", label: "Bootstrap", order: 16 },
  { transformId: "sample-size-calculator", group: "reduce", label: "Sample size", order: 17 },
  { transformId: "goal-seek", group: "reduce", label: "Goal seek", order: 18 },
  { transformId: "what-if-table", group: "reduce", label: "What-if table", order: 19 },
  { transformId: "linear-solver", group: "reduce", label: "Solver", order: 20 },
  { transformId: "generate-sequence", group: "row", label: "Generate sequence", order: 9 },
  { transformId: "expand-rows", group: "row", label: "Expand rows", order: 10 },
  { transformId: "generate-random-data", group: "row", label: "Random data", order: 16 },
  { transformId: "create-table", group: "row", label: "Blank table", order: 17 },

  // the tables a data model is built from
  { transformId: "generate-date-table", group: "row", label: "Date table", order: 11 },
  { transformId: "flatten-hierarchy", group: "combine", label: "Flatten hierarchy", order: 8 },

  // how an amount is spread, time to an event, events grouped into sessions
  { transformId: "lorenz-curve", group: "reduce", label: "Lorenz and Gini", order: 21 },
  { transformId: "kaplan-meier", group: "reduce", label: "Survival curve", order: 22 },
  { transformId: "sessionize", group: "column", label: "Sessionize", order: 22 },
  { transformId: "event-windows", group: "reduce", label: "Time windows", order: 36 },
  { transformId: "apply-per-group", group: "reduce", label: "Steps per group", order: 37 },
  { transformId: "blend-data", group: "combine", label: "Blend", order: 12 },
  { transformId: "use-recipe", group: "row", label: "Run a recipe", order: 18 },

  // numbers and dates written in another convention
  { transformId: "parse-values", group: "column", label: "Parse numbers and dates", order: 23 },
  { transformId: "parse-structured", group: "column", label: "Parse JSON / XML", order: 24 },

  // the columns worth giving a model
  { transformId: "select-features", group: "column", label: "Select features", order: 25 },

  // groups of rows, odd rows, and what is bought together
  { transformId: "cluster-rows", group: "column", label: "Cluster rows", order: 26 },
  { transformId: "detect-anomalies", group: "column", label: "Detect anomalies", order: 27 },
  { transformId: "cluster-quality", group: "reduce", label: "Cluster quality", order: 23 },
  { transformId: "association-rules", group: "reduce", label: "Market basket rules", order: 24 },

  // places on a map
  { transformId: "geo-calculate", group: "column", label: "Geo calculate", order: 28 },

  // networks
  { transformId: "graph-analysis", group: "reduce", label: "Graph analysis", order: 25 },
  { transformId: "shortest-paths", group: "reduce", label: "Shortest paths", order: 26 },

  // time series
  { transformId: "rolling-window", group: "column", label: "Rolling window", order: 30 },
  { transformId: "difference-series", group: "column", label: "Difference", order: 31 },
  { transformId: "decompose-series", group: "column", label: "Decompose", order: 32 },
  { transformId: "detect-changepoints", group: "column", label: "Detect change points", order: 33 },
  { transformId: "resample-series", group: "reduce", label: "Resample to a period", order: 27 },
  { transformId: "autocorrelation", group: "reduce", label: "Autocorrelation", order: 28 },
  { transformId: "event-paths", group: "reduce", label: "Event paths", order: 29 },

  // text mining
  { transformId: "text-tokens", group: "column", label: "Text tokens", order: 34 },
  { transformId: "detect-language", group: "column", label: "Detect language", order: 35 },
  { transformId: "score-sentiment", group: "column", label: "Score sentiment", order: 36 },
  { transformId: "topic-model", group: "column", label: "Topic model", order: 37 },
  { transformId: "text-similarity", group: "column", label: "Text similarity", order: 38 },
  { transformId: "extract-keywords", group: "column", label: "Extract keywords", order: 39 },

  // one record from many rows
  { transformId: "merge-duplicates", group: "row", label: "Merge duplicates", order: 12 },

  // a table kept up to date, and rows matched without a key
  { transformId: "scd-merge", group: "combine", label: "Update a dimension", order: 9 },
  { transformId: "record-linkage", group: "combine", label: "Link records", order: 10 },

  // several formulas in one step
  { transformId: "derive-columns", group: "column", label: "Custom columns", order: 40 },

  // cleaning against a list, filling from the other columns, and writing rows as JSON or XML
  { transformId: "dictionary-replace", group: "reduce", label: "Spell-check", order: 30 },
  { transformId: "impute-model", group: "reduce", label: "Fill from other columns", order: 31 },
  { transformId: "build-structured", group: "column", label: "Build JSON / XML", order: 41 },

  // comparing tables, sampling rows and remembering where a row came from
  { transformId: "compare-tables", group: "combine", label: "Compare tables", order: 11 },
  { transformId: "sample-rows", group: "row", label: "Sample rows", order: 13 },
  { transformId: "add-row-origin", group: "row", label: "Row source", order: 14 },

  // Distribution fitting
  { transformId: "fit-distribution", group: "reduce", label: "Fit distribution", order: 32 },

  // Projection
  { transformId: "project-rows", group: "reduce", label: "Project rows", order: 33 },

  // Rule induction
  { transformId: "learn-rules", group: "reduce", label: "Learn rules", order: 34 },

  // Geocode from a table
  { transformId: "geocode-places", group: "combine", label: "Geocode places", order: 12 },

  // Tagging text
  { transformId: "tag-text", group: "reduce", label: "Tag text", order: 35 },

  // a column filled with a series, a filter written as a table of criteria, and tables added up into one
  { transformId: "fill-series", group: "column", label: "Fill series", order: 42 },
  { transformId: "advanced-filter", group: "row", label: "Advanced filter", order: 15 },
  { transformId: "consolidate", group: "combine", label: "Consolidate tables", order: 13 },
];

export const DATA_HUB_TRANSFORM_IDS: ReadonlySet<string> = new Set(
  DATA_HUB_TRANSFORMS.map((e) => e.transformId),
);

const DATA_HUB_GROUP_ORDER: readonly DataHubGroup[] = ["column", "row", "reduce", "combine", "quality"];

/** True if the registry-declared `surfaces` field (the escape hatch) includes this surface. */
function declaresSurface(t: Transform, surface: TransformSurface): boolean {
  return t.surfaces != null && t.surfaces.includes(surface);
}

/**
 * Every transform available on a surface: for "dataHub", the union of the
 * DATA_HUB_TRANSFORMS allowlist and any transform that additionally declares
 * `surfaces: ["dataHub", ...]` on itself; for "prepflow", every transform that
 * doesn't opt out (absent `surfaces` defaults to prepflow-only).
 */
export function getTransformsForSurface(surface: TransformSurface): Transform[] {
  const all = getAllTransforms();
  if (surface === "dataHub") {
    return all.filter((t) => DATA_HUB_TRANSFORM_IDS.has(t.id) || declaresSurface(t, "dataHub"));
  }
  // "prepflow": absent `surfaces` = prepflow-only (back-compat default).
  return all.filter((t) => t.surfaces == null || t.surfaces.includes("prepflow"));
}

export function isTransformOnSurface(id: string, surface: TransformSurface): boolean {
  if (surface === "dataHub") return DATA_HUB_TRANSFORM_IDS.has(id);
  return true; // every transform defaults to prepflow-visible unless it opts out via `surfaces`
}

/** The name a DataHub surface shows for a transform: the allowlist's label when it sets one ("Append" for union), else the transform's own. */
export function dataHubLabel(transform: Transform): string {
  return DATA_HUB_TRANSFORMS.find((e) => e.transformId === transform.id)?.label ?? transform.name;
}

/** Groups the DataHub-surfaced transforms into ribbon sections, ordered per DATA_HUB_TRANSFORMS. */
export function getDataHubRibbon(): Record<DataHubGroup, Transform[]> {
  const byId = new Map(getAllTransforms().map((t) => [t.id, t]));
  const entriesByGroup = new Map<DataHubGroup, DataHubSurfaceEntry[]>();
  for (const entry of DATA_HUB_TRANSFORMS) {
    const list = entriesByGroup.get(entry.group) ?? [];
    list.push(entry);
    entriesByGroup.set(entry.group, list);
  }

  const result = {} as Record<DataHubGroup, Transform[]>;
  for (const group of DATA_HUB_GROUP_ORDER) {
    const entries = [...(entriesByGroup.get(group) ?? [])].sort((a, b) => a.order - b.order);
    result[group] = entries
      .map((e) => byId.get(e.transformId))
      .filter((t): t is Transform => t != null);
  }
  return result;
}
