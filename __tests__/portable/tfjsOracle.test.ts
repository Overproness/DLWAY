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
import type { ModelGraph } from "@/components/studio/builder/types";
import { toCanonical } from "@/lib/portable/ir/weightLayout";
import { outputSize, spatialPads } from "@/lib/portable/ir/core";
import { ORACLE_GRAPHS, build, drawInput, randomize, rng, variablesOf } from "./oracle";
import { template } from "./graphs";
import { runIr, toNhwc } from "./referenceInterpreter";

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
      const samples = Array.from({ length: batch }, () => Float32Array.from({ length: size }, () => drawInput(ir, next)));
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

for (const [name, graph] of ORACLE_GRAPHS) check(name, graph);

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
