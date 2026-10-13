// Calculations on the cells of a table or matrix after it is drawn: running totals, differences, percent of total, rank, moving averages, lookups, the quick table calculations of Tableau, the "Show values as" of an
// Excel PivotTable and the visual calculations of Power BI.
//
// The mechanic they share is addressing and partitioning. A calculation reads the cells in some order (its ADDRESSING: down the rows, across the columns, down then across…) and restarts wherever the cells belong to a
// different PARTITION. "Compute using" chooses which dimensions are the addressing; every other dimension of the view splits the partitions.

import { compareCells } from "./dax/value";
import type { Cell } from "./types";
import { percentileInc } from "../stats/descriptive";

type Num = number | null;

/** A matrix: row dimensions down the side, column dimensions across the top, one number in each cell. With no column dimension there is one column; with no row dimension, one row. */
export interface Viz {
  rowDims: string[];
  colDims: string[];
  /** Header tuples in display order: one member for each dimension. */
  rowMembers: Cell[][];
  colMembers: Cell[][];
  /** cells[row][column]. */
  cells: Num[][];
  /** false for a cell that is hidden (a table-calculation filter): hidden cells are still counted by the calculations. */
  visible?: boolean[][];
}

export type Direction = "across" | "down" | "across-then-down" | "down-then-across";

export type Using =
  | { kind: "table"; direction: Direction }
  | { kind: "pane"; direction: Direction }
  | { kind: "cell" }
  /** The calculation moves along these dimensions in this order (the first changes slowest); everything else splits partitions. */
  | { kind: "dimensions"; dimensions: string[] };

export interface Addressing {
  /** Dimensions the calculation runs along, slowest first. */
  addressing: string[];
  /** The dimensions that split the cells into separate runs. */
  partition: string[];
}

export function resolveUsing(viz: Pick<Viz, "rowDims" | "colDims">, using: Using, restartEvery: string[] = []): Addressing {
  const all = [...viz.rowDims, ...viz.colDims];
  let addressing: string[];
  switch (using.kind) {
    case "cell":
      addressing = [];
      break;
    case "dimensions":
      addressing = using.dimensions.filter((d) => all.includes(d));
      break;
    case "table":
      addressing = using.direction === "across" ? [...viz.colDims] : using.direction === "down" ? [...viz.rowDims] : using.direction === "across-then-down" ? [...viz.rowDims, ...viz.colDims] : [...viz.colDims, ...viz.rowDims];
      break;
    case "pane": {
      const innerRow = viz.rowDims.slice(-1);
      const innerCol = viz.colDims.slice(-1);
      addressing = using.direction === "across" ? innerCol : using.direction === "down" ? innerRow : using.direction === "across-then-down" ? [...innerRow, ...innerCol] : [...innerCol, ...innerRow];
      break;
    }
  }
  // "Restarting every": the calculation starts over at each member of these dimensions, which therefore split partitions rather than being walked along.
  addressing = addressing.filter((d) => !restartEvery.includes(d));
  return { addressing, partition: all.filter((d) => !addressing.includes(d)) };
}

/** The members of a dimension in the order the view shows them. */
function memberOrder(viz: Viz, dim: string): Cell[] {
  const ri = viz.rowDims.indexOf(dim);
  const members = ri >= 0 ? viz.rowMembers.map((m) => m[ri]) : viz.colMembers.map((m) => m[viz.colDims.indexOf(dim)]);
  const seen = new Set<string>();
  const out: Cell[] = [];
  for (const m of members) {
    const k = JSON.stringify(m);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(m);
    }
  }
  return out;
}

interface Pos {
  r: number;
  c: number;
}

