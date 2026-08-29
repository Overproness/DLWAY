// Greedy SQL folder: translates a prefix of PreprocessingPipeline.steps into a single SQL
// expression, stopping at the first step it can't fold (an unregistered transformId, or one
// whose specific params fall outside what's folded — see each folder's own comment). Heavy-
// import-free — only depends on lib/dataHub/engine/sql.ts and the plain PipelineStep type.
//
// Every identifier/literal goes through quoteIdent/quoteLiteral — this file is untrusted-input-
// shaped (step params originate from user-editable UI state) even though today's only caller
// passes in-app-generated params.

import { quoteIdent, quoteLiteral } from "../engine/sql";
import type { FilterCondition, PipelineStep, SortKey } from "../../ml/preprocessing/types";

export interface FoldResult {
  sql: string;
}

type StepFolder = (fromSql: string, step: PipelineStep) => FoldResult | null;

function foldColumnSelect(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { action?: "keep" | "remove"; columns?: string[] };
  const columns = params.columns ?? [];
  if (columns.length === 0) return null;
  const list = columns.map(quoteIdent).join(", ");
  if (params.action === "keep") return { sql: `SELECT ${list} FROM (${fromSql})` };
  if (params.action === "remove") return { sql: `SELECT * EXCLUDE (${list}) FROM (${fromSql})` };
  return null;
}

function foldRenameColumn(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { renames?: { oldName: string; newName: string }[] };
  const renames = (params.renames ?? []).filter((r) => r.oldName && r.newName);
  if (renames.length === 0) return null;
  const list = renames.map((r) => `${quoteIdent(r.oldName)} AS ${quoteIdent(r.newName)}`).join(", ");
  return { sql: `SELECT * RENAME (${list}) FROM (${fromSql})` };
}

