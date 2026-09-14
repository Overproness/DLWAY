// Greedy pandas codegen: translates a prefix of PreprocessingPipeline.steps into a readable
// Python/pandas script, stopping at the first step it can't generate — mirroring compileSql.ts's
// own greedy-prefix design exactly, but for a *display-only* target (the Code Drawer's Python
// tab). Nothing here executes; a user copies this text into their own environment. That still
// means "looks plausible" isn't good enough — every emitter below was checked line-by-line against
// the same transform source each SQL folder was checked against, and the whole module was
// live-verified by actually running the generated code through a real Python + pandas interpreter
// and diffing against the JS PipelineRunner's output (see the temporary diagnostic route used for
// this, per this session's established verification pattern).
//
// Scoped to the same 13 transforms compileSql.ts covers, plus titlecase (normalize-case's third
// mode) — SQL couldn't fold titlecase because this DuckDB build has no initcap() and
// regexp_replace has no per-match callback, but Python's re.sub *does* take a callback, and the
// two were verified byte-identical across 18 edge cases (unicode, hyphens, mixed whitespace).
// join/union are deliberately not covered here either, for the same reason compileSql.ts excludes
// them: TransformSession has no second-input concept at any level, so there is no second
// PipelineStep prefix to generate code from in the first place.

import type { Aggregation, FilterCondition, PipelineStep, SortKey, ValueMapping } from "../../../ml/preprocessing/types";

export interface PandasStepResult {
  lines: string[];
  /** Which shared prelude helper groups this step's lines reference. */
  needs?: { helpers?: boolean; re?: boolean };
}

type StepEmitter = (step: PipelineStep) => PandasStepResult | null;

/** A Python string literal for the given text. JSON.stringify's escaping (\", \\, \n, \t, control
 *  chars) is valid Python string syntax too, and unlike SQL's quoteLiteral this never needs to
 *  double a quote character — Python and JS agree on backslash-escaping. Non-ASCII characters are
 *  left as literal UTF-8 text, which is valid in a Python 3 source file. */
function pyStr(s: string): string {
  return JSON.stringify(s);
}

function pyList(items: string[]): string {
  return `[${items.map(pyStr).join(", ")}]`;
}

const HELPERS = `def _dh_num(v):
    if pd.isna(v):
        return 0.0
    if isinstance(v, str):
        s = v.strip()
        if s == "":
            return 0.0
        try:
            return float(s)
        except ValueError:
            return float("nan")
    try:
        return float(v)
    except (TypeError, ValueError):
        return float("nan")


def _dh_is_num(v):
    if pd.isna(v):
        return False
    if isinstance(v, bool):
        return False
    if isinstance(v, (int, float)):
        return True
    if isinstance(v, str):
        s = v.strip()
        if s == "":
            return False
        try:
            float(s)
            return True
        except ValueError:
            return False
    return False


def _dh_str(v):
    return "" if pd.isna(v) else str(v)


def _dh_eq(v, raw):
    if _dh_is_num(v) and _dh_is_num(raw):
        return _dh_num(v) == _dh_num(raw)
    return _dh_str(v) == raw


def _dh_cast_float(v):
    if pd.isna(v):
        return None
    s = v.strip().replace(",", "") if isinstance(v, str) else v
    try:
        n = float(s)
    except (TypeError, ValueError):
        return None
    return None if n != n else n  # n != n is True only for NaN


def _dh_cast_int(v):
    n = _dh_cast_float(v)
    return None if n is None else int(n)  # int() truncates toward zero, matching Math.trunc


def _dh_cast_bool(v):
    if pd.isna(v):
        return None
    return v == "true" or v == "1" or v == 1 or v == True  # noqa: E712 — mirrors JS's === set


def _dh_cast_str(v):
    if pd.isna(v):
        return None
    if isinstance(v, bool) or type(v).__name__ == "bool_":
        return "true" if v else "false"
    return str(v)`;

// --- column ---------------------------------------------------------------

function emitColumnSelect(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { action?: "keep" | "remove"; columns?: string[] };
  const columns = params.columns ?? [];
  if (columns.length === 0) return null;
  if (params.action === "keep") return { lines: [`df = df[${pyList(columns)}]`] };
  if (params.action === "remove") return { lines: [`df = df.drop(columns=${pyList(columns)})`] };
  return null;
}