/** The cells grouped into partitions, each in addressing order. */
function runs(viz: Viz, addr: Addressing, sort?: { dimension: string; direction: "asc" | "desc" }[]): Pos[][] {
  const memberAt = (r: number, c: number, dim: string): Cell => {
    const ri = viz.rowDims.indexOf(dim);
    return ri >= 0 ? viz.rowMembers[r][ri] : viz.colMembers[c][viz.colDims.indexOf(dim)];
  };
  const orders = new Map<string, Map<string, number>>();
  for (const dim of addr.addressing) {
    let members = memberOrder(viz, dim);
    const s = sort?.find((x) => x.dimension === dim);
    if (s) members = [...members].sort((a, b) => (s.direction === "desc" ? -1 : 1) * compareCells(a, b));
    orders.set(dim, new Map(members.map((m, i) => [JSON.stringify(m), i])));
  }
  const groups = new Map<string, Pos[]>();
  for (let r = 0; r < viz.rowMembers.length; r++) {
    for (let c = 0; c < viz.colMembers.length; c++) {
      const key = JSON.stringify(addr.partition.map((d) => memberAt(r, c, d)));
      const g = groups.get(key);
      if (g) g.push({ r, c });
      else groups.set(key, [{ r, c }]);
    }
  }
  const rank = (p: Pos, dim: string): number => orders.get(dim)?.get(JSON.stringify(memberAt(p.r, p.c, dim))) ?? 0;
  for (const g of groups.values()) {
    g.sort((a, b) => {
      for (const dim of addr.addressing) {
        const d = rank(a, dim) - rank(b, dim);
        if (d) return d;
      }
      return 0;
    });
  }
  return [...groups.values()];
}

// ---- calculations on one run of values ---------------------------------------------------------------------------------------------------------------

const nums = (xs: Num[]): number[] => xs.filter((x): x is number => x !== null);
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]): number => sum(xs) / xs.length;
const variance = (xs: number[], sample: boolean): Num => (xs.length - (sample ? 1 : 0) <= 0 ? null : xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - (sample ? 1 : 0)));
const median = (xs: number[]): Num => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export type RankKind = "competition" | "modified" | "dense" | "unique" | "percentile";

function rank(values: Num[], kind: RankKind, descending: boolean): Num[] {
  const present = values.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
  const sorted = [...present].sort((a, b) => (descending ? b.v - a.v : a.v - b.v) || a.i - b.i);
  const out: Num[] = values.map(() => null);
  const distinct = [...new Set(sorted.map((x) => x.v))];
  sorted.forEach((x, pos) => {
    const first = sorted.findIndex((y) => y.v === x.v);
    const last = sorted.length - 1 - [...sorted].reverse().findIndex((y) => y.v === x.v);
    switch (kind) {
      case "competition":
        out[x.i] = first + 1;
        break;
      case "modified":
        out[x.i] = last + 1;
        break;
      case "dense":
        out[x.i] = distinct.indexOf(x.v) + 1;
        break;
      case "unique":
        out[x.i] = pos + 1;
        break;
      case "percentile":
        out[x.i] = sorted.length <= 1 ? 0 : 1 - first / (sorted.length - 1);
        break;
    }
  });
  return out;
}

export type CalcFunction =
  | { fn: "running"; agg: "sum" | "avg" | "min" | "max" | "count" }
  | { fn: "window"; agg: "sum" | "avg" | "min" | "max" | "median" | "count" | "stdev" | "stdevp" | "var" | "varp" | "percentile"; from: number; to: number; percentile?: number; /** Null when the window has fewer cells than asked for, as a strict moving average does. */ strict?: boolean }
  | { fn: "lookup"; offset: number }
  /** The first or last value of the run, on every cell of it. */
  | { fn: "value-at"; position: "first" | "last" }
  | { fn: "previous-value"; initial: number | "first"; step: (previous: number, current: Num, index: number) => Num }
  | { fn: "total" }
  | { fn: "index" }
  | { fn: "size" }
  | { fn: "first" }
  | { fn: "last" }
  | { fn: "rank"; kind: RankKind; descending?: boolean }
  | { fn: "difference"; from: "previous" | "next" | "first" | "last" }
  | { fn: "percent-difference"; from: "previous" | "next" | "first" | "last" }
  | { fn: "percent-of-total" }
  | { fn: "moving-average"; previous: number; next: number; includeCurrent?: boolean; strict?: boolean }
  | { fn: "compound-growth" }
  | { fn: "year-over-year"; periodsPerYear: number }
  | { fn: "cumulative-share" };

