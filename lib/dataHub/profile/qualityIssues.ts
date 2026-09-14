// Real quality-issue detection — the M3 item chunk 6's own notes explicitly deferred ("Not built
// (correctly out of scope per the plan's own M3 placement, not M1): correlations, quality-issue
// detection... ColumnProfile has no fields for any of that yet, by design"). Deliberately kept as
// a SEPARATE module consuming an already-computed ColumnProfile[] rather than folded into
// profileTableSql/profileTable themselves — profiling and quality-issue detection are different
// concerns the plan itself separates by milestone, and ColumnProfile's own shape stays exactly
// what EDAPanel.tsx and every existing caller already depends on.
//
// Four checks, each matching engine/profile.ts's own header list ("duplicates, constant columns,
// IQR outliers, mixed types") and artboard 8a's "every ⚠ links to Transform":
//  - outliers        — values beyond 3σ from the mean (artboard 8a's concrete example: "12 values
//                       > 3σ — likely data-entry errors"). Numeric columns with real spread.
//  - constant-column — every non-null value identical (distinct === 1). Pure ColumnProfile
//                      derivation, no query at all. Links to drop-constant-columns.
//  - mixed-type      — a text column that's mostly numeric with a minority of non-parseable values
//                      (sentinels like "N/A"). Links to cast-type. NOT flagged for genuinely
//                      free-text columns with an incidental number (the majority-numeric guard).
//  - duplicate-rows  — full-row duplicates. Dataset-level, not column-level. Links to
//                      deduplicate-rows.
//
// Each check is "one query for the whole table", never one-per-column — the same discipline
// profileTableSql's own aggregate step established. SQL path: at most 3 queries total (outliers,
// mixed-type, duplicate-rows); constant-column needs none.

import { quoteIdent } from "../engine/sql";
import type { ColumnProfile } from "../eda";
import type { DataHubCell } from "../types";
import type { EngineHandle } from "../engine/types";
import type { ProfileSource } from "./index";

export type QualityIssue =
  | { kind: "outliers"; column: string; count: number }
  /** count = number of non-null rows (all carrying the one identical value). */
  | { kind: "constant-column"; column: string; count: number }
  /** count = number of non-numeric values in an otherwise-numeric text column. */
  | { kind: "mixed-type"; column: string; count: number }
  /** count = number of rows that are exact duplicates of an earlier row. */
  | { kind: "duplicate-rows"; count: number };

/** A text column is "mixed" only when at least this fraction of its non-null values parse as
 *  numbers — so a free-text column with one incidental number is left alone, while a coded/numeric
 *  column carrying a few "N/A"/"unknown" sentinels is flagged (the cast-type fix). */
const MIXED_TYPE_NUMERIC_FRACTION = 0.5;

function toNumberOrZero(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function parsesAsNumber(v: DataHubCell): boolean {
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v !== "string") return false;
  const t = v.trim();
  if (t === "") return false;
  return Number.isFinite(Number(t));
}

// ── outliers ────────────────────────────────────────────────────────────────────────────────────

/** One aggregate query across every eligible numeric column at once. A column with std === 0
 *  (every value identical) is skipped: "3 standard deviations" is meaningless when there's no
 *  spread to measure, not a column that's somehow all outliers. */
export async function detectOutliersSql(engine: EngineHandle, tableSql: string, profiles: ColumnProfile[]): Promise<QualityIssue[]> {
  const candidates = profiles.filter((p) => p.numeric && p.numeric.std > 0);
  if (candidates.length === 0) return [];

  const exprs = candidates.map((p, i) => {
    const ident = quoteIdent(p.header);
    const { mean, std } = p.numeric!;
    const threshold = 3 * std;
    return `SUM(CASE WHEN ${ident} IS NOT NULL AND ABS(CAST(${ident} AS DOUBLE) - ${mean}) > ${threshold} THEN 1 ELSE 0 END) AS "o${i}"`;
  });
  const result = await engine.query(`SELECT ${exprs.join(", ")} FROM ${tableSql}`);
  const row = result.rows[0] ?? [];

  const issues: QualityIssue[] = [];
  candidates.forEach((p, i) => {
    const count = toNumberOrZero(row[i]);
    if (count > 0) issues.push({ kind: "outliers", column: p.header, count });
  });
  return issues;
}

/** Same check, over an in-memory sample — the fallback for the ~50 formats DuckDB can't read
 *  directly, matching every other JS/SQL dual-path feature in this codebase. */
export function detectOutliersJs(headers: string[], rows: DataHubCell[][], profiles: ColumnProfile[]): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const p of profiles) {
    if (!p.numeric || p.numeric.std <= 0) continue;
    const colIdx = headers.indexOf(p.header);
    if (colIdx === -1) continue;
    const { mean, std } = p.numeric;
    const threshold = 3 * std;
    let count = 0;
    for (const row of rows) {
      const v = row[colIdx];
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
      if (Number.isFinite(n) && Math.abs(n - mean) > threshold) count++;
    }
    if (count > 0) issues.push({ kind: "outliers", column: p.header, count });
  }
  return issues;
}

// ── constant columns ────────────────────────────────────────────────────────────────────────────

