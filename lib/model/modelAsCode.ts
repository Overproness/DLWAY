// The model as text that diffs in git: a canonical JSON of its definition (data left out) that reads back to the same model, and a TMDL-style listing for people who review a model change the way they
// review code. The JSON is the file the tool reads; the TMDL listing is for reading.

import type { ModelDefinition, ModelTable } from "./types";

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, sortKeys(v)]));
  return value;
}

/** A table's structure without its rows. */
function structureOf(t: ModelTable): Omit<ModelTable, "columns" | "rowCount"> & { columns: Omit<ModelTable["columns"][number], "values">[] } {
  const { rowCount: _rows, ...table } = t;
  void _rows;
  return { ...table, columns: t.columns.map(({ values: _values, ...rest }) => { void _values; return rest; }) };
}

/** The definition as canonical JSON: keys in order, tables without their data, so a change to the model is a small diff. */
export function modelToCode(def: ModelDefinition): string {
  return JSON.stringify(sortKeys({ ...def, tables: def.tables.map(structureOf) }), null, 2) + "\n";
}

/** Reads what modelToCode wrote. The tables come back with no rows: the data is bound again by the person (or by the refresh). */
export function modelFromCode(text: string): ModelDefinition {
  const raw = JSON.parse(text) as ModelDefinition;
  return { ...raw, tables: raw.tables.map((t) => ({ ...t, rowCount: 0, columns: t.columns.map((c) => ({ ...c, values: [] })) })) };
}

const q = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/** A TMDL-style listing: `table Orders`, `column order_id`, `measure Sales = …`, `relationship …`. For reading and review. */
export function modelToTmdl(def: ModelDefinition): string {
  const out: string[] = [`model ${q(def.name ?? "Model")}`];
  if (def.countRowsOfNothing === "zero") out.push("\tannotation countRowsOfNothing = zero");
  out.push("");
  for (const t of def.tables) {
    out.push(`table ${q(t.name)}`);
    if (t.description) out.push(`\t/// ${t.description}`);
    if (t.dateColumn) out.push(`\tdataCategory: Time`);
    for (const c of t.columns) {
      out.push(`\tcolumn ${q(c.name)}`, `\t\tdataType: ${c.type === "number" ? "double" : c.type === "date" ? "dateTime" : c.type === "boolean" ? "boolean" : "string"}`);
      if (c.isKey) out.push("\t\tisKey");
      if (c.hidden) out.push("\t\tisHidden");
      if (c.format) out.push(`\t\tformatString: ${c.format}`);
      if (c.sortByColumn) out.push(`\t\tsortByColumn: ${q(c.sortByColumn)}`);
      if (c.summarizeBy) out.push(`\t\tsummarizeBy: ${c.summarizeBy}`);
      if (c.dataCategory) out.push(`\t\tdataCategory: ${c.dataCategory}`);
    }
    for (const m of (def.measures ?? []).filter((x) => x.table === t.name)) out.push(...measureLines(m));
    for (const h of (def.hierarchies ?? []).filter((x) => x.table === t.name)) {
      out.push(`\thierarchy ${q(h.name)}`);
      h.levels.forEach((l) => out.push(`\t\tlevel ${q(l)}`, `\t\t\tcolumn: ${q(l)}`));
    }
    out.push("");
  }
  const loose = (def.measures ?? []).filter((m) => !m.table || !def.tables.some((t) => t.name === m.table));
  if (loose.length) {
    out.push("table _Measures");
    for (const m of loose) out.push(...measureLines(m));
    out.push("");
  }
  for (const t of def.calculatedTables ?? []) out.push(`table ${q(t.name)}`, `\tpartition ${q(t.name)} = calculated`, `\t\tsource = ${t.expression}`, "");
  def.relationships.forEach((r, i) => {
    out.push(`relationship ${r.id ?? `rel${i + 1}`}`, `\tfromColumn: ${q(r.many.table)}.${q(r.many.column)}`, `\ttoColumn: ${q(r.one.table)}.${q(r.one.column)}`);
    if (r.crossFilter === "both") out.push("\tcrossFilteringBehavior: bothDirections");
    if (r.active === false) out.push("\tisActive: false");
    if (r.cardinality && r.cardinality !== "many-to-one") out.push(`\ttoCardinality: ${r.cardinality}`);
    out.push("");
  });
  for (const g of def.calculationGroups ?? []) {
    out.push(`table ${q(g.name)}`, `\tcalculationGroup`);
    for (const item of g.items) out.push(`\t\tcalculationItem ${q(item.name)} = ${item.expression}`);
    out.push("");
  }
  for (const r of def.roles ?? []) {
    out.push(`role ${q(r.name)}`, "\tmodelPermission: read");
    if (r.liftWhenAllRowsPass) out.push("\tannotation liftWhenAllRowsPass = true");
    for (const f of r.tableFilters) out.push(`\ttablePermission ${q(f.table)} = ${f.expression}`);
    out.push("");
  }
  return out.join("\n");
}

function measureLines(m: { name: string; expression: string; format?: string; description?: string; displayFolder?: string }): string[] {
  const lines: string[] = [];
  if (m.description) lines.push(`\t/// ${m.description}`);
  lines.push(`\tmeasure ${q(m.name)} = ${m.expression.includes("\n") ? "```\n" + m.expression + "\n\t\t```" : m.expression}`);
  if (m.format) lines.push(`\t\tformatString: ${m.format}`);
  if (m.displayFolder) lines.push(`\t\tdisplayFolder: ${m.displayFolder}`);
  return lines;
}
