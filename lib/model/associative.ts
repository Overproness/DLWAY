// The associative model (Qlik): select something and every other value in the model is told apart as selected (green), still possible given the selection (white) or excluded (grey). A selection spreads
// along the relationships in both directions, reaching each table by the first path found (not back along the way it came, which would throw away what the first table already allowed), so a selection on a
// customer region reaches the products those customers bought through the orders between them.

import type { Cell } from "./types";
import { columnMask, pushFilter, type Mask } from "./dax/context";
import { norm } from "./dax/value";
import type { Model } from "./model";

export interface Selection {
  table: string;
  column: string;
  values: Cell[];
}

/** Qlik's four states: selected (green), possible (white), alternative (light grey: a value of a field that has a selection, which another selection could have picked) and excluded (dark grey). */
export type AssociativeState = "selected" | "possible" | "alternative" | "excluded";
/** The visible rows of each table (lower-cased name) after the selections spread. */
function spread(model: Model, selections: Selection[]): Map<string, Mask | null> {
  const vis = new Map<string, Mask | null>();
  for (const s of selections) {
    const col = model.column(s.table, s.column);
    const mask = columnMask(col, new Set(s.values.map(norm)));
    const have = vis.get(col.table.lower);
    vis.set(col.table.lower, have ? have.map((v, i) => v & mask[i]) as unknown as Mask : mask);
  }
  const seen = new Set(vis.keys());
  const queue = [...seen];
  const rels = model.relationships();
  while (queue.length) {
    const at = queue.shift() as string;
    for (const rel of rels) {
      const one = rel.one.table;
      const many = rel.many.table;
      let next: string | null = null;
      if (one.lower === at && !seen.has(many.lower)) {
        pushFilter(model, vis, rel, one, many, true);
        next = many.lower;
      } else if (many.lower === at && !seen.has(one.lower)) {
        pushFilter(model, vis, rel, many, one, false);
        next = one.lower;
      }
      if (next) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return vis;
}

/** The values of a column that are possible given the selections. */
function possibleValues(model: Model, selections: Selection[], target: { table: string; column: string }): Set<Cell> {
  const vis = spread(model, selections);
  const table = model.table(target.table);
  const values = model.valuesOf(model.column(target.table, target.column));
  const mask = vis.get(table.lower) ?? null;
  const out = new Set<Cell>();
  for (let i = 0; i < table.n; i++) if (!mask || mask[i]) out.add(norm(values[i]));
  return out;
}

/** The state of every value of one column, given the selections made anywhere in the model. */
export function associativeStates(model: Model, selections: Selection[], target: { table: string; column: string }): { value: Cell; state: AssociativeState }[] {
  const same = (s: Selection): boolean => s.table.toLowerCase() === target.table.toLowerCase() && s.column.toLowerCase() === target.column.toLowerCase();
  const possible = possibleValues(model, selections, target);
  const ownSelections = selections.filter(same);
  // Without its own selection, what the field would show: the values that the others' selections leave possible.
  const withoutOwn = ownSelections.length ? possibleValues(model, selections.filter((s) => !same(s)), target) : possible;
  const selected = new Set<Cell>(ownSelections.flatMap((s) => s.values.map(norm)));
  const values = model.valuesOf(model.column(target.table, target.column));
  const seen = new Map<Cell, Cell>();
  for (const v of values) if (!seen.has(norm(v))) seen.set(norm(v), v);
  return [...seen.entries()].map(([key, value]) => ({
    value,
    state: selected.has(key) ? "selected" : ownSelections.length ? (withoutOwn.has(key) ? "alternative" : "excluded") : possible.has(key) ? "possible" : "excluded",
  }));
}
