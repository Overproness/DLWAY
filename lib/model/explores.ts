// Explores: a curated view of the model for one kind of question, the way a Looker explore or a view definition is. An explore names the table the questions are about and the tables joined to it — and the relationship each
// is reached through, so that "Orders by order date" and "Shipments by ship date" are the same two tables joined by two different paths. A question asked in an explore can only touch its tables and goes only along its joins.
// The explore is a model of its own, made from the definition (the data is shared, not copied). It never loosens security: a role that filters a table the explore leaves out is a problem, not a silent gap.
import { SemanticModel } from "./semantic";
import { validateDax } from "./validate";
import type { ExploreDef, ModelDefinition, RelationshipDef } from "./types";

export class ExploreError extends Error {}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** A table of the model: one with its own rows, or one worked out by a formula (a Date table made with CALENDAR). */
const tableOf = (def: ModelDefinition, name: string): { name: string } | undefined => def.tables.find((t) => same(t.name, name)) ?? (def.calculatedTables ?? []).find((t) => same(t.name, name));
const idOf = (r: RelationshipDef, i: number): string => r.id ?? `rel${i + 1}`;

/** What is wrong with an explore, as sentences: a table that is not in the model, a relationship that does not join the table, a table nothing in the explore reaches, a role that filters a table left out. */
export function exploreProblems(def: ModelDefinition, explore: ExploreDef): string[] {
  const out: string[] = [];
  if (!tableOf(def, explore.base)) return [`The explore ${explore.name} is about ${explore.base}, which is not a table of the model.`];
  const included = [explore.base, ...explore.joins.map((j) => j.table)];
  for (const j of explore.joins) {
    if (!tableOf(def, j.table)) out.push(`The explore ${explore.name} joins ${j.table}, which is not a table of the model.`);
    else if (j.relationship) {
      const rel = def.relationships.find((r, i) => same(idOf(r, i), j.relationship!));
      if (!rel) out.push(`The explore ${explore.name} joins ${j.table} by the relationship ${j.relationship}, which the model does not have.`);
      else if (!same(rel.many.table, j.table) && !same(rel.one.table, j.table)) out.push(`The relationship ${j.relationship} does not join ${j.table}.`);
      else {
        const other = same(rel.many.table, j.table) ? rel.one.table : rel.many.table;
        if (!included.some((t) => same(t, other))) out.push(`The relationship ${j.relationship} joins ${j.table} to ${other}, which the explore ${explore.name} leaves out.`);
      }
    }
  }
  // every table is joined to another table of the explore by some relationship
  for (const table of included) {
    if (same(table, explore.base) || !tableOf(def, table)) continue;
    const joined = def.relationships.some((r) => (same(r.many.table, table) && included.some((t) => same(t, r.one.table) && !same(t, table))) || (same(r.one.table, table) && included.some((t) => same(t, r.many.table) && !same(t, table))));
    if (!joined) out.push(`${table} is not joined to anything else in the explore ${explore.name}.`);
  }
  for (const role of def.roles ?? []) {
    for (const f of role.tableFilters) if (!included.some((t) => same(t, f.table))) out.push(`The role ${role.name} filters ${f.table}, which the explore ${explore.name} leaves out, so the explore could show what the role must not see.`);
  }
  return out;
}

/** The model definition an explore is: its tables, the joins it names made the active ones (the other relationships between the same two tables made inactive), the measures that can be worked out from its tables. */
export function exploreDefinition(def: ModelDefinition, name: string): ModelDefinition {
  const explore = (def.explores ?? []).find((e) => same(e.name, name));
  if (!explore) throw new ExploreError(`The model has no explore called ${name}.`);
  const problems = exploreProblems(def, explore);
  if (problems.length > 0) throw new ExploreError(problems[0]);
  const included = new Set([explore.base, ...explore.joins.map((j) => j.table)].map((t) => t.toLowerCase()));
  const chosen = new Set(explore.joins.filter((j) => j.relationship).map((j) => j.relationship!.toLowerCase()));
  const inside = (r: RelationshipDef) => included.has(r.many.table.toLowerCase()) && included.has(r.one.table.toLowerCase());
  const pairOf = (r: RelationshipDef) => [r.many.table.toLowerCase(), r.one.table.toLowerCase()].sort().join("|");
  // a pair of tables with a relationship named is joined by that one alone
  const pairsChosen = new Set(def.relationships.filter((r, i) => chosen.has(idOf(r, i).toLowerCase())).map(pairOf));
  const relationships = def.relationships
    .map((r, i): RelationshipDef => ({ ...r, id: idOf(r, i) }))
    .filter(inside)
    .map((r) => (pairsChosen.has(pairOf(r)) ? { ...r, active: chosen.has(r.id!.toLowerCase()) } : r));
  const narrowed: ModelDefinition = {
    ...def,
    name: `${def.name ?? "Model"} › ${explore.name}`,
    tables: def.tables.filter((t) => included.has(t.name.toLowerCase())),
    relationships,
    calculatedColumns: (def.calculatedColumns ?? []).filter((c) => included.has(c.table.toLowerCase())),
    groups: (def.groups ?? []).filter((g) => included.has(g.table.toLowerCase())),
    bins: (def.bins ?? []).filter((b) => included.has(b.table.toLowerCase())),
    hierarchies: (def.hierarchies ?? []).filter((h) => included.has(h.table.toLowerCase())),
    calculatedTables: (def.calculatedTables ?? []).filter((t) => included.has(t.name.toLowerCase())),
    perspectives: undefined,
    aggregations: undefined,
    refreshPolicies: undefined,
    explores: undefined,
    measures: [],
  };
  // the measures: those the explore names, or every measure that can be worked out from its tables
  const wanted = explore.measures?.map((m) => m.toLowerCase());
  const measures = (def.measures ?? []).filter((m) => (wanted ? wanted.includes(m.name.toLowerCase()) : validateDax({ ...narrowed, measures: def.measures }, m.expression).ok));
  return { ...narrowed, measures, ...(def.dateTable && included.has(def.dateTable.table.toLowerCase()) ? {} : { dateTable: undefined }) };
}

/** The model an explore is, over the same data. */
export function exploreOf(model: SemanticModel, name: string): SemanticModel {
  return new SemanticModel(exploreDefinition(model.def, name), { today: model.model.options.today, user: model.model.options.user });
}
