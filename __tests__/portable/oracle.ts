// Shared by the TF.js oracle test and the PyTorch parity test: the canvas graphs worth checking, a builder that makes each node the TensorFlow.js layer the
// code generator writes, and the helpers that put random weights in a model.

import * as tf from "@tensorflow/tfjs";
import { expect } from "vitest";
import { ATTENTION_HELPER, tfLayers, topoSort } from "@/components/studio/builder/tfCodeGenerator";
import { stableWeightName } from "@/lib/portable/weights/convert";
import type { ModelGraph } from "@/components/studio/builder/types";
import { lowerGraph, type Lowered } from "@/lib/portable/ir/fromBuilderGraph";
import type { Ir } from "@/lib/portable/schema";
import { chain, configured, template, withNode } from "./graphs";

const NOT_LAYERS = new Set(["input", "output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box"]);

/** A small deterministic generator, so a failure repeats. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Built {
  lowered: Lowered;
  ir: Ir;
  model: tf.LayersModel;
  /** The symbolic output of each canvas node. */
  symbolic: Map<string, tf.SymbolicTensor>;
  inputShape: number[];
}

export function build(graph: ModelGraph): Built {
  const lowered = lowerGraph(graph);
  expect(lowered.diagnostics.filter((d) => d.severity === "blocker")).toEqual([]);
  const inputNode = graph.nodes.find((n) => n.type === "input")!;
  const inputShape = lowered.input!.shape;
  const input = tf.input({ shape: inputShape });
  const symbolic = new Map<string, tf.SymbolicTensor>([[inputNode.id, input]]);
  for (const node of topoSort(graph.nodes, graph.connections)) {
    if (NOT_LAYERS.has(node.type)) continue;
    const sources = graph.connections.filter((c) => c.toNode === node.id).sort((a, b) => a.toPort - b.toPort).map((c) => symbolic.get(c.fromNode)!);
    let value: tf.SymbolicTensor | tf.SymbolicTensor[] = sources.length > 1 ? sources : sources[0];
    for (const text of tfLayers(node, false)) value = (new Function("tf", `${ATTENTION_HELPER}
return ${text};`)(tf) as tf.layers.Layer).apply(value) as tf.SymbolicTensor;
    symbolic.set(node.id, value as tf.SymbolicTensor);
  }
  const model = tf.model({ inputs: input, outputs: symbolic.get(lowered.output!.nodeId)! });
  const ir = { irVersion: 1, input: lowered.input, ops: lowered.ops, output: { id: lowered.output!.opId, kind: "values" }, parameters: lowered.parameters } as unknown as Ir;
  return { lowered, ir, model, symbolic, inputShape };
}

/** One number of a model's input: a value in [-1, 1), or, for a model that starts with an Embedding, a whole-number token id in [0, vocab) (the numbers a table of ids holds). */
export function drawInput(ir: Pick<Ir, "ops">, next: () => number): number {
  const table = ir.ops.find((op) => op.kind === "embedding");
  return table && table.kind === "embedding" ? Math.floor(next() * table.params.vocab) : next() * 2 - 1;
}

/** TF.js's variables of a layer, by the last part of their name (`kernel`, `bias`, `gamma`, …), or `forward/kernel` for a bidirectional layer's halves. */
export function variablesOf(model: tf.LayersModel, layerName: string): Map<string, tf.LayerVariable> {
  return new Map(model.getLayer(layerName).weights.map((w) => {
    const side = /\/(forward|backward)\/([^/]+)$/.exec(stableWeightName(w.name));
    return [side ? `${side[1]}/${side[2].replace(/_\d+$/, "")}` : w.name.split("/").pop()!.replace(/_\d+$/, ""), w];
  }));
}

export function randomize(model: tf.LayersModel, next: () => number) {
  model.setWeights(
    model.weights.map((w) => {
      const shape = w.shape as number[];
      const n = shape.reduce((a, b) => a * b, 1);
      const positive = /moving_variance/.test(w.name);
      return tf.tensor(Float32Array.from({ length: n }, () => (positive ? 0.5 + next() : (next() - 0.5) * 1.2)), shape);
    }),
  );
}