function window(xs: Num[], i: number, from: number, to: number): { cells: Num[]; complete: boolean } {
  const lo = i + from;
  const hi = i + to;
  const cells: Num[] = [];
  for (let k = Math.max(lo, 0); k <= Math.min(hi, xs.length - 1); k++) cells.push(xs[k]);
  return { cells, complete: lo >= 0 && hi <= xs.length - 1 };
}

function aggregate(agg: string, cells: Num[], percentile?: number): Num {
  const xs = nums(cells);
  switch (agg) {
    case "count":
      return xs.length;
    case "sum":
      return xs.length ? sum(xs) : null;
    case "avg":
      return xs.length ? mean(xs) : null;
    case "min":
      return xs.length ? Math.min(...xs) : null;
    case "max":
      return xs.length ? Math.max(...xs) : null;
    case "median":
      return median(xs);
    case "stdev":
      return xs.length > 1 ? Math.sqrt(variance(xs, true) as number) : null;
    case "stdevp":
      return xs.length ? Math.sqrt(variance(xs, false) as number) : null;
    case "var":
      return variance(xs, true);
    case "varp":
      return variance(xs, false);
    case "percentile":
      return xs.length ? percentileInc([...xs].sort((a, b) => a - b), percentile ?? 0.5) : null;
    default:
      return null;
  }
}

/** One calculation over one run of cells. */
export function calculateRun(values: Num[], f: CalcFunction): Num[] {
  const n = values.length;
  switch (f.fn) {
    case "running":
      return values.map((_, i) => aggregate(f.agg, values.slice(0, i + 1)));
    case "window":
      return values.map((_, i) => {
        const w = window(values, i, f.from, f.to);
        return f.strict && !w.complete ? null : aggregate(f.agg, w.cells, f.percentile);
      });
    case "lookup":
      return values.map((_, i) => values[i + f.offset] ?? null);
    case "previous-value": {
      // Each cell is worked out from the one before it; the first has the initial value (or its own value) before it.
      const out: Num[] = [];
      values.forEach((v, i) => {
        const prev: Num = i === 0 ? (f.initial === "first" ? v : f.initial) : out[i - 1];
        out.push(prev === null ? null : f.step(prev, v, i));
      });
      return out;
    }
    case "value-at":
      return values.map(() => (f.position === "first" ? values[0] : values[n - 1]) ?? null);
    case "total": {
      const t = nums(values).length ? sum(nums(values)) : null;
      return values.map(() => t);
    }
    case "index":
      return values.map((_, i) => i + 1);
    case "size":
      return values.map(() => n);
    case "first":
      return values.map((_, i) => -i);
    case "last":
      return values.map((_, i) => n - 1 - i);
    case "rank":
      return rank(values, f.kind, f.descending ?? true);
    case "difference":
    case "percent-difference":
      return values.map((v, i) => {
        const base = f.from === "previous" ? values[i - 1] : f.from === "next" ? values[i + 1] : f.from === "first" ? values[0] : values[n - 1];
        if (v === null || base === null || base === undefined) return null;
        if (f.fn === "difference") return v - base;
        return base === 0 ? null : (v - base) / Math.abs(base);
      });
    case "percent-of-total": {
      const t = sum(nums(values));
      return values.map((v) => (v === null || t === 0 ? null : v / t));
    }
    case "moving-average":
      return values.map((_, i) => {
        const lo = i - f.previous;
        const hi = i + f.next;
        if (f.strict && (lo < 0 || hi > n - 1)) return null;
        const cells: Num[] = [];
        for (let k = Math.max(lo, 0); k <= Math.min(hi, n - 1); k++) if (k !== i || f.includeCurrent !== false) cells.push(values[k]);
        return aggregate("avg", cells);
      });
    case "compound-growth":
      return values.map((v, i) => {
        const first = values[0];
        return i === 0 || v === null || first === null || first === 0 || v / first < 0 ? null : Math.pow(v / first, 1 / i) - 1;
      });
    case "year-over-year":
      return values.map((v, i) => {
        const prior = values[i - f.periodsPerYear];
        return v === null || prior === null || prior === undefined || prior === 0 ? null : (v - prior) / Math.abs(prior);
      });
    case "cumulative-share": {
      const t = sum(nums(values));
      let run = 0;
      return values.map((v) => {
        run += v ?? 0;
        return t === 0 ? null : run / t;
      });
    }
  }
}

