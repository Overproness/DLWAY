// One small model of each family of layers the Model Builder can draw, with inputs for it that are not zeros. Shared by the tests that hold another runtime to TensorFlow.js's numbers:
// the Python runtime (pythonFixtures.test.ts) and the ONNX export (onnxExport.test.ts).

import * as tf from "@tensorflow/tfjs";
import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";
import type { ModelSignature } from "@/lib/deploy/signature/types";

const L = tf.layers;

/** A small deterministic generator, so a fixture is the same every time. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const filled = (n: number, seed: number, scale = 1) => {
  const r = random(seed);
  return Array.from({ length: n }, () => (r() * 2 - 1) * scale);
};

export interface Family {
  name: string;
  /** Builds a model. */
  model: () => tf.LayersModel;
  /** How the bundle is told to read an input. */
  signature: (model: tf.LayersModel) => ModelSignature;
  /** Inputs, by the form `predictRaw` takes, that are not zeros. */
  inputs: (model: tf.LayersModel) => unknown[];
  /** Trains a little so that normalisation layers hold real statistics. */
  fit?: (model: tf.LayersModel) => Promise<void>;
  modality?: ModelArtifactFile["modality"];
}

const classes = (n: number) => Array.from({ length: n }, (_, i) => `class_${i}`);
const tensorSignature = (shape: number[], outputs: ModelSignature["outputs"]): ModelSignature => ({ version: 1, input: { kind: "tensor", shape, dtype: "float32" }, outputs });
const softmaxOutput = (n: number): ModelSignature["outputs"] => [{ kind: "classes", name: "prediction", labels: classes(n), form: "softmax", topK: 5 }];
/** Pictures of a size that is not the model's, as the bytes of their red, green, blue and alpha values. */
const pixelInputs = (count: number, width: number, height: number) =>
  Array.from({ length: count }, (_, i) => {
    const r = random(500 + i);
    const bytes = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      bytes[p * 4] = Math.floor(r() * 256);
      bytes[p * 4 + 1] = Math.floor(r() * 256);
      bytes[p * 4 + 2] = Math.floor(r() * 256);
      bytes[p * 4 + 3] = 255;
    }
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { pixels: { width, height, data: btoa(binary) } };
  });
const tensorInputs = (shape: number[], count: number, scale = 1) => Array.from({ length: count }, (_, i) => ({ tensor: filled(shape.reduce((a, b) => a * b, 1), 100 + i, scale), shape }));

