// Aggregation tables. A big fact table is summarised once into a small one — Sales by month and region, with the sum, minimum, maximum and row count of what is asked about most — and a query that the small table can answer
// is answered from it instead of from the big one, without the person who asks knowing. "Can answer" is strict: every column the query groups or filters by is one the summary groups by (or a dimension the summary table is
// itself related to), and every value is one the summary holds (a sum, a minimum, a maximum, a count of rows, or an average made of a sum and a count). Anything else goes to the detail table, so the answer is the same
// either way; only the number of rows read differs. The model says which table it used.
import type { SemanticModel, QueryResult, Session } from "./semantic";
import type { AggregationDef, Cell, ModelDefinition, Summarization } from "./types";

export type { AggregationDef, Summarization } from "./types";

export interface SummarizeValue {
  name: string;
  agg: "sum" | "min" | "max" | "count" | "average" | "distinctcount";
  /** The column, as Table[column]; omitted for a count of the detail table's rows. */
  column?: string;
  /** For a count of rows or a value with no column: the detail table. */
  table?: string;
}

export interface SummarizeRequest {
  /** Columns, as Table[column]. */
  groupBy: string[];
  values: SummarizeValue[];
  /** DAX filter conditions over columns (Date[Year] = 2024). */
  filters?: string[];
  orderBy?: { column: string; desc?: boolean }[];
}

const REF = /'?([A-Za-z_][\w ]*?)'?\[([^\]]+)\]/g;
const refOf = (text: string): { table: string; column: string } | null => {
  const m = /^'?([^'[\]]+)'?\[([^\]]+)\]$/.exec(text.trim());
  return m ? { table: m[1].trim(), column: m[2] } : null;
};
const tn = (table: string): string => (/^[A-Za-z_]\w*$/.test(table) ? table : `'${table}'`);
const q = (table: string, column: string): string => `${tn(table)}[${column}]`;

export interface AggregationPlan {
  /** The summary table that answers, or null when the detail table must. */
  source: AggregationDef | null;
  /** Why the others could not, in words (for the tables that were tried). */
  reasons: string[];
  /** The query as it is run: over the summary table or the detail. */
  dax: string;
}

function relatedTo(def: ModelDefinition, from: string, to: string): boolean {
  return def.relationships.some((r) => (r.active ?? true) && r.many.table === from && r.one.table === to);
}

/** Rewrites the columns of a DAX condition from the detail table to the summary table, or null when it reads one the summary table does not have. */
function rewriteFilter(def: ModelDefinition, agg: AggregationDef, filter: string): string | null {
  let ok = true;
  const out = filter.replace(REF, (all, table: string, column: string) => {
    if (table === agg.detail) {
      const mapped = agg.groupBy.find((g) => g.detail === column);
      if (!mapped) {
        ok = false;
        return all;
      }
      return q(agg.table, mapped.column);
    }
    if (table === agg.table || relatedTo(def, agg.table, table)) return all;
    ok = false;
    return all;
  });
  return ok ? out : null;
}

function valueExpression(agg: AggregationDef, v: SummarizeValue): { dax: string } | { why: string } {
  const ref = v.column ? refOf(v.column) : null;
  const detailTable = ref?.table ?? v.table;
  if (detailTable !== agg.detail) return { why: `"${v.name}" is not about ${agg.detail}` };
  const find = (summarization: Summarization, column?: string) => agg.summaries.find((s) => s.summarization === summarization && (summarization === "count" ? true : s.detail === column));
  switch (v.agg) {
    case "sum": {
      const s = find("sum", ref?.column);
      return s ? { dax: `SUM(${q(agg.table, s.column)})` } : { why: `${v.column} is not summed in it` };
    }
    case "min": {
      const s = find("min", ref?.column);
      return s ? { dax: `MIN(${q(agg.table, s.column)})` } : { why: `${v.column} has no minimum in it` };
    }
    case "max": {
      const s = find("max", ref?.column);
      return s ? { dax: `MAX(${q(agg.table, s.column)})` } : { why: `${v.column} has no maximum in it` };
    }
    case "count": {
      const s = find("count");
      return s ? { dax: `SUM(${q(agg.table, s.column)})` } : { why: "it has no count of rows" };
    }
    case "average": {
      const sum = find("sum", ref?.column);
      const count = find("count");
      return sum && count ? { dax: `DIVIDE(SUM(${q(agg.table, sum.column)}), SUM(${q(agg.table, count.column)}))` } : { why: `an average of ${v.column} needs its sum and the count of rows` };
    }
    default:
      return { why: "a count of different values can't be added up from groups" };
  }
}