export interface TableCalc {
  calc: CalcFunction;
  using: Using;
  /** Start over at every member of these dimensions. */
  restartEvery?: string[];
  /** The order along an addressing dimension, when not the order shown. */
  sort?: { dimension: string; direction: "asc" | "desc" }[];
}

/** Applies one calculation to the cells of a view. */
export function applyTableCalc(viz: Viz, spec: TableCalc): Viz {
  const addr = resolveUsing(viz, spec.using, spec.restartEvery);
  const out = viz.cells.map((row) => row.map(() => null as Num));
  for (const run of runs(viz, addr, spec.sort)) {
    const result = calculateRun(run.map((p) => viz.cells[p.r][p.c]), spec.calc);
    run.forEach((p, i) => {
      out[p.r][p.c] = result[i];
    });
  }
  return { ...viz, cells: out };
}

/** Calculations stacked: each one reads the result of the one before (a secondary calculation, or nested ones with their own addressing). */
export function applyTableCalcs(viz: Viz, specs: TableCalc[]): Viz {
  return specs.reduce((v, spec) => applyTableCalc(v, spec), viz);
}

/** Hides the cells that fail a test after the calculation ran: the cells are still counted by the calculation, they are only not shown (Tableau's table-calculation filter). */
export function hideCells(viz: Viz, keep: (value: Num, row: Cell[], col: Cell[]) => boolean): Viz {
  return { ...viz, visible: viz.cells.map((row, r) => row.map((v, c) => keep(v, viz.rowMembers[r], viz.colMembers[c]))) };
}

// ---- building a view ---------------------------------------------------------------------------------------------------------------------------------

/** A view from flat rows (what a query gives): `rows` and `columns` name the fields that are the dimensions, `value` the one that is the number. Members are listed in ascending order unless `orders` gives one. */
export function vizFromRows(data: Record<string, Cell>[], layout: { rows: string[]; columns: string[]; value: string; orders?: Record<string, Cell[]> }): Viz {
  const tuple = (r: Record<string, Cell>, dims: string[]): Cell[] => dims.map((d) => r[d] ?? null);
  const order = (dims: string[], pick: (r: Record<string, Cell>) => Cell[]): Cell[][] => {
    const seen = new Map<string, Cell[]>();
    for (const r of data) {
      const t = pick(r);
      seen.set(JSON.stringify(t), t);
    }
    const rank = (dim: string, v: Cell): number => {
      const custom = layout.orders?.[dim];
      return custom ? custom.findIndex((x) => x === v) : 0;
    };
    return [...seen.values()].sort((a, b) => {
      for (let i = 0; i < dims.length; i++) {
        const d = layout.orders?.[dims[i]] ? rank(dims[i], a[i]) - rank(dims[i], b[i]) : compareCells(a[i], b[i]);
        if (d) return d;
      }
      return 0;
    });
  };
  const rowMembers = layout.rows.length ? order(layout.rows, (r) => tuple(r, layout.rows)) : [[]];
  const colMembers = layout.columns.length ? order(layout.columns, (r) => tuple(r, layout.columns)) : [[]];
  const rowIndex = new Map(rowMembers.map((m, i) => [JSON.stringify(m), i]));
  const colIndex = new Map(colMembers.map((m, i) => [JSON.stringify(m), i]));
  const cells: Num[][] = rowMembers.map(() => colMembers.map(() => null));
  for (const r of data) {
    const v = r[layout.value];
    const ri = rowIndex.get(JSON.stringify(tuple(r, layout.rows))) as number;
    const ci = colIndex.get(JSON.stringify(tuple(r, layout.columns))) as number;
    cells[ri][ci] = typeof v === "number" ? v : null;
  }
  return { rowDims: layout.rows, colDims: layout.columns, rowMembers, colMembers, cells };
}

