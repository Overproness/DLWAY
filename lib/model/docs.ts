// The model written out for people: tables and columns, relationships, measures with their formulas and descriptions, hierarchies, calculation groups and roles, as Markdown (P07.S104).

import type { ModelDefinition } from "./types";

const cell = (s: string | undefined): string => (s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");

export function modelDocumentation(def: ModelDefinition): string {
  const out: string[] = [`# ${def.name ?? "Semantic model"}`, ""];
  out.push(`${def.tables.length} tables, ${def.relationships.length} relationships, ${(def.measures ?? []).length} measures.`, "");

  out.push("## Tables", "");
  for (const t of def.tables) {
    out.push(`### ${t.name}${t.hidden ? " (hidden)" : ""}`, "");
    if (t.description) out.push(t.description, "");
    out.push("| Column | Type | Notes |", "|---|---|---|");
    for (const c of t.columns) {
      const notes = [c.isKey ? "key" : "", c.hidden ? "hidden" : "", c.description ?? "", c.sortByColumn ? `sorted by ${c.sortByColumn}` : "", c.dataCategory ? `category ${c.dataCategory}` : "", c.summarizeBy ? `summarize: ${c.summarizeBy}` : ""].filter(Boolean).join("; ");
      out.push(`| ${cell(c.name)} | ${c.type} | ${cell(notes)} |`);
    }
    out.push("");
  }
  const calculated = def.calculatedTables ?? [];
  if (calculated.length) {
    out.push("### Calculated tables", "");
    for (const t of calculated) out.push(`- **${t.name}** = \`${cell(t.expression)}\``);
    out.push("");
  }
  const cols = def.calculatedColumns ?? [];
  if (cols.length) {
    out.push("### Calculated columns", "");
    for (const c of cols) out.push(`- **${c.table}[${c.name}]** = \`${cell(c.expression)}\``);
    out.push("");
  }

  const grouped = def.groups ?? [];
  const binned = def.bins ?? [];
  if (grouped.length || binned.length) {
    out.push("### Groups and bins", "");
    for (const g of grouped) out.push(`- **${g.table}[${g.name}]** groups ${g.table}[${g.column}]: ${g.groups.map((x) => `${x.name} (${x.members.join(", ")})`).join("; ")}${g.other === null ? "" : `; the rest is ${g.other ?? "Other"}`}`);
    for (const b of binned) out.push(`- **${b.table}[${b.name}]** cuts ${b.table}[${b.column}] into bins of ${b.size}${b.start ? ` from ${b.start}` : ""}`);
    out.push("");
  }

  const explores = def.explores ?? [];
  if (explores.length) {
    out.push("## Explores", "");
    for (const e of explores) out.push(`- **${e.name}**${e.description ? `: ${e.description}` : ""} — ${e.base}${e.joins.map((j) => `, ${j.table}${j.relationship ? ` (by ${j.relationship})` : ""}`).join("")}`);
    out.push("");
  }

  out.push("## Relationships", "", "| From (many) | To (one) | Cardinality | Filter direction | Active |", "|---|---|---|---|---|");
  for (const r of def.relationships) out.push(`| ${r.many.table}[${r.many.column}] | ${r.one.table}[${r.one.column}] | ${r.cardinality ?? "many-to-one"} | ${r.crossFilter ?? "single"} | ${r.active === false ? "no" : "yes"} |`);
  out.push("");

  const measures = def.measures ?? [];
  if (measures.length) {
    out.push("## Measures", "");
    const folders = [...new Set(measures.map((m) => m.displayFolder ?? ""))].sort();
    for (const folder of folders) {
      if (folder) out.push(`### ${folder}`, "");
      for (const m of measures.filter((x) => (x.displayFolder ?? "") === folder)) {
        out.push(`#### ${m.name}${m.hidden ? " (hidden)" : ""}`, "");
        if (m.description) out.push(m.description, "");
        out.push("```dax", m.expression, "```");
        const facts = [m.format ? `format \`${m.format}\`` : "", m.synonyms?.length ? `also called ${m.synonyms.join(", ")}` : "", m.table ? `shown in ${m.table}` : ""].filter(Boolean).join(" · ");
        if (facts) out.push("", facts);
        out.push("");
      }
    }
  }

  const hierarchies = def.hierarchies ?? [];
  if (hierarchies.length) {
    out.push("## Hierarchies", "");
    for (const h of hierarchies) out.push(`- **${h.table} › ${h.name}**: ${h.levels.join(" › ")}`);
    out.push("");
  }
  const groups = def.calculationGroups ?? [];
  if (groups.length) {
    out.push("## Calculation groups", "");
    for (const g of groups) {
      out.push(`### ${g.name}`, "");
      for (const i of g.items) out.push(`- **${i.name}**: \`${cell(i.expression)}\``);
      out.push("");
    }
  }
  const roles = def.roles ?? [];
  if (roles.length) {
    out.push("## Security roles", "");
    for (const r of roles) {
      out.push(`### ${r.name}`, "");
      for (const f of r.tableFilters) out.push(`- ${f.table}: \`${cell(f.expression)}\``);
      if (r.hidden?.length) out.push(`- hidden: ${r.hidden.join(", ")}`);
      out.push("");
    }
  }
  return out.join("\n");
}