/** The DAX of a request over the detail table. */
function detailDax(request: SummarizeRequest, detail: string): string {
  const values = request.values.map((v) => {
    const ref = v.column ? refOf(v.column) : null;
    const col = ref ? q(ref.table, ref.column) : "";
    const body = v.agg === "sum" ? `SUM(${col})` : v.agg === "min" ? `MIN(${col})` : v.agg === "max" ? `MAX(${col})` : v.agg === "average" ? `AVERAGE(${col})` : v.agg === "distinctcount" ? `DISTINCTCOUNT(${col})` : ref ? `COUNTA(${col})` : `COUNTROWS(${tn(v.table ?? detail)})`;
    return `"${v.name}", ${body}`;
  });
  return assemble(request, request.groupBy, request.filters ?? [], values);
}

function assemble(request: SummarizeRequest, groupBy: string[], filters: string[], values: string[]): string {
  const order = (request.orderBy ?? []).map((o) => `${o.column}${o.desc ? " DESC" : ""}`);
  return `EVALUATE SUMMARIZECOLUMNS(${[...groupBy, ...filters, ...values].join(", ")})${order.length > 0 ? ` ORDER BY ${order.join(", ")}` : ""}`;
}

/** Which table answers a request, and the query that is run. */
export function planAggregation(def: ModelDefinition, request: SummarizeRequest): AggregationPlan {
  const detail = request.values.map((v) => (v.column ? refOf(v.column)?.table : v.table)).find((t): t is string => !!t) ?? refOf(request.groupBy[0] ?? "")?.table ?? "";
  const candidates = (def.aggregations ?? []).filter((a) => a.detail === detail);
  const reasons: string[] = [];
  const rows = (name: string) => def.tables.find((t) => t.name === name)?.rowCount ?? Infinity;
  const sorted = [...candidates].sort((a, b) => (b.precedence ?? 0) - (a.precedence ?? 0) || rows(a.table) - rows(b.table));
  for (const agg of sorted) {
    const mapped: string[] = [];
    let why: string | null = null;
    for (const column of request.groupBy) {
      const ref = refOf(column);
      if (!ref) {
        why = `“${column}” is not a column`;
        break;
      }
      if (ref.table === agg.detail) {
        const g = agg.groupBy.find((x) => x.detail === ref.column);
        if (!g) {
          why = `it is not grouped by ${ref.column}`;
          break;
        }
        mapped.push(q(agg.table, g.column));
      } else if (ref.table === agg.table || relatedTo(def, agg.table, ref.table)) {
        mapped.push(column);
      } else {
        why = `it has no way to ${ref.table}`;
        break;
      }
    }
    if (why) {
      reasons.push(`${agg.table}: ${why}`);
      continue;
    }
    const filters: string[] = [];
    for (const f of request.filters ?? []) {
      const rewritten = rewriteFilter(def, agg, f);
      if (rewritten === null) {
        why = `the filter ${f} reads a column it does not have`;
        break;
      }
      filters.push(rewritten);
    }
    if (why) {
      reasons.push(`${agg.table}: ${why}`);
      continue;
    }
    const values: string[] = [];
    for (const v of request.values) {
      const e = valueExpression(agg, v);
      if ("why" in e) {
        why = e.why;
        break;
      }
      values.push(`"${v.name}", ${e.dax}`);
    }
    if (why) {
      reasons.push(`${agg.table}: ${why}`);
      continue;
    }
    // the order by names columns: those of the detail table are the summary's
    const renamed: SummarizeRequest = { ...request, orderBy: (request.orderBy ?? []).map((o) => ({ ...o, column: rewriteFilter(def, agg, o.column) ?? o.column })) };
    return { source: agg, reasons, dax: assemble(renamed, mapped, filters, values) };
  }
  return { source: null, reasons, dax: detailDax(request, detail) };
}

