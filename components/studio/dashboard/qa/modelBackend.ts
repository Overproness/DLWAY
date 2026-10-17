// dashboard/qa/modelBackend.ts
// Asking a semantic model in words. The fields are the model's measures (with the synonyms written on them) and the text and date columns of its tables; the query is written as DAX and run
// by the model under the session of the person asking, so the answer is the one their roles allow — a row-level filter narrows it, and what a role hides is not a word the box knows.
import type { SemanticModel, Session } from "@/lib/model/semantic";
import { groupAndBinColumns } from "@/lib/model/groupsAndBins";
import { exploreOf } from "@/lib/model/explores";
import type { Cell } from "@/lib/model/types";
import { relativeRange } from "../filterEngine";
import type { FilterCondition } from "../types";
import { parseQuestion, type ParseOptions } from "./parse";
import { grainOf } from "./schema";
import { describeAnswer, type QaAnswer } from "./answer";
import type { QaField, QaParse, QaQuery, QaResult, QaRow, QaSchema, QaTerm } from "./types";

const DAY = 864e5;
/** DAX dates are days since 1899-12-30. */
const DAX_EPOCH = 25569;

/** What a session's roles hide, lower-cased: "orders", "product[unit_cost]", "[cost]". */
export function hiddenFor(model: SemanticModel, session: Session): Set<string> {
  const out = new Set<string>();
  for (const name of session.roles ?? []) {
    const role = (model.def.roles ?? []).find((r) => r.name.toLowerCase() === name.toLowerCase());
    for (const h of role?.hidden ?? []) out.add(h.toLowerCase());
  }
  return out;
}

const ref = (table: string, column: string): string => `${/^[A-Za-z_][A-Za-z0-9_]*$/.test(table) ? table : `'${table.replace(/'/g, "''")}'`}[${column}]`;
const text = (v: string | number): string => (typeof v === "number" ? String(v) : `"${String(v).replace(/"/g, '""')}"`);

export interface ModelSchemaOptions {
  terms?: QaTerm[];
  maxValues?: number;
}

/** The fields a person can ask about: the measures and the text and date columns of the tables, minus what their roles hide, with the values they can see. */
export function schemaFromModel(model: SemanticModel, session: Session = {}, options: ModelSchemaOptions = {}): QaSchema {
  const denied = hiddenFor(model, session);
  const fields: QaField[] = [];
  // the other names written on the columns of the model: on the tables' own columns, on calculated columns, and on its groups and bins
  const named = new Map<string, string[]>();
  for (const t of model.def.tables) for (const c of t.columns) if (c.synonyms?.length) named.set(`${t.name}[${c.name}]`.toLowerCase(), c.synonyms);
  for (const c of [...(model.def.calculatedColumns ?? []), ...groupAndBinColumns(model.def)]) if (c.synonyms?.length) named.set(`${c.table}[${c.name}]`.toLowerCase(), c.synonyms);
  const synonymsOf = (column: string, table: string): string[] => named.get(`${table}[${column}]`.toLowerCase()) ?? [];
  for (const m of model.def.measures ?? []) {
    if (m.hidden || denied.has(`[${m.name.toLowerCase()}]`)) continue;
    fields.push({ id: `[${m.name}]`, name: m.name, kind: "measure", synonyms: m.synonyms ?? [], agg: "sum", table: m.table });
  }
  for (const table of model.model.tables.values()) {
    if ((table.def as { hidden?: boolean } | null)?.hidden || denied.has(table.lower)) continue;
    for (const col of table.cols) {
      if (col.def?.hidden || col.type === "number" || denied.has(`${table.lower}[${col.name.toLowerCase()}]`)) continue;
      const id = ref(table.name, col.name);
      if (col.type === "date") {
        fields.push({ id, name: col.name, kind: "date", synonyms: synonymsOf(col.name, table.name), table: table.name });
        continue;
      }
      let values: string[] = [];
      try {
        values = model.table(`VALUES(${id})`, session).rows.map((r) => r[0]).filter((v): v is string | boolean => v !== null && v !== "").map(String).slice(0, options.maxValues ?? 200);
      } catch {
        values = [];
      }
      const grain = grainOf(col.name, values);
      fields.push({ id, name: col.name, kind: "dimension", synonyms: synonymsOf(col.name, table.name), values, ...(grain ? { grain } : {}), table: table.name });
    }
  }
  return { datasetId: null, tableName: "model", fields, terms: options.terms ?? ((model.def.linguistic?.terms ?? []) as QaTerm[]) };
}

