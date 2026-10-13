// Functions that read whole columns, beyond the base set: LARGE, SMALL, QUARTILE, SLOPE, T.TEST, SUMIFS, NPV, IRR and the like. A column is written as [Column] and means that
// column over the rows in view (the whole table in a calculated column, a bar's rows in a chart). The engine gives each function its arguments as either a column's cells or a value
// worked out for the current row. Every function gives an empty cell (null) when its input cannot give an answer (too few numbers, a divisor of 0).
import * as s from "../../stats/descriptive";
import * as t from "../../stats/tests";
import { chiSquareRightTail } from "../../stats/distributions";
import { isBlank, numbersIn, toNumber } from "../values";
import { toMs } from "../textDate";
import * as fin from "./financial";
import { finite, text } from "./shared";

export type ColumnArg = { kind: "column"; name: string; cells: unknown[] } | { kind: "value"; value: unknown };

export interface ColumnFunction {
  /** Fewest and most arguments. */
  arity: [number, number];
  /** Whether the argument at this position (of `count`) is read as a column when it is written as [Column]. Default: every one. */
  columnAt?: (index: number, count: number) => boolean;
  run(args: ColumnArg[]): unknown;
}

const isColumn = (a: ColumnArg | undefined): a is Extract<ColumnArg, { kind: "column" }> => a?.kind === "column";
/** The numbers a column holds, or the one value given. */
const numbersOf = (a: ColumnArg | undefined): number[] => (!a ? [] : isColumn(a) ? numbersIn(a.cells) : numbersIn([a.value]));
const valueOf = (a: ColumnArg | undefined): unknown => (a && !isColumn(a) ? a.value : isColumn(a) ? a.cells[0] : undefined);
const numberOf = (a: ColumnArg | undefined): number | null => toNumber(valueOf(a));
const result = (n: number): number | null => (Number.isFinite(n) ? n : null);

// ---- Excel's criteria: 5, "x", ">5", "<>x", "a*", "=" --------------------------------------------------------------------------------------------
function wildcardToRegex(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "~" && i + 1 < pattern.length) out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "*") out += "[\\s\\S]*";
    else if (c === "?") out += "[\\s\\S]";
    else out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "i");
}

/** A test for one cell from a criterion as Excel reads it in COUNTIF and SUMIF. */
export function criterionMatcher(criterion: unknown): (cell: unknown) => boolean {
  if (typeof criterion === "number" || typeof criterion === "boolean") {
    const want = Number(criterion);
    return (cell) => toNumber(cell) === want;
  }
  const raw = text(criterion);
  const op = /^(>=|<=|<>|>|<|=)?([\s\S]*)$/.exec(raw)!;
  const operator = op[1] ?? "=";
  const operand = op[2];
  const numberOperand = operand.trim() !== "" ? toNumber(operand) : null;
  if (operand === "") {
    // "" and "=" match an empty cell; "<>" matches a filled one
    return operator === "<>" ? (cell) => !isBlank(cell) : (cell) => isBlank(cell);
  }
  return (cell) => {
    if (numberOperand !== null) {
      const n = typeof cell === "boolean" ? null : toNumber(cell);
      if (operator === "=") return n === numberOperand || (n === null && text(cell).toLowerCase() === operand.toLowerCase());
      if (operator === "<>") return n !== numberOperand;
      if (n === null) return false;
      return operator === ">" ? n > numberOperand : operator === ">=" ? n >= numberOperand : operator === "<" ? n < numberOperand : n <= numberOperand;
    }
    const cellText = isBlank(cell) ? "" : text(cell);
    if (operator === "=" || operator === "<>") {
      const hit = /[*?~]/.test(operand) ? wildcardToRegex(operand).test(cellText) : cellText.toLowerCase() === operand.toLowerCase();
      return operator === "=" ? hit : !hit;
    }
    // ordering of text and dates
    const a = toMs(cell);
    const b = toMs(operand);
    const [x, y] = a !== null && b !== null ? [a, b] : [cellText.toLowerCase(), operand.toLowerCase()];
    return operator === ">" ? x > y : operator === ">=" ? x >= y : operator === "<" ? x < y : x <= y;
  };
}

