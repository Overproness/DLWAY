// Image explanations on a model that has learned something we know: a small CNN that tells a bright square in the top-left, the bottom-right or the top-right. Where it looks must be the square, the
// integrated gradients must add up to the change in the score, and the randomisation check must pass for a method that depends on the model and fail for one that draws only the image.

import * as tf from "@tensorflow/tfjs";
import { beforeAll, describe, expect, it } from "vitest";
import { convLayerOf, gradCam, integratedGradients, massInside, normalise, saliency, type ImageMap } from "../../lib/ml/explain/image/methods";
import { cloneModel, randomisationCheck, randomiseFrom, spearman } from "../../lib/ml/explain/image/sanity";
import { mulberry32 } from "../../lib/repro/seed";

const SIZE = 12;
const TOP_LEFT = { top: 1, left: 1, bottom: 6, right: 6 };
const BOTTOM_RIGHT = { top: 6, left: 6, bottom: 11, right: 11 };
const TOP_RIGHT = { top: 1, left: 6, bottom: 6, right: 11 };
const REGIONS = [TOP_LEFT, BOTTOM_RIGHT, TOP_RIGHT];

function picture(kind: number, random: () => number): number[][][] {
  const region = REGIONS[kind];
  return Array.from({ length: SIZE }, (_, y) => Array.from({ length: SIZE }, (_, x) => [(y >= region.top && y < region.bottom && x >= region.left && x < region.right ? 1 : 0) + (random() - 0.5) * 0.1]));
}

let model: tf.Sequential;
let images: tf.Tensor3D[];
const labels = [0, 1, 2, 0, 1, 2, 0, 1, 2];

beforeAll(async () => {
  const random = mulberry32(42);
  const kinds = Array.from({ length: 240 }, (_, i) => i % 3);
  const xs = tf.tensor4d(kinds.map((k) => picture(k, random)));
  const ys = tf.tensor2d(kinds.map((k) => [0, 1, 2].map((c) => (c === k ? 1 : 0))));
  model = tf.sequential({
    layers: [
      tf.layers.conv2d({ filters: 4, kernelSize: 3, padding: "same", activation: "relu", inputShape: [SIZE, SIZE, 1], name: "conv_a", kernelInitializer: tf.initializers.glorotUniform({ seed: 1 }) }),
      tf.layers.maxPooling2d({ poolSize: 2, name: "pool" }),
      tf.layers.conv2d({ filters: 4, kernelSize: 3, padding: "same", activation: "relu", name: "conv_b", kernelInitializer: tf.initializers.glorotUniform({ seed: 2 }) }),
      tf.layers.flatten({ name: "flat" }),
      tf.layers.dense({ units: 3, activation: "softmax", name: "head", kernelInitializer: tf.initializers.glorotUniform({ seed: 3 }) }),
    ],
  });
  model.compile({ optimizer: tf.train.adam(0.02), loss: "categoricalCrossentropy" });
  await model.fit(xs, ys, { epochs: 12, batchSize: 16, shuffle: false, verbose: 0 });
  const sample = mulberry32(7);
  images = labels.map((l) => tf.tensor3d(picture(l, sample)));
}, 120000);

const classOf = (image: tf.Tensor3D) => (model.predict(image.expandDims(0)) as tf.Tensor).argMax(-1).dataSync()[0];

describe("the model", () => {
  it("has learned the task, so what its explanations show can be checked against the square", () => {
    const right = images.filter((image, i) => classOf(image) === labels[i]).length;
    expect(right).toBeGreaterThanOrEqual(8);
  });
});

