// How the Transform window's ribbon arranges the DataHub transform allowlist
// (lib/ml/preprocessing/surfaces.ts) — tabs, each holding captioned groups of commands, the way
// Power Query's editor lays out Home / Transform / Add Column.
//
// The allowlist's own groups (column, row, reduce, combine, quality) are an engineering split; people
// look for "remove duplicates" under Home and "trim" under Transform. A transform may appear on more
// than one tab (Power Query repeats its common commands too). One that is on the allowlist but not
// placed here still shows, in a "More" group on the last tab, so a newly allowlisted transform is
// never silently unreachable.

export interface RibbonGroupLayout {
  caption: string;
  transformIds: readonly string[];
}

export interface RibbonTabLayout {
  id: string;
  label: string;
  groups: readonly RibbonGroupLayout[];
}

export const RIBBON_LAYOUT: readonly RibbonTabLayout[] = [
  {
    id: "home",
    label: "Home",
    groups: [
      { caption: "Manage columns", transformIds: ["column-select", "reorder-columns", "rename-column", "cast-type"] },
      { caption: "Reduce rows", transformIds: ["filter-rows", "keep-rows", "deduplicate-rows", "keep-duplicates", "drop-missing-rows", "drop-empty-records", "remove-errors"] },
      { caption: "Sort & group", transformIds: ["sort-rows", "reverse-rows", "aggregate-group-by", "count-rows"] },
      { caption: "Combine", transformIds: ["join", "union"] },
    ],
  },
  {
    id: "transform",
    label: "Transform",
    groups: [
      { caption: "Text", transformIds: ["trim-whitespace", "normalize-case", "format-column", "split-column", "merge-columns", "parse-structured"] },
      { caption: "Values", transformIds: ["standardize-values", "find-replace", "regex-extract", "cast-type", "parse-values", "fill-forward-backward", "replace-errors"] },
      { caption: "Numbers", transformIds: ["round-numbers", "column-math"] },
      { caption: "Reshape", transformIds: ["pivot", "melt", "transpose", "flatten-hierarchy", "promote-header", "demote-header"] },
      { caption: "Column names", transformIds: ["sanitize-column-names", "rename-column"] },
    ],
  },
  {
    id: "add-column",
    label: "Add column",
    groups: [
      { caption: "From scratch", transformIds: ["derive-column", "conditional-column", "index-column"] },
      { caption: "From existing columns", transformIds: ["duplicate-column", "merge-columns", "split-column", "regex-extract", "hash-column"] },
      { caption: "Dates", transformIds: ["extract-date-parts", "date-difference"] },
      { caption: "Calculate", transformIds: ["rank-column", "running-total", "percent-of-total", "sessionize"] },
      { caption: "Group numbers", transformIds: ["bin"] },
    ],
  },
  {
    id: "analyze",
    label: "Analyze",
    groups: [
      { caption: "Describe", transformIds: ["describe-statistics", "correlation-matrix", "lorenz-curve", "count-rows"] },
      { caption: "Test", transformIds: ["statistical-test", "adjust-p-values", "bootstrap-interval", "sample-size-calculator"] },
      { caption: "Model", transformIds: ["regression-analysis", "forecast-series", "kaplan-meier"] },
      { caption: "Machine learning", transformIds: ["select-features", "cluster-rows", "cluster-quality", "detect-anomalies", "association-rules"] },
      { caption: "What-if", transformIds: ["goal-seek", "what-if-table", "linear-solver"] },
      { caption: "Make rows", transformIds: ["generate-sequence", "generate-date-table", "expand-rows"] },
      { caption: "Time series", transformIds: ["resample-series", "rolling-window", "difference-series", "decompose-series", "detect-changepoints", "autocorrelation", "event-paths"] },
      { caption: "Text mining", transformIds: ["text-tokens", "detect-language", "score-sentiment", "extract-keywords", "topic-model", "text-similarity"] },
      { caption: "Spatial and network", transformIds: ["geo-calculate", "graph-analysis", "shortest-paths"] },
    ],
  },
  {
    id: "quality",
    label: "Data quality",
    groups: [
      { caption: "Assertions", transformIds: ["assert-not-null", "assert-range", "assert-unique"] },
      { caption: "Cleanup", transformIds: ["drop-constant-columns", "drop-empty-records", "deduplicate-rows"] },
    ],
  },
];

export interface ResolvedRibbonGroup<T> {
  caption: string;
  items: T[];
}

export interface ResolvedRibbonTab<T> {
  id: string;
  label: string;
  groups: ResolvedRibbonGroup<T>[];
}

/**
 * Resolves the layout against the transforms actually available. Ids that aren't available are
 * dropped (and a group left empty disappears); transforms never placed anywhere land in a "More"
 * group on the last tab.
 */
export function resolveRibbon<T extends { id: string }>(available: readonly T[], layout: readonly RibbonTabLayout[] = RIBBON_LAYOUT): ResolvedRibbonTab<T>[] {
  const byId = new Map(available.map((t) => [t.id, t]));
  const placed = new Set<string>();

  const tabs: ResolvedRibbonTab<T>[] = layout.map((tab) => ({
    id: tab.id,
    label: tab.label,
    groups: tab.groups
      .map((group) => ({
        caption: group.caption,
        items: group.transformIds.map((id) => byId.get(id)).filter((t): t is T => {
          if (t) placed.add(t.id);
          return !!t;
        }),
      }))
      .filter((group) => group.items.length > 0),
  }));

  const unplaced = available.filter((t) => !placed.has(t.id));
  if (unplaced.length > 0 && tabs.length > 0) tabs[tabs.length - 1].groups.push({ caption: "More", items: unplaced });
  return tabs.filter((tab) => tab.groups.length > 0);
}