function emitRenameColumn(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { renames?: { oldName: string; newName: string }[] };
  const renames = (params.renames ?? []).filter((r) => r.oldName && r.newName);
  if (renames.length === 0) return null;
  const dict = `{${renames.map((r) => `${pyStr(r.oldName)}: ${pyStr(r.newName)}`).join(", ")}}`;
  return { lines: [`df = df.rename(columns=${dict})`] };
}

function emitReorderColumns(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { orderedColumns?: string[] };
  const order = params.orderedColumns ?? [];
  if (order.length === 0) return null;
  return {
    lines: [
      `_order = ${pyList(order)}`,
      `df = df[_order + [c for c in df.columns if c not in _order]]`,
    ],
  };
}

function emitTrimWhitespace(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { columns?: string[]; mode?: "both" | "left" | "right" };
  const columns = params.columns;
  if (!columns || columns.length === 0) return null;
  const stripFn = params.mode === "left" ? "lstrip" : params.mode === "right" ? "rstrip" : "strip";
  const lines = columns.map(
    (c) => `df[${pyStr(c)}] = df[${pyStr(c)}].apply(lambda v: v if pd.isna(v) else str(v).replace("\\xa0", " ").${stripFn}())`,
  );
  return { lines };
}

function emitNormalizeCase(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { columns?: string[]; to?: "lowercase" | "uppercase" | "titlecase" };
  const columns = params.columns;
  if (!columns || columns.length === 0) return null;
  let expr: string;
  let needsRe = false;
  if (params.to === "lowercase") expr = "v.lower()";
  else if (params.to === "uppercase") expr = "v.upper()";
  else if (params.to === "titlecase") {
    expr = `re.sub(r"(?:^|\\s|-)\\S", lambda m: m.group(0).upper(), v.lower())`;
    needsRe = true;
  } else return null;
  const lines = columns.map(
    (c) => `df[${pyStr(c)}] = df[${pyStr(c)}].apply(lambda v: v if not isinstance(v, str) else ${expr})`,
  );
  return { lines, needs: { re: needsRe } };
}

function emitCastType(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { columns?: Record<string, { targetType?: string; onFailure?: string }> };
  const specs = Object.entries(params.columns ?? {});
  if (specs.length === 0) return null;
  if (specs.some(([, spec]) => spec.onFailure !== "null")) return null;

  const lines: string[] = [];
  for (const [colName, spec] of specs) {
    const col = pyStr(colName);
    switch (spec.targetType) {
      case "float64":
        lines.push(`df[${col}] = df[${col}].apply(_dh_cast_float)`);
        break;
      case "int64":
        lines.push(`df[${col}] = df[${col}].apply(_dh_cast_int)`);
        break;
      case "boolean":
        lines.push(`df[${col}] = df[${col}].apply(_dh_cast_bool)`);
        break;
      case "string":
        lines.push(`df[${col}] = df[${col}].apply(_dh_cast_str)`);
        break;
      default:
        return null; // datetime, or an unrecognized target — same scope cut as the SQL folder
    }
  }
  return { lines, needs: { helpers: true } };
}

// --- row --------------------------------------------------------------

// Mirrors filterRows.ts's matchesCondition() per-row, using row.apply(axis=1) rather than a
// vectorized Series expression — deliberately, since eq/neq's numeric-vs-text fallback is decided
// per row (does *this* row's value parse as a number), not per column, and a straight transliteration
// of the JS function is far less likely to hide a subtle vectorization bug than a hand-optimized
// version would be. This is display-only code; correctness beats cleverness here.
function translateConditionPy(cond: FilterCondition): string | null {
  const col = pyStr(cond.column);
  const rowRef = `row[${col}]`;
  const raw = cond.value ?? "";

  switch (cond.operator) {
    case "eq":
      return `_dh_eq(${rowRef}, ${pyStr(raw)})`;
    case "neq":
      return `(not _dh_eq(${rowRef}, ${pyStr(raw)}))`;
    case "gt":
    case "lt":
    case "gte":
    case "lte": {
      const op = { gt: ">", lt: "<", gte: ">=", lte: "<=" }[cond.operator];
      const n = Number(raw);
      const lit = Number.isNaN(n) ? "float('nan')" : String(n);
      return `(_dh_num(${rowRef}) ${op} ${lit})`;
    }
    case "contains":
      return `(${pyStr(raw.toLowerCase())} in _dh_str(${rowRef}).lower())`;
    case "starts_with":
      return `_dh_str(${rowRef}).lower().startswith(${pyStr(raw.toLowerCase())})`;
    case "ends_with":
      return `_dh_str(${rowRef}).lower().endswith(${pyStr(raw.toLowerCase())})`;
    case "is_null":
      return `(pd.isna(${rowRef}) or ${rowRef} == "")`;
    case "is_not_null":
      return `(not (pd.isna(${rowRef}) or ${rowRef} == ""))`;
    case "in_list": {
      const items = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (items.length === 0) return "False";
      return `(_dh_str(${rowRef}).lower() in ${pyList(items)})`;
    }
    case "between": {
      if (cond.valueTo === undefined) return null;
      const lo = Number(raw);
      const hi = Number(cond.valueTo);
      const loLit = Number.isNaN(lo) ? "float('nan')" : String(lo);
      const hiLit = Number.isNaN(hi) ? "float('nan')" : String(hi);
      return `(_dh_num(${rowRef}) >= ${loLit} and _dh_num(${rowRef}) <= ${hiLit})`;
    }
    default:
      return null;
  }
}