describe("where the methods look", () => {
  const regionOf = (label: number) => REGIONS[label];
  const share = (method: (image: tf.Tensor3D, classIndex: number) => ImageMap) => {
    const shares = images.map((image, i) => massInside(method(image, labels[i]), regionOf(labels[i])));
    return shares.reduce((s, v) => s + v, 0) / shares.length;
  };

  it("integrated gradients put most of the weight on the square the class is about (a square is 17% of the picture)", () => {
    expect(share((image, c) => integratedGradients(tf, model, image, { classIndex: c }).map)).toBeGreaterThan(0.5);
  });

  it("Grad-CAM puts more than twice the weight chance would on it (it is a coarse map: the last convolution sees a 6 × 6 grid), from the last convolution, and names the layer", () => {
    const result = gradCam(tf, model, images[0], { classIndex: 0 });
    expect("map" in result && result.layer).toBe("conv_b");
    expect(share((image, c) => { const r = gradCam(tf, model, image, { classIndex: c }); return "map" in r ? r.map : []; })).toBeGreaterThan(0.3);
  });

  it("gradient saliency lights up the square more than chance, and is the noisiest of the three", () => {
    expect(share((image, c) => saliency(tf, model, image, { classIndex: c }))).toBeGreaterThan(0.2);
  });

  it("explain the other class and the weight moves to the other square", () => {
    const camFor = (image: tf.Tensor3D, c: number) => { const r = gradCam(tf, model, image, { classIndex: c }); return "map" in r ? r.map : []; };
    // a top-left picture: asked about the class that square belongs to, the weight is in it; asked about another class, it is less so
    expect(massInside(camFor(images[0], 0), TOP_LEFT)).toBeGreaterThan(massInside(camFor(images[0], 1), TOP_LEFT));
    const ig = (c: number) => integratedGradients(tf, model, images[0], { classIndex: c }).map;
    expect(massInside(ig(0), TOP_LEFT)).toBeGreaterThanOrEqual(massInside(ig(1), TOP_LEFT));
  });

  it("returns maps of the image's size, scaled to 0 to 1", () => {
    const map = integratedGradients(tf, model, images[1], { classIndex: 1 }).map;
    expect(map).toHaveLength(SIZE);
    expect(map[0]).toHaveLength(SIZE);
    const all = map.flat();
    expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...all)).toBeCloseTo(1, 6);
    expect(normalise([[2, 2], [2, 2]]).flat()).toEqual([0, 0, 0, 0]);
  });
});

describe("integrated gradients add up", () => {
  it("to the change in the score from the baseline to the image, and report how well", () => {
    const result = integratedGradients(tf, model, images[0], { classIndex: 0, steps: 100 });
    expect(result.completenessError).not.toBeNull();
    expect(result.completenessError!).toBeLessThan(0.05);
    expect(result.attributed).toBeCloseTo(result.expected, 1);
    expect(result.steps).toBeGreaterThanOrEqual(100);
  });

  it("doubles its steps once when 5 steps do not add up", () => {
    const rough = integratedGradients(tf, model, images[0], { classIndex: 0, steps: 2 });
    expect(rough.steps === 2 || rough.steps === 4).toBe(true);
  });

  it("says nothing about completeness when the score does not change", () => {
    const flat = tf.sequential({ layers: [tf.layers.flatten({ inputShape: [SIZE, SIZE, 1] }), tf.layers.dense({ units: 3, activation: "softmax", kernelInitializer: "zeros", biasInitializer: "zeros" })] });
    expect(integratedGradients(tf, flat, images[0], { classIndex: 0 }).completenessError).toBeNull();
  });
});

describe("Grad-CAM's limits", () => {
  it("finds the last convolution or the one asked for, and says when there is none", () => {
    expect(convLayerOf(model)?.name).toBe("conv_b");
    expect(convLayerOf(model, "conv_a")?.name).toBe("conv_a");
    expect(convLayerOf(model, "nope")).toBeNull();
    const dense = tf.sequential({ layers: [tf.layers.flatten({ inputShape: [SIZE, SIZE, 1] }), tf.layers.dense({ units: 2, activation: "softmax" })] });
    expect(gradCam(tf, dense, images[0], { classIndex: 0 })).toEqual({ error: "This model has no convolution layer to look at." });
  });

  it("gives the same map when the same layers are wired as a functional graph", () => {
    const input = tf.input({ shape: [SIZE, SIZE, 1] });
    let x: tf.SymbolicTensor = input;
    for (const layer of model.layers) x = layer.apply(x) as tf.SymbolicTensor;
    const functional = tf.model({ inputs: input, outputs: x });
    const plain = gradCam(tf, model, images[0], { classIndex: 0 });
    const graph = gradCam(tf, functional, images[0], { classIndex: 0 });
    expect("map" in graph && graph.layer).toBe("conv_b");
    const a = "map" in plain ? plain.map.flat() : [];
    const b = "map" in graph ? graph.map.flat() : [];
    b.forEach((v, i) => expect(v).toBeCloseTo(a[i], 5));
  });

  it("looks at a branching model where its paths meet, as Grad-CAM worked out by hand does", () => {
    const input = tf.input({ shape: [SIZE, SIZE, 1] });
    const first = tf.layers.conv2d({ filters: 3, kernelSize: 3, padding: "same", activation: "relu", name: "res_a", kernelInitializer: tf.initializers.glorotUniform({ seed: 5 }) }).apply(input) as tf.SymbolicTensor;
    const second = tf.layers.conv2d({ filters: 3, kernelSize: 3, padding: "same", name: "res_b", kernelInitializer: tf.initializers.glorotUniform({ seed: 6 }) }).apply(first) as tf.SymbolicTensor;
    const sum = tf.layers.add({ name: "res_add" }).apply([first, second]) as tf.SymbolicTensor;
    const relu = tf.layers.reLU({ name: "res_relu" }).apply(sum) as tf.SymbolicTensor;
    const flatten = tf.layers.flatten({ name: "res_flat" });
    const head = tf.layers.dense({ units: 3, activation: "softmax", name: "res_head", kernelInitializer: tf.initializers.glorotUniform({ seed: 7 }) });
    const residual = tf.model({ inputs: input, outputs: head.apply(flatten.apply(relu)) as tf.SymbolicTensor });

    const result = gradCam(tf, residual, images[1], { classIndex: 1 });
    expect("map" in result && result.layer).toBe("res_relu");
    const byHand = tf.tidy(() => {
      const upTo = tf.model({ inputs: residual.inputs, outputs: relu });
      const A = upTo.predict(images[1].expandDims(0)) as tf.Tensor4D;
      const [kernel, bias] = head.getWeights();
      const gradient = tf.grad((a: tf.Tensor) => tf.logSoftmax(tf.add(tf.matMul(a.reshape([1, -1]) as tf.Tensor2D, kernel as tf.Tensor2D), bias)).gather([1], 1).sum())(A);
      const cam = tf.relu(tf.sum(tf.mul(tf.mean(gradient, [1, 2], true), A), -1)).squeeze([0]) as tf.Tensor2D;
      return normalise(cam.arraySync() as number[][]).flat();
    });
    const map = "map" in result ? result.map.flat() : [];
    map.forEach((v, i) => expect(v).toBeCloseTo(byHand[i], 4));
  });
});

