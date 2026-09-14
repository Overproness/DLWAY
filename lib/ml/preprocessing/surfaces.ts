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
  /** Ribbon label override; falls back to Transform.name when absent. */
  label?: string;
  order: number;
}

export const DATA_HUB_TRANSFORMS: readonly DataHubSurfaceEntry[] = [
  // column
  { transformId: "rename-column", group: "column", order: 0 },
  { transformId: "cast-type", group: "column", order: 1 },
  { transformId: "column-select", group: "column", order: 2 },
  { transformId: "reorder-columns", group: "column", order: 3 },
  { transformId: "split-column", group: "column", order: 4 },
  { transformId: "merge-columns", group: "column", order: 5 },
  { transformId: "format-column", group: "column", order: 6 },
  { transformId: "trim-whitespace", group: "column", order: 7 },
  { transformId: "normalize-case", group: "column", order: 8 },
  { transformId: "sanitize-column-names", group: "column", order: 9 },
  { transformId: "derive-column", group: "column", order: 10 },
  { transformId: "hash-column", group: "column", order: 11 },

  // row
  { transformId: "filter-rows", group: "row", order: 0 },
  { transformId: "sort-rows", group: "row", order: 1 },
  { transformId: "deduplicate-rows", group: "row", order: 2 },
  { transformId: "drop-missing-rows", group: "row", order: 3 },
  { transformId: "drop-empty-records", group: "row", order: 4 },

  // reduce
  { transformId: "aggregate-group-by", group: "reduce", order: 0 },
  { transformId: "drop-constant-columns", group: "reduce", order: 1 },
  { transformId: "standardize-values", group: "reduce", label: "Replace Values", order: 2 },
  { transformId: "regex-extract", group: "reduce", order: 3 },

  // combine
  { transformId: "join", group: "combine", order: 0 },
  { transformId: "union", group: "combine", label: "Append", order: 1 },
  { transformId: "promote-header", group: "combine", order: 2 },
  { transformId: "melt", group: "combine", label: "Unpivot", order: 3 },
  { transformId: "pivot", group: "combine", order: 4 },

  // quality
  { transformId: "assert-not-null", group: "quality", order: 0 },
  { transformId: "assert-range", group: "quality", order: 1 },
  { transformId: "assert-unique", group: "quality", order: 2 },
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
