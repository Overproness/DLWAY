// A search over the settings of a recipe: run the recipe with different values of some of its steps' settings, read one number off each result, and keep the settings that give the best.
// The strategies are the ones the model tuner has (grid, random, Bayesian), plus hill climbing, simulated annealing and a genetic search; it is the same search with a recipe in place
// of a model. A person uses it to find, say, the threshold that keeps the most rows under a cost, or the number of bins that gives the most even groups.
import "../../ml/preprocessing/transforms";
import { PipelineRunner } from "../../ml/preprocessing/pipeline";
import { runStudy } from "../../ml/tune/study";
import type { DataFrame, PipelineStep, PreprocessingPipeline } from "../../ml/preprocessing/types";
import type { Direction, ParamSpec, ParamValue, Params, Trial, TuneMethod } from "../../ml/tune/types";

export interface ParameterBinding {
  /** The step whose setting is searched. */
  stepId: string;
  /** The setting's name in the step; a setting inside a list or group is reached by its path ("conditions.0.value"). */
  param: string;
  kind: "int" | "float" | "categorical";
  min?: number;
  max?: number;
  log?: boolean;
  step?: number;
  choices?: ParamValue[];
}

export interface ParameterSearchOptions {
  steps: PipelineStep[];
  frame: DataFrame;
  bindings: ParameterBinding[];
  /** The number to improve, read from the table the recipe makes. A null (nothing to read) counts as a failed trial. */
  score: (result: DataFrame) => number | null;
  method?: TuneMethod;
  direction?: Direction;
  trials?: number;
  seed?: number;
  secondaryInputs?: Record<string, DataFrame[]>;
  signal?: AbortSignal;
}

export interface ParameterSearchResult {
  /** The best settings and the score they gave; null when no trial worked. */
  best: { settings: Record<string, ParamValue>; value: number } | null;
  trials: Trial[];
  /** The recipe with the best settings in place (the one given when nothing worked). */
  steps: PipelineStep[];
}

/** The key of a bound setting in a trial: "stepId.param". */
export const bindingKey = (b: Pick<ParameterBinding, "stepId" | "param">): string => `${b.stepId}.${b.param}`;

function specOf(b: ParameterBinding): ParamSpec {
  const name = bindingKey(b);
  if (b.kind === "categorical") {
    if (!b.choices || b.choices.length === 0) throw new Error(`Give the values to try for ${b.param}.`);
    return { kind: "categorical", name, choices: b.choices };
  }
  if (typeof b.min !== "number" || typeof b.max !== "number" || !(b.max >= b.min)) throw new Error(`Give the smallest and largest value to try for ${b.param}.`);
  return b.kind === "int" ? { kind: "int", name, min: b.min, max: b.max, log: b.log, step: b.step } : { kind: "float", name, min: b.min, max: b.max, log: b.log };
}

/** A copy of `target` with the value at `path` ("conditions.0.value") replaced, copying only what lies along the path. */
function withValueAt(target: unknown, path: readonly string[], value: ParamValue): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  if (Array.isArray(target)) {
    const copy = [...target];
    copy[Number(head)] = withValueAt(copy[Number(head)], rest, value);
    return copy;
  }
  const base = typeof target === "object" && target !== null ? (target as Record<string, unknown>) : {};
  return { ...base, [head]: withValueAt(base[head], rest, value) };
}

/** The recipe with some settings changed (the steps given are not touched). */
export function applySettings(steps: readonly PipelineStep[], settings: Params): PipelineStep[] {
  return steps.map((s) => {
    const mine = Object.entries(settings).filter(([key]) => key.startsWith(`${s.id}.`));
    if (mine.length === 0) return s;
    let params: unknown = s.params;
    for (const [key, v] of mine) params = withValueAt(params, key.slice(s.id.length + 1).split("."), v);
    return { ...s, params: params as PipelineStep["params"] };
  });
}

export async function searchRecipeParameters(options: ParameterSearchOptions): Promise<ParameterSearchResult> {
  for (const b of options.bindings) if (!options.steps.some((s) => s.id === b.stepId)) throw new Error(`The recipe has no step "${b.stepId}".`);
  if (options.bindings.length === 0) throw new Error("Pick at least one setting to search.");
  const space = { params: options.bindings.map(specOf) };
  const direction = options.direction ?? "maximize";
  const result = await runStudy({
    space,
    method: options.method ?? "tpe",
    direction,
    seed: options.seed ?? 1,
    maxTrials: options.trials ?? 30,
    signal: options.signal,
    evaluate: async (params) => {
      const pipeline: PreprocessingPipeline = { id: "parameter-search", name: "parameter-search", steps: applySettings(options.steps, params), fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
      const run = await PipelineRunner.fitTransform(pipeline, options.frame, { strict: true, secondaryInputs: options.secondaryInputs });
      if (run.failedStepId) throw new Error(`Step ${run.failedStepId} failed: ${run.failedError}`);
      const value = options.score(run.df);
      if (value === null || !Number.isFinite(value)) throw new Error("The recipe's result has no number to score.");
      return value;
    },
  });
  const best = result.best;
  return {
    best: best && best.value !== null ? { settings: best.params, value: best.value } : null,
    trials: result.trials,
    steps: best ? applySettings(options.steps, best.params) : [...options.steps],
  };
}
