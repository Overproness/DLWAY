// SQL generation AND live engine-aware folding for join/union — the two multiInput transforms
// compileSql.ts's own FOLDERS registry deliberately excludes, since folding them needs a live
// engine (to resolve the secondary dataset and probe both sides' real column names for correct
// conflict-suffix resolution), which that file has no access to by design ("heavy-import-free").
//
// Two layers, matching compileSql.ts's own split between a folder function and compileSteps's
// orchestration loop:
//  - compileJoinSql/compileUnionSql: pure, sync, unit-testable SQL-string generators — given
//    explicit column-name lists (not looked up here), they replicate join.ts's resolveColumnName
//    and union.ts's schema-mismatch check exactly.
//  - compileStepsWithMultiInput: the async orchestration that probes those column lists via a live
//    EngineHandle and a real secondary dataset (loadDatasetSource), then folds every OTHER step in
//    the pipeline too via compileSql.ts's own foldStep — a strict superset of compileSteps() for
//    any pipeline, foldable steps around a join/union included, not just the join/union itself.

import { quoteIdent } from "../engine/sql";
import { foldStep, type FoldResult } from "./compileSql";
import { loadDatasetSource } from "./loadDatasetSource";
import { getTransform } from "../../ml/preprocessing/registry";
import { joinManualRenames, unionColumnMappings } from "../../ml/preprocessing/recordParam";
import type { PipelineStep } from "../../ml/preprocessing/types";
import type { EngineHandle } from "../engine/types";
import type { CompileStepsResult } from "./compileSql";

export type JoinType = "inner" | "left" | "right" | "outer" | "anti_left" | "anti_right";
export type ConflictStrategy = "suffix_both" | "prefer_left" | "prefer_right" | "manual";

// Mirrors join.ts's own KeyPair shape ({left, right} column names) without importing it directly
// — that file isn't a shared types module, and depending on a specific transform's internal
// export would be a more fragile coupling than just repeating this two-field shape here.
export interface JoinKeyPair {
  left: string;
  right: string;
}

export interface JoinSqlOptions {
  leftSql: string;
  rightSql: string;
  keyPairs: JoinKeyPair[];
  joinType: JoinType;
  /** Every left/right output column name, in source order — needed to detect collisions and
   *  produce the same combined output schema join.ts's own transformMulti always emits (right
   *  columns null-valued for an unmatched anti_left row, and vice versa for anti_right — not just
   *  "whichever side matched", which is what this file's SQL generated before this fix). */
  leftColumns: string[];
  rightColumns: string[];
  columnConflictResolution: ConflictStrategy;
  /** Only consulted when columnConflictResolution === "manual" — keyed "{originalName}_{side}",
   *  the exact key join.ts's own resolveColumnName generates. */
  manualRenames: Record<string, string>;
}

// Mirrors join.ts's resolveColumnName exactly: null means "drop this column from the output"
// (prefer_left drops the colliding right column, prefer_right drops the colliding left one).
function resolveColumnName(
  name: string,
  side: "left" | "right",
  leftNames: Set<string>,
  rightNames: Set<string>,
  strategy: ConflictStrategy,
  manualRenames: Record<string, string>,
): string | null {
  const collides = leftNames.has(name) && rightNames.has(name);
  if (!collides) return name;
  if (strategy === "prefer_left") return side === "left" ? name : null;
  if (strategy === "prefer_right") return side === "right" ? name : null;
  const suffixed = `${name}_${side}`;
  if (strategy === "manual") return manualRenames[suffixed] || suffixed;
  return suffixed; // suffix_both
}

interface ResolvedProjection {
  /** `_l."col" AS "out"` / `_r."col" AS "out"`, or `NULL AS "out"` for the anti-join's non-real side. */
  exprs: string[];
}

function projectSide(
  columns: string[],
  side: "left" | "right",
  leftNames: Set<string>,
  rightNames: Set<string>,
  strategy: ConflictStrategy,
  manualRenames: Record<string, string>,
  alias: string | null, // null means "this side has no real row here" (the anti-join's other side)
): ResolvedProjection {
  const exprs: string[] = [];
  for (const name of columns) {
    const outName = resolveColumnName(name, side, leftNames, rightNames, strategy, manualRenames);
    if (outName == null) continue;
    exprs.push(alias == null ? `NULL AS ${quoteIdent(outName)}` : `${alias}.${quoteIdent(name)} AS ${quoteIdent(outName)}`);
  }
  return { exprs };
}

/** `leftSql`/`rightSql` must already be complete SELECT statements (e.g. compileSteps() output),
 *  not bare table-function references — same convention as compileSql.ts throughout. Returns null
 *  only for an unconfigured join (no key pairs) — fuzzy matching has no SQL equivalent and must be
 *  checked by the caller before ever calling this (see compileStepsWithMultiInput below). */
