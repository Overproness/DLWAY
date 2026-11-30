// The ONNX export held to TensorFlow.js: a small model of each family of layers the Model Builder can draw is exported, loaded by ONNX Runtime and given inputs that are not zeros, and its
// outputs must be the numbers TensorFlow.js gives. A layer or setting the exporter does not know is named, and the model is not exported.

import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { describe, expect, it, vi } from "vitest";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { bytesFromBase64 } from "@/lib/deploy/runtime/files";
import { exportOnnx, readTopology, unsupportedLayers } from "@/lib/deploy/onnx/export";
import { floatToHalf, halfToFloat } from "@/lib/deploy/onnx/weights";
import { families, filled, random } from "./families";
import { ATTENTION_HELPER } from "@/components/studio/builder/tfCodeGenerator";

const L = tf.layers;

// Each case builds, exports, loads and compares several models, which a runtime that compiles each graph the first time takes a while over.
vi.setConfig({ testTimeout: 120_000 });

/** A model's topology and weights as the exporter is given them: what a saved model holds. */
async function parts(model: tf.LayersModel, name = "model") {
  const artifact = await serializeModelArtifact(model, { modelName: name, kind: "model" });
  return { name, topology: artifact.topology, weightSpecs: artifact.weightSpecs, weightData: bytesFromBase64(artifact.weightDataBase64) };
}

/** Random input of the shape the model reads (integers for an embedding's input), a few rows of it. */
function inputFor(model: tf.LayersModel, rows: number, seed: number): { tensor: tf.Tensor; feed: ort.Tensor } {
  const shape = (model.inputs[0].shape as (number | null)[]).slice(1) as number[];
  const count = rows * shape.reduce((a, b) => a * b, 1);
  const embedding = model.layers[0].getClassName() === "Embedding";
  if (embedding) {
    const inputDim = (model.layers[0].getConfig() as { inputDim: number }).inputDim;
    const r = random(seed);
    const ints = Int32Array.from({ length: count }, () => Math.floor(r() * inputDim));
    return { tensor: tf.tensor(ints, [rows, ...shape], "int32"), feed: new ort.Tensor("int32", ints, [rows, ...shape]) };
  }
  const values = Float32Array.from(filled(count, seed, 2));
  return { tensor: tf.tensor(values, [rows, ...shape]), feed: new ort.Tensor("float32", values, [rows, ...shape]) };
}

async function viaOnnx(bytes: Uint8Array, name: string, feed: ort.Tensor): Promise<{ dims: readonly number[]; data: Float32Array }[]> {
  const session = await ort.InferenceSession.create(bytes);
  const out = await session.run({ [name]: feed });
  return session.outputNames.map((n) => ({ dims: out[n].dims, data: Float32Array.from(out[n].data as Float32Array) }));
}

async function viaTfjs(model: tf.LayersModel, input: tf.Tensor): Promise<{ dims: number[]; data: Float32Array }[]> {
  const raw = model.predict(input) as tf.Tensor | tf.Tensor[];
  const outputs = Array.isArray(raw) ? raw : [raw];
  const done = await Promise.all(outputs.map(async (t) => ({ dims: t.shape, data: Float32Array.from(await t.data()) })));
  outputs.forEach((t) => t.dispose());
  return done;
}

function expectSame(a: { dims: readonly number[]; data: Float32Array }[], b: { dims: readonly number[]; data: Float32Array }[], tolerance = 2e-5) {
  expect(a.length).toBe(b.length);
  a.forEach((one, i) => {
    expect(Array.from(one.dims)).toEqual(Array.from(b[i].dims));
    let worst = 0;
    for (let j = 0; j < one.data.length; j++) worst = Math.max(worst, Math.abs(one.data[j] - b[i].data[j]) / (1 + Math.abs(b[i].data[j])));
    expect(worst).toBeLessThan(tolerance);
  });
}

describe("the ONNX export, one family of layers at a time", () => {
  it.each(families.map((f) => [f.name, f] as const))("%s gives TensorFlow.js's numbers", async (_name, family) => {
    tf.randomUniform([1]).dispose();
    const model = family.model();
    if (family.fit) await family.fit(model);
    const exported = exportOnnx(await parts(model, family.name));
    if (!exported.ok) throw new Error(`Not exported: ${exported.unsupported.map((u) => `${u.layer} (${u.className}): ${u.reason}`).join("; ")}`);
    expect(exported.inputs).toHaveLength(1);
    for (let seed = 1; seed <= 3; seed++) {
      const { tensor, feed } = inputFor(model, 4, seed);
      expectSame(await viaOnnx(exported.bytes, exported.inputs[0].name, feed), await viaTfjs(model, tensor));
      tensor.dispose();
    }
    model.dispose();
  });
});

