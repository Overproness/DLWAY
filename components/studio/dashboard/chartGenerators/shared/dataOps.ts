// TS-side (generation-time) data helpers shared by chart generators.
import type { ChartDataRow } from "../types";

/**
 * Orders category rows by a measure's value before the chart is generated —
 * the PowerBI/Tableau "sort by value" Marks-panel control. Sorting here (at
 * generation time) rather than in the emitted D3 code keeps every generator's
 * runtime logic untouched; they just receive pre-sorted `data`. A "custom"
 * order sorts by a user-defined category sequence (Tableau's manual sort),
 * falling back to array order for any category not present in the list.
 */
export function applySortOrder(
  data: ChartDataRow[],
  sortKey: string | string[] | undefined,
  sortOrder: "none" | "asc" | "desc" | "custom" | undefined,
  customOrder?: string[],
): ChartDataRow[] {
  if (!sortOrder || sortOrder === "none") return data;
  if (sortOrder === "custom") {
    if (!customOrder || customOrder.length === 0) return data;
    const rank = new Map(customOrder.map((v, i) => [v, i]));
    return [...data].sort((a, b) => {
      const ra = rank.has(String(a.name)) ? rank.get(String(a.name))! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(String(b.name)) ? rank.get(String(b.name))! : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }
  if (!sortKey) return data;
  const keys = Array.isArray(sortKey) ? sortKey : [sortKey];
  if (keys.length === 0) return data;
  const total = (row: ChartDataRow) => keys.reduce((s, k) => s + (Number(row[k]) || 0), 0);
  return [...data].sort((a, b) => {
    const av = total(a);
    const bv = total(b);
    return sortOrder === "asc" ? av - bv : bv - av;
  });
}