function emitFilterRows(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { conditions?: FilterCondition[]; logic?: "AND" | "OR" };
  const conditions = params.conditions ?? [];
  if (conditions.length === 0) return null;
  const clauses = conditions.map(translateConditionPy);
  if (clauses.some((c) => c === null)) return null;
  const joiner = params.logic === "OR" ? " or " : " and ";
  return {
    lines: [`df = df[df.apply(lambda row: ${clauses.join(joiner)}, axis=1)]`],
    needs: { helpers: true },
  };
}

function emitSortRows(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { columns?: SortKey[] };
  const keys = params.columns ?? [];
  if (keys.length === 0) return null;
  // pandas' na_position is one setting for the whole sort_values call, not per key — but
  // sortRows.ts (see compileSql.ts's own foldSortRows comment) needs a null to sort first for an
  // asc key and last for a desc key, which can differ per key in a multi-key sort. Reproduced with
  // a sequence of single-key *stable* sorts applied last-key-first, so each subsequent (more
  // significant) sort's ties fall back to the previous sort's order — the standard technique for
  // simulating a multi-key sort with per-key options from a single-key primitive.
  const lines = [...keys].reverse().map((k) => {
    const asc = k.direction !== "desc";
    const naPos = asc ? "first" : "last";
    return `df = df.sort_values(by=${pyList([k.column])}, ascending=[${asc ? "True" : "False"}], na_position=${pyStr(naPos)}, kind="mergesort")`;
  });
  return { lines };
}

function emitDropMissingRows(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { how?: "any" | "all"; columns?: string[] };
  const columns = params.columns;
  if (!columns || columns.length === 0) return null;
  const missingExprs = columns.map((c) => `(df[${pyStr(c)}].isna() | (df[${pyStr(c)}] == ""))`);
  const lines = [
    `_missing = pd.concat([${missingExprs.join(", ")}], axis=1)`,
    params.how === "all" ? `df = df[~_missing.all(axis=1)]` : `df = df[~_missing.any(axis=1)]`,
  ];
  return { lines };
}

function emitDeduplicateRows(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { columns?: string[]; keepFirst?: boolean; fuzzy?: boolean };
  if (params.fuzzy) return null; // no pandas equivalent generated — same disclosed cut as SQL
  const columns = params.columns ?? [];
  const keep = params.keepFirst === false ? "last" : "first";
  // Unlike the SQL folder, pandas needs no live-schema knowledge for "all columns" — subset=None
  // is drop_duplicates' own native "every column" behaviour, so the empty-columns case is folded
  // here even though compileSql.ts has to refuse it.
  const subset = columns.length > 0 ? pyList(columns) : "None";
  return { lines: [`df = df.drop_duplicates(subset=${subset}, keep=${pyStr(keep)})`] };
}

// --- reduce -----------------------------------------------------------

const AGG_FUNCTIONS: Record<string, string | null> = {
  count: "count",
  count_distinct: "nunique",
  sum: "sum",
  avg: "mean",
  min: "min",
  max: "max",
  median: "median",
  std_dev: "std", // ddof=1 (sample) by default, matching aggregateGroupBy.ts's own convention
  first: "first", // pandas' GroupBy.first() already skips NaN, matching the SQL FILTER (WHERE ... IS NOT NULL)
  last: "last",
};