/** The positions of the rows where every (column, criterion) pair matches. */
function matchingRows(pairs: { cells: unknown[]; match: (cell: unknown) => boolean }[], length: number): number[] {
  const rows: number[] = [];
  for (let i = 0; i < length; i++) if (pairs.every((p) => p.match(p.cells[i]))) rows.push(i);
  return rows;
}

function criteriaPairs(args: ColumnArg[], from: number): { cells: unknown[]; match: (cell: unknown) => boolean }[] | null {
  const pairs: { cells: unknown[]; match: (cell: unknown) => boolean }[] = [];
  for (let i = from; i + 1 < args.length + 1 && i < args.length; i += 2) {
    const col = args[i];
    if (!isColumn(col) || args[i + 1] === undefined) return null;
    pairs.push({ cells: col.cells, match: criterionMatcher(valueOf(args[i + 1])) });
  }
  return pairs.length === 0 ? null : pairs;
}

/** The (sum, criteria) shape of SUMIFS, AVERAGEIFS, MINIFS and MAXIFS: the column to summarise first, then column / criterion pairs. */
const conditional = (summary: (xs: number[]) => number | null): ColumnFunction => ({
  arity: [3, 255],
  columnAt: (i) => i === 0 || i % 2 === 1,
  run(args) {
    const target = args[0];
    if (!isColumn(target)) return null;
    const pairs = criteriaPairs(args, 1);
    if (!pairs) return null;
    const picked = matchingRows(pairs, target.cells.length).map((i) => target.cells[i]);
    return summary(numbersIn(picked));
  },
});

// ---- the functions -----------------------------------------------------------------------------------------------------------------------------
const paired = (y: ColumnArg | undefined, x: ColumnArg | undefined): s.Pairs | null => {
  if (!isColumn(y) || !isColumn(x)) return null;
  return s.pairsOf(
    y.cells.map((c) => (isBlank(c) ? null : toNumber(c))),
    x.cells.map((c) => (isBlank(c) ? null : toNumber(c))),
  );
};

const twoColumns = (a: ColumnArg[]): [number[], number[]] | null => (isColumn(a[0]) && isColumn(a[1]) ? [numbersOf(a[0]), numbersOf(a[1])] : null);

const simple = (f: (xs: number[]) => number): ColumnFunction => ({ arity: [1, 1], run: (a) => (numbersOf(a[0]).length === 0 ? null : result(f(numbersOf(a[0])))) });

