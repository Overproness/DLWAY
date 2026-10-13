// One trial of a search over a classical model: apply the settings to the algorithm's node, turn the graph into its training script (the generator Model
// Builder uses), run it on each fit's rows in a pool worker, and score the fitted model on the validation rows of that fit. A trial with several fits
// (k-fold) scores the mean.

import { generateClassicalCode } from "@/components/studio/builder/classicalCodeGenerator";
import type { BuilderNodeData } from "@/components/studio/builder/types";
import type { DatasetMLSchema } from "@/lib/dataHub/schema/mlSchema";
import { buildClassicalModelFile } from "../classical/file";
import { ClassicalPool } from "./classicalWorker";
import { thinFit, type Fit } from "./data";
import type { TrialContext, TrialOutcome } from "./study";
import { scoreModelOn, type TuneMetric } from "./metrics";
import { applyToConfig } from "./spaces";
import type { TrialData } from "./data";
import type { Params } from "./types";

export interface ClassicalTrialSetup {
  nodes: BuilderNodeData[];
  /** The algorithm node being tuned. */
  nodeId: string;
  target: string;
  metric: TuneMetric;
  /** Seeds the algorithm: every trial uses it, so trials differ only in their settings. */
  seed: number;
  data: TrialData;
  pool: ClassicalPool;
  name?: string;
  /** The Schema Editor's column roles: id, timestamp and ignored columns are left out of the features, as when the model is trained. */
  mlSchema?: DatasetMLSchema;
  /** The target is a number: thinning the train rows spreads no classes. */
  regression?: boolean;
}

/** The shares of the train rows a trial is tried on first, when poor trials are to be stopped early: a trial that is clearly behind on a ninth of the rows, or a third of them, is not
 *  worth the whole. Left out when there are too few rows for a share to mean anything. */
export const FIDELITY_SHARES = [1 / 9, 1 / 3];
export const MIN_ROWS_AT_FIRST_RUNG = 20;

export function fidelityRungs(data: { fits: readonly Pick<Fit, "trainRows">[] }): number[] {
  const smallest = Math.min(...data.fits.map((f) => f.trainRows));
  return FIDELITY_SHARES.filter((share) => smallest * share >= MIN_ROWS_AT_FIRST_RUNG);
}

/** The graph with a trial's settings on the algorithm node. */
export function nodesWithParams(nodes: readonly BuilderNodeData[], nodeId: string, params: Params): BuilderNodeData[] {
  return nodes.map((n) => (n.id === nodeId ? { ...n, config: applyToConfig(n.config, params) } : n));
}

/** The score of one fit: train on its train rows with the settings, score on its validation rows. */
export async function scoreFit(setup: ClassicalTrialSetup, fitIndex: number, params: Params, signal?: AbortSignal, share = 1): Promise<number> {
  const fit = thinFit(setup.data.fits[fitIndex], share, setup.target, setup.seed, !!setup.regression);
  const code = generateClassicalCode(nodesWithParams(setup.nodes, setup.nodeId, params), { name: setup.name ?? "search", headers: fit.headers, rows: [], records: fit.records as Record<string, string | number>[], mlSchema: setup.mlSchema, targetColumn: setup.target }, { seed: setup.seed });
  // When it cannot make a script the generator returns a one-line comment saying why.
  if (!code.includes("dlway.reportMetrics")) throw new Error(code.split("\n")[0].replace(/^\/\/\s*/, "") || "No training script could be made from this graph.");
  const payload = (await setup.pool.run({ code, hubData: fit.records, dataHeaders: fit.headers, signal })) as { partitions?: { val?: number[] } } | null;
  const built = buildClassicalModelFile(payload, { name: setup.name ?? "search", targetColumn: setup.target, trainRows: fit.trainRows });
  if (!built.ok) throw new Error(built.message);
  // The validation rows are the ones the script held apart, so the model has never seen them.
  const valIndices = payload?.partitions?.val ?? [];
  const valRows = valIndices.map((i) => fit.records[i]).filter(Boolean);
  if (valRows.length === 0) throw new Error("The script held no rows apart to score on.");
  const score = scoreModelOn(built.file, valRows, setup.metric);
  if (score === null || !Number.isFinite(score)) throw new Error("The model could not be scored on the validation rows.");
  return score;
}

/** The best settings scored ONCE on the test rows, which no trial was scored on: train on the train rows with these settings, score on the test rows. Throws a message when it cannot. */
export async function scoreOnTest(setup: ClassicalTrialSetup, fit: Fit, params: Params, signal?: AbortSignal): Promise<number> {
  const code = generateClassicalCode(nodesWithParams(setup.nodes, setup.nodeId, params), { name: setup.name ?? "search", headers: fit.headers, rows: [], records: fit.records as Record<string, string | number>[], mlSchema: setup.mlSchema, targetColumn: setup.target }, { seed: setup.seed });
  if (!code.includes("dlway.reportMetrics")) throw new Error(code.split("\n")[0].replace(/^\/\/\s*/, "") || "No training script could be made from this graph.");
  const payload = (await setup.pool.run({ code, hubData: fit.records, dataHeaders: fit.headers, signal })) as { partitions?: { test?: number[] } } | null;
  const built = buildClassicalModelFile(payload, { name: setup.name ?? "search", targetColumn: setup.target, trainRows: fit.trainRows });
  if (!built.ok) throw new Error(built.message);
  const testRows = (payload?.partitions?.test ?? []).map((i) => fit.records[i]).filter(Boolean);
  if (testRows.length === 0) throw new Error("The script held no test rows apart to score on.");
  const score = scoreModelOn(built.file, testRows, setup.metric);
  if (score === null || !Number.isFinite(score)) throw new Error("The model could not be scored on the test rows.");
  return score;
}

/** A trial that can be stopped early: tried on a ninth of the train rows, then a third, then all of them, reporting its score at each (`context.report` says whether it is clearly behind
 *  the others at that point). A trial stopped returns the score it had; one that goes the whole way returns the same score as `evaluateClassicalTrial`. */
export async function evaluateClassicalTrialWithStops(setup: ClassicalTrialSetup, params: Params, context: TrialContext): Promise<TrialOutcome> {
  const fits = setup.data.fits.length;
  let step = 0;
  for (const share of fidelityRungs(setup.data)) {
    let total = 0;
    for (let f = 0; f < fits; f++) total += await scoreFit(setup, f, params, context.signal, share);
    const score = total / fits;
    if (context.report(step++, score)) return { value: score, pruned: true };
  }
  let total = 0;
  for (let f = 0; f < fits; f++) total += await scoreFit(setup, f, params, context.signal);
  const value = total / fits;
  context.report(step, value);
  return value;
}

/** The score of a trial: the mean over its fits, run one after another. */
export async function evaluateClassicalTrial(setup: ClassicalTrialSetup, params: Params, signal?: AbortSignal): Promise<number> {
  let total = 0;
  for (let f = 0; f < setup.data.fits.length; f++) total += await scoreFit(setup, f, params, signal);
  return total / setup.data.fits.length;
}
