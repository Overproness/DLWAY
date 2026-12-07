import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { fromCanonical, toCanonical } from "@/lib/portable/ir/weightLayout";
import { V1_OP_KINDS } from "@/lib/portable/schema";
import { canonicalToTfjs, decodeBase64, encodeBase64, stableWeightName, tfjsShapeOf, tfjsToCanonical, weightsOfArtifact, type TfjsWeights } from "@/lib/portable/weights/convert";
import { readSafetensors, toFloat32, toNumbers, writeSafetensors } from "@/lib/portable/weights/safetensors";
import { lowerGraph } from "@/lib/portable/ir/fromBuilderGraph";
import { ORACLE_GRAPHS, build, drawInput, randomize, rng, variablesOf } from "./oracle";
import { PYTORCH_ONLY_GRAPHS } from "./pytorchOnlyGraphs";

/** A model artifact of a random-weight TF.js model of the graph, exactly as the Builder keeps one. */
async function artifactOf(index: number) {
  const built = build(ORACLE_GRAPHS[index][1]);
  randomize(built.model, rng(500 + index));
  const artifact = await serializeModelArtifact(built.model, { modelName: `m${index}`, kind: "model" });
  return { ...built, artifact };
}

describe("the exchange covers the portable subset", () => {
  it("has every v1 op in at least one of the graphs the parity tests use", () => {
    const seen = new Set<string>();
    for (const [, graph] of ORACLE_GRAPHS) for (const op of build(graph).ir.ops) seen.add(op.kind);
    // The layers the browser has no layer for cannot be built as a TF.js model; pytorchOnly.test.ts holds them to the reference interpreter.
    const noTwin = new Set<string>();
    for (const [, graph] of PYTORCH_ONLY_GRAPHS) for (const op of lowerGraph(graph).ops) if (!seen.has(op.kind)) noTwin.add(op.kind);
    expect([...seen, ...noTwin].sort()).toEqual([...V1_OP_KINDS].sort());
    // …and each of those ops is marked, so nothing tries to build a TF.js model of a design that has one.
    for (const [, graph] of PYTORCH_ONLY_GRAPHS) for (const op of lowerGraph(graph).ops) if (noTwin.has(op.kind)) expect(op.pytorchOnly, `${op.id} (${op.kind})`).toBe(true);
  });
});

describe.each(ORACLE_GRAPHS.map(([name], i) => [name, i] as const))("TF.js ↔ canonical: %s", (_name, index) => {
  it("converts a saved model's weights to exactly the tensors the table describes, and adds the batch counters", async () => {
    const { ir, model, artifact } = await artifactOf(index);
    const result = tfjsToCanonical(weightsOfArtifact(artifact), ir);
    if (!result.ok) throw new Error(result.problems.join("; "));
    const names = ir.parameters.map((p) => p.name);
    const counters = ir.ops.filter((o) => o.kind === "batchnorm").map((o) => `${o.id}.num_batches_tracked`);
    expect([...result.tensors.keys()].sort()).toEqual([...names, ...counters].sort());
    for (const p of ir.parameters) {
      const variable = variablesOf(model, p.tfjs!.layer).get(p.tfjs!.var)!;
      const expected = toCanonical(p, variable.shape as number[], await variable.read().data());
      expect(result.tensors.get(p.name)!.shape, p.name).toEqual(p.shape);
      expect(Array.from(toFloat32(result.tensors.get(p.name)!)), p.name).toEqual(Array.from(expected));
    }
    for (const c of counters) expect(Array.from(toNumbers(result.tensors.get(c)!))).toEqual([0]);
  });

  it("goes there and back bit for bit, through a safetensors file", async () => {
    const { ir, artifact } = await artifactOf(index);
    const there = tfjsToCanonical(weightsOfArtifact(artifact), ir);
    if (!there.ok) throw new Error(there.problems.join("; "));
    const file = writeSafetensors(there.tensors, { format: "pt" });
    const back = canonicalToTfjs(readSafetensors(file).tensors, ir);
    if (!back.ok) throw new Error(back.problems.join("; "));
    // The same weights, by name and in the same bytes (the order of the list is the table's, not TF.js's).
    const original = weightsOfArtifact(artifact);
    let offset = 0;
    const originalBytes = new Map<string, Uint8Array>();
    const bytes = original.data as Uint8Array;
    for (const spec of original.specs) {
      const size = spec.shape.reduce((a, b) => a * b, 1) * 4;
      originalBytes.set(stableWeightName(spec.name), bytes.slice(offset, offset + size));
      offset += size;
    }
    let at = 0;
    for (const w of back.weights) {
      const slice = back.weightData.slice(at, at + w.data.length * 4);
      expect(Buffer.from(slice).equals(Buffer.from(originalBytes.get(w.name)!)), w.name).toBe(true);
      at += slice.length;
    }
    expect(back.weights.map((w) => w.name).sort()).toEqual([...originalBytes.keys()].sort());
  });

  it("loads into a fresh model of the design and predicts exactly what the original did", async () => {
    const { ir, model, artifact, inputShape } = await artifactOf(index);
    const there = tfjsToCanonical(weightsOfArtifact(artifact), ir);
    if (!there.ok) throw new Error(there.problems.join("; "));
    const back = canonicalToTfjs(readSafetensors(writeSafetensors(there.tensors)).tensors, ir);
    if (!back.ok) throw new Error(back.problems.join("; "));
    const fresh = build(ORACLE_GRAPHS[index][1]).model;
    // Each weight goes to the variable of the layer and name the table says, whatever TF.js called it in this model.
    for (const w of back.weights) {
      const [layer, ...rest] = w.name.split("/");
      const name = rest.join("/");
      variablesOf(fresh, layer).get(name)!.write(tf.tensor(w.data, w.shape));
    }
    const next = rng(9);
    const size = inputShape.reduce((a, b) => a * b, 1);
    const x = tf.tensor(Float32Array.from({ length: 3 * size }, () => drawInput(ir, next)), [3, ...inputShape]);
    const a = Array.from(await (model.predict(x) as tf.Tensor).data());
    const b = Array.from(await (fresh.predict(x) as tf.Tensor).data());
    expect(b).toEqual(a);
  });
});