export function compileJoinSql(options: JoinSqlOptions): string | null {
  if (options.keyPairs.length === 0) return null;
  const onClause = options.keyPairs
    .map((kp) => `_l.${quoteIdent(kp.left)} = _r.${quoteIdent(kp.right)}`)
    .join(" AND ");

  const leftNames = new Set(options.leftColumns);
  const rightNames = new Set(options.rightColumns);
  const { columnConflictResolution: strategy, manualRenames } = options;

  if (options.joinType === "anti_left" || options.joinType === "anti_right") {
    const isLeft = options.joinType === "anti_left";
    const leftProj = projectSide(options.leftColumns, "left", leftNames, rightNames, strategy, manualRenames, isLeft ? "_l" : null);
    const rightProj = projectSide(options.rightColumns, "right", leftNames, rightNames, strategy, manualRenames, isLeft ? null : "_r");
    const selectList = [...leftProj.exprs, ...rightProj.exprs].join(", ");
    return isLeft
      ? `SELECT ${selectList} FROM (${options.leftSql}) AS _l WHERE NOT EXISTS (SELECT 1 FROM (${options.rightSql}) AS _r WHERE ${onClause})`
      : `SELECT ${selectList} FROM (${options.rightSql}) AS _r WHERE NOT EXISTS (SELECT 1 FROM (${options.leftSql}) AS _l WHERE ${onClause})`;
  }

  const leftProj = projectSide(options.leftColumns, "left", leftNames, rightNames, strategy, manualRenames, "_l");
  const rightProj = projectSide(options.rightColumns, "right", leftNames, rightNames, strategy, manualRenames, "_r");
  const selectList = [...leftProj.exprs, ...rightProj.exprs].join(", ");

  const joinKeyword: Record<Exclude<JoinType, "anti_left" | "anti_right">, string> = {
    inner: "INNER JOIN",
    left: "LEFT JOIN",
    right: "RIGHT JOIN",
    outer: "FULL OUTER JOIN",
  };
  const kw = joinKeyword[options.joinType as "inner" | "left" | "right" | "outer"];
  return `SELECT ${selectList} FROM (${options.leftSql}) AS _l ${kw} (${options.rightSql}) AS _r ON ${onClause}`;
}

export type ColumnAlignment = "by_name" | "by_position";
export type SchemaMismatchStrategy = "fill_null" | "error" | "coerce_type";

export interface UnionSqlOptions {
  /** First input is the primary/left branch, matching union.ts's own inputs[0] convention. */
  inputSql: string[];
  columnAlignment: ColumnAlignment;
  schemaMismatchStrategy: SchemaMismatchStrategy;
  /** Per-input column name lists, same order/length as inputSql — used only to pre-check
   *  schemaMismatchStrategy: "error" (DuckDB's own UNION ALL BY NAME already null-fills/coerces
   *  for fill_null and coerce_type natively, matching union.ts's own semantics for those two without
   *  needing to re-derive them here). */
  inputColumns: string[][];
}

/** DuckDB's native UNION ALL BY NAME already does column-name alignment with NULL-filling for
 *  missing columns per input — the same semantics union.ts's own by_name mode implements by
 *  hand, so this defers to the engine instead of re-deriving it. by_position uses plain UNION
 *  ALL, which requires every input to have the same column count (DuckDB errors otherwise, same
 *  as union.ts's own schemaMismatchStrategy:"error" would reject with a mismatch diagnostic). */
export function compileUnionSql(options: UnionSqlOptions): string | null {
  if (options.inputSql.length < 2) return null;
  if (options.schemaMismatchStrategy === "error") {
    if (options.columnAlignment === "by_position") {
      const width = options.inputColumns[0]?.length ?? 0;
      if (options.inputColumns.some((cols) => cols.length !== width)) return null;
    } else {
      // Mirrors union.ts's own "error" check exactly: allNames is the union of every input's
      // columns, and a mismatch is any input missing at least one name from that union.
      const allNames = new Set(options.inputColumns.flat());
      const mismatched = options.inputColumns.some((cols) => cols.length !== allNames.size);
      if (mismatched) return null;
    }
  }
  const joiner = options.columnAlignment === "by_position" ? " UNION ALL " : " UNION ALL BY NAME ";
  return options.inputSql.map((sql) => `(${sql})`).join(joiner);
}

interface MultiInputContext {
  projectId: string;
  engine: EngineHandle;
}

async function probeColumns(engine: EngineHandle, sql: string): Promise<string[]> {
  const result = await engine.query(`${sql} LIMIT 0`);
  return result.columns.map((c) => c.name);
}

