// A table model whose preprocessing travels with it, for the tests of the prep program in a bundle and of the Python apps made from one: a small customer table, the fitted
// pipeline over it (fill, standardise, one-hot, the parts of a date), the program written from it, and a model of the nine features it makes.

import * as tf from "@tensorflow/tfjs";
import "@/lib/ml/preprocessing/transforms";
import { expect } from "vitest";
import { PipelineRunner } from "@/lib/ml/preprocessing/pipeline";
import type { CellValue, Column, ColumnType, DataFrame, PipelineStep, PreprocessingPipeline } from "@/lib/ml/preprocessing/types";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { lowerPrep, type Lowered, type PrepSource } from "@/lib/deploy/prep/lower";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { runtimeFromDisk } from "./helpers";

const column = (name: string, type: ColumnType, values: CellValue[]): Column => ({ name, type, values });
const step = (transformId: string, params: Record<string, unknown>, id: string): PipelineStep => ({ id, transformId, params, enabled: true });

const AGES = [22, 35, 58, null, 41, 29, 63, 47, 31, 52, 38, 44];
const INCOME = [31000, 52000, 87000, 45000, 64000, 38000, 250000, 59000, 41000, 72000, 55000, 49000];
const PLAN = ["basic", "pro", "team", "basic", "pro", "basic", "team", "pro", "basic", "pro", "basic", "free"];
const MEMBER = [true, false, true, false, true, true, false, true, false, true, false, true];
const JOINED = ["2020-01-15", "2019-06-30", "2021-11-02", "2018-03-09", "2022-02-28", "2020-07-04", "2017-12-25", "2021-05-17", "2019-09-01", "2022-08-19", "2018-10-10", "2020-04-04"];
const SPENT = [120.5, 80, 300.25, 15, 210, 95.5, 480, 130, 60, 260, 175, 99];

const training = (): DataFrame => ({
  rowCount: 12,
  columns: [column("age", "float64", AGES), column("income", "float64", INCOME), column("plan", "string", PLAN), column("member", "boolean", MEMBER), column("joined", "datetime", JOINED), column("spent", "float64", SPENT)],
});

export const STEPS = [
  step("impute-statistic", { strategy: "median", columns: ["age"] }, "impute"),
  step("z-score-standardization", { columns: ["age", "income", "spent"] }, "z"),
  step("one-hot-encode", { columns: ["plan"], handleUnknown: "all-zeros", dropFirst: false }, "onehot"),
  step("extract-date-parts", { columns: ["joined"], components: ["year", "month"], removeOriginal: true }, "dates"),
];
export const FEATURES = ["age", "income", "member", "plan_basic", "plan_free", "plan_pro", "plan_team", "joined_year", "joined_month"];

export async function prepared(): Promise<{ source: PrepSource; lowered: Extract<Lowered, { ok: true }> }> {
  const pipeline: PreprocessingPipeline = { id: "p", name: "customers", steps: STEPS, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
  const train = training();
  const fitted = await PipelineRunner.fitTransform(pipeline, train, { strict: true });
  expect(fitted.failedStepId, fitted.failedError).toBeUndefined();
  const source: PrepSource = { pipeline: fitted.pipeline, inputColumns: train.columns.map((c) => ({ name: c.name, type: c.type })), targetColumns: ["spent"] };
  const lowered = lowerPrep(source, FEATURES);
  if (!lowered.ok) throw new Error(lowered.blockers.map((b) => b.reason).join(" | "));
  return { source, lowered };
}

/** A regression model of the nine features, whose target (spent) was standardised for training. */
export async function bundleOf(classification = false) {
  tf.randomUniform([1]).dispose();
  const model = tf.sequential({ layers: [tf.layers.dense({ units: 6, activation: "relu", inputShape: [FEATURES.length] }), tf.layers.dense({ units: classification ? 1 : 1, ...(classification ? { activation: "sigmoid" as const } : {}) })] });
  const artifact = await serializeModelArtifact(model, {
    modelName: "customers",
    kind: "model",
    modality: { input: "tabular", output: classification ? "classification" : "regression" },
    featureNames: FEATURES,
    ...(classification ? { classNames: ["stays", "leaves"] } : {}),
  });
  const { source, lowered } = await prepared();
  const resolved = resolveSignature({ artifact, metadata: { targetColumn: "spent" }, prep: { lowered } });
  const bundle = await buildBundle({ artifact, signature: resolved.signature, runtime: await runtimeFromDisk() }, tf);
  return { artifact, source, lowered, resolved, bundle };
}