describe("settings the families do not reach", () => {
  const check = async (model: tf.LayersModel, tolerance?: number) => {
    const exported = exportOnnx(await parts(model));
    if (!exported.ok) throw new Error(`Not exported: ${exported.unsupported.map((u) => `${u.layer}: ${u.reason}`).join("; ")}`);
    const { tensor, feed } = inputFor(model, 3, 9);
    expectSame(await viaOnnx(exported.bytes, exported.inputs[0].name, feed), await viaTfjs(model, tensor), tolerance);
    tensor.dispose();
  };

  it("writes the attention the Model Builder builds, heads and all", async () => {
    const build = new Function("tf", `${ATTENTION_HELPER}
return dlwayAttention({ heads: 2, dim: 8, dropout: 0.1, name: "L_att" });`)(tf) as { apply: (x: tf.SymbolicTensor) => tf.SymbolicTensor };
    const input = tf.input({ shape: [5, 6] });
    const out = L.flatten().apply(build.apply(input)) as tf.SymbolicTensor;
    await check(tf.model({ inputs: input, outputs: L.dense({ units: 3, activation: "softmax" }).apply(out) as tf.SymbolicTensor }));
  });

  it("writes a convolution with strides, dilation and every padding, in one, two and three dimensions", async () => {
    for (const padding of ["valid", "same"] as const) {
      const m = tf.sequential();
      m.add(L.conv2d({ filters: 3, kernelSize: [3, 2], strides: [2, 1], padding, inputShape: [9, 8, 2], activation: "relu" }));
      m.add(L.maxPooling2d({ poolSize: [2, 3], strides: [1, 2], padding }));
      m.add(L.averagePooling2d({ poolSize: 2, padding }));
      await check(m);
      // TensorFlow.js does not combine strides and dilation, so dilation has a model of its own.
      const dilated = tf.sequential();
      dilated.add(L.conv2d({ filters: 3, kernelSize: [3, 2], dilationRate: [2, 3], padding, inputShape: [9, 8, 2], activation: "relu" }));
      await check(dilated);
    }
    // TensorFlow.js does not implement causal padding, so the exporter's own (a left pad of the window's reach) is held to a model written with the padding spelled out.
    const dilatedOneD = tf.sequential();
    dilatedOneD.add(L.conv1d({ filters: 3, kernelSize: 3, dilationRate: 2, padding: "same", inputShape: [10, 2] }));
    dilatedOneD.add(L.globalMaxPooling1d({}));
    await check(dilatedOneD);
    const odd = tf.sequential();
    odd.add(L.conv1d({ filters: 2, kernelSize: 4, strides: 3, padding: "same", inputShape: [11, 2] }));
    odd.add(L.maxPooling1d({ poolSize: 3, padding: "same" }));
    await check(odd);
    const three = tf.sequential();
    three.add(L.conv3d({ filters: 2, kernelSize: 3, strides: 2, padding: "same", inputShape: [5, 6, 5, 1], activation: "tanh" }));
    three.add(L.maxPooling3d({ poolSize: 2 }));
    three.add(L.flatten());
    three.add(L.dense({ units: 2 }));
    await check(three);
  });

  it("writes a transposed convolution of the strides and kernels a model draws, for each padding", async () => {
    for (const [kernel, stride] of [[3, 2], [4, 2], [2, 2], [3, 1], [2, 3], [5, 3]] as const) {
      for (const padding of ["same", "valid"] as const) {
        const m = tf.sequential();
        m.add(L.conv2dTranspose({ filters: 2, kernelSize: kernel, strides: stride, padding, inputShape: [4, 5, 3], activation: "relu" }));
        await check(m);
      }
    }
  });

  it("writes a depthwise convolution with a multiplier, and a separable one with strides", async () => {
    const m = tf.sequential();
    m.add(L.depthwiseConv2d({ kernelSize: 3, depthMultiplier: 2, strides: 2, padding: "same", inputShape: [8, 8, 3] }));
    m.add(L.separableConv2d({ filters: 5, kernelSize: 2, strides: 1, padding: "valid", depthMultiplier: 2, activation: "swish" }));
    m.add(L.zeroPadding2d({ padding: [[1, 2], [0, 1]] }));
    m.add(L.flatten());
    m.add(L.dense({ units: 2 }));
    await check(m);
  });

  it("writes batch normalisation over a channel axis that is not the last, and layer normalisation over several axes", async () => {
    const m = tf.sequential();
    m.add(L.dense({ units: 6, inputShape: [4, 5] }));
    m.add(L.batchNormalization({ axis: 1 }));
    m.add(L.layerNormalization({ axis: [1, 2] }));
    m.add(L.permute({ dims: [2, 1] }));
    m.add(L.flatten());
    await check(m);
    const noScale = tf.sequential();
    noScale.add(L.dense({ units: 4, inputShape: [3] }));
    noScale.add(L.batchNormalization({ scale: false, center: false }));
    noScale.add(L.layerNormalization({ scale: false, center: false }));
    await check(noScale);
  });

  it("writes every activation the builder offers", async () => {
    for (const activation of ["relu", "relu6", "sigmoid", "tanh", "softplus", "softsign", "elu", "selu", "hardSigmoid", "swish", "mish", "gelu", "gelu_new", "linear", "softmax"]) {
      const m = tf.sequential();
      m.add(L.dense({ units: 5, inputShape: [4], activation: activation as never }));
      await check(m);
    }
    const layers = tf.sequential();
    layers.add(L.dense({ units: 5, inputShape: [4] }));
    layers.add(L.reLU({ maxValue: 1 }));
    layers.add(L.thresholdedReLU({ theta: 0.1 }));
    layers.add(L.elu());
    layers.add(L.leakyReLU({ alpha: 0.1 }));
    layers.add(L.prelu());
    layers.add(L.softmax({ axis: -1 }));
    await check(layers);
  });

  it("writes every merge layer, and a graph that joins branches of different widths", async () => {
    const input = tf.input({ shape: [4] });
    const a = L.dense({ units: 3, activation: "relu" }).apply(input) as tf.SymbolicTensor;
    const b = L.dense({ units: 3 }).apply(input) as tf.SymbolicTensor;
    const c = L.dense({ units: 5, activation: "tanh" }).apply(input) as tf.SymbolicTensor;
    const merged = [L.maximum().apply([a, b]), L.minimum().apply([a, b]), L.average().apply([a, b]), L.concatenate({ axis: 1 }).apply([a, c])] as tf.SymbolicTensor[];
    const out = L.concatenate().apply(merged) as tf.SymbolicTensor;
    await check(tf.model({ inputs: input, outputs: L.dense({ units: 2 }).apply(out) as tf.SymbolicTensor }));
  });

  it("writes a layer that two parts of a graph share, once", async () => {
    const input = tf.input({ shape: [4] });
    const shared = L.dense({ units: 3, activation: "relu", name: "shared" });
    const left = shared.apply(input) as tf.SymbolicTensor;
    const right = shared.apply(L.dense({ units: 4 }).apply(input) as tf.SymbolicTensor) as tf.SymbolicTensor;
    const model = tf.model({ inputs: input, outputs: L.add().apply([left, right]) as tf.SymbolicTensor });
    const exported = exportOnnx(await parts(model));
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      const kernels = (await parts(model)).weightSpecs.filter((s) => s.name.startsWith("shared/")).length;
      expect(kernels).toBe(2);
    }
    await check(model);
  });

  it("writes recurrent layers going backwards and layers with other activations, with and without a bias, and a bidirectional wrapper of each kind and every way to join", async () => {
    const make = (layer: tf.layers.Layer) => {
      const m = tf.sequential();
      m.add(L.embedding({ inputDim: 30, outputDim: 4, inputLength: 7 }));
      m.add(layer);
      return m;
    };
    await check(make(L.lstm({ units: 3, activation: "relu", recurrentActivation: "sigmoid", useBias: false })));
    await check(make(L.lstm({ units: 3, returnSequences: true })));
    await check(make(L.gru({ units: 3, activation: "softsign", recurrentActivation: "hardSigmoid" })));
    await check(make(L.gru({ units: 3, useBias: false })));
    await check(make(L.simpleRNN({ units: 3, activation: "relu", goBackwards: true })));
    for (const inner of [L.simpleRNN({ units: 3 }), L.lstm({ units: 3 }), L.gru({ units: 3 })]) {
      for (const mergeMode of ["concat", "sum", "mul", "ave"] as const) {
        for (const returnSequences of [false, true]) {
          const m = tf.sequential();
          m.add(L.embedding({ inputDim: 30, outputDim: 4, inputLength: 7 }));
          const wrapped = inner.getClassName() === "LSTM" ? L.lstm({ units: 3, returnSequences }) : inner.getClassName() === "GRU" ? L.gru({ units: 3, returnSequences }) : L.simpleRNN({ units: 3, returnSequences });
          m.add(L.bidirectional({ layer: wrapped as tf.RNN, mergeMode }));
          await check(m);
        }
      }
    }
  });

  it("writes stacked recurrent layers with a dense head, as a text model has them", async () => {
    const m = tf.sequential();
    m.add(L.embedding({ inputDim: 40, outputDim: 6, inputLength: 9 }));
    m.add(L.lstm({ units: 5, returnSequences: true }));
    m.add(L.gru({ units: 4, returnSequences: true }));
    m.add(L.globalMaxPooling1d({}));
    m.add(L.dense({ units: 3, activation: "softmax" }));
    await check(m);
  });
});

