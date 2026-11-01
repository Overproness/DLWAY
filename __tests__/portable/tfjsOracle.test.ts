// The check that does not share the compiler's mistakes: the Builder's own generated layers, built by TensorFlow.js, against the IR the compiler wrote.
//
// For each graph, every canvas node is made into the TF.js layer the code generator would write (`tfLayer`), wired the way the connections say, and then
//   1. the shape TF.js reports after each node must be the shape the compiler computed,
//   2. the tensors TF.js holds must be exactly the IR's `parameters` (names, sizes, how each is permuted),
//   3. random weights set in the TF.js model, converted to the canonical layout through the table, must give the same answer when run through the IR
//      by a plain-loop interpreter that knows nothing about TensorFlow (referenceInterpreter.ts).
// The third is what pins the permutations, the explicit padding of a strided "same" convolution and the flatten re-ordering to their meaning.

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { tfLayer, topoSort } from "@/components/studio/builder/tfCodeGenerator";
import type { ModelGraph } from "@/components/studio/builder/types";
import { lowerGraph, type Lowered } from "@/lib/portable/ir/fromBuilderGraph";
import { toCanonical } from "@/lib/portable/ir/weightLayout";
import { outputSize, spatialPads } from "@/lib/portable/ir/core";
import type { Ir } from "@/lib/portable/schema";
import { chain, configured, template, withNode } from "./graphs";
import { runIr, toNhwc } from "./referenceInterpreter";

const NOT_LAYERS = new Set(["input", "output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box"]);

/** A small deterministic generator, so a failure repeats. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Built {
  lowered: Lowered;
  ir: Ir;
  model: tf.LayersModel;
  /** The symbolic output of each canvas node. */
  symbolic: Map<string, tf.SymbolicTensor>;
  inputShape: number[];
}

function build(graph: ModelGraph): Built {
  const lowered = lowerGraph(graph);
  expect(lowered.diagnostics.filter((d) => d.severity === "blocker")).toEqual([]);
  const inputNode = graph.nodes.find((n) => n.type === "input")!;
  const inputShape = lowered.input!.shape;
  const input = tf.input({ shape: inputShape });
  const symbolic = new Map<string, tf.SymbolicTensor>([[inputNode.id, input]]);
  for (const node of topoSort(graph.nodes, graph.connections)) {
    if (NOT_LAYERS.has(node.type)) continue;
    const layer = new Function("tf", `return ${tfLayer(node, false)};`)(tf) as tf.layers.Layer;
    const sources = graph.connections.filter((c) => c.toNode === node.id).sort((a, b) => a.toPort - b.toPort).map((c) => symbolic.get(c.fromNode)!);
    symbolic.set(node.id, layer.apply(sources.length > 1 ? sources : sources[0]) as tf.SymbolicTensor);
  }
  const model = tf.model({ inputs: input, outputs: symbolic.get(lowered.output!.nodeId)! });
  const ir = { irVersion: 1, input: lowered.input, ops: lowered.ops, output: { id: lowered.output!.opId, kind: "values" }, parameters: lowered.parameters } as unknown as Ir;
  return { lowered, ir, model, symbolic, inputShape };
}

/** TF.js's variables of a layer, by the last part of their name (`kernel`, `bias`, `gamma`, …). */
function variablesOf(model: tf.LayersModel, layerName: string): Map<string, tf.LayerVariable> {
  return new Map(model.getLayer(layerName).weights.map((w) => [w.name.split("/").pop()!.replace(/_\d+$/, ""), w]));
}

function randomize(model: tf.LayersModel, next: () => number) {
  model.setWeights(
    model.weights.map((w) => {
      const shape = w.shape as number[];
      const n = shape.reduce((a, b) => a * b, 1);
      const positive = /moving_variance/.test(w.name);
      return tf.tensor(Float32Array.from({ length: n }, () => (positive ? 0.5 + next() : (next() - 0.5) * 1.2)), shape);
    }),
  );
}

