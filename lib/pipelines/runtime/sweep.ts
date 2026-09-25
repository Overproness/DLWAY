// Running one pipeline over several values of one parameter (plan §4.3, "repeat an ML experiment").
// A sweep is nothing special to the engine: it is the same published revision run once per value, one
// after another, each a normal recorded run with its own parameter values — so the results land in the
// run history and can be compared like any other runs. Steps that don't depend on the swept value are
// reused between the runs by the ordinary result cache.

import { coerceParameterValue } from "../parameters";
import type { ParameterValue, PipelineParameter, PipelineRunStatus } from "../types";
import { awaitRunTerminal, cancelRun, startRun } from "./coordinator";

/** How many runs one sweep may start. */
export const MAX_SWEEP_RUNS = 12;

export type SweepValues = { ok: true; values: ParameterValue[] } | { ok: false; message: string };

/** The values a sweep tries, from what was typed: a comma- or space-separated list, each held to the
 *  parameter's own rules. Repeats are dropped, and the order typed is the order run. */
export function parseSweepValues(parameter: PipelineParameter, text: string): SweepValues {
  const parts = text
    .split(/[,\n]+/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
  // A number list may also be space-separated ("1 2 3"); text values may contain spaces, so only numbers are split further.
  const tokens = parameter.type === "number" ? parts.flatMap((p) => p.split(/\s+/)) : parts;
  if (tokens.length === 0) return { ok: false, message: "Give at least one value." };

  const values: ParameterValue[] = [];
  for (const token of tokens) {
    const coerced = coerceParameterValue(parameter, token);
    if (!coerced.ok) return { ok: false, message: coerced.message };
    if (!values.includes(coerced.value)) values.push(coerced.value);
  }
  if (values.length > MAX_SWEEP_RUNS) return { ok: false, message: `A sweep can try at most ${MAX_SWEEP_RUNS} values at once (you gave ${values.length}).` };
  return { ok: true, values };
}

export interface SweepRunResult {
  value: ParameterValue;
  /** Absent when the run could not even start. */
  runId?: string;
  status?: PipelineRunStatus;
  /** Why it could not start. */
  issues?: string[];
}

export interface SweepInput {
  projectId: string;
  revisionId: string;
  parameter: PipelineParameter;
  values: ParameterValue[];
  /** Values for the pipeline's other parameters, the same in every run of the sweep. */
  fixed: Record<string, unknown>;
  reuseResults?: boolean;
  /** Called as each run starts and finishes, with everything so far and which run is going. */
  onProgress?: (results: SweepRunResult[], active: number | null) => void;
  /** Aborting stops the run in progress and starts no more. */
  signal?: AbortSignal;
}

export interface SweepOutcome {
  results: SweepRunResult[];
  /** True when the sweep ended early because it was stopped. */
  stopped: boolean;
}

export async function runSweep(input: SweepInput): Promise<SweepOutcome> {
  const results: SweepRunResult[] = [];
  let stopped = false;

  for (let i = 0; i < input.values.length; i++) {
    if (input.signal?.aborted) {
      stopped = true;
      break;
    }
    const value = input.values[i];
    input.onProgress?.(results, i);

    const started = await startRun({
      projectId: input.projectId,
      revisionId: input.revisionId,
      reuseResults: input.reuseResults,
      parameterValues: { ...input.fixed, [input.parameter.name]: value },
      triggerContext: { kind: "manual", sweep: { parameter: input.parameter.name, index: i + 1, of: input.values.length } },
    });
    if (!started.ok) {
      results.push({ value, issues: started.issues.map((issue) => issue.message) });
      continue;
    }

    const stop = () => cancelRun(started.runId);
    input.signal?.addEventListener("abort", stop, { once: true });
    const finished = await awaitRunTerminal(started.runId);
    input.signal?.removeEventListener("abort", stop);
    results.push({ value, runId: started.runId, status: finished.status });
    if (input.signal?.aborted) {
      stopped = true;
      break;
    }
  }

  input.onProgress?.(results, null);
  return { results, stopped };
}