// ---- Excel: Show values as ---------------------------------------------------------------------------------------------------------------------------

export type ShowValuesAs =
  | { mode: "grand-total" }
  | { mode: "column-total" }
  | { mode: "row-total" }
  /** % of the total of the parent in a field (the cells sharing every dimension above it). */
  | { mode: "parent-row-total"; field: string }
  | { mode: "parent-column-total"; field: string }
  | { mode: "parent-total"; field: string }
  | { mode: "difference-from"; field: string; item: "previous" | "next" | Cell }
  | { mode: "percent-difference-from"; field: string; item: "previous" | "next" | Cell }
  | { mode: "running-total-in"; field: string }
  | { mode: "percent-running-total-in"; field: string }
  | { mode: "rank-smallest-to-largest"; field: string }
  | { mode: "rank-largest-to-smallest"; field: string }
  | { mode: "index" };

/** What an Excel PivotTable shows for the same numbers under "Show Values As". */
export function showValuesAs(viz: Viz, spec: ShowValuesAs): Viz {
  const grand = sum(nums(viz.cells.flat()));
  const cellsOf = (fn: (r: number, c: number) => Num): Num[][] => viz.cells.map((row, r) => row.map((_, c) => fn(r, c)));
  const ratio = (v: Num, d: number): Num => (v === null || d === 0 ? null : v / d);
  const colTotal = (c: number): number => sum(nums(viz.cells.map((row) => row[c])));
  const rowTotal = (r: number): number => sum(nums(viz.cells[r]));
  switch (spec.mode) {
    case "grand-total":
      return { ...viz, cells: cellsOf((r, c) => ratio(viz.cells[r][c], grand)) };
    case "column-total":
      return { ...viz, cells: cellsOf((r, c) => ratio(viz.cells[r][c], colTotal(c))) };
    case "row-total":
      return { ...viz, cells: cellsOf((r, c) => ratio(viz.cells[r][c], rowTotal(r))) };
    case "parent-row-total":
    case "parent-column-total":
    case "parent-total": {
      // The parent total of a cell is the total of the cells that agree with it on every dimension above the field. For a parent of the rows or of the columns, the other axis stays as it is: the value is compared with its
      // parent's value in the same column (or the same row).
      const dims = spec.mode === "parent-row-total" ? viz.rowDims : spec.mode === "parent-column-total" ? viz.colDims : [...viz.rowDims, ...viz.colDims];
      const at = dims.indexOf(spec.field);
      if (at < 0) throw new Error(`"${spec.field}" is not a field of the view.`);
      const above = dims.slice(0, at);
      const memberAt = (r: number, c: number, d: string): Cell => (viz.rowDims.includes(d) ? viz.rowMembers[r][viz.rowDims.indexOf(d)] : viz.colMembers[c][viz.colDims.indexOf(d)]);
      const keyOf = (r: number, c: number): string =>
        JSON.stringify([above.map((d) => memberAt(r, c, d)), spec.mode === "parent-row-total" ? viz.colMembers[c] : spec.mode === "parent-column-total" ? viz.rowMembers[r] : null]);
      const totals = new Map<string, number>();
      viz.cells.forEach((row, r) => row.forEach((v, c) => totals.set(keyOf(r, c), (totals.get(keyOf(r, c)) ?? 0) + (v ?? 0))));
      return { ...viz, cells: cellsOf((r, c) => ratio(viz.cells[r][c], totals.get(keyOf(r, c)) ?? 0)) };
    }
    case "difference-from":
    case "percent-difference-from": {
      const kind = spec.item === "previous" || spec.item === "next" ? spec.item : null;
      const fixed = (r: number, c: number): number | null => {
        // The cell with the chosen item of the field, the other dimensions staying as they are.
        const rowAt = viz.rowDims.indexOf(spec.field);
        const colAt = viz.colDims.indexOf(spec.field);
        const ri = rowAt >= 0 ? viz.rowMembers.findIndex((m) => viz.rowMembers[r].every((x, k) => (k === rowAt ? m[k] === spec.item : m[k] === x))) : r;
        const ci = colAt >= 0 ? viz.colMembers.findIndex((m) => viz.colMembers[c].every((x, k) => (k === colAt ? m[k] === spec.item : m[k] === x))) : c;
        return ri < 0 || ci < 0 ? null : viz.cells[ri][ci];
      };
      const addr: Using = { kind: "dimensions", dimensions: [spec.field] };
      if (kind) return applyTableCalc(viz, { calc: { fn: spec.mode === "difference-from" ? "difference" : "percent-difference", from: kind }, using: addr });
      return { ...viz, cells: cellsOf((r, c) => {
        const v = viz.cells[r][c];
        const base = fixed(r, c);
        if (v === null || base === null) return null;
        return spec.mode === "difference-from" ? v - base : base === 0 ? null : (v - base) / Math.abs(base);
      }) };
    }
    case "running-total-in":
      return applyTableCalc(viz, { calc: { fn: "running", agg: "sum" }, using: { kind: "dimensions", dimensions: [spec.field] } });
    case "percent-running-total-in":
      return applyTableCalc(viz, { calc: { fn: "cumulative-share" }, using: { kind: "dimensions", dimensions: [spec.field] } });
    case "rank-smallest-to-largest":
      return applyTableCalc(viz, { calc: { fn: "rank", kind: "competition", descending: false }, using: { kind: "dimensions", dimensions: [spec.field] } });
    case "rank-largest-to-smallest":
      return applyTableCalc(viz, { calc: { fn: "rank", kind: "competition", descending: true }, using: { kind: "dimensions", dimensions: [spec.field] } });
    case "index":
      // (cell × grand total) / (row total × column total)
      return { ...viz, cells: cellsOf((r, c) => (viz.cells[r][c] === null || rowTotal(r) === 0 || colTotal(c) === 0 ? null : ((viz.cells[r][c] as number) * grand) / (rowTotal(r) * colTotal(c)))) };
  }
}

