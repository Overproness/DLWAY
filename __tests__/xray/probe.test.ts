// The X-ray probe, run for real on TensorFlow.js (CPU): it reports every layer, in the shape the rules read; it draws nothing at random and updates nothing, so a run with it trains to exactly
// the weights a run without it does; it leaks no tensors; and a probe that fails switches itself off without touching training.

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { XRAY_BINS, XRAY_PROBE_HELPER } from "../../lib/xray/probe";

type Frame = { kind: string; epoch: number; disabled?: string; loss: number | null; inputs?: { mean: number; std: number }[]; layers: Record<string, { class: string; act: { mean: number; std: number; min: number; max: number; zero: number; saturated: number | null; dead: number | null; histogram: number[] }; grad?: number; weight?: number; update?: number | null }> };
const helper = new Function("tf", `${XRAY_PROBE_HELPER}\nreturn __xray;`)(tf) as { probe: (m: tf.LayersModel, x: tf.Tensor, y: tf.Tensor, loss: string, epoch: number) => Promise<Frame | null>; done: () => void };

function data(n = 96) {
  const rows = Array.from({ length: n }, (_, i) => [Math.sin(i), Math.cos(i * 1.7), (i % 7) / 7]);
  const xs = tf.tensor2d(rows);
  const ys = tf.tensor2d(rows.map((r) => (r[0] + r[2] > 0.5 ? [1, 0] : [0, 1])));
  return { xs, ys };
}

function build(seed: number) {
  const init = (name: string) => tf.initializers.glorotUniform({ seed: seed + name.length }) as never;
  const model = tf.sequential({
    layers: [
      tf.layers.dense({ units: 8, activation: "relu", inputShape: [3], name: "L_d1", kernelInitializer: init("a") }),
      tf.layers.dropout({ rate: 0.2, name: "S_drop" }),
      tf.layers.dense({ units: 6, activation: "tanh", name: "L_d2", kernelInitializer: init("bb") }),
      tf.layers.dense({ units: 2, activation: "softmax", name: "L_out", kernelInitializer: init("ccc") }),
    ],
  });
  model.compile({ optimizer: tf.train.sgd(0.1), loss: "categoricalCrossentropy" });
  return model;
}

const weightsOf = (model: tf.LayersModel) => model.getWeights().map((w) => Array.from(w.dataSync()));

describe("a probe", () => {
  it("reports every layer: its activation statistics and histogram, the gradient's norm, the weights' norm and how far they moved", async () => {
    const { xs, ys } = data();
    const model = build(5);
    await model.fit(xs, ys, { epochs: 1, batchSize: 16, shuffle: false, verbose: 0 });
    const first = (await helper.probe(model, xs, ys, "categoricalCrossentropy", 1))!;
    expect(first.disabled).toBeUndefined();
    expect(Object.keys(first.layers)).toEqual(["L_d1", "S_drop", "L_d2", "L_out"]);
    expect(first.loss).toBeGreaterThan(0);
    const d1 = first.layers.L_d1;
    expect(d1.class).toBe("Dense");
    expect(d1.act.histogram).toHaveLength(XRAY_BINS);
    expect(d1.act.histogram.reduce((s, v) => s + v, 0)).toBe(128 > 96 ? 96 * 8 : 128 * 8); // every value in a bin
    expect(d1.act.zero).toBeGreaterThanOrEqual(0);
    expect(d1.act.dead).not.toBeNull();
    expect(d1.grad).toBeGreaterThan(0);
    expect(d1.weight).toBeGreaterThan(0);
    expect(d1.update).toBeNull(); // nothing to compare with at the first probe
    expect(first.layers.S_drop.grad).toBeUndefined(); // no weights
    // tanh and softmax say how saturated they are; relu does not
    expect(first.layers.L_d2.act.saturated).not.toBeNull();
    expect(d1.act.saturated).toBeNull();
    // the inputs, once
    expect(first.inputs).toHaveLength(3);
    // after more training, the update ratio is there
    await model.fit(xs, ys, { epochs: 1, batchSize: 16, shuffle: false, verbose: 0 });
    const second = (await helper.probe(model, xs, ys, "categoricalCrossentropy", 2))!;
    expect(second.layers.L_d1.update).toBeGreaterThan(0);
    expect(second.inputs).toBeUndefined();
    helper.done();
  });

  it("changes nothing about training: the same weights, bit for bit, with it and without it", async () => {
    const { xs, ys } = data();
    const run = async (probing: boolean) => {
      const model = build(11);
      // a seeded generator for dropout and the shuffle, as a seeded run has
      const real = Math.random;
      let a = 12345;
      Math.random = () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
      try {
        for (let epoch = 1; epoch <= 4; epoch++) {
          await model.fit(xs, ys, { epochs: 1, batchSize: 16, shuffle: true, verbose: 0 });
          if (probing) await helper.probe(model, xs, ys, "categoricalCrossentropy", epoch);
        }
      } finally {
        Math.random = real;
      }
      helper.done();
      return weightsOf(model);
    };
    expect(await run(true)).toEqual(await run(false));
  });

  it("leaks no tensors: what is alive after a probe is what was alive before it, once the probe is done", async () => {
    const { xs, ys } = data();
    const model = build(3);
    await model.fit(xs, ys, { epochs: 1, batchSize: 16, verbose: 0 });
    await helper.probe(model, xs, ys, "categoricalCrossentropy", 1); // the first builds its batch and its activation model
    const settled = tf.memory().numTensors;
    for (let epoch = 2; epoch <= 6; epoch++) await helper.probe(model, xs, ys, "categoricalCrossentropy", epoch);
    expect(tf.memory().numTensors).toBe(settled);
    helper.done();
    const after = tf.memory().numTensors;
    expect(after).toBeLessThan(settled);
  });

  it("turns itself off when a probe fails, says why, and returns nothing after that", async () => {
    const { xs, ys } = data();
    const model = build(1);
    const broken = await helper.probe(model, xs, tf.tensor2d([[1, 2, 3]]), "categoricalCrossentropy", 1);
    // a mismatched y: the loss cannot be computed
    expect(broken?.disabled ?? null).not.toBeNull();
    expect(await helper.probe(model, xs, ys, "categoricalCrossentropy", 2)).toBeNull();
    helper.done();
  });
});