const fieldOf = (schema: QaSchema, id: string): QaField | undefined => schema.fields.find((f) => f.id === id);
const dayParts = (day: number): [number, number, number] => {
  const d = new Date(day * DAY);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
};
const dateExpr = (day: number): string => `DATE(${dayParts(day).join(", ")})`;

function filterArgs(c: FilterCondition, now: Date): string[] {
  const col = c.field;
  switch (c.op) {
    case "in": return [`${col} IN {${(c.values ?? []).map(text).join(", ")}}`];
    case "not_in": return [(c.values ?? []).map((v) => `${col} <> ${text(v)}`).join(" && ")];
    case "gt": return [`${col} > ${c.numValue ?? 0}`];
    case "gte": return [`${col} >= ${c.numValue ?? 0}`];
    case "lt": return [`${col} < ${c.numValue ?? 0}`];
    case "lte": return [`${col} <= ${c.numValue ?? 0}`];
    case "between": return [`${col} >= ${c.numValue ?? 0}`, `${col} <= ${c.numValue2 ?? c.numValue ?? 0}`];
    case "date_range": return [`${col} >= ${dateExpr(c.numValue ?? 0)}`, `${col} <= ${dateExpr(c.numValue2 ?? c.numValue ?? 0)}`];
    case "relative_date": {
      const [from, to] = relativeRange(c.relative!, now);
      return [`${col} >= ${dateExpr(from)}`, `${col} <= ${dateExpr(to)}`];
    }
    default: return [];
  }
}

/** A measure of the query as DAX: a model measure by name, a count of different values of a column. */
function measureExpr(query: QaQuery, schema: QaSchema, m: QaQuery["measures"][number]): string {
  const f = fieldOf(schema, m.field);
  if (f?.kind === "measure") return f.id;
  if (m.agg === "distinct" && f) return `DISTINCTCOUNT(${f.id})`;
  if (f) return `COUNTROWS(VALUES(${f.id}))`;
  return "COUNTROWS(ALLSELECTED())";
}

/** The query as DAX: SUMMARIZECOLUMNS over the groups (a ROW for none), inside CALCULATETABLE for its conditions, FILTER for a condition on what the groups add up to, ORDER BY for a ranking. */
export function toDax(query: QaQuery, schema: QaSchema, now: Date = new Date()): string {
  const measures = query.measures.map((m) => `${text(m.label)}, ${measureExpr(query, schema, m)}`);
  let body = query.groupBy.length === 0 ? `ROW(${measures.join(", ")})` : `SUMMARIZECOLUMNS(${[...query.groupBy, ...measures].join(", ")})`;
  const aggregate = query.filters.filter((c) => c.fieldType === "measure" && ["gt", "gte", "lt", "lte"].includes(c.op) && query.groupBy.length > 0 && query.measures.some((m) => m.field === c.field));
  const rows = query.filters.filter((c) => c.op !== "top_n" && !aggregate.includes(c));
  const args = rows.flatMap((c) => filterArgs(c, now));
  if (args.length > 0) body = `CALCULATETABLE(\n  ${body},\n  ${args.join(",\n  ")}\n)`;
  if (aggregate.length > 0) {
    const tests = aggregate.map((c) => `${fieldOf(schema, c.field)?.id ?? c.field} ${{ gt: ">", gte: ">=", lt: "<", lte: "<=" }[c.op as "gt"]} ${c.numValue ?? 0}`);
    body = `FILTER(\n  ${body},\n  ${tests.join(" && ")}\n)`;
  }
  const lines = ["EVALUATE", body];
  if (query.topN) {
    const m = query.measures.find((x) => x.field === query.topN!.measure) ?? query.measures[0];
    lines.push(`ORDER BY [${m.label}] ${query.topN.direction === "bottom" ? "ASC" : "DESC"}`);
    lines.push(`-- the first ${query.topN.n} rows`);
  }
  return lines.join("\n");
}

