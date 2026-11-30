// Deploying a Research run (M11 §4.7): the run's scaling goes in front of its network as a fixed layer, so the deployed model takes the raw data and answers as the run did.

import * as tf from "@tensorflow/tfjs";
import { beforeAll, describe, expect, it } from "vitest";
import { deployableRun, reproductionLine, scalingProblem, standaloneModel } from "@/lib/research/deployRun";
import { provenanceLines } from "@/lib/deploy/card";
import type { ResearchRun } from "@/lib/research/types";

beforeAll(async () => {
  await tf.setBackend("cpu");
  await tf.ready();
});

const close = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 5);
};

async function values(model: tf.LayersModel, x: tf.Tensor): Promise<number[]> {
  const y = model.predict(x) as tf.Tensor;
  const out = Array.from(await y.data());
  y.dispose();
  return out;
}

async function reloaded(model: tf.LayersModel): Promise<tf.LayersModel> {
  let saved: tf.io.ModelArtifacts | null = null;
  await model.save(tf.io.withSaveHandler(async (artifacts) => {
    saved = artifacts;
    return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" as const } };
  }));
  return tf.loadLayersModel(tf.io.fromMemory(saved!));
}

describe("what the card says", () => {
  it("names the paper and how the numbers compared", () => {
    const line = reproductionLine("Iris with a small MLP", "Main", [{ metric: "Accuracy", ours: 0.9533, paper: 0.96, verdict: "Close" }]);
    expect(line).toBe("a reproduction of “Iris with a small MLP” (Main), compared with the paper: Accuracy 0.9533 against the paper's 0.9600 (close).");
    expect(provenanceLines({ research: line })).toEqual([`- **What it is:** ${line}`]);
    expect(reproductionLine("P", "Main", [])).toMatch(/not compared with the paper/);
  });

  it("offers only completed full runs that kept a model", () => {
    const run = { mode: "smoke", status: "completed", artifacts: [] } as unknown as ResearchRun;
    expect(deployableRun(run)).toMatch(/full run/);
    expect(deployableRun({ ...run, mode: "full" })).toMatch(/keeps a model/);
    expect(deployableRun({ ...run, mode: "full", artifacts: [{ kind: "model", location: "browser" }] as ResearchRun["artifacts"] })).toBeNull();
  });
});

describe("a table run", () => {
  it("takes the raw columns and gives the run's probabilities, after saving and loading too", async () => {
    const input = tf.input({ shape: [3] });
    const hidden = tf.layers.dense({ units: 4, activation: "relu" }).apply(input) as tf.SymbolicTensor;
    const logits = tf.layers.dense({ units: 2 }).apply(hidden) as tf.SymbolicTensor;
    const model = tf.model({ inputs: input, outputs: logits });
    const scaling = { mean: [10, -2, 0.5], scale: [4, 2, 0.25] };
    const raw = [[12, 0, 1], [3, -7, 0.25]];
    const standard = raw.map((row) => row.map((v, i) => (v - scaling.mean[i]) / scaling.scale[i]));

    const expected = tf.tidy(() => tf.softmax(model.predict(tf.tensor2d(standard)) as tf.Tensor));
    const want = Array.from(await expected.data());
    const made = standaloneModel(tf, model, scaling, { softmax: true });
    close(await values(made, tf.tensor2d(raw)), want);
    close(await values(await reloaded(made), tf.tensor2d(raw)), want);
  });
});

describe("a picture run normalised per channel", () => {
  it("scales every pixel of a channel alike, with branches kept", async () => {
    const input = tf.input({ shape: [2, 2, 3] });
    const a = tf.layers.conv2d({ filters: 2, kernelSize: 1 }).apply(input) as tf.SymbolicTensor;
    const b = tf.layers.conv2d({ filters: 2, kernelSize: 1 }).apply(input) as tf.SymbolicTensor;
    const sum = tf.layers.add().apply([a, b]) as tf.SymbolicTensor;
    const flat = tf.layers.flatten().apply(sum) as tf.SymbolicTensor;
    const out = tf.layers.dense({ units: 3, activation: "softmax" }).apply(flat) as tf.SymbolicTensor;
    const model = tf.model({ inputs: input, outputs: out });
    const channelMean = [0.4, 0.5, 0.6], channelScale = [0.2, 0.25, 0.3];
    const scaling = { mean: Array.from({ length: 12 }, (_, i) => channelMean[i % 3]), scale: Array.from({ length: 12 }, (_, i) => channelScale[i % 3]) };
    const raw = Array.from({ length: 12 }, (_, i) => (i + 1) / 13);
    const standard = raw.map((v, i) => (v - scaling.mean[i]) / scaling.scale[i]);

    const made = standaloneModel(tf, model, scaling, { softmax: false });
    close(await values(made, tf.tensor4d(raw, [1, 2, 2, 3])), await values(model, tf.tensor4d(standard, [1, 2, 2, 3])));
  });

  it("says no to per-pixel normalisation, which a page cannot carry", () => {
    expect(scalingProblem([2, 2, 1], { mean: [1, 2, 3, 4], scale: [1, 1, 1, 1] })).toMatch(/per-channel/);
    expect(scalingProblem([4], { mean: [1, 2, 3, 4], scale: [1, 1, 1, 1] })).toBeNull();
    expect(scalingProblem([3], { mean: [1], scale: [1] })).toMatch(/does not fit/);
  });
});
