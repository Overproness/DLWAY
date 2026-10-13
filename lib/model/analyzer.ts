// A best-practice analyzer for the model (what Tabular Editor's BPA does): rules that read the definition and report what is likely to go wrong or confuse people. Each finding names the object and says what to do.

import { parseExpression } from "./dax/parser";
import type { Node } from "./dax/ast";
import type { ModelDefinition } from "./types";

export type Severity = "error" | "warning" | "info";

export interface Finding {
  rule: string;
  severity: Severity;
  object: string;
  message: string;
}

function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  switch (node.t) {
    case "call":
      node.args.forEach((a) => walk(a, visit));
      break;
    case "unary":
      walk(node.a, visit);
      break;
    case "bin":
    case "in":
      walk(node.a, visit);
      walk(node.b, visit);
      break;
    case "ctor":
      node.rows.forEach((r) => r.forEach((n) => walk(n, visit)));
      break;
    case "let":
      node.decls.forEach((d) => walk(d.value, visit));
      walk(node.body, visit);
      break;
    default:
      break;
  }
}

export function analyzeModel(def: ModelDefinition): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string, severity: Severity, object: string, message: string): void => {
    out.push({ rule, severity, object, message });
  };

  for (const r of def.relationships) {
    const name = `${r.many.table}[${r.many.column}] → ${r.one.table}[${r.one.column}]`;
    if (r.crossFilter === "both" && (r.cardinality ?? "many-to-one") === "many-to-one") add("avoid-bidirectional", "warning", name, "A relationship that filters both ways makes results depend on the filter path and slows queries; use it only for a bridge table or security, or filter with CROSSFILTER in the measure that needs it.");
    if (r.cardinality === "many-to-many") add("avoid-many-to-many", "warning", name, "A many-to-many relationship hides the grain of the tables; use a bridge table.");
    const manyCol = def.tables.find((t) => t.name === r.many.table)?.columns.find((c) => c.name === r.many.column);
    const oneCol = def.tables.find((t) => t.name === r.one.table)?.columns.find((c) => c.name === r.one.column);
    if (manyCol && oneCol && manyCol.type !== oneCol.type) add("relationship-types", "error", name, `The key columns have different types (${manyCol.type} and ${oneCol.type}); rows will not match.`);
    if (manyCol && !manyCol.hidden) add("hide-foreign-keys", "info", `${r.many.table}[${r.many.column}]`, "Foreign keys on the many side are for relationships, not for people; hide the column so reports use the dimension's attribute.");
    if (r.active === false && !(def.measures ?? []).some((m) => /USERELATIONSHIP/i.test(m.expression))) add("unused-inactive-relationship", "warning", name, "The relationship is inactive and no measure activates it with USERELATIONSHIP.");
  }

  const dateTables = def.tables.filter((t) => t.dateColumn);
  if (!def.dateTable && dateTables.length === 0 && def.tables.some((t) => t.columns.some((c) => c.type === "date"))) add("mark-date-table", "warning", "(model)", "No table is marked as the date table, so time-intelligence functions may not reach back across a month filter.");

  for (const m of def.measures ?? []) {
    if (!m.format && !m.formatExpression) add("measure-format", "info", `[${m.name}]`, "Give the measure a format string so every visual shows it the same way.");
    if (!m.description) add("measure-description", "info", `[${m.name}]`, "Add a description: it is shown when someone hovers over the measure.");
    let ast: Node | null = null;
    try {
      ast = parseExpression(m.expression);
    } catch (e) {
      add("measure-syntax", "error", `[${m.name}]`, (e as Error).message);
    }
    if (ast) {
      walk(ast, (n) => {
        if (n.t === "bin" && n.op === "/" && !(n.b.t === "num" && n.b.v !== 0)) add("use-divide", "warning", `[${m.name}]`, "Use DIVIDE(a, b) instead of a / b: it returns blank instead of Infinity or an error when b is 0 or blank.");
        if (n.t === "call" && n.name === "IFERROR") add("avoid-iferror", "info", `[${m.name}]`, "IFERROR hides real problems and is slow; test the cause (DIVIDE, ISBLANK) instead.");
      });
    }
  }

  const names = new Map<string, number>();
  for (const m of def.measures ?? []) names.set(m.name.toLowerCase(), (names.get(m.name.toLowerCase()) ?? 0) + 1);
  for (const [n, count] of names) if (count > 1) add("duplicate-measure", "error", `[${n}]`, "Two measures have the same name.");
  for (const t of def.tables) for (const c of t.columns) if (names.has(c.name.toLowerCase())) add("measure-column-clash", "error", `${t.name}[${c.name}]`, "A column has the same name as a measure; references would be ambiguous.");

  for (const c of def.calculatedColumns ?? []) {
    try {
      const ast = parseExpression(c.expression);
      let aggregate = false;
      walk(ast, (n) => {
        if (n.t === "call" && /^(SUM|AVERAGE|COUNT|COUNTROWS|CALCULATE|SUMX|AVERAGEX)$/.test(n.name)) aggregate = true;
      });
      if (aggregate) add("calculated-column-aggregates", "warning", `${c.table}[${c.name}]`, "A calculated column that aggregates other rows is worked out once at refresh and does not follow the filters; it is probably meant to be a measure.");
    } catch (e) {
      add("column-syntax", "error", `${c.table}[${c.name}]`, (e as Error).message);
    }
  }

  for (const t of def.tables) {
    for (const c of t.columns) {
      if (c.type === "number" && /(^|_)(id|key)$/i.test(c.name) && c.summarizeBy !== "none" && !c.hidden) add("dont-summarize-ids", "info", `${t.name}[${c.name}]`, "A numeric id would be added up by a visual; set 'summarize by' to none.");
    }
  }
  if ((def.measures ?? []).length > 0 && !def.discourageImplicitMeasures) add("discourage-implicit-measures", "info", "(model)", "Implicit measures are on: a column dropped on a visual is aggregated without a measure to reuse or document.");
  return out;
}