// ---- Power BI: visual calculations --------------------------------------------------------------------------------------------------------------------

export type Axis = "ROWS" | "COLUMNS" | "ROWS COLUMNS" | "COLUMNS ROWS";

const usingOfAxis = (axis: Axis): Using => ({ kind: "table", direction: axis === "ROWS" ? "down" : axis === "COLUMNS" ? "across" : axis === "ROWS COLUMNS" ? "down-then-across" : "across-then-down" });

/** The visual-calculation functions, over the axis a visual calculation names. */
export const VISUAL_CALCULATIONS = {
  RUNNINGSUM: (v: Viz, axis: Axis = "ROWS", reset?: string[]): Viz => applyTableCalc(v, { calc: { fn: "running", agg: "sum" }, using: usingOfAxis(axis), restartEvery: reset }),
  MOVINGAVERAGE: (v: Viz, window: number, axis: Axis = "ROWS", strict = true): Viz => applyTableCalc(v, { calc: { fn: "moving-average", previous: window - 1, next: 0, strict }, using: usingOfAxis(axis) }),
  PREVIOUS: (v: Viz, steps = 1, axis: Axis = "ROWS"): Viz => applyTableCalc(v, { calc: { fn: "lookup", offset: -steps }, using: usingOfAxis(axis) }),
  NEXT: (v: Viz, steps = 1, axis: Axis = "ROWS"): Viz => applyTableCalc(v, { calc: { fn: "lookup", offset: steps }, using: usingOfAxis(axis) }),
  FIRST: (v: Viz, axis: Axis = "ROWS"): Viz => applyTableCalc(v, { calc: { fn: "value-at", position: "first" }, using: usingOfAxis(axis) }),
  LAST: (v: Viz, axis: Axis = "ROWS"): Viz => applyTableCalc(v, { calc: { fn: "value-at", position: "last" }, using: usingOfAxis(axis) }),
} as const;