function check(name: string, graph: ModelGraph, batch = 2) {
  describe(name, () => {
    const built = build(graph);
    const { lowered, ir, model } = built;

    it("is portable", () => {
      expect(lowered.ok).toBe(true);
    });

    it("has the shape TensorFlow.js gives after every node", () => {
      for (const [nodeId, shape] of lowered.nodeShapes) {
        const symbolic = built.symbolic.get(nodeId)!;
        expect(symbolic.shape.slice(1), `${nodeId} (${graph.nodes.find((n) => n.id === nodeId)!.type})`).toEqual(shape);
      }
    });

    it("lists exactly the tensors TensorFlow.js holds, in the canonical shapes", () => {
      const named = new Set<string>();
      for (const p of ir.parameters) {
        const variable = variablesOf(model, p.tfjs!.layer).get(p.tfjs!.var);
        expect(variable, `${p.name} → ${p.tfjs!.layer}/${p.tfjs!.var}`).toBeDefined();
        named.add(`${p.tfjs!.layer}/${p.tfjs!.var}`);
        const permuted = p.tfjs!.perm ? p.tfjs!.perm.map((i) => variable!.shape[i]) : variable!.shape;
        expect(permuted, p.name).toEqual(p.shape);
      }
      // Nothing TensorFlow.js holds is left out of the table, and nothing is listed twice.
      expect(named.size).toBe(ir.parameters.length);
      expect(model.weights.length).toBe(ir.parameters.length);
      expect(ir.parameters.reduce((n, p) => n + p.shape.reduce((a, b) => a * b, 1), 0)).toBe(model.countParams());
      // Batch-norm statistics are buffers; everything else is trained.
      for (const p of ir.parameters) expect(Boolean(p.buffer), p.name).toBe(/running_(mean|var)$/.test(p.name));
    });

    it("gives the same answer when its tensors are read through the table and run by the interpreter", async () => {
      const next = rng(7);
      randomize(model, next);
      const weights = new Map<string, Float32Array>();
      for (const p of ir.parameters) {
        const variable = variablesOf(model, p.tfjs!.layer).get(p.tfjs!.var)!;
        weights.set(p.name, toCanonical(p, variable.shape as number[], await variable.read().data()));
      }
      const size = built.inputShape.reduce((a, b) => a * b, 1);
      const samples = Array.from({ length: batch }, () => Float32Array.from({ length: size }, () => next() * 2 - 1));
      const x = tf.tensor(Float32Array.from(samples.flatMap((s) => [...s])), [batch, ...built.inputShape]);
      const expected = Array.from(await (model.predict(x) as tf.Tensor).data());
      const width = expected.length / batch;
      samples.forEach((sample, b) => {
        const out = runIr(ir, weights, sample);
        const got = out.shape.length === 3 ? toNhwc(out) : out.data;
        expect(got.length).toBe(width);
        for (let i = 0; i < width; i++) {
          const want = expected[b * width + i];
          expect(Math.abs(got[i] - want), `sample ${b}, output ${i}: IR ${got[i]} against TensorFlow.js ${want}`).toBeLessThan(2e-4 + 1e-3 * Math.abs(want));
        }
      });
    });
  });
}

// ─── The graphs ─────────────────────────────────────────────────────────────────────────────────────

check("Simple CNN (MNIST) template", template("Simple CNN (MNIST)"));

// The ResNet template, smaller so the interpreter is quick; the full-size one is checked for shapes below.
check(
  "ResNet Block template (8×8×4)",
  ["t1", "t3"].reduce((g, id) => configured(g, id, { out_channels: 4 }), configured(template("ResNet Block"), "t0", { shape: "8,8,4" })),
);

check(
  "vector layers: Dense, LayerNorm, every activation, Softmax",
  chain(
    ["input", { shape: "6" }], ["dense", { units: 8, activation: "none" }], ["layer_norm"], ["gelu"], ["dense", { units: 8, activation: "gelu" }], ["silu"],
    ["leaky_relu", { negative_slope: 0.2 }], ["dense", { units: 5, activation: "tanh" }], ["sigmoid"], ["dense", { units: 4, activation: "sigmoid" }],
    ["dropout", { p: 0.3 }], ["dense", { units: 3, activation: "none" }], ["relu"], ["softmax"],
  ),
);

check(
  "strided and even-kernel 'same' convolutions, average pooling, batch norm, global pooling",
  chain(
    ["input", { shape: "7,7,2" }], ["conv2d", { out_channels: 5, kernel_size: 3, stride: 2, padding: "same" }], ["avg_pool2d", { kernel_size: 2 }],
    ["conv2d", { out_channels: 3, kernel_size: 2, stride: 1, padding: "same", activation: "none" }], ["batch_norm", { momentum: 0.9 }], ["global_avg_pool2d"],
    ["dense", { units: 4, activation: "softmax" }],
  ),
);