export interface Summarized {
  result: QueryResult;
  /** The table that was read: the summary table, or the detail table. */
  servedBy: string;
  /** How many rows that table has. */
  rowsOfTable: number;
  dax: string;
  reasons: string[];
}

/** Answers a request from the smallest summary table that can, else from the detail table. */
export function summarize(model: SemanticModel, request: SummarizeRequest, session: Session = {}): Summarized {
  const plan = planAggregation(model.def, request);
  const detail = request.values.map((v) => (v.column ? refOf(v.column)?.table : v.table)).find((t): t is string => !!t) ?? "";
  const served = plan.source?.table ?? detail;
  return { result: model.query(plan.dax, session)[0], servedBy: served, rowsOfTable: model.def.tables.find((t) => t.name === served)?.rowCount ?? 0, dax: plan.dax, reasons: plan.reasons };
}

/** The summary table's rows made from the detail rows: one row for each group of the grouped columns, with the sum, minimum, maximum and count asked for. */
export function aggregateRows(rows: readonly Record<string, Cell>[], agg: Pick<AggregationDef, "groupBy" | "summaries">): Record<string, Cell>[] {
  const groups = new Map<string, { key: Cell[]; sum: number[]; min: (number | null)[]; max: (number | null)[]; count: number }>();
  for (const row of rows) {
    const key = agg.groupBy.map((g) => row[g.detail] ?? null);
    const id = JSON.stringify(key);
    let group = groups.get(id);
    if (!group) {
      group = { key, sum: agg.summaries.map(() => 0), min: agg.summaries.map(() => null), max: agg.summaries.map(() => null), count: 0 };
      groups.set(id, group);
    }
    group.count++;
    agg.summaries.forEach((s, i) => {
      if (s.summarization === "count" || !s.detail) return;
      const v = row[s.detail];
      if (typeof v !== "number" || Number.isNaN(v)) return;
      group!.sum[i] += v;
      group!.min[i] = group!.min[i] === null ? v : Math.min(group!.min[i]!, v);
      group!.max[i] = group!.max[i] === null ? v : Math.max(group!.max[i]!, v);
    });
  }
  return [...groups.values()].map((g) => {
    const out: Record<string, Cell> = {};
    agg.groupBy.forEach((c, i) => (out[c.column] = g.key[i]));
    agg.summaries.forEach((s, i) => (out[s.column] = s.summarization === "count" ? g.count : s.summarization === "sum" ? g.sum[i] : s.summarization === "min" ? g.min[i] : g.max[i]));
    return out;
  });
}

// ── Automatic aggregations ─────────────────────────────────────────────────────────────────────────

export interface AggregationSuggestion {
  def: AggregationDef;
  /** How many of the requests it can answer, and how many rows it would have against the detail table's. */
  answers: number;
  rows: number;
  detailRows: number;
}

/** The columns of the detail table a request has to be grouped by for a summary to answer it: the detail's own columns, and for a column of a dimension the key that relates the detail table to it. Null when a column cannot be reached. */
function grainOf(def: ModelDefinition, detail: string, groupBy: readonly string[]): string[] | null {
  const grain = new Set<string>();
  for (const column of groupBy) {
    const ref = refOf(column);
    if (!ref) return null;
    if (ref.table === detail) {
      grain.add(ref.column);
      continue;
    }
    const rel = def.relationships.find((r) => (r.active ?? true) && r.many.table === detail && r.one.table === ref.table);
    if (!rel) return null;
    grain.add(rel.many.column);
  }
  return [...grain].sort();
}

