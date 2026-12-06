// ONNX files made the way other tools make them, not by DLWAY's exporter: a picture classifier that takes its pixels channels first (as PyTorch writes it), a table model that ends in
// a Softmax, one that ends in raw scores, and a model that reads whole-number ids as 64-bit integers. Written with the format's own writer (lib/deploy/onnx/proto.ts), whose files
// ONNX Runtime loads and runs in onnxExport.test.ts, so they stand for what a person would bring in.

import { Graph } from "@/lib/deploy/onnx/graph";
import { attr, modelBytes } from "@/lib/deploy/onnx/proto";
import { random } from "./families";

const weights = (count: number, seed: number, scale = 0.5) => {
  const r = random(seed);
  return Array.from({ length: count }, () => (r() * 2 - 1) * scale);
};

const finish = (g: Graph, input: { name: string; type: "float" | "int64"; shape: (number | string)[] }, output: { name: string; shape: (number | string)[] }, producer: string) =>
  modelBytes({ name: "imported", nodes: g.nodes, initializers: g.initializers, inputs: [input], outputs: [{ ...output, type: "float" }] }, { producer, producerVersion: "1.0" });

/** A table model: 4 numbers in, 3 class scores out (`classes` of them when given). `ending` says what its last operator is. */
export function tableModel(ending: "softmax" | "raw" | "sigmoid" = "softmax", classes = 3): Uint8Array {
  const g = new Graph();
  const hidden = g.one("Relu", [g.one("Gemm", ["features", g.constant(weights(4 * 6, 1), [4, 6]), g.constant(weights(6, 2), [6])])]);
  const scores = g.one("Gemm", [hidden, g.constant(weights(6 * classes, 3), [6, classes]), g.constant(weights(classes, 4), [classes])]);
  const out = ending === "softmax" ? g.one("Softmax", [scores], { axis: attr.int(1) }) : ending === "sigmoid" ? g.one("Sigmoid", [scores]) : scores;
  g.nodes.push({ op: "Identity", name: "named_output", inputs: [out], outputs: ["scores"] });
  return finish(g, { name: "features", type: "float", shape: ["batch", 4] }, { name: "scores", shape: ["batch", classes] }, "sklearn-onnx");
}

/** A picture classifier that takes channels first: 3 × 8 × 8 in, 3 class scores out, ending in a Softmax. */
export function channelsFirstModel(): Uint8Array {
  const g = new Graph();
  const conv = g.one("Conv", ["pixel_values", g.constant(weights(4 * 3 * 3 * 3, 5), [4, 3, 3, 3]), g.constant(weights(4, 6), [4])], { kernel_shape: attr.ints([3, 3]) });
  const pooled = g.one("GlobalAveragePool", [g.one("Relu", [conv])]);
  const flat = g.one("Flatten", [pooled], { axis: attr.int(1) });
  const scores = g.one("Gemm", [flat, g.constant(weights(4 * 3, 7), [4, 3]), g.constant(weights(3, 8), [3])]);
  const out = g.one("Softmax", [scores], { axis: attr.int(1) });
  g.nodes.push({ op: "Identity", name: "named_output", inputs: [out], outputs: ["probabilities"] });
  return finish(g, { name: "pixel_values", type: "float", shape: ["batch", 3, 8, 8] }, { name: "probabilities", shape: ["batch", 3] }, "pytorch");
}

/** A model that reads 6 whole-number ids as 64-bit integers, as models from other tools do, and gives 2 raw scores. */
export function idsModel(): Uint8Array {
  const g = new Graph();
  const embedded = g.one("Gather", [g.constant(weights(30 * 4, 9), [30, 4]), "input_ids"], { axis: attr.int(0) });
  const mean = g.one("ReduceMean", [embedded], { axes: attr.ints([1]), keepdims: attr.int(0) });
  const scores = g.one("Gemm", [mean, g.constant(weights(4 * 2, 10), [4, 2]), g.constant(weights(2, 11), [2])]);
  g.nodes.push({ op: "Identity", name: "named_output", inputs: [scores], outputs: ["logits"] });
  return finish(g, { name: "input_ids", type: "int64", shape: ["batch", 6] }, { name: "logits", shape: ["batch", 2] }, "transformers");
}