export const families: Family[] = [
  {
    name: "dense-stack",
    // Dense, activations, dropout, both normalisations, and the activations the builder offers by layer.
    model: () => {
      const model = tf.sequential();
      model.add(L.dense({ units: 8, inputShape: [4] }));
      model.add(L.batchNormalization());
      model.add(L.reLU());
      model.add(L.dense({ units: 8, activation: "tanh" }));
      model.add(L.layerNormalization());
      model.add(L.leakyReLU({ alpha: 0.2 }));
      model.add(L.dropout({ rate: 0.3 }));
      model.add(L.dense({ units: 6, activation: "sigmoid" }));
      model.add(L.activation({ activation: "elu" }));
      model.add(L.dense({ units: 3 }));
      model.add(L.softmax());
      return model;
    },
    signature: () => tensorSignature([4], softmaxOutput(3)),
    inputs: () => tensorInputs([4], 4, 2),
    fit: async (model) => {
      model.compile({ optimizer: tf.train.adam(0.05), loss: "categoricalCrossentropy" });
      await model.fit(tf.tensor2d(Array.from({ length: 40 }, (_, i) => filled(4, i, 2))), tf.oneHot(tf.tensor1d(Array.from({ length: 40 }, (_, i) => i % 3), "int32"), 3), { epochs: 4, verbose: 0 });
    },
  },
  {
    name: "conv2d-net",
    model: () => {
      const model = tf.sequential();
      model.add(L.conv2d({ filters: 4, kernelSize: 3, padding: "same", activation: "relu", inputShape: [8, 8, 3] }));
      model.add(L.batchNormalization());
      model.add(L.maxPooling2d({ poolSize: 2 }));
      model.add(L.depthwiseConv2d({ kernelSize: 3, padding: "same", activation: "relu" }));
      model.add(L.separableConv2d({ filters: 6, kernelSize: 3, padding: "same", activation: "relu" }));
      model.add(L.averagePooling2d({ poolSize: 2 }));
      model.add(L.conv2dTranspose({ filters: 4, kernelSize: 3, strides: 2, padding: "same", activation: "relu" }));
      model.add(L.globalAveragePooling2d({}));
      model.add(L.dense({ units: 3, activation: "softmax" }));
      return model;
    },
    modality: { input: "image", output: "classification" },
    signature: () => ({ version: 1, input: { kind: "image", height: 8, width: 8, channels: 3, fit: "stretch", scale: "0..1" }, outputs: softmaxOutput(3) }),
    inputs: () => pixelInputs(3, 13, 11),
    fit: async (model) => {
      model.compile({ optimizer: tf.train.adam(0.05), loss: "categoricalCrossentropy" });
      await model.fit(tf.randomUniform([24, 8, 8, 3], 0, 1, "float32", 7), tf.oneHot(tf.tensor1d(Array.from({ length: 24 }, (_, i) => i % 3), "int32"), 3), { epochs: 2, verbose: 0 });
    },
  },
  {
    name: "conv2d-flatten",
    model: () => {
      const model = tf.sequential();
      model.add(L.conv2d({ filters: 3, kernelSize: 3, strides: 2, padding: "valid", activation: "relu", inputShape: [9, 9, 1] }));
      model.add(L.globalMaxPooling2d({}));
      model.add(L.dense({ units: 1, activation: "sigmoid" }));
      return model;
    },
    modality: { input: "image", output: "classification" },
    signature: () => ({ version: 1, input: { kind: "image", height: 9, width: 9, channels: 1, fit: "stretch", scale: "0..1" }, outputs: [{ kind: "binary", name: "prediction", labels: ["no", "yes"], threshold: 0.5 }] }),
    inputs: () => pixelInputs(3, 20, 7),
  },
  {
    name: "conv1d-net",
    model: () => {
      const model = tf.sequential();
      model.add(L.conv1d({ filters: 4, kernelSize: 3, padding: "same", activation: "relu", inputShape: [16, 2] }));
      model.add(L.maxPooling1d({ poolSize: 2 }));
      model.add(L.conv1d({ filters: 4, kernelSize: 3, activation: "relu" }));
      model.add(L.averagePooling1d({ poolSize: 2 }));
      model.add(L.flatten());
      model.add(L.dense({ units: 3, activation: "softmax" }));
      return model;
    },
    signature: () => tensorSignature([16, 2], softmaxOutput(3)),
    inputs: () => tensorInputs([16, 2], 3, 2),
  },
  {
    name: "conv3d-net",
    model: () => {
      const model = tf.sequential();
      model.add(L.conv3d({ filters: 2, kernelSize: 2, activation: "relu", inputShape: [4, 4, 4, 1] }));
      model.add(L.flatten());
      model.add(L.dense({ units: 2, activation: "softmax" }));
      return model;
    },
    signature: () => tensorSignature([4, 4, 4, 1], softmaxOutput(2)),
    inputs: () => tensorInputs([4, 4, 4, 1], 2, 1),
  },
  {
    name: "text-lstm",
    model: () => {
      const model = tf.sequential();
      model.add(L.embedding({ inputDim: 200, outputDim: 6, inputLength: 12 }));
      model.add(L.lstm({ units: 5 }));
      model.add(L.dense({ units: 3, activation: "softmax" }));
      return model;
    },
    modality: { input: "text", output: "classification" },
    signature: () => ({ version: 1, input: { kind: "text", maxLength: 12, tokenizer: { scheme: "hashing-v1", vocabSize: 200 } }, outputs: softmaxOutput(3) }),
    inputs: () => ["hello world", "the quick brown fox jumps over the lazy dog", "", "Numbers 42 and 7 appear here, with punctuation!"],
  },
  {
    name: "text-gru",
    model: () => {
      const model = tf.sequential();
      model.add(L.embedding({ inputDim: 150, outputDim: 5, inputLength: 10 }));
      model.add(L.gru({ units: 4, returnSequences: true }));
      model.add(L.globalAveragePooling1d({}));
      model.add(L.dense({ units: 1, activation: "sigmoid" }));
      return model;
    },
    modality: { input: "text", output: "classification" },
    signature: () => ({ version: 1, input: { kind: "text", maxLength: 10, tokenizer: { scheme: "hashing-v1", vocabSize: 150 } }, outputs: [{ kind: "binary", name: "prediction", labels: ["negative", "positive"], threshold: 0.5 }] }),
    inputs: () => ["great product would buy again", "terrible and slow", "ok"],
  },
  {
    name: "rnn-simple",
    model: () => {
      const model = tf.sequential();
      model.add(L.simpleRNN({ units: 4, inputShape: [6, 3] }));
      model.add(L.dense({ units: 1 }));
      return model;
    },
    signature: () => tensorSignature([6, 3], [{ kind: "number", name: "prediction", decimals: 4 }]),
    inputs: () => tensorInputs([6, 3], 3, 1),
  },
  {
    name: "merge-net",
    // The functional graph: a trunk that splits and joins with every merge layer.
    model: () => {
      const input = tf.input({ shape: [5] });
      const a = L.dense({ units: 6, activation: "relu" }).apply(input) as tf.SymbolicTensor;
      const b = L.dense({ units: 6, activation: "tanh" }).apply(input) as tf.SymbolicTensor;
      const added = L.add().apply([a, b]) as tf.SymbolicTensor;
      const averaged = L.average().apply([a, b]) as tf.SymbolicTensor;
      const multiplied = L.multiply().apply([a, b]) as tf.SymbolicTensor;
      const joined = L.concatenate().apply([added, averaged, multiplied]) as tf.SymbolicTensor;
      const reshaped = L.reshape({ targetShape: [3, 6] }).apply(joined) as tf.SymbolicTensor;
      const flat = L.flatten().apply(reshaped) as tf.SymbolicTensor;
      const out = L.dense({ units: 4, activation: "softmax" }).apply(flat) as tf.SymbolicTensor;
      return tf.model({ inputs: input, outputs: out });
    },
    signature: () => tensorSignature([5], softmaxOutput(4)),
    inputs: () => tensorInputs([5], 4, 2),
  },
  {
    name: "two-heads",
    model: () => {
      const input = tf.input({ shape: [3] });
      const trunk = L.dense({ units: 6, activation: "relu" }).apply(input) as tf.SymbolicTensor;
      const species = L.dense({ units: 3, activation: "softmax", name: "species" }).apply(trunk) as tf.SymbolicTensor;
      const total = L.dense({ units: 1, name: "total" }).apply(trunk) as tf.SymbolicTensor;
      return tf.model({ inputs: input, outputs: [species, total] });
    },
    signature: () => ({
      version: 1,
      input: { kind: "tensor", shape: [3], dtype: "float32" },
      outputs: [
        { kind: "classes", name: "species", labels: ["a", "b", "c"], form: "softmax", topK: 5 },
        { kind: "number", name: "total", decimals: 4 },
      ],
    }),
    inputs: () => tensorInputs([3], 3, 2),
  },
];