export const COLUMN_FUNCTIONS: Record<string, ColumnFunction> = {
  SUMPRODUCT: {
    arity: [1, 255],
    run(args) {
      const columns = args.filter(isColumn);
      if (columns.length === 0 || columns.length !== args.length) return null;
      const n = Math.min(...columns.map((c) => c.cells.length));
      let sum = 0;
      for (let i = 0; i < n; i++) sum += columns.reduce((p, c) => p * (typeof c.cells[i] === "boolean" ? 0 : (toNumber(c.cells[i]) ?? 0)), 1);
      return sum;
    },
  },
  SUMSQ: { arity: [1, 255], run: (args) => (args.flatMap(numbersOf).length === 0 ? null : s.sumOfSquares(args.flatMap(numbersOf))) },
  LARGE: { arity: [2, 2], columnAt: (i) => i === 0, run: (a) => result(s.kth(numbersOf(a[0]), numberOf(a[1]) ?? Number.NaN, true)) },
  SMALL: { arity: [2, 2], columnAt: (i) => i === 0, run: (a) => result(s.kth(numbersOf(a[0]), numberOf(a[1]) ?? Number.NaN, false)) },
  // RANK.EQ(number, column, [order]): order 0 (default) puts the largest first.
  "RANK.EQ": { arity: [2, 3], columnAt: (i) => i === 1, run: (a) => (numberOf(a[0]) === null ? null : result(s.rankEq(numbersOf(a[1]), numberOf(a[0])!, (numberOf(a[2]) ?? 0) !== 0))) },
  "RANK.AVG": { arity: [2, 3], columnAt: (i) => i === 1, run: (a) => (numberOf(a[0]) === null ? null : result(s.rankAvg(numbersOf(a[1]), numberOf(a[0])!, (numberOf(a[2]) ?? 0) !== 0))) },
  "PERCENTRANK.INC": { arity: [2, 3], columnAt: (i) => i === 0, run: (a) => (numberOf(a[1]) === null ? null : result(s.percentRank(numbersOf(a[0]), numberOf(a[1])!, false, numberOf(a[2]) ?? 3))) },
  "PERCENTRANK.EXC": { arity: [2, 3], columnAt: (i) => i === 0, run: (a) => (numberOf(a[1]) === null ? null : result(s.percentRank(numbersOf(a[0]), numberOf(a[1])!, true, numberOf(a[2]) ?? 3))) },
  "QUARTILE.INC": { arity: [2, 2], columnAt: (i) => i === 0, run: (a) => result(s.quartileInc(s.sortedCopy(numbersOf(a[0])), numberOf(a[1]) ?? Number.NaN)) },
  "QUARTILE.EXC": { arity: [2, 2], columnAt: (i) => i === 0, run: (a) => result(s.quartileExc(s.sortedCopy(numbersOf(a[0])), numberOf(a[1]) ?? Number.NaN)) },
  "PERCENTILE.EXC": { arity: [2, 2], columnAt: (i) => i === 0, run: (a) => result(s.percentileExc(s.sortedCopy(numbersOf(a[0])), numberOf(a[1]) ?? Number.NaN)) },
  "MODE.SNGL": simple(s.modeFirst),
  GEOMEAN: simple(s.geometricMean),
  HARMEAN: simple(s.harmonicMean),
  TRIMMEAN: { arity: [2, 2], columnAt: (i) => i === 0, run: (a) => result(s.trimmedMean(numbersOf(a[0]), numberOf(a[1]) ?? Number.NaN)) },
  AVEDEV: simple(s.averageDeviation),
  DEVSQ: simple(s.sumOfSquaredDeviations),
  SKEW: simple(s.skewness),
  "SKEW.P": simple(s.skewnessPopulation),
  KURT: simple(s.kurtosis),
  "COVARIANCE.S": { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.covariance(p)) : null; } },
  "COVARIANCE.P": { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.covariance(p, true)) : null; } },
  PEARSON: { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.pearson(p)) : null; } },
  RSQ: { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.rSquared(p)) : null; } },
  // SLOPE(known y, known x), INTERCEPT, STEYX: in Excel's order, y first.
  SLOPE: { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.slope(p)) : null; } },
  INTERCEPT: { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.intercept(p)) : null; } },
  STEYX: { arity: [2, 2], run: (a) => { const p = paired(a[0], a[1]); return p ? result(s.standardErrorOfEstimate(p)) : null; } },
  // FORECAST.LINEAR(x, known y, known x)
  "FORECAST.LINEAR": {
    arity: [3, 3],
    columnAt: (i) => i > 0,
    run: (a) => {
      const p = paired(a[1], a[2]);
      const x = numberOf(a[0]);
      return p && x !== null ? result(s.forecastLinear(x, p)) : null;
    },
  },
  // T.TEST(column 1, column 2, tails, type): type 1 paired, 2 equal variances, 3 unequal variances.
  "T.TEST": {
    arity: [4, 4],
    columnAt: (i) => i < 2,
    run: (a) => {
      const cols = twoColumns(a);
      const tails = numberOf(a[2]);
      const type = numberOf(a[3]);
      if (!cols || (tails !== 1 && tails !== 2) || (type !== 1 && type !== 2 && type !== 3)) return null;
      const [x, y] = cols;
      if (type === 1 && x.length !== y.length) return null;
      if (x.length < 2 || y.length < 2) return null;
      const r = type === 1 ? t.tTestPaired(x, y) : type === 2 ? t.tTestEqualVariance(x, y) : t.tTestUnequalVariance(x, y);
      return result(tails === 1 ? r.pOneTail : r.pTwoTail);
    },
  },
  "F.TEST": { arity: [2, 2], run: (a) => { const cols = twoColumns(a); return cols && cols[0].length > 1 && cols[1].length > 1 ? result(t.fTest(cols[0], cols[1]).pTwoTail) : null; } },
  // Z.TEST(column, x, [sigma]): the one-tailed probability of a sample mean as large as the observed one.
  "Z.TEST": { arity: [2, 3], columnAt: (i) => i === 0, run: (a) => { const x = numberOf(a[1]); const sigma = a[2] ? numberOf(a[2]) : undefined; return x === null || numbersOf(a[0]).length < 2 ? null : result(t.zTestOneSample(numbersOf(a[0]), x, sigma ?? undefined)); } },
  // CHISQ.TEST(actual, expected): the goodness of fit of one column of counts to another.
  "CHISQ.TEST": {
    arity: [2, 2],
    run: (a) => {
      const cols = twoColumns(a);
      if (!cols || cols[0].length !== cols[1].length || cols[0].length < 2) return null;
      const chi = cols[0].reduce((sum, o, i) => sum + (o - cols[1][i]) ** 2 / cols[1][i], 0);
      return result(chiSquareRightTail(chi, cols[0].length - 1));
    },
  },
  // MATCH(value, column, [type = 1]): the place (from 1) of a value in a column. Type 0 is an exact match; 1 the largest value not above it, -1 the smallest not below it.
  MATCH: {
    arity: [2, 3],
    columnAt: (i) => i === 1,
    run: (a) => {
      const type = numberOf(a[2]) ?? 1;
      const at = positionOfValue(isColumn(a[1]) ? a[1].cells : [], valueOf(a[0]), type === 0 ? 0 : type > 0 ? -1 : 1, 1);
      return at < 0 ? null : at + 1;
    },
  },
  // XMATCH(value, column, [match mode = 0], [search mode = 1])
  XMATCH: {
    arity: [2, 4],
    columnAt: (i) => i === 1,
    run: (a) => {
      const at = positionOfValue(isColumn(a[1]) ? a[1].cells : [], valueOf(a[0]), numberOf(a[2]) ?? 0, numberOf(a[3]) ?? 1);
      return at < 0 ? null : at + 1;
    },
  },
  // INDEX(column, row): the value at a place (from 1) of a column.
  INDEX: {
    arity: [2, 2],
    columnAt: (i) => i === 0,
    run: (a) => {
      const n = positiveInt(a[1]);
      return isColumn(a[0]) && n !== null && n >= 1 && n <= a[0].cells.length ? (isBlank(a[0].cells[n - 1]) ? null : a[0].cells[n - 1]) : null;
    },
  },
  // XLOOKUP(value, lookup column, return column, [if not found], [match mode = 0], [search mode = 1])
  XLOOKUP: {
    arity: [3, 6],
    columnAt: (i) => i === 1 || i === 2,
    run: (a) => {
      if (!isColumn(a[1]) || !isColumn(a[2])) return null;
      const at = positionOfValue(a[1].cells, valueOf(a[0]), numberOf(a[4]) ?? 0, numberOf(a[5]) ?? 1);
      if (at < 0) return a.length > 3 ? valueOf(a[3]) ?? null : null;
      const v = a[2].cells[at];
      return isBlank(v) ? null : v;
    },
  },
  // LOOKUP(value, lookup column, [result column]): the last value not above it, in a column that is in order.
  LOOKUP: {
    arity: [2, 3],
    columnAt: (i) => i > 0,
    run: (a) => {
      if (!isColumn(a[1])) return null;
      const at = positionOfValue(a[1].cells, valueOf(a[0]), -1, -1);
      if (at < 0) return null;
      const out = isColumn(a[2]) ? a[2].cells[at] : a[1].cells[at];
      return isBlank(out) ? null : out;
    },
  },
  // Criteria forms: SUMIFS(sum column, column, criterion, …) and the like.
  SUMIFS: conditional((xs) => xs.reduce((sum, v) => sum + v, 0)),
  AVERAGEIFS: conditional((xs) => (xs.length === 0 ? null : s.mean(xs))),
  MINIFS: conditional((xs) => (xs.length === 0 ? null : Math.min(...xs))),
  MAXIFS: conditional((xs) => (xs.length === 0 ? null : Math.max(...xs))),
  COUNTIFS: {
    arity: [2, 254],
    columnAt: (i) => i % 2 === 0,
    run(args) {
      const pairs = criteriaPairs(args, 0);
      return pairs ? matchingRows(pairs, pairs[0].cells.length).length : null;
    },
  },
  // NPV(rate, value, value, …): values may be a column. IRR(value, …): the first value is at time 0.
  NPV: { arity: [2, 255], columnAt: (i) => i > 0, run: (a) => { const rate = numberOf(a[0]); const v = a.slice(1).flatMap(numbersOf); return rate === null || v.length === 0 ? null : result(fin.npv(rate, v)); } },
  IRR: { arity: [1, 255], run: (a) => { const v = a.flatMap(numbersOf); return v.length < 2 ? null : result(fin.irr(v)); } },
  // MIRR(values column, finance rate, reinvest rate)
  MIRR: { arity: [3, 3], columnAt: (i) => i === 0, run: (a) => { const fr = numberOf(a[1]); const rr = numberOf(a[2]); return fr === null || rr === null ? null : result(fin.mirr(numbersOf(a[0]), fr, rr)); } },
  // XNPV(rate, values column, dates column), XIRR(values column, dates column)
  XNPV: {
    arity: [3, 3],
    columnAt: (i) => i > 0,
    run: (a) => {
      const rate = numberOf(a[0]);
      const [v, days] = datedFlows(a[1], a[2]);
      return rate === null || v.length === 0 ? null : result(fin.xnpv(rate, v, days));
    },
  },
  XIRR: {
    arity: [2, 2],
    run: (a) => {
      const [v, days] = datedFlows(a[0], a[1]);
      return v.length < 2 ? null : result(fin.xirr(v, days));
    },
  },
};