check(
  "kernel 4 with stride 3 ('same' pads 1 before and 2 after), then 'valid', Flatten, Dense (the flatten re-ordering)",
  chain(
    ["input", { shape: "10,10,1" }], ["conv2d", { out_channels: 3, kernel_size: 4, stride: 3, padding: "same" }], ["conv2d", { out_channels: 2, kernel_size: 2, stride: 1, padding: "valid" }],
    ["flatten"], ["dense", { units: 5, activation: "relu" }], ["dense", { units: 3, activation: "softmax" }],
  ),
);

check(
  "two convolutions joined by Concatenate",
  (() => {
    let g = chain(["input", { shape: "6,6,2" }], ["conv2d", { out_channels: 3, kernel_size: 3, padding: "same" }]);
    g = withNode(g, { id: "b", type: "conv2d", config: { out_channels: 5, kernel_size: 1, padding: "valid", activation: "none" } }, ["n0"]);
    g = withNode(g, { id: "cat", type: "concatenate", config: {} }, ["n1", "b"]);
    g = withNode(g, { id: "flat", type: "flatten", config: {} }, ["cat"]);
    return withNode(g, { id: "head", type: "dense", config: { units: 4, activation: "softmax" } }, ["flat"]);
  })(),
);

check(
  "Add of two Dense layers, and LayerNorm on a feature map",
  (() => {
    let g = chain(["input", { shape: "5" }], ["dense", { units: 6, activation: "relu" }]);
    g = withNode(g, { id: "b", type: "dense", config: { units: 6, activation: "none" } }, ["n1"]);
    g = withNode(g, { id: "sum", type: "add", config: {} }, ["n1", "b"]);
    g = withNode(g, { id: "bn", type: "batch_norm", config: {} }, ["sum"]);
    return withNode(g, { id: "head", type: "dense", config: { units: 2, activation: "softmax" } }, ["bn"]);
  })(),
);

check(
  "LayerNorm over the channels of a feature map",
  chain(["input", { shape: "4,4,3" }], ["conv2d", { out_channels: 3, kernel_size: 1, padding: "valid" }], ["layer_norm"], ["relu"], ["global_avg_pool2d"], ["dense", { units: 2, activation: "softmax" }]),
);

describe("the full-size ResNet Block template", () => {
  it("has the shapes TensorFlow.js gives (not run, shapes only)", () => {
    const built = build(template("ResNet Block"));
    for (const [nodeId, shape] of built.lowered.nodeShapes) expect(built.symbolic.get(nodeId)!.shape.slice(1)).toEqual(shape);
    expect(built.lowered.output!.shape).toEqual([32, 32, 64]);
  });
});

// ─── The padding arithmetic, against TensorFlow.js itself ───────────────────────────────────────────

describe("explicit padding", () => {
  const cases: [number, number, number][] = [[7, 3, 2], [6, 3, 2], [10, 4, 3], [5, 2, 1], [8, 2, 2], [9, 5, 4], [4, 7, 2], [28, 3, 1], [1, 3, 1]];
  it.each(cases)("size %i, kernel %i, stride %i: the four amounts, with a 'valid' convolution, reproduce TensorFlow's 'same'", async (size, kernel, stride) => {
    const next = rng(size * 100 + kernel * 10 + stride);
    const x = tf.tensor4d(Float32Array.from({ length: size * size * 2 }, () => next() - 0.5), [1, size, size, 2]);
    const w = tf.tensor4d(Float32Array.from({ length: kernel * kernel * 2 * 3 }, () => next() - 0.5), [kernel, kernel, 2, 3]);
    const same = tf.conv2d(x, w, stride, "same");
    const [top, left, bottom, right] = spatialPads("same", size, size, [kernel, kernel], [stride, stride]);
    const padded = tf.pad(x, [[0, 0], [top, bottom], [left, right], [0, 0]]);
    const explicit = tf.conv2d(padded, w, stride, "valid");
    expect(explicit.shape).toEqual(same.shape);
    expect(same.shape[1]).toBe(outputSize(size, kernel, stride, "same"));
    expect(same.shape[1]).toBe(Math.ceil(size / stride));
    const a = await same.data();
    const b = await explicit.data();
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(1e-5);
  });
});
