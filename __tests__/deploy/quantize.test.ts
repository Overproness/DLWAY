// Smaller weights: a model's weights stored as 16-bit floats or 8-bit integers, in the standard TensorFlow.js way. They load in TensorFlow.js, in the runtime a bundle carries and in the ONNX
// export; they are smaller by about what was promised; and the answers move by an amount the preview reports before anything is chosen.

import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { describe, expect, it, vi } from "vitest";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { floatToHalf, halfToFloat, readWeights, type WeightSpec } from "@/lib/deploy/onnx/weights";
import { previewQuantization, quantizeArtifact, weightBytes } from "@/lib/deploy/quantize";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import type { Ort } from "@/lib/deploy/runtime/onnx";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { bytesFromBase64 } from "@/lib/deploy/runtime/files";
import { families } from "./families";
import { runtimeFromDisk, trainedArtifact } from "./helpers";

vi.setConfig({ testTimeout: 120_000 });
const node = ort as unknown as Ort;

describe("quantised weights", () => {
  it("stores 16-bit floats and 8-bit integers the way TensorFlow.js's own format says, at about half and a quarter of the size", async () => {
    const artifact = await trainedArtifact("softmax");
    const full = weightBytes(artifact);
    const half = quantizeArtifact(artifact, "float16");
    const quarter = quantizeArtifact(artifact, "uint8");
    expect(weightBytes(half)).toBe(full / 2);
    expect(weightBytes(quarter)).toBe(full / 4);
    expect((half.weightSpecs[0] as WeightSpec).quantization).toEqual({ dtype: "float16", originalDtype: "float32" });
    const spec = (quarter.weightSpecs[0] as WeightSpec).quantization!;
    expect(spec.dtype).toBe("uint8");
    expect(spec.scale).toBeGreaterThan(0);
    expect(typeof spec.min).toBe("number");
    // 32-bit asks for nothing to be done, and what is read back is within one step of what was trained.
    expect(quantizeArtifact(artifact, "float32")).toBe(artifact);
    const before = readWeights(artifact.weightSpecs as WeightSpec[], bytesFromBase64(artifact.weightDataBase64));
    const after = readWeights(quarter.weightSpecs as WeightSpec[], bytesFromBase64(quarter.weightDataBase64));
    before.forEach((w, i) => {
      const step = (quarter.weightSpecs[i] as WeightSpec).quantization!.scale!;
      w.data.forEach((v, j) => expect(Math.abs(v - (after[i].data[j] as number))).toBeLessThanOrEqual(step / 2 + 1e-6));
    });
    // A weight stored smaller is read as what it holds when it is made smaller again, or back to 32 bits.
    const again = quantizeArtifact(quarter, "float32");
    expect(weightBytes(again)).toBe(full);
    expect(again.weightSpecs.every((s) => !(s as WeightSpec).quantization)).toBe(true);
  });

  it("rounds to the nearest 16-bit float", () => {
    for (const v of [0, 1, -1, 0.1, 3.14159, 1e-6, 65504, -0.33333]) expect(Math.abs(halfToFloat(floatToHalf(v)) - v)).toBeLessThanOrEqual(Math.abs(v) * 2 ** -10 + 2 ** -24);
  });

  it("loads in TensorFlow.js and in the runtime a bundle carries, and gives answers close to the 32-bit model's", async () => {
    tf.randomUniform([1]).dispose();
    const artifact = await trainedArtifact("binary");
    const { signature } = resolveSignature({ artifact });
    const runtime = await runtimeFromDisk();
    const plain = await buildBundle({ artifact, signature, runtime }, tf);
    for (const precision of ["float16", "uint8"] as const) {
      const smaller = await buildBundle({ artifact: quantizeArtifact(artifact, precision), signature, runtime }, tf);
      const shards = smaller.files.filter((f) => f.path.endsWith(".bin")).reduce((n, f) => n + f.bytes.length, 0);
      const fullShards = plain.files.filter((f) => f.path.endsWith(".bin")).reduce((n, f) => n + f.bytes.length, 0);
      expect(shards).toBeLessThan(fullShards);
      const loaded = await loadModel({ tf, source: memorySource(asMemoryFiles(smaller.files)) });
      const report = await loaded.runTests();
      expect(report.failures).toEqual([]);
      const reference = await loadModel({ tf, source: memorySource(asMemoryFiles(plain.files)) });
      const row = { x: 0.4, y: 0.7 };
      const [a] = await loaded.predictRaw(row);
      const [b] = await reference.predictRaw(row);
      expect(Math.abs(a[0] - b[0])).toBeLessThan(precision === "float16" ? 0.005 : 0.05);
      loaded.dispose();
      reference.dispose();
    }
  });

  it("is exported to ONNX at the values it holds, so the ONNX bundle answers as the smaller TensorFlow.js bundle does", async () => {
    tf.randomUniform([1]).dispose();
    const family = families.find((f) => f.name === "conv2d-net")!;
    const model = family.model();
    const artifact = quantizeArtifact(await serializeModelArtifact(model, { modelName: "q", kind: "model", modality: { input: "tabular", output: "classification" } }), "uint8");
    const signature = family.signature(model);
    const runtime = await runtimeFromDisk();
    const onnx = await buildBundle({ artifact, signature, runtime, backend: "onnx" }, tf);
    const loaded = await loadModel({ ort: node, onnx: { session: { executionProviders: ["cpu"] } }, source: memorySource(asMemoryFiles(onnx.files)) });
    const report = await loaded.runTests();
    expect(report.failures).toEqual([]);
    loaded.dispose();
    model.dispose();
  });

  it("says what each precision saves and how far the answers move, before one is chosen", async () => {
    tf.randomUniform([1]).dispose();
    const artifact = await trainedArtifact("softmax");
    const preview = await previewQuantization(tf, artifact);
    expect(preview.map((p) => p.precision)).toEqual(["float16", "uint8"]);
    const [half, quarter] = preview;
    expect(half.saved).toBeCloseTo(0.5, 5);
    expect(quarter.saved).toBeCloseTo(0.75, 5);
    expect(half.inputs).toBe(24);
    expect(half.error).toBeUndefined();
    // A 16-bit model moves less than an 8-bit one, and both move by a small amount against numbers that are probabilities.
    expect(half.worstDifference).toBeLessThanOrEqual(quarter.worstDifference);
    expect(quarter.worstDifference).toBeLessThan(0.2);
    expect(quarter.typicalOutput).toBeGreaterThan(0.1);
    expect(half.changedAnswers).toBeLessThanOrEqual(half.inputs);
  });

  it("keeps every family's answers within reach at 16 bits", async () => {
    tf.randomUniform([1]).dispose();
    for (const family of families.filter((f) => ["dense-stack", "conv2d-net", "text-lstm", "merge-net"].includes(f.name))) {
      const model = family.model();
      if (family.fit) await family.fit(model);
      const artifact = await serializeModelArtifact(model, { modelName: family.name, kind: "model", modality: family.modality ?? { input: "tabular", output: "classification" } });
      const [half] = await previewQuantization(tf, artifact, ["float16"], 200);
      expect(half.error, family.name).toBeUndefined();
      expect(half.worstDifference, family.name).toBeLessThan(0.05);
      model.dispose();
    }
  });
});