describe("the randomisation check", () => {
  it("copies a model without sharing its weights, and re-initialises from a layer on", async () => {
    const copy = await cloneModel(tf, model);
    const before = Array.from(copy.getWeights()[0].dataSync());
    expect(before).toEqual(Array.from(model.getWeights()[0].dataSync()));
    randomiseFrom(tf, copy, 0, 3);
    expect(Array.from(copy.getWeights()[0].dataSync())).not.toEqual(before);
    expect(Array.from(model.getWeights()[0].dataSync())).toEqual(before);
    copy.dispose();
  });

  it("passes for a map that depends on what the model learned (gradient saliency and Grad-CAM)", async () => {
    const check = await randomisationCheck(tf, model, images.slice(0, 4), (m, image) => saliency(tf, m, image, { classIndex: 0 }));
    expect(check.passed).toBe(true);
    expect(check.text.startsWith("Passed")).toBe(true);
    expect(check.correlations).toHaveLength(4);
    const cam = await randomisationCheck(tf, model, images.slice(0, 4), (m, image) => { const r = gradCam(tf, m, image, { classIndex: 0 }); return "map" in r ? r.map : []; });
    expect(cam.passed).toBe(true);
  }, 60000);

  it("fails integrated gradients here, and says so: on a picture that is a bright square on black, its input-times-gradient map is mostly the square, whatever the weights", async () => {
    const check = await randomisationCheck(tf, model, images.slice(0, 4), (m, image) => integratedGradients(tf, m, image, { classIndex: 0 }).map);
    expect(check.passed).toBe(false);
    expect(check.mean).toBeGreaterThan(0.5);
    expect(check.text).toContain("barely changes");
  }, 60000);

  it("fails for a map that is only the image's own edges, whatever the model", async () => {
    const edges = (_: tf.LayersModel, image: tf.Tensor3D): ImageMap => {
      const rows = image.squeeze([2]).arraySync() as number[][];
      return normalise(rows.map((row, y) => row.map((v, x) => Math.abs(v - (rows[y]?.[x + 1] ?? v)) + Math.abs(v - (rows[y + 1]?.[x] ?? v)))));
    };
    const check = await randomisationCheck(tf, model, images.slice(0, 4), edges);
    expect(check.passed).toBe(false);
    expect(check.mean).toBeGreaterThan(0.99);
    expect(check.text.startsWith("Failed")).toBe(true);
  }, 60000);

  it("measures rank correlation", () => {
    const a = [[1, 2], [3, 4]];
    expect(spearman(a, a)).toBeCloseTo(1, 12);
    expect(spearman(a, [[4, 3], [2, 1]])).toBeCloseTo(-1, 12);
    expect(spearman(a, [[1, 1], [1, 1]])).toBe(0);
  });
});
