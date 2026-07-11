// TS-side (generation-time) data helpers shared by chart generators.
import type { ChartDataRow } from "../types";

/**
 * Orders category rows by a measure's value before the chart is generated —
 * the PowerBI/Tableau "sort by value" Marks-panel control. Sorting here (at
 * generation time) rather than in the emitted D3 code keeps every generator's
 * runtime logic untouched; they just receive pre-sorted `data`.
 */
export function applySortOrder(
  data: ChartDataRow[],
  sortKey: string | string[] | undefined,
  sortOrder: "none" | "asc" | "desc" | undefined,
): ChartDataRow[] {
  if (!sortOrder || sortOrder === "none" || !sortKey) return data;
  const keys = Array.isArray(sortKey) ? sortKey : [sortKey];
  if (keys.length === 0) return data;
  const total = (row: ChartDataRow) => keys.reduce((s, k) => s + (Number(row[k]) || 0), 0);
  return [...data].sort((a, b) => {
    const av = total(a);
    const bv = total(b);
    return sortOrder === "asc" ? av - bv : bv - av;
  });
}
