// TS-side (generation-time) data helpers shared by chart generators.
import type { ChartDataRow } from "../types";

/**
 * Orders category rows before the chart is generated. Sorting here (at
 * generation time) rather than in the emitted D3 code keeps every generator's
 * runtime logic untouched; they just receive pre-sorted `data`. Four modes:
 *  - "asc"/"desc" — the PowerBI/Tableau "sort by field value" control: order
 *    by the measure(s) in `sortKey` (summed if more than one).
 *  - "axis-asc"/"axis-desc" — Tableau's separate "sort axis" control: order
 *    by the category/dimension itself (`row.name`), e.g. a Year column
 *    ascending/descending — numerically when every value parses as a
 *    number, lexicographically otherwise.
 *  - "custom" — a user-defined category sequence (Tableau's manual sort),
 *    falling back to array order for any category not present in the list.
 */
export function applySortOrder(
  data: ChartDataRow[],
  sortKey: string | string[] | undefined,
  sortOrder: "none" | "asc" | "desc" | "axis-asc" | "axis-desc" | "custom" | undefined,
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
  if (sortOrder === "axis-asc" || sortOrder === "axis-desc") {
    const allNumeric = data.every((row) => row.name !== "" && !isNaN(Number(row.name)));
    const dir = sortOrder === "axis-asc" ? 1 : -1;
    return [...data].sort((a, b) => {
      if (allNumeric) return (Number(a.name) - Number(b.name)) * dir;
      return String(a.name).localeCompare(String(b.name)) * dir;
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

/**
 * Same four sort modes as applySortOrder, but for a crosstab's COLUMN axis
 * (matrix/highlight-table/heatmap's `keys` array — pivoted values from the
 * Color shelf) instead of its rows. This is what lets a matrix's row axis
 * (e.g. Continent) and column axis (e.g. Year) be sorted independently, like
 * Tableau/PowerBI's separate row/column sort controls on a crosstab.
 */
export function applyColumnSortOrder(
  keys: string[],
  data: ChartDataRow[],
  sortOrder: "none" | "asc" | "desc" | "axis-asc" | "axis-desc" | "custom" | undefined,
  customOrder?: string[],
): string[] {
  if (!sortOrder || sortOrder === "none") return keys;
  if (sortOrder === "custom") {
    if (!customOrder || customOrder.length === 0) return keys;
    const rank = new Map(customOrder.map((v, i) => [v, i]));
    return [...keys].sort((a, b) => {
      const ra = rank.has(a) ? rank.get(a)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b) ? rank.get(b)! : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }
  if (sortOrder === "axis-asc" || sortOrder === "axis-desc") {
    const allNumeric = keys.every((k) => k !== "" && !isNaN(Number(k)));
    const dir = sortOrder === "axis-asc" ? 1 : -1;
    return [...keys].sort((a, b) => (allNumeric ? (Number(a) - Number(b)) * dir : a.localeCompare(b) * dir));
  }
  const total = (k: string) => data.reduce((s, row) => s + (Number(row[k]) || 0), 0);
  return [...keys].sort((a, b) => {
    const av = total(a);
    const bv = total(b);
    return sortOrder === "asc" ? av - bv : bv - av;
  });
}