/** Folds one join/union step against the already-folded `leftSql`, or null when it can't be
 *  folded: no secondary dataset picked yet, the secondary fails to resolve, fuzzy matching is on
 *  (join — no SQL equivalent), a non-trivial per-input column mapping is set (union — needs
 *  per-input SELECT renaming this pass doesn't build, scoped out same as compileSql.ts's other
 *  "needs more than a string transform" refusals), or a schema probe throws. Never throws itself —
 *  every failure mode just means "don't fold this step," matching every other folder's contract. */
async function foldMultiInputStep(step: PipelineStep, leftSql: string, ctx: MultiInputContext): Promise<FoldResult | null> {
  const secondaryDatasetId = (step.params as { secondaryDatasetId?: string }).secondaryDatasetId;
  if (!secondaryDatasetId) return null;

  try {
    if (step.transformId === "join") {
      const params = step.params as {
        keyPairs?: JoinKeyPair[];
        joinType?: JoinType;
        fuzzyMatch?: boolean;
        columnConflictResolution?: ConflictStrategy;
        manualRenames?: Record<string, string>;
      };
      if (params.fuzzyMatch) return null; // no SQL equivalent — same refusal as compileSql.ts's other fuzzy case
      const keyPairs = params.keyPairs ?? [];
      if (keyPairs.length === 0) return null;

      const secondary = await loadDatasetSource(ctx.projectId, secondaryDatasetId, ctx.engine, 0);
      if (!secondary) return null;
      const rightSql = `SELECT * FROM ${secondary.tableSql}`;

      const [leftColumns, rightColumns] = await Promise.all([
        probeColumns(ctx.engine, leftSql),
        probeColumns(ctx.engine, rightSql),
      ]);

      const sql = compileJoinSql({
        leftSql,
        rightSql,
        keyPairs,
        joinType: params.joinType ?? "inner",
        leftColumns,
        rightColumns,
        columnConflictResolution: params.columnConflictResolution ?? "suffix_both",
        manualRenames: joinManualRenames(params.manualRenames),
      });
      return sql ? { sql } : null;
    }

    if (step.transformId === "union") {
      const params = step.params as {
        columnAlignment?: ColumnAlignment;
        schemaMismatchStrategy?: SchemaMismatchStrategy;
        columnMappings?: Record<number, Record<string, string | null>>;
      };
      // A non-empty per-input column mapping needs a per-input SELECT ... AS rename/drop pass
      // before the union — real, buildable, but a separate, larger addition than this pass's
      // scope; refuse rather than silently ignore the mapping the user configured.
      const hasMapping = Object.values(unionColumnMappings(params.columnMappings)).some((m) => Object.keys(m).length > 0);
      if (hasMapping) return null;

      const secondary = await loadDatasetSource(ctx.projectId, secondaryDatasetId, ctx.engine, 0);
      if (!secondary) return null;
      const rightSql = `SELECT * FROM ${secondary.tableSql}`;

      const [leftColumns, rightColumns] = await Promise.all([
        probeColumns(ctx.engine, leftSql),
        probeColumns(ctx.engine, rightSql),
      ]);

      const sql = compileUnionSql({
        inputSql: [leftSql, rightSql],
        columnAlignment: params.columnAlignment ?? "by_name",
        schemaMismatchStrategy: params.schemaMismatchStrategy ?? "fill_null",
        inputColumns: [leftColumns, rightColumns],
      });
      return sql ? { sql } : null;
    }
  } catch {
    return null; // a probe/registration failure just means "don't fold this step"
  }

  return null;
}

/** compileSql.ts's compileSteps(), extended to actually fold past a join/union step instead of
 *  always stopping there — a strict superset for any pipeline: every single-input step folds
 *  exactly as compileSteps() already does (via its own foldStep), and a join/union step now folds
 *  too whenever its secondary dataset is picked and its params fall inside the scope documented on
 *  foldMultiInputStep above, letting folding continue into whatever comes after it. Async only
 *  because a join/union fold needs a live engine round-trip (loadDatasetSource + two schema
 *  probes) that compileSteps() itself has no access to and must stay synchronous for (its other
 *  caller, useTransformSession's live indicator, calls it directly in a render body). */
export async function compileStepsWithMultiInput(
  steps: PipelineStep[],
  baseTableSql: string,
  ctx: MultiInputContext,
): Promise<CompileStepsResult> {
  let sql = `SELECT * FROM ${baseTableSql}`;
  let foldedCount = 0;
  let blockedAtStepId: string | null = null;

  for (const step of steps) {
    if (!step.enabled) continue;
    const isMultiInput = getTransform(step.transformId)?.multiInput === true;
    const result = isMultiInput ? await foldMultiInputStep(step, sql, ctx) : foldStep(sql, step);
    if (!result) {
      blockedAtStepId = step.id;
      break;
    }
    sql = result.sql;
    foldedCount++;
  }

  return { sql: foldedCount > 0 ? sql : null, foldedCount, blockedAtStepId };
}
