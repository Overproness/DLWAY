import type {
  DataFrame,
  PreprocessingPipeline,
  PipelineStep,
  FittedStepState,
  Transform,
  TransformResult,
} from "./types";
import { requireTransform } from "./registry";

export interface PipelineRunResult {
  pipeline: PreprocessingPipeline;
  df: DataFrame;
  log: string[];
}

/** Prefers fitAsync (mainThreadOnly transforms) over the synchronous fitTransform. */
async function runFitTransform(
  t: Transform,
  df: DataFrame,
  params: unknown,
): Promise<{ result: TransformResult; state: unknown }> {
  if (t.fitAsync) return t.fitAsync(df, params as never);
  return t.fitTransform(df, params as never);
}

/** Prefers transformAsync (mainThreadOnly transforms) over the synchronous transform. */
async function runTransform(
  t: Transform,
  df: DataFrame,
  params: unknown,
  state: unknown,
): Promise<TransformResult> {
  if (t.transformAsync) return t.transformAsync(df, params as never, state as never);
  return t.transform(df, params as never, state as never);
}

export class PipelineRunner {
  /**
   * Fits all enabled steps sequentially and returns a pipeline with
   * fittedStates populated, plus the fully transformed DataFrame.
   * Runs inside preprocessing-worker.ts for heavy pipelines.
   */
  static async fitTransform(
    pipeline: PreprocessingPipeline,
    df: DataFrame,
  ): Promise<PipelineRunResult> {
    const log: string[] = [];
    let currentDf = df;
    const fittedStates = { ...pipeline.fittedStates };

    for (const step of pipeline.steps) {
      if (!step.enabled) continue;
      try {
        const t = requireTransform(step.transformId);
        const { result, state } = await runFitTransform(t, currentDf, step.params);
        fittedStates[step.id] = {
          stepId: step.id,
          transformId: step.transformId,
          state: state as Record<string, unknown>,
          fittedAt: Date.now(),
          diagnostics: result.diagnostics,
        };
        log.push(`[${step.label ?? t.name}] ${result.diagnostics.join("; ") || "ok"}`);
        if (result.assertionPassed === false) {
          log.push(`  ⚠ Assertion failed`);
        }
        currentDf = result.df;
      } catch (err) {
        const msg = `[${step.label ?? step.transformId}] ERROR: ${String(err)}`;
        log.push(msg);
        // Continue with the unchanged DataFrame so downstream steps still run.
      }
    }

    return {
      pipeline: { ...pipeline, fittedStates, updatedAt: Date.now() },
      df: currentDf,
      log,
    };
  }

  /**
   * Applies a previously-fitted pipeline to new data (inference mode).
   * Skips steps where transform.trainingOnly === true.
   * Uses stored fittedStates — never re-fits.
   */
  static async transform(
    pipeline: PreprocessingPipeline,
    df: DataFrame,
  ): Promise<{ df: DataFrame; log: string[] }> {
    const log: string[] = [];
    let currentDf = df;

    for (const step of pipeline.steps) {
      if (!step.enabled) continue;
      try {
        const t = requireTransform(step.transformId);
        if (t.trainingOnly) {
          log.push(`[${step.label ?? t.name}] skipped (training-only)`);
          continue;
        }
        const fittedState = pipeline.fittedStates[step.id];
        if (!fittedState) {
          log.push(`[${step.label ?? t.name}] WARNING: no fitted state — step skipped`);
          continue;
        }
        const result = await runTransform(
          t,
          currentDf,
          step.params,
          fittedState.state,
        );
        log.push(`[${step.label ?? t.name}] ${result.diagnostics.join("; ") || "ok"}`);
        if (result.assertionPassed === false) {
          log.push(`  ⚠ Assertion failed`);
        }
        currentDf = result.df;
      } catch (err) {
        log.push(`[${step.label ?? step.transformId}] ERROR: ${String(err)}`);
      }
    }

    return { df: currentDf, log };
  }

  /**
   * Re-fits only the listed step IDs, leaving other steps' fitted states untouched.
   * Useful when a user edits params of one step and wants to re-run from that point.
   * Data is threaded from the start; already-fitted steps before the first re-fit
   * step use their stored transform() results to feed into re-fit steps.
   */
  static async incrementalFit(
    pipeline: PreprocessingPipeline,
    df: DataFrame,
    stepsToRefit: string[],
  ): Promise<PipelineRunResult> {
    const refitSet = new Set(stepsToRefit);
    const log: string[] = [];
    let currentDf = df;
    const fittedStates = { ...pipeline.fittedStates };

    for (const step of pipeline.steps) {
      if (!step.enabled) continue;
      try {
        const t = requireTransform(step.transformId);
        if (refitSet.has(step.id) || !fittedStates[step.id]) {
          // Re-fit this step
          const { result, state } = await runFitTransform(t, currentDf, step.params);
          fittedStates[step.id] = {
            stepId: step.id,
            transformId: step.transformId,
            state: state as Record<string, unknown>,
            fittedAt: Date.now(),
            diagnostics: result.diagnostics,
          };
          log.push(`[${step.label ?? t.name}] (re-fitted) ${result.diagnostics.join("; ") || "ok"}`);
          currentDf = result.df;
        } else {
          // Apply existing fitted state
          if (t.trainingOnly) continue;
          const result = await runTransform(t, currentDf, step.params, fittedStates[step.id].state);
          log.push(`[${step.label ?? t.name}] (cached) ${result.diagnostics.join("; ") || "ok"}`);
          currentDf = result.df;
        }
      } catch (err) {
        log.push(`[${step.label ?? step.transformId}] ERROR: ${String(err)}`);
      }
    }

    return {
      pipeline: { ...pipeline, fittedStates, updatedAt: Date.now() },
      df: currentDf,
      log,
    };
  }
}
