// dashboard/filterEngine.ts
// Pure data-filtering logic shared by the Filters well, slicers, and
// cross-filtering. Kept separate from Dashboard.tsx so the row-level vs.
// aggregate-level filter distinction (see applyTopNFilters) is easy to reason
// about and unit-test in isolation.
import type { ChartDataRow } from "./chartGenerators/types";
import type { FilterCondition } from "./types";

/** Filters that can be evaluated per-row, before aggregation. */
export function applyRowFilters(
  records: Record<string, unknown>[],
  conditions: FilterCondition[],
): Record<string, unknown>[] {
  const rowLevel = conditions.filter((c) => c.op !== "top_n");
  if (rowLevel.length === 0) return records;
  return records.filter((row) => rowLevel.every((c) => matchesCondition(row[c.field], c)));
}

function matchesCondition(raw: unknown, c: FilterCondition): boolean {
  switch (c.op) {
    case "in":
      return (c.values ?? []).some((v) => String(v) === String(raw));
    case "not_in":
      return !(c.values ?? []).some((v) => String(v) === String(raw));
    case "contains": {
      const needle = String(c.values?.[0] ?? "").toLowerCase();
      return needle.length === 0 || String(raw ?? "").toLowerCase().includes(needle);
    }
    case "gt":
      return Number(raw) > (c.numValue ?? 0);
    case "gte":
      return Number(raw) >= (c.numValue ?? 0);
    case "lt":
      return Number(raw) < (c.numValue ?? 0);
    case "lte":
      return Number(raw) <= (c.numValue ?? 0);
    default:
      return true;
  }
}

/** Top-N filters rank the *aggregated* rows, so they run after grouping. */
export function applyTopNFilters(data: ChartDataRow[], conditions: FilterCondition[]): ChartDataRow[] {
  const topNConditions = conditions.filter((c) => c.op === "top_n" && c.topN);
  if (topNConditions.length === 0) return data;
  let rows = data;
  for (const c of topNConditions) {
    const measure = c.topNMeasure ?? Object.keys(rows[0] ?? {}).find((k) => k !== "name");
    if (!measure) continue;
    rows = [...rows]
      .sort((a, b) => (Number(b[measure]) || 0) - (Number(a[measure]) || 0))
      .slice(0, c.topN);
  }
  return rows;
}

/** Merges visual-scoped + page-scoped + all-pages conditions relevant to one widget. */
export function conditionsForWidget(
  widgetId: string,
  pageConditions: FilterCondition[],
  allPagesConditions: FilterCondition[],
): FilterCondition[] {
  const visualAndPage = pageConditions.filter(
    (c) => c.scope === "page" || (c.scope === "visual" && c.widgetId === widgetId),
  );
  return [...allPagesConditions, ...visualAndPage];
}

/** Distinct values for a field, sorted by frequency — powers slicers and the
 *  Filters well's value picker. Capped so a high-cardinality/free-text column
 *  doesn't render thousands of checkboxes. */
export function getDistinctValues(
  records: Record<string, unknown>[],
  field: string,
  limit = 200,
): (string | number)[] {
  const counts = new Map<string | number, number>();
  for (const row of records) {
    const raw = row[field];
    const v = typeof raw === "number" ? raw : String(raw ?? "");
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([v]) => v);
}