/** The graphs both tests run: every v1 op appears in at least one. */
export const ORACLE_GRAPHS: [name: string, graph: ModelGraph][] = [
  ["Simple CNN (MNIST) template", template("Simple CNN (MNIST)")],
  // The ResNet template, smaller so the interpreters are quick; the full-size one is checked for shapes.
  ["ResNet Block template (8×8×4)", ["t1", "t3"].reduce((g, id) => configured(g, id, { out_channels: 4 }), configured(template("ResNet Block"), "t0", { shape: "8,8,4" }))],
  [
    "vector layers: Dense, LayerNorm, every activation, Softmax",
    chain(
      ["input", { shape: "6" }], ["dense", { units: 8, activation: "none" }], ["layer_norm"], ["gelu"], ["dense", { units: 8, activation: "gelu" }], ["silu"],
      ["leaky_relu", { negative_slope: 0.2 }], ["dense", { units: 5, activation: "tanh" }], ["sigmoid"], ["dense", { units: 4, activation: "sigmoid" }],
      ["dropout", { p: 0.3 }], ["dense", { units: 3, activation: "none" }], ["relu"], ["softmax"],
    ),
  ],
  [
    "strided and even-kernel 'same' convolutions, average pooling, batch norm, global pooling",
    chain(
      ["input", { shape: "7,7,2" }], ["conv2d", { out_channels: 5, kernel_size: 3, stride: 2, padding: "same" }], ["avg_pool2d", { kernel_size: 2 }],
      ["conv2d", { out_channels: 3, kernel_size: 2, stride: 1, padding: "same", activation: "none" }], ["batch_norm", { momentum: 0.9 }], ["global_avg_pool2d"],
      ["dense", { units: 4, activation: "softmax" }],
    ),
  ],
  [
    "kernel 4 with stride 3 ('same' pads 1 before and 2 after), then 'valid', Flatten, Dense (the flatten re-ordering)",
    chain(
      ["input", { shape: "10,10,1" }], ["conv2d", { out_channels: 3, kernel_size: 4, stride: 3, padding: "same" }], ["conv2d", { out_channels: 2, kernel_size: 2, stride: 1, padding: "valid" }],
      ["flatten"], ["dense", { units: 5, activation: "relu" }], ["dense", { units: 3, activation: "softmax" }],
    ),
  ],
  [
    "two convolutions joined by Concatenate",
    (() => {
      let g = chain(["input", { shape: "6,6,2" }], ["conv2d", { out_channels: 3, kernel_size: 3, padding: "same" }]);
      g = withNode(g, { id: "b", type: "conv2d", config: { out_channels: 5, kernel_size: 1, padding: "valid", activation: "none" } }, ["n0"]);
      g = withNode(g, { id: "cat", type: "concatenate", config: {} }, ["n1", "b"]);
      g = withNode(g, { id: "flat", type: "flatten", config: {} }, ["cat"]);
      return withNode(g, { id: "head", type: "dense", config: { units: 4, activation: "softmax" } }, ["flat"]);
    })(),
  ],
  [
    "Add of two Dense layers, then BatchNorm on a vector",
    (() => {
      let g = chain(["input", { shape: "5" }], ["dense", { units: 6, activation: "relu" }]);
      g = withNode(g, { id: "b", type: "dense", config: { units: 6, activation: "none" } }, ["n1"]);
      g = withNode(g, { id: "sum", type: "add", config: {} }, ["n1", "b"]);
      g = withNode(g, { id: "bn", type: "batch_norm", config: {} }, ["sum"]);
      return withNode(g, { id: "head", type: "dense", config: { units: 2, activation: "softmax" } }, ["bn"]);
    })(),
  ],
  [
    "recurrent layers: a bidirectional LSTM stacked twice, a GRU, then a SimpleRNN to Dense",
    chain(
      ["input", { shape: "15" }], ["reshape", { shape: "5,3" }], ["lstm", { hidden_size: 4, num_layers: 2, bidirectional: "true", return_sequences: "true" }], ["gru", { hidden_size: 5, return_sequences: "true" }],
      ["layer_norm"], ["simple_rnn", { hidden_size: 3 }], ["dense", { units: 3, activation: "softmax" }],
    ),
  ],
  [
    "a GRU read step by step, flattened",
    chain(["input", { shape: "4,2" }], ["gru", { hidden_size: 3, bidirectional: "true", return_sequences: "true" }], ["flatten"], ["dense", { units: 2, activation: "softmax" }]),
  ],
  [
    "LayerNorm over the channels of a feature map",
    chain(["input", { shape: "4,4,3" }], ["conv2d", { out_channels: 3, kernel_size: 1, padding: "valid" }], ["layer_norm"], ["relu"], ["global_avg_pool2d"], ["dense", { units: 2, activation: "softmax" }]),
  ],
  [
    "a text model: Embedding of token ids, Conv1D ('same'), MaxPool1D, Flatten, Dense (plan 19 L, groups 1 and 2)",
    chain(
      ["input", { shape: "12" }], ["embedding", { num_embeddings: 20, embedding_dim: 5 }], ["conv1d", { out_channels: 4, kernel_size: 3, padding: "same" }], ["max_pool1d", { kernel_size: 2 }],
      ["spatial_dropout1d", { p: 0.3 }], ["flatten"], ["dense", { units: 3, activation: "softmax" }],
    ),
  ],
  [
    "Conv1D with an even kernel and a stride ('same' pads unevenly), AvgPool1D with a stride of its own, AlphaDropout, an LSTM, LayerNorm",
    chain(
      ["input", { shape: "11" }], ["embedding", { num_embeddings: 9, embedding_dim: 4 }], ["conv1d", { out_channels: 3, kernel_size: 4, stride: 3, padding: "same", activation: "none" }],
      ["conv1d", { out_channels: 3, kernel_size: 2, padding: "valid", activation: "gelu" }], ["avg_pool1d", { kernel_size: 2, stride: 1 }], ["alpha_dropout", { p: 0.2 }],
      ["layer_norm"], ["lstm", { hidden_size: 3 }], ["dense", { units: 2, activation: "softmax" }],
    ),
  ],
  [
    "DepthwiseConv2D, SeparableConv2D with a stride ('same' pads unevenly) and Conv2DTranspose (plan 19 L, group 3)",
    chain(
      ["input", { shape: "5,5,3" }], ["depthwise_conv2d", { kernel_size: 3, padding: "same" }], ["separable_conv2d", { out_channels: 4, kernel_size: 3, stride: 2, padding: "same" }],
      ["conv2d_transpose", { out_channels: 3, kernel_size: 3, stride: 2, padding: "same" }], ["flatten"], ["dense", { units: 3, activation: "softmax" }],
    ),
  ],
  [
    "Conv2DTranspose whose stride is above its kernel ('valid'), and one whose crop is uneven ('same', kernel 5, stride 2); a strided depthwise convolution",
    chain(
      ["input", { shape: "3,3,2" }], ["conv2d_transpose", { out_channels: 2, kernel_size: 2, stride: 3, padding: "valid" }], ["depthwise_conv2d", { kernel_size: 3, stride: 3, padding: "valid" }],
      ["conv2d_transpose", { out_channels: 2, kernel_size: 5, stride: 2, padding: "same" }], ["flatten"], ["dense", { units: 2, activation: "softmax" }],
    ),
  ],
  [
    "Multiply and Average of branches (plan 19 L, group 4)",
    (() => {
      let g = chain(["input", { shape: "6" }], ["dense", { units: 4, activation: "relu" }]);
      g = withNode(g, { id: "b", type: "dense", config: { units: 4, activation: "tanh" } }, ["n1"]);
      g = withNode(g, { id: "mul", type: "multiply", config: {} }, ["n1", "b"]);
      g = withNode(g, { id: "avg", type: "average", config: {} }, ["mul", "b"]);
      return withNode(g, { id: "head", type: "dense", config: { units: 3, activation: "softmax" } }, ["avg"]);
    })(),
  ],
  [
    "Multi-head attention (dropout, three heads) and self-attention onto a smaller size: the browser's own helper (plan 19 L, group 5)",
    chain(
      ["input", { shape: "5,6" }], ["multi_head_attention", { embed_dim: 6, num_heads: 3, dropout: 0.2 }], ["self_attention", { embed_dim: 4, num_heads: 2 }], ["flatten"],
      ["dense", { units: 3, activation: "softmax" }],
    ),
  ],
  [
    "GlobalMaxPool2D over a feature map",
    chain(["input", { shape: "5,5,2" }], ["conv2d", { out_channels: 3, kernel_size: 3, padding: "same" }], ["global_max_pool2d"], ["dense", { units: 2, activation: "softmax" }]),
  ],
];
