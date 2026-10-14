// dashboard/filterEngine.ts
// Pure data-filtering logic shared by the Filters well, slicers, and
// cross-filtering. Kept separate from Dashboard.tsx so the row-level vs.
// aggregate-level filter distinction (see applyTopNFilters) is easy to reason
// about and unit-test in isolation.
import type { ChartDataRow } from "./chartGenerators/types";
import type { DashboardParameter, DashboardWidget, FilterCondition } from "./types";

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

/** The rows a slicer offers its values from: every row of the table, or — when the slicer is set to relevant values only — the rows that pass `conditions` (the filters on the page other than the slicer's own). */
export function slicerRecords(
  widget: Pick<DashboardWidget, "marks">,
  records: Record<string, unknown>[],
  conditions: FilterCondition[],
): Record<string, unknown>[] {
  return widget.marks.slicerRelevantOnly ? applyRowFilters(records, conditions) : records;
}

/** Top-N conditions bound to a number parameter take N from the parameter's current value. */
export function resolveTopNParameters(conditions: FilterCondition[], parameters: DashboardParameter[]): FilterCondition[] {
  if (!conditions.some((c) => c.topNParamId)) return conditions;
  return conditions.map((c) => {
    if (!c.topNParamId) return c;
    const n = Math.floor(Number(parameters.find((p) => p.id === c.topNParamId && p.kind === "number")?.currentValue));
    return Number.isFinite(n) && n > 0 ? { ...c, topN: n } : c;
  });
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
