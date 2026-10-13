// Runs Transform steps the way Apply does: folded into one SQL statement when every step folds, otherwise in JavaScript by the PipelineRunner. The harness runs BOTH whenever
// both are possible, so a suite can hold the folded result and the JavaScript result to the same golden numbers (the app picks between them by table size, so a person gets whichever).
import "../../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../../lib/ml/preprocessing/pipeline";
import { defaultParams } from "../../../lib/ml/preprocessing/registry";
import { compileSteps } from "../../../lib/dataHub/transform/compileSql";
import { engineResultToDataFrame } from "../../../lib/dataHub/transform/loadDatasetSource";
import { frameOf } from "./engine";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DataFrame, PipelineStep, PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";

let counter = 0;

/** A step as the Transform window records it: the settings the form starts with, then the ones the person changed. */
export function step(transformId: string, params: Record<string, unknown> = {}, extra: Partial<PipelineStep> = {}): PipelineStep {
  return { id: `s${++counter}`, transformId, params: { ...defaultParams(transformId), ...params }, enabled: true, ...extra };
}

export function pipelineOf(steps: PipelineStep[], extra: Partial<PreprocessingPipeline> = {}): PreprocessingPipeline {
  return { id: "parity", name: "parity", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0, ...extra };
}

export interface RecipeRun {
  /** The result of the JavaScript steps. Always present. */
  js: DataFrame;
  /** What the JavaScript steps said. */
  log: string[];
  /** The result of the SQL the steps fold into, or null when some step does not fold. */
  sql: DataFrame | null;
  /** The folded statement, or null. */
  statement: string | null;
  /** The step the folding stopped at, or null when every step folded. */
  blockedAt: string | null;
}

export interface RecipeOptions {
  /** Secondary tables for a Join / Append step, by step id (the JavaScript path). */
  secondary?: Record<string, DataFrame[]>;
  /** Skip the JavaScript run (for a table too large for it). */
  skipJs?: boolean;
  targetColumns?: string[];
}

/** Runs the steps over the table `baseSql` (a `read_csv_auto(...)` reference) both ways. A step that throws fails the run, as Transform's strict mode does. */
export async function runRecipe(engine: EngineHandle, baseSql: string, steps: PipelineStep[], options: RecipeOptions = {}): Promise<RecipeRun> {
  const compiled = compileSteps(steps, baseSql);
  const folded = compiled.sql !== null && compiled.blockedAtStepId === null;
  let sql: DataFrame | null = null;
  if (folded) sql = engineResultToDataFrame(await engine.query(compiled.sql!));
  let js: DataFrame = { rowCount: 0, columns: [] };
  let log: string[] = [];
  if (!options.skipJs) {
    const base = await frameOf(engine, baseSql);
    const result = await PipelineRunner.fitTransform(pipelineOf(steps, { targetColumns: options.targetColumns }), base, { strict: true, secondaryInputs: options.secondary });
    if (result.failedStepId) throw new Error(`Step ${result.failedStepId} failed: ${result.failedError}`);
    js = result.df;
    log = result.log;
  }
  return { js, log, sql, statement: folded ? compiled.sql : null, blockedAt: compiled.blockedAtStepId };
}

/** Runs the steps over an in-memory table, JavaScript only. */
export async function runOnFrame(df: DataFrame, steps: PipelineStep[], options: Pick<RecipeOptions, "secondary" | "targetColumns"> = {}): Promise<{ df: DataFrame; log: string[] }> {
  const result = await PipelineRunner.fitTransform(pipelineOf(steps, { targetColumns: options.targetColumns }), df, { strict: true, secondaryInputs: options.secondary });
  if (result.failedStepId) throw new Error(`Step ${result.failedStepId} failed: ${result.failedError}`);
  return { df: result.df, log: result.log };
}

/** The result of every path that ran: the JavaScript steps, and the folded SQL when it exists. A suite asserts the golden numbers on each. */
export function paths(run: RecipeRun): DataFrame[] {
  return run.sql ? [run.js, run.sql] : [run.js];
}