describe("what the exporter does not write", () => {
  it("names a layer it has no converter for, without needing the weights", () => {
    const topology = { class_name: "Sequential", config: { name: "s", layers: [{ class_name: "Dense", config: { name: "d", units: 2, batch_input_shape: [null, 3] } }, { class_name: "UpSampling2D", config: { name: "up" } }, { class_name: "Lambda", config: { name: "custom" } }] } };
    expect(unsupportedLayers(topology)).toEqual([
      { layer: "up", className: "UpSampling2D", reason: "the exporter does not know how to write a UpSampling2D layer" },
      { layer: "custom", className: "Lambda", reason: "the exporter does not know how to write a Lambda layer" },
    ]);
    expect(unsupportedLayers({ class_name: "Sequential", config: { layers: [] } })).toEqual([]);
  });

  it("says why it cannot write a layer it knows, by name, and writes nothing", async () => {
    const cases: [tf.LayersModel, RegExp][] = [
      [(() => { const m = tf.sequential(); m.add(L.embedding({ inputDim: 9, outputDim: 3, inputLength: 4, maskZero: true })); return m; })(), /masks the padding/],
      [(() => { const m = tf.sequential(); m.add(L.embedding({ inputDim: 9, outputDim: 3, inputLength: 4 })); m.add(L.lstm({ units: 2, goBackwards: true, returnSequences: true })); return m; })(), /runs backwards and returns the whole sequence/],
    ];
    for (const [model, reason] of cases) {
      const exported = exportOnnx(await parts(model));
      expect(exported.ok).toBe(false);
      if (!exported.ok) expect(exported.unsupported[0].reason).toMatch(reason);
    }
  });

  it("says when a model does not say what it takes", async () => {
    const m = tf.sequential();
    m.add(L.dense({ units: 2, inputShape: [3] }));
    const p = await parts(m);
    const topology = JSON.parse(JSON.stringify(p.topology));
    delete topology.config.layers[0].config.batch_input_shape;
    const exported = exportOnnx({ ...p, topology });
    expect(exported.ok).toBe(false);
    if (!exported.ok) expect(exported.unsupported[0].reason).toMatch(/does not say what shape of input/);
  });

  it("says when the weights do not match the layers, instead of writing a wrong model", async () => {
    const m = tf.sequential();
    m.add(L.dense({ units: 2, inputShape: [3] }));
    const p = await parts(m);
    const short = exportOnnx({ ...p, weightData: p.weightData.slice(0, p.weightData.length - 4) });
    expect(short.ok).toBe(false);
    const missing = exportOnnx({ ...p, weightSpecs: p.weightSpecs.filter((s) => !s.name.endsWith("bias")), weightData: p.weightData.slice(0, 3 * 2 * 4) });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.unsupported[0].reason).toMatch(/do not include "bias"/);
  });

  it("reads a graph of layers whichever order its layers are listed in", async () => {
    const input = tf.input({ shape: [3] });
    const a = L.dense({ units: 2, name: "first" }).apply(input) as tf.SymbolicTensor;
    const model = tf.model({ inputs: input, outputs: L.dense({ units: 2, name: "second" }).apply(a) as tf.SymbolicTensor });
    const p = await parts(model);
    const topology = JSON.parse(JSON.stringify(p.topology));
    topology.config.layers.reverse();
    const exported = exportOnnx({ ...p, topology });
    expect(exported.ok).toBe(true);
    expect(readTopology(topology).layers.map((l) => l.spec.name)).toEqual(["second", "first", topology.config.layers[2].config.name]);
  });
});

describe("the sixteen-bit float the weights can be kept as", () => {
  it("round-trips every number a model's weights hold to the nearest value, and keeps the special ones", () => {
    for (const v of [0, 1, -1, 0.5, 0.1, -0.3333, 65504, 6e-5, 1e-7, 3.14159, 1024.5, 2049, -0.0]) {
      const back = halfToFloat(floatToHalf(v));
      expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(Math.abs(v) * 2 ** -10, 2 ** -24));
    }
    expect(halfToFloat(floatToHalf(Infinity))).toBe(Infinity);
    expect(halfToFloat(floatToHalf(70000))).toBe(Infinity);
    expect(Number.isNaN(halfToFloat(floatToHalf(NaN)))).toBe(true);
    expect(Object.is(halfToFloat(floatToHalf(-0)), -0)).toBe(true);
    // The values a half can hold are kept exactly, and the rest go to the nearer neighbour.
    expect(halfToFloat(floatToHalf(2049))).toBe(2048);
    expect(halfToFloat(floatToHalf(2051))).toBe(2052);
  });
});