/** Pure ColumnProfile derivation — no query, and identical for both paths (both compute
 *  distinct/count/missing). Requires ≥2 non-null rows so a mostly-empty column with one stray
 *  value isn't called "constant". An all-null column is kind:"empty" and skipped. */
export function detectConstantColumns(profiles: ColumnProfile[]): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const p of profiles) {
    if (p.kind === "empty") continue;
    const nonNull = p.count - p.missing;
    if (p.distinct === 1 && nonNull >= 2) {
      issues.push({ kind: "constant-column", column: p.header, count: nonNull });
    }
  }
  return issues;
}

// ── mixed types ─────────────────────────────────────────────────────────────────────────────────

/** One query counting, per text column, how many non-null values parse as a number. A column is
 *  flagged when the numeric values are the majority (≥ MIXED_TYPE_NUMERIC_FRACTION) and at least
 *  one value isn't numeric — i.e. it wants to be a number column but a few sentinels block it. */
export async function detectMixedTypesSql(engine: EngineHandle, tableSql: string, profiles: ColumnProfile[]): Promise<QualityIssue[]> {
  const candidates = profiles.filter((p) => p.kind === "categorical" && p.count - p.missing >= 2);
  if (candidates.length === 0) return [];

  const exprs = candidates.map((p, i) => {
    const ident = quoteIdent(p.header);
    return `SUM(CASE WHEN ${ident} IS NOT NULL AND TRY_CAST(CAST(${ident} AS VARCHAR) AS DOUBLE) IS NOT NULL THEN 1 ELSE 0 END) AS "m${i}"`;
  });
  const result = await engine.query(`SELECT ${exprs.join(", ")} FROM ${tableSql}`);
  const row = result.rows[0] ?? [];

  const issues: QualityIssue[] = [];
  candidates.forEach((p, i) => {
    const nonNull = p.count - p.missing;
    const numericCount = toNumberOrZero(row[i]);
    const nonNumericCount = nonNull - numericCount;
    if (numericCount > 0 && nonNumericCount > 0 && numericCount >= MIXED_TYPE_NUMERIC_FRACTION * nonNull) {
      issues.push({ kind: "mixed-type", column: p.header, count: nonNumericCount });
    }
  });
  return issues;
}

/** Same check over an in-memory sample. */
export function detectMixedTypesJs(headers: string[], rows: DataHubCell[][], profiles: ColumnProfile[]): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const p of profiles) {
    if (p.kind !== "categorical") continue;
    const colIdx = headers.indexOf(p.header);
    if (colIdx === -1) continue;
    let numericCount = 0;
    let nonNumericCount = 0;
    for (const row of rows) {
      const v = row[colIdx];
      if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) continue;
      if (parsesAsNumber(v)) numericCount++;
      else nonNumericCount++;
    }
    const nonNull = numericCount + nonNumericCount;
    if (nonNull >= 2 && numericCount > 0 && nonNumericCount > 0 && numericCount >= MIXED_TYPE_NUMERIC_FRACTION * nonNull) {
      issues.push({ kind: "mixed-type", column: p.header, count: nonNumericCount });
    }
  }
  return issues;
}

// ── duplicate rows ──────────────────────────────────────────────────────────────────────────────

/** total rows − distinct rows, in one query. */
export async function detectDuplicateRowsSql(engine: EngineHandle, tableSql: string): Promise<QualityIssue[]> {
  const result = await engine.query(
    `SELECT (SELECT COUNT(*) FROM ${tableSql}) - (SELECT COUNT(*) FROM (SELECT DISTINCT * FROM ${tableSql})) AS dup`,
  );
  const dup = toNumberOrZero(result.rows[0]?.[0]);
  return dup > 0 ? [{ kind: "duplicate-rows", count: dup }] : [];
}

/** Same, over the in-memory sample — a Set of each row's JSON. */
export function detectDuplicateRowsJs(rows: DataHubCell[][]): QualityIssue[] {
  const seen = new Set<string>();
  let dup = 0;
  for (const row of rows) {
    const key = JSON.stringify(row);
    if (seen.has(key)) dup++;
    else seen.add(key);
  }
  return dup > 0 ? [{ kind: "duplicate-rows", count: dup }] : [];
}

// ── dispatcher ──────────────────────────────────────────────────────────────────────────────────

/** Dispatches on the same ProfileSource shape profileDataset itself takes, so a caller that
 *  already resolved one source for profiling reuses it here too instead of resolving a second.
 *  Dataset-level issues (duplicate-rows) sort first, then per-column ones. */
export async function detectQualityIssues(source: ProfileSource, profiles: ColumnProfile[]): Promise<QualityIssue[]> {
  const constant = detectConstantColumns(profiles);
  if (source.kind === "duckdb") {
    const dup = await detectDuplicateRowsSql(source.engine, source.tableSql);
    const outliers = await detectOutliersSql(source.engine, source.tableSql, profiles);
    const mixed = await detectMixedTypesSql(source.engine, source.tableSql, profiles);
    return [...dup, ...constant, ...mixed, ...outliers];
  }
  const headers = source.headers;
  const rows = source.rows as DataHubCell[][];
  return [
    ...detectDuplicateRowsJs(rows),
    ...constant,
    ...detectMixedTypesJs(headers, rows, profiles),
    ...detectOutliersJs(headers, rows, profiles),
  ];
}