// Mirrors filterRows.ts's matchesCondition() exactly, including its numeric-aware eq/neq (compare
// as numbers when BOTH sides parse as one, else fall back to string equality) and its
// null/undefined -> "" coercion before the string comparison.
function translateCondition(cond: FilterCondition): string | null {
  const ident = quoteIdent(cond.column);
  const asText = `COALESCE(CAST(${ident} AS VARCHAR), '')`;
  const litText = quoteLiteral(cond.value ?? "");

  switch (cond.operator) {
    case "eq":
    case "neq": {
      const op = cond.operator === "eq" ? "=" : "!=";
      return (
        `(CASE WHEN TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) IS NOT NULL ` +
        `AND TRY_CAST(${litText} AS DOUBLE) IS NOT NULL ` +
        `THEN CAST(${ident} AS DOUBLE) ${op} TRY_CAST(${litText} AS DOUBLE) ` +
        `ELSE ${asText} ${op} ${litText} END)`
      );
    }
    case "gt":
      return `TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) > TRY_CAST(${litText} AS DOUBLE)`;
    case "lt":
      return `TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) < TRY_CAST(${litText} AS DOUBLE)`;
    case "gte":
      return `TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) >= TRY_CAST(${litText} AS DOUBLE)`;
    case "lte":
      return `TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) <= TRY_CAST(${litText} AS DOUBLE)`;
    case "contains":
      return `LOWER(${asText}) LIKE '%' || LOWER(${litText}) || '%'`;
    case "starts_with":
      return `LOWER(${asText}) LIKE LOWER(${litText}) || '%'`;
    case "ends_with":
      return `LOWER(${asText}) LIKE '%' || LOWER(${litText})`;
    case "is_null":
      return `(${ident} IS NULL OR CAST(${ident} AS VARCHAR) = '')`;
    case "is_not_null":
      return `NOT (${ident} IS NULL OR CAST(${ident} AS VARCHAR) = '')`;
    case "in_list": {
      const items = (cond.value ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (items.length === 0) return "FALSE";
      const list = items.map((s) => quoteLiteral(s)).join(", ");
      return `LOWER(${asText}) IN (${list})`;
    }
    case "between": {
      if (cond.valueTo === undefined) return null;
      return (
        `TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) BETWEEN TRY_CAST(${litText} AS DOUBLE) ` +
        `AND TRY_CAST(${quoteLiteral(cond.valueTo)} AS DOUBLE)`
      );
    }
    default:
      return null;
  }
}

function foldFilterRows(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { conditions?: FilterCondition[]; logic?: "AND" | "OR" };
  const conditions = params.conditions ?? [];
  if (conditions.length === 0) return null;
  const clauses = conditions.map(translateCondition);
  if (clauses.some((c) => c === null)) return null;
  const joiner = params.logic === "OR" ? " OR " : " AND ";
  return { sql: `SELECT * FROM (${fromSql}) WHERE ${clauses.join(joiner)}` };
}

function foldSortRows(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { columns?: SortKey[] };
  const keys = params.columns ?? [];
  if (keys.length === 0) return null;
  // Mirrors sortRows.ts's compareValues + its caller: compareValues(null, x) always returns -1,
  // but the caller negates the comparator for "desc" keys — so a null sorts *first* for asc and
  // *last* for desc, not first unconditionally (found live: only a null row's position differed
  // between the JS and SQL results, everything else matched exactly).
  const list = keys
    .map((k) => `${quoteIdent(k.column)} ${k.direction === "desc" ? "DESC NULLS LAST" : "ASC NULLS FIRST"}`)
    .join(", ");
  return { sql: `SELECT * FROM (${fromSql}) ORDER BY ${list}` };
}

function foldDropMissingRows(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { how?: "any" | "all"; columns?: string[] };
  const columns = params.columns;
  // Column list is empty *at compile time* only when explicitly opted into (no columns picked
  // means "all columns" in the JS transform, but that requires knowing the live schema, which
  // this string-only folder doesn't have) — refuse rather than silently fold the wrong columns.
  if (!columns || columns.length === 0) return null;
  const isMissing = (c: string) => `(${quoteIdent(c)} IS NULL OR CAST(${quoteIdent(c)} AS VARCHAR) = '')`;
  const isPresent = (c: string) => `NOT ${isMissing(c)}`;
  const where =
    params.how === "all"
      ? `NOT (${columns.map(isMissing).join(" AND ")})`
      : columns.map(isPresent).join(" AND ");
  return { sql: `SELECT * FROM (${fromSql}) WHERE ${where}` };
}

function foldTrimWhitespace(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { columns?: string[]; mode?: "both" | "left" | "right" };
  const columns = params.columns;
  // Same reasoning as drop-missing-rows: "all string columns" needs a live schema this folder
  // doesn't have.
  if (!columns || columns.length === 0) return null;
  const trimFn = params.mode === "left" ? "LTRIM" : params.mode === "right" ? "RTRIM" : "TRIM";
  const exprs = columns.map((c) => {
    const ident = quoteIdent(c);
    // chr(160) = non-breaking space, replaced with a regular space before trimming, matching
    // trimWhitespace.ts's own pre-pass.
    return `${trimFn}(REPLACE(${ident}, chr(160), ' ')) AS ${ident}`;
  });
  return { sql: `SELECT * REPLACE (${exprs.join(", ")}) FROM (${fromSql})` };
}

function foldNormalizeCase(fromSql: string, step: PipelineStep): FoldResult | null {
  const params = step.params as { columns?: string[]; to?: "lowercase" | "uppercase" | "titlecase" };
  const columns = params.columns;
  if (!columns || columns.length === 0) return null;
  if (params.to !== "lowercase" && params.to !== "uppercase") return null; // titlecase: not folded, see module comment
  const fn = params.to === "lowercase" ? "LOWER" : "UPPER";
  const exprs = columns.map((c) => `${fn}(${quoteIdent(c)}) AS ${quoteIdent(c)}`);
  return { sql: `SELECT * REPLACE (${exprs.join(", ")}) FROM (${fromSql})` };
}

const FOLDERS: Record<string, StepFolder> = {
  "column-select": foldColumnSelect,
  "rename-column": foldRenameColumn,
  "filter-rows": foldFilterRows,
  "sort-rows": foldSortRows,
  "drop-missing-rows": foldDropMissingRows,
  "trim-whitespace": foldTrimWhitespace,
  "normalize-case": foldNormalizeCase,
};

export function isTransformFoldable(transformId: string): boolean {
  return transformId in FOLDERS;
}

export interface CompileStepsResult {
  /** null when nothing folded (foldedCount === 0) — callers should run the whole pipeline in JS. */
  sql: string | null;
  foldedCount: number;
  /** First step id the folder gave up at, or null if every enabled step folded. */
  blockedAtStepId: string | null;
}

/** Folds steps greedily from the top, stopping at the first one that can't fold (its transformId
 *  isn't registered here, or its specific params fall outside what's folded — e.g. titlecase, or
 *  drop-missing-rows/trim-whitespace with an empty column list meaning "all columns"). Disabled
 *  steps are skipped entirely (matching PipelineRunner) and never block folding.
 *
 *  `baseTableSql` is a bare table-function reference (a FormatDescriptor.duckdbReader() result,
 *  e.g. `read_csv_auto('f')`) — valid directly in a FROM clause, but NOT valid re-wrapped in
 *  parens as a derived table (`FROM (read_csv_auto('f'))` is a syntax error; parenthesized FROM
 *  expects a SELECT). Every folder below parenthesizes its input, so the base is first turned
 *  into a real SELECT statement here, once, and everything folded after that nests correctly. */
export function compileSteps(steps: PipelineStep[], baseTableSql: string): CompileStepsResult {
  let sql = `SELECT * FROM ${baseTableSql}`;
  let foldedCount = 0;
  let blockedAtStepId: string | null = null;

  for (const step of steps) {
    if (!step.enabled) continue;
    const folder = FOLDERS[step.transformId];
    if (!folder) {
      blockedAtStepId = step.id;
      break;
    }
    const result = folder(sql, step);
    if (!result) {
      blockedAtStepId = step.id;
      break;
    }
    sql = result.sql;
    foldedCount++;
  }

  return { sql: foldedCount > 0 ? sql : null, foldedCount, blockedAtStepId };
}