describe("what the converters refuse, naming the weight", () => {
  const specs = async () => {
    const { ir, artifact } = await artifactOf(0);
    return { ir, weights: weightsOfArtifact(artifact) };
  };
  const problemsOf = (result: ReturnType<typeof tfjsToCanonical>) => (result.ok ? [] : result.problems);

  it("quantized or non-float weights", async () => {
    const { ir, weights } = await specs();
    const quantized: TfjsWeights = { ...weights, specs: weights.specs.map((s, i) => (i === 0 ? { ...s, quantization: { dtype: "uint8", scale: 0.1, min: 0 } } : s)) };
    expect(problemsOf(tfjsToCanonical(quantized, ir))[0]).toMatch(/is stored quantized/);
    const ints: TfjsWeights = { ...weights, specs: weights.specs.map((s, i) => (i === 0 ? { ...s, dtype: "int32" } : s)) };
    expect(problemsOf(tfjsToCanonical(ints, ir))[0]).toMatch(/is int32; only float32 weights are converted/);
  });

  it("a weight the design needs and the model lacks, a weight the model has and the design does not list, a weight of another shape", async () => {
    const { ir, weights } = await specs();
    const fewer: TfjsWeights = { ...weights, specs: weights.specs.slice(1) };
    // (Dropping the first spec also shifts the bytes, but the names are what is checked first.)
    expect(problemsOf(tfjsToCanonical(fewer, ir)).some((p) => /has no weight .*, which the design needs for/.test(p))).toBe(true);
    const extra: TfjsWeights = { ...weights, specs: [...weights.specs, { name: "L_ghost/kernel", shape: [1], dtype: "float32" }], data: new Uint8Array([...(weights.data as Uint8Array), 0, 0, 0, 0]) };
    expect(problemsOf(tfjsToCanonical(extra, ir))).toEqual(["the model has a weight L_ghost/kernel that the design does not list"]);
    // The same number of values in another arrangement: a kernel of another design.
    const reshaped: TfjsWeights = { ...weights, specs: weights.specs.map((s, i) => (i === 0 ? { ...s, shape: [...s.shape].reverse() } : s)) };
    expect(problemsOf(tfjsToCanonical(reshaped, ir)).some((p) => /in the model, but the design needs/.test(p))).toBe(true);
    const short: TfjsWeights = { ...weights, data: (weights.data as Uint8Array).slice(0, 12) };
    expect(problemsOf(tfjsToCanonical(short, ir))[0]).toMatch(/needs \d+ bytes, but the data has only 12/);
  });

  it("canonical tensors that are missing, of the wrong type or shape, or not the design's", async () => {
    const { ir, weights } = await specs();
    const there = tfjsToCanonical(weights, ir);
    if (!there.ok) throw new Error("setup");
    const without = new Map(there.tensors);
    const first = ir.parameters[0].name;
    without.delete(first);
    const r1 = canonicalToTfjs(without, ir);
    expect(r1.ok ? [] : r1.problems).toEqual([`the file has no tensor ${first}`]);
    const wrongShape = new Map(there.tensors);
    const t = wrongShape.get(first)!;
    wrongShape.set(first, { ...t, shape: [...t.shape.slice(0, -1), t.shape.at(-1)! + 1] });
    const r2 = canonicalToTfjs(wrongShape, ir);
    expect(r2.ok ? [] : r2.problems[0]).toMatch(/in the file, but the design says/);
    const wrongType = new Map(there.tensors);
    wrongType.set(first, { ...t, dtype: "I64" });
    const r3 = canonicalToTfjs(wrongType, ir);
    expect(r3.ok ? [] : r3.problems[0]).toMatch(/is I64, not float32/);
    const extra = new Map(there.tensors);
    extra.set("stranger.weight", t);
    const r4 = canonicalToTfjs(extra, ir);
    expect(r4.ok ? [] : r4.problems).toEqual(["the file has a tensor stranger.weight that the design does not list"]);
  });
});

describe("helpers", () => {
  it("round-trips base64 and says the TF.js shape of a parameter", () => {
    const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
    expect(Array.from(decodeBase64(encodeBase64(bytes)))).toEqual(Array.from(bytes));
    const { ir } = build(ORACLE_GRAPHS[0][1]);
    for (const p of ir.parameters) {
      const shape = tfjsShapeOf(p);
      expect(fromCanonical(p, new Float32Array(p.shape.reduce((a, b) => a * b, 1))).shape).toEqual(shape);
    }
  });
});