/** Looks at the requests that were asked and proposes the summary tables that would answer the most of them with the fewest rows: one for each different set of columns grouped by, holding the sums, minimums, maximums and counts those requests used. */
export function suggestAggregations(def: ModelDefinition, detail: string, requests: readonly SummarizeRequest[], detailRows: readonly Record<string, Cell>[], namePrefix = "Summary"): AggregationSuggestion[] {
  const groups = new Map<string, { grain: string[]; answers: number; summaries: Map<string, AggregationDef["summaries"][number]> }>();
  for (const request of requests) {
    const grain = grainOf(def, detail, request.groupBy);
    if (!grain) continue;
    // the request's filters read columns too: they are part of what the summary has to be grouped by
    const filterGrain = grainOf(def, detail, [...(request.filters ?? []).join(" ").matchAll(REF)].map((m) => `${m[1]}[${m[2]}]`));
    if (!filterGrain) continue;
    const full = [...new Set([...grain, ...filterGrain])].sort();
    const needs: AggregationDef["summaries"] = [];
    let usable = true;
    for (const v of request.values) {
      const column = v.column ? refOf(v.column) : null;
      if (v.agg === "distinctcount") usable = false;
      else if (v.agg === "count") needs.push({ column: "row_count", summarization: "count" });
      else if (v.agg === "average" && column) needs.push({ column: `${column.column}_sum`, summarization: "sum", detail: column.column }, { column: "row_count", summarization: "count" });
      else if (column && column.table === detail) needs.push({ column: `${column.column}_${v.agg}`, summarization: v.agg as Summarization, detail: column.column });
      else usable = false;
    }
    if (!usable) continue;
    const key = full.join("\u0000");
    const entry = groups.get(key) ?? { grain: full, answers: 0, summaries: new Map() };
    entry.answers++;
    for (const s of needs) entry.summaries.set(`${s.summarization}:${s.detail ?? ""}`, s);
    groups.set(key, entry);
  }
  const out: AggregationSuggestion[] = [];
  let n = 0;
  for (const g of groups.values()) {
    const def2: AggregationDef = {
      table: `${namePrefix} ${++n}`,
      detail,
      groupBy: g.grain.map((c) => ({ column: c, detail: c })),
      summaries: [...g.summaries.values()],
    };
    const rows = aggregateRows(detailRows, def2).length;
    out.push({ def: def2, answers: g.answers, rows, detailRows: detailRows.length });
  }
  // the best first: it answers the most and is the smallest
  return out.sort((a, b) => b.answers * (1 - b.rows / Math.max(1, b.detailRows)) - a.answers * (1 - a.rows / Math.max(1, a.detailRows)));
}

/** A suggested summary built: its table, the relationships that tie it to the dimensions the way the detail table is tied, and the definition to add to the model. */
export function materializeAggregation(def: ModelDefinition, detailRows: readonly Record<string, Cell>[], agg: AggregationDef): { table: import("./types").ModelTable; relationships: import("./types").RelationshipDef[]; aggregation: AggregationDef } {
  const rows = aggregateRows(detailRows, agg);
  const detailTable = def.tables.find((t) => t.name === agg.detail);
  const typeOf = (name: string): import("./types").ColumnType => (detailTable?.columns.find((c) => c.name === name)?.type ?? "number");
  const columns = [
    ...agg.groupBy.map((g) => ({ name: g.column, type: typeOf(g.detail), values: rows.map((r) => r[g.column]) })),
    ...agg.summaries.map((s) => ({ name: s.column, type: "number" as const, values: rows.map((r) => r[s.column]), hidden: true })),
  ];
  // the summary relates to the same dimensions through the same keys
  const relationships = def.relationships
    .filter((r) => (r.active ?? true) && r.many.table === agg.detail && agg.groupBy.some((g) => g.detail === r.many.column))
    .map((r) => ({ ...r, id: undefined, many: { table: agg.table, column: agg.groupBy.find((g) => g.detail === r.many.column)!.column } }));
  return { table: { name: agg.table, columns, rowCount: rows.length, hidden: true }, relationships, aggregation: agg };
}
