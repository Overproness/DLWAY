import type {
  DataFrame,
  PreprocessingPipeline,
  PipelineStep,
  FittedStepState,
} from "./types";
import { requireTransform } from "./registry";

export interface PipelineRunResult {
  pipeline: PreprocessingPipeline;
  df: DataFrame;
  log: string[];
}

export class PipelineRunner {
  /**
   * Fits all enabled steps sequentially and returns a pipeline with
   * fittedStates populated, plus the fully transformed DataFrame.
   * Runs inside preprocessing-worker.ts for heavy pipelines.
   */
  static fitTransform(
    pipeline: PreprocessingPipeline,
    df: DataFrame,
  ): PipelineRunResult {
    const log: string[] = [];
    let currentDf = df;
    const fittedStates = { ...pipeline.fittedStates };

    for (const step of pipeline.steps) {
      if (!step.enabled) continue;
      try {
        const t = requireTransform(step.transformId);
        const { result, state } = t.fitTransform(currentDf, step.params as never);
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
  static transform(
    pipeline: PreprocessingPipeline,
    df: DataFrame,
  ): { df: DataFrame; log: string[] } {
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
        const result = t.transform(
          currentDf,
          step.params as never,
          fittedState.state as never,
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
  static incrementalFit(
    pipeline: PreprocessingPipeline,
    df: DataFrame,
    stepsToRefit: string[],
  ): PipelineRunResult {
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
          const { result, state } = t.fitTransform(currentDf, step.params as never);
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
          const result = t.transform(currentDf, step.params as never, fittedStates[step.id].state as never);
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