const keyOf = (v: Cell): string => (v === null || v === "" ? "(blank)" : String(v));

/** Runs the query on the model as the person in the session. A group that has no measure value is left out; a total with none is nothing matching. */
export function runOnModel(query: QaQuery, schema: QaSchema, model: SemanticModel, session: Session = {}, now: Date = new Date()): QaResult {
  const result = model.query(toDax(query, schema, now).replace(/^-- .*$/gm, ""), session)[0];
  const n = query.groupBy.length;
  let rows: QaRow[] = result.rows.map((cells) => ({ keys: cells.slice(0, n).map(keyOf), values: cells.slice(n).map((v) => (v === null ? Number.NaN : Number(v))) }));
  const hasValue = (r: QaRow) => r.values.some((v) => !Number.isNaN(v));
  rows = rows.filter(hasValue);
  const first = query.groupBy.length > 0 ? fieldOf(schema, query.groupBy[0]) : undefined;
  if (first && (first.kind === "date" || first.grain) && first.table) {
    try {
      const order = new Map(model.sortedValues(first.table, first.name).map((v, i) => [keyOf(v), i]));
      rows.sort((a, b) => (order.get(a.keys[0]) ?? Infinity) - (order.get(b.keys[0]) ?? Infinity));
    } catch {
      rows.sort((a, b) => a.keys[0].localeCompare(b.keys[0]));
    }
  }
  if (query.topN) {
    const at = Math.max(0, query.measures.findIndex((m) => m.field === query.topN!.measure));
    const sign = query.topN.direction === "bottom" ? -1 : 1;
    rows = [...rows].sort((a, b) => sign * (b.values[at] - a.values[at])).slice(0, query.topN.n);
  }
  return { columns: [...query.groupBy.map((g) => fieldOf(schema, g)?.name ?? g), ...query.measures.map((m) => m.label)], rows, matched: rows.length };
}

/** A measure of the model is worked out by its own definition: "average sales" means the Sales measure, and the query says so instead of claiming an average. */
export function modelQuery(query: QaQuery, schema: QaSchema): QaQuery {
  const notes: QaQuery["understood"] = [];
  const measures = query.measures.map((m) => {
    const f = fieldOf(schema, m.field);
    if (f?.kind !== "measure" || m.agg === "sum") return m;
    notes.push({ phrase: f.name, meaning: `${f.name} is a measure of the model: its own definition is used, not an ${m.agg === "avg" ? "average" : m.agg}` });
    return { ...m, agg: "sum" as const, label: f.name };
  });
  return notes.length > 0 ? { ...query, measures, understood: [...query.understood, ...notes] } : query;
}

export interface ModelAnswer {
  parse: QaParse;
  dax: string | null;
  result: QaResult | null;
  answer: QaAnswer | null;
}

/** Asks the model a question as the person in the session: reads it against the fields they can see, runs the DAX as them, writes the answer. */
export function askModel(question: string, asked: SemanticModel, session: Session = {}, options: ParseOptions & { terms?: QaTerm[]; explore?: string } = {}): ModelAnswer {
  // in an explore the question can only touch its tables and goes along its joins
  const model = options.explore ? exploreOf(asked, options.explore) : asked;
  const schema = schemaFromModel(model, session, { terms: options.terms });
  const parse = parseQuestion(question, schema, options);
  if (!parse.ok) return { parse, dax: null, result: null, answer: null };
  const now = options.now ?? new Date();
  const query = modelQuery(parse.query, schema);
  const dax = toDax(query, schema, now);
  const result = runOnModel(query, schema, model, session, now);
  return { parse: { ok: true, query }, dax, result, answer: describeAnswer(query, result, dax) };
}

export { DAX_EPOCH };