// ---- lookups within a table: MATCH, XMATCH, INDEX, XLOOKUP, LOOKUP -----------------------------------------------------------------------------------
const comparable = (v: unknown): number | string | null => (isBlank(v) ? null : typeof v === "boolean" ? null : (toNumber(v) ?? text(v).toLowerCase()));

/** The position (from 0) of a value among cells. matchMode 0 exact, -1 exact or the next smaller, 1 exact or the next larger, 2 wildcard; searchMode 1 from the first, -1 from the last. */
function positionOfValue(cells: readonly unknown[], value: unknown, matchMode: number, searchMode: number): number {
  const key = comparable(value);
  if (key === null && matchMode !== 2) return -1;
  const order = Array.from({ length: cells.length }, (_, i) => (searchMode < 0 ? cells.length - 1 - i : i));
  if (matchMode === 2) {
    const re = wildcardToRegex(text(value));
    const hit = order.find((i) => re.test(text(cells[i])));
    return hit ?? -1;
  }
  const exact = order.find((i) => comparable(cells[i]) === key);
  if (exact !== undefined || matchMode === 0) return exact ?? -1;
  // the nearest smaller (or larger) number or word
  let best = -1;
  let bestKey: number | string | null = null;
  for (const i of order) {
    const c = comparable(cells[i]);
    if (c === null || typeof c !== typeof key) continue;
    const beyond = matchMode < 0 ? c < key! : c > key!;
    if (!beyond) continue;
    if (bestKey === null || (matchMode < 0 ? c > bestKey : c < bestKey)) {
      best = i;
      bestKey = c;
    }
  }
  return best;
}

