// dashboard/aggFns.ts
// Per-measure aggregation functions (Power BI's Sum/Average/Count/Min/Max/
// Median picker on a Values-well field) — shared by the in-browser grouping
// logic in Dashboard.tsx and the Shelf badge UI.
import type { AggFn } from "./types";

export const AGG_LABELS: Record<AggFn, string> = {
  sum: "SUM",
  avg: "AVG",
  count: "COUNT",
  min: "MIN",
  max: "MAX",
  median: "MEDIAN",
};

export const AGG_OPTIONS: AggFn[] = ["sum", "avg", "count", "min", "max", "median"];

export function aggregateValues(values: number[], agg: AggFn): number {
  if (values.length === 0) return 0;
  switch (agg) {
    case "sum":
      return values.reduce((s, v) => s + v, 0);
    case "avg":
      return values.reduce((s, v) => s + v, 0) / values.length;
    case "count":
      return values.length;
    case "min":
      return Math.min(...values);
    case "max":
      return Math.max(...values);
    case "median": {
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }
    default:
      return values.reduce((s, v) => s + v, 0);
  }
}
