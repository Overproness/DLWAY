// Dual-path recipe execution — the plan's own "why DuckDB is here" logic: prefer the SQL-folded
// path (out-of-core, arbitrary row count) and fall back to the JS PipelineRunner, guarded by a
// row-count ceiling, when any step doesn't fold.
//
// Scope note: this runs the *whole* pipeline in JS on fallback, not the plan's ideal hybrid
// ("folded prefix in SQL, unfolded tail in JS on the prefix's output") — that needs converting a
// DuckDB query result back into a DataFrame mid-pipeline, which isn't built yet. Correct, just
// not as fast as the hybrid would be for a mostly-foldable pipeline; `folding.blockedAtStepId`
// still reports exactly where folding would have stopped, so a caller can show the same "folded
// through step N" indicator the plan describes.
//
// Also scope note: this covers execution only (steps 2-3 of the plan's 7-step applyRecipe:
// "execute" and "produce storable bytes"). Wiring the result into datasetStore.addVersion,
// putBlob, profiling, and lineage needs a live dataset/project context to integrate against
// meaningfully — deferred as a separate follow-on, same reasoning as chunks 3/5/7's live-wiring
// deferrals.

import { PipelineRunner } from "../../ml/preprocessing/pipeline";
import type { DataFrame, PreprocessingPipeline } from "../../ml/preprocessing/types";
import { compileSteps } from "./compileSql";
import { dataFrameToCsv } from "./dataFrameToCsv";
import { copySelectToParquet } from "../engine/convert";
import type { EngineHandle } from "../engine/types";

/** Above this row count, the JS fallback refuses rather than risk exhausting memory or hanging
 *  the tab. Only applies when the pipeline has to run in JS — the fully-folded SQL path is
 *  out-of-core and has no such limit, which is the entire point of preferring it. */
export const TRANSFORM_JS_MAX_ROWS = 2_000_000;

export interface ExecuteRecipeInput {
  pipeline: PreprocessingPipeline;
  engine: EngineHandle;
  /** FROM-clause reference for the source (a FormatDescriptor.duckdbReader(...) result). */
  baseTableSql: string;
  /** Only invoked if the JS fallback ends up running — lazy so a fully-folding pipeline never
   *  has to materialize the whole source. */
  loadBaseDataFrame: () => Promise<DataFrame>;
}

export interface FoldingSummary {
  totalSteps: number;
  foldedCount: number;
  blockedAtStepId: string | null;
}

export type ExecuteRecipeResult =
  | { ok: true; format: "parquet"; bytes: Uint8Array; rowCount: number; folding: FoldingSummary }
  | { ok: true; format: "csv"; bytes: Uint8Array; rowCount: number; folding: FoldingSummary; log: string[] }
  | { ok: false; reason: "too-many-rows-for-js-fallback"; rowCount: number; maxRows: number; folding: FoldingSummary };

export async function executeRecipe(input: ExecuteRecipeInput): Promise<ExecuteRecipeResult> {
  const compiled = compileSteps(input.pipeline.steps, input.baseTableSql);
  const folding: FoldingSummary = {
    totalSteps: input.pipeline.steps.filter((s) => s.enabled).length,
    foldedCount: compiled.foldedCount,
    blockedAtStepId: compiled.blockedAtStepId,
  };

  if (compiled.sql !== null && compiled.blockedAtStepId === null) {
    const { bytes, rowCount } = await copySelectToParquet(input.engine, compiled.sql);
    return { ok: true, format: "parquet", bytes, rowCount, folding };
  }

  const baseDf = await input.loadBaseDataFrame();
  if (baseDf.rowCount > TRANSFORM_JS_MAX_ROWS) {
    return {
      ok: false,
      reason: "too-many-rows-for-js-fallback",
      rowCount: baseDf.rowCount,
      maxRows: TRANSFORM_JS_MAX_ROWS,
      folding,
    };
  }

  const jsResult = await PipelineRunner.fitTransform(input.pipeline, baseDf);
  const bytes = new TextEncoder().encode(dataFrameToCsv(jsResult.df));
  return { ok: true, format: "csv", bytes, rowCount: jsResult.df.rowCount, folding, log: jsResult.log };
}