const positiveInt = (a: ColumnArg | undefined): number | null => {
  const n = numberOf(a);
  return n === null ? null : Math.trunc(n);
};

/** The cash flows and the day number of each, for the rows that have both a number and a date. */
function datedFlows(values: ColumnArg | undefined, dates: ColumnArg | undefined): [number[], number[]] {
  if (!isColumn(values) || !isColumn(dates)) return [[], []];
  const v: number[] = [];
  const days: number[] = [];
  const n = Math.min(values.cells.length, dates.cells.length);
  for (let i = 0; i < n; i++) {
    const amount = toNumber(values.cells[i]);
    const ms = toMs(dates.cells[i]);
    if (amount !== null && ms !== null) {
      v.push(amount);
      days.push(Math.floor(ms / 86_400_000));
    }
  }
  return [v, days];
}

/** Excel's own names for functions the engine already has, or which are the same with another spelling. */
export const COLUMN_ALIASES: Record<string, string> = {
  "STDEV.S": "STDEV",
  "STDEV.P": "STDEVP",
  "VAR.S": "VAR",
  "VAR.P": "VARP",
  "PERCENTILE.INC": "PERCENTILE",
  QUARTILE: "QUARTILE.INC",
  COVAR: "COVARIANCE.P",
  FORECAST: "FORECAST.LINEAR",
  TTEST: "T.TEST",
  FTEST: "F.TEST",
  ZTEST: "Z.TEST",
  CHITEST: "CHISQ.TEST",
  "STDEV.A": "STDEV",
  COUNTUNIQUE: "DISTINCTCOUNT",
};
void finite;