function emitAggregateGroupBy(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { groupByColumns?: string[]; aggregations?: Aggregation[] };
  const groupBy = params.groupByColumns ?? [];
  const aggregations = params.aggregations ?? [];
  if (groupBy.length === 0 || aggregations.length === 0) return null;
  if (aggregations.some((a) => !(a.function in AGG_FUNCTIONS) || !a.column || !a.outputName)) return null;

  const aggArgs = aggregations.map((a) => `${a.outputName}=(${pyStr(a.column)}, ${pyStr(AGG_FUNCTIONS[a.function]!)})`);
  const lines = [
    `df = df.groupby(${pyList(groupBy)}, as_index=False, dropna=False).agg(${aggArgs.join(", ")})`,
  ];
  // aggregateGroupBy.ts returns 0 (not null) for a std_dev group of fewer than 2 values;
  // pandas' ddof=1 .std() returns NaN there instead — patched up the same way chunk 9's own
  // std_dev SQL folder does with COALESCE(stddev_samp(...), 0).
  for (const a of aggregations) {
    if (a.function === "std_dev") lines.push(`df[${pyStr(a.outputName)}] = df[${pyStr(a.outputName)}].fillna(0)`);
  }
  return { lines };
}

function emitStandardizeValues(step: PipelineStep): PandasStepResult | null {
  const params = step.params as { column?: string; mappings?: ValueMapping[]; unmappedBehavior?: string };
  const column = params.column;
  const mappings = params.mappings ?? [];
  if (!column || mappings.length === 0) return null;
  const entries = mappings.flatMap((m) => m.fromValues.map((from) => `${pyStr(from)}: ${pyStr(m.toValue)}`));
  const dict = `{${entries.join(", ")}}`;
  const elseExpr = params.unmappedBehavior === "set_null" ? "None" : "_dh_str(v)";
  return {
    lines: [
      `_map = ${dict}`,
      `df[${pyStr(column)}] = df[${pyStr(column)}].apply(lambda v: None if pd.isna(v) else _map.get(str(v), ${elseExpr}))`,
    ],
    needs: { helpers: true },
  };
}

const EMITTERS: Record<string, StepEmitter> = {
  "column-select": emitColumnSelect,
  "rename-column": emitRenameColumn,
  "filter-rows": emitFilterRows,
  "sort-rows": emitSortRows,
  "drop-missing-rows": emitDropMissingRows,
  "trim-whitespace": emitTrimWhitespace,
  "normalize-case": emitNormalizeCase,
  "cast-type": emitCastType,
  "deduplicate-rows": emitDeduplicateRows,
  "aggregate-group-by": emitAggregateGroupBy,
  "reorder-columns": emitReorderColumns,
  "standardize-values": emitStandardizeValues,
};

export function isTransformPandasFoldable(transformId: string): boolean {
  return transformId in EMITTERS;
}

export interface CompilePandasResult {
  /** null when nothing generated (foldedCount === 0). */
  code: string | null;
  foldedCount: number;
  /** First step id the generator gave up at, or null if every enabled step generated. */
  blockedAtStepId: string | null;
}

/** Generates pandas source for a prefix of steps greedily, stopping at the first one it can't
 *  represent — mirroring compileSql.ts's compileSteps() exactly, but producing readable Python
 *  text instead of a nested SQL expression. Disabled steps are skipped and never block, matching
 *  PipelineRunner. `sourceExpr` is a short, already-valid pandas read expression for the base
 *  DataFrame, e.g. `pd.read_csv("data.csv")` — inserted as-is, not parsed. */
export function compilePandasSteps(steps: PipelineStep[], sourceExpr = 'pd.read_csv("data.csv")'): CompilePandasResult {
  const body: string[] = [];
  let foldedCount = 0;
  let blockedAtStepId: string | null = null;
  let needsHelpers = false;
  let needsRe = false;

  for (const step of steps) {
    if (!step.enabled) continue;
    const emitter = EMITTERS[step.transformId];
    if (!emitter) {
      blockedAtStepId = step.id;
      break;
    }
    const result = emitter(step);
    if (!result) {
      blockedAtStepId = step.id;
      break;
    }
    body.push(...result.lines);
    if (result.needs?.helpers) needsHelpers = true;
    if (result.needs?.re) needsRe = true;
    foldedCount++;
  }

  if (foldedCount === 0) return { code: null, foldedCount: 0, blockedAtStepId };

  const header: string[] = ["import pandas as pd"];
  if (needsRe) header.push("import re");
  header.push("", `df = ${sourceExpr}`, "");

  const prelude = needsHelpers ? [HELPERS, ""] : [];

  const code = [...header, ...prelude, ...body].join("\n");
  return { code, foldedCount, blockedAtStepId };
}
