// An ONNX file made somewhere else, brought in to be deployed: what the file says is read (names, types, shapes, the operator that ends it), the signature is made from that with what it
// cannot say left as findings, and the bundle built from it answers the way ONNX Runtime does, in the page's own runtime. ONNX Runtime here is `onnxruntime-node`; the Studio's own
// frame, which runs ONNX Runtime Web, is run by scripts/deploy-onnx-smoke.mjs.

import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { describe, expect, it, vi } from "vitest";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { asMemoryFiles, decodeText } from "@/lib/deploy/bundle/files";
import { buildImportedBundle } from "@/lib/deploy/bundle/importOnnx";
import { exportOnnx } from "@/lib/deploy/onnx/export";
import { readOnnxFile } from "@/lib/deploy/import/onnxReader";
import { resolveOnnxSignature } from "@/lib/deploy/import/onnxSignature";
import { bytesFromBase64, memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import type { Ort } from "@/lib/deploy/runtime/onnx";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { buildTarget } from "@/lib/deploy/targets";
import { families } from "./families";
import { runtimeFromDisk } from "./helpers";
import { channelsFirstModel, idsModel, tableModel } from "./onnxFiles";

vi.setConfig({ testTimeout: 120_000 });
const node = ort as unknown as Ort;
const cpu = { session: { executionProviders: ["cpu"] } };

describe("reading an ONNX file", () => {
  it("says what goes in and out, how many numbers it holds and what ends it, as the file that DLWAY's own exporter writes says it", async () => {
    tf.randomUniform([1]).dispose();
    for (const name of ["dense-stack", "conv2d-net", "text-lstm", "two-heads"]) {
      const family = families.find((f) => f.name === name)!;
      const model = family.model();
      if (family.fit) await family.fit(model);
      const artifact = await serializeModelArtifact(model, { modelName: name, kind: "model" });
      const written = exportOnnx({ name, topology: artifact.topology, weightSpecs: artifact.weightSpecs as never, weightData: bytesFromBase64(artifact.weightDataBase64) });
      if (!written.ok) throw new Error(name);
      const info = readOnnxFile(written.bytes);
      expect(info.producer).toBe("DLWAY");
      expect(info.opset).toBe(17);
      expect(info.inputs.map((i) => ({ name: i.name, type: i.type, shape: i.shape.map((d) => (typeof d === "number" ? d : null)) }))).toEqual(written.inputs.map((p) => ({ name: p.name, type: p.type === "int32" ? "int32" : "float", shape: p.shape })));
      expect(info.outputs.map((o) => o.name)).toEqual(written.outputs.map((o) => o.name));
      expect(info.parameters).toBeGreaterThan(0);
      expect(info.externalData).toBe(false);
      model.dispose();
    }
  });

  it("finds the operator that makes each output, looking back through the ones that only carry the numbers along", () => {
    expect(readOnnxFile(tableModel("softmax")).outputOps).toEqual({ scores: "Softmax" });
    expect(readOnnxFile(tableModel("raw")).outputOps).toEqual({ scores: "Gemm" });
    expect(readOnnxFile(tableModel("sigmoid")).outputOps).toEqual({ scores: "Sigmoid" });
    const info = readOnnxFile(channelsFirstModel());
    expect(info.inputs).toMatchObject([{ name: "pixel_values", type: "float", typeName: "float32", shape: ["batch", 3, 8, 8] }]);
    expect(info.producer).toBe("pytorch");
    expect(info.parameters).toBe(4 * 3 * 3 * 3 + 4 + 4 * 3 + 3);
    expect(readOnnxFile(idsModel()).inputs[0]).toMatchObject({ type: "int64", typeName: "int64", shape: ["batch", 6] });
  });

  it("refuses bytes that are not an ONNX model, in words", () => {
    expect(() => readOnnxFile(new TextEncoder().encode("this is not a model at all, just some words"))).toThrow(/This is not an ONNX model/);
    expect(() => readOnnxFile(new Uint8Array([8, 7]))).toThrow(/This is not an ONNX model/);
    expect(() => readOnnxFile(new Uint8Array(0))).toThrow(/This is not an ONNX model/);
  });
});

describe("the signature of an ONNX file", () => {
  it("is a table of numbered columns for a rank-2 float input, with the classes named by the person, and ready", () => {
    const info = readOnnxFile(tableModel("softmax"));
    const bare = resolveOnnxSignature(info);
    expect(bare.ready).toBe(true);
    expect(bare.signature.input).toMatchObject({ kind: "tabular", fields: [{ name: "feature_0" }, { name: "feature_1" }, { name: "feature_2" }, { name: "feature_3" }] });
    expect(bare.signature.outputs).toEqual([{ kind: "classes", name: "scores", labels: ["class_0", "class_1", "class_2"], form: "softmax", topK: 3 }]);
    expect(bare.findings.map((f) => f.id)).toEqual(expect.arrayContaining(["feature-names-missing", "labels-scores"]));
    const named = resolveOnnxSignature(info, { classNames: ["low", "mid", "high"], fields: { feature_0: { label: "Age", min: 0, max: 100 } } });
    expect(named.signature.outputs[0]).toMatchObject({ labels: ["low", "mid", "high"] });
    expect(named.signature.input.kind === "tabular" && named.signature.input.fields[0]).toMatchObject({ label: "Age", min: 0, max: 100 });
  });

  it("takes scores as raw unless the file ends in a Softmax or the person says they are probabilities", () => {
    expect(resolveOnnxSignature(readOnnxFile(tableModel("raw"))).signature.outputs[0]).toMatchObject({ form: "logits" });
    expect(resolveOnnxSignature(readOnnxFile(tableModel("raw")), { scores: "probabilities" }).signature.outputs[0]).toMatchObject({ form: "softmax" });
    expect(resolveOnnxSignature(readOnnxFile(tableModel("softmax")), { scores: "raw" }).signature.outputs[0]).toMatchObject({ form: "logits" });
    expect(resolveOnnxSignature(readOnnxFile(tableModel("sigmoid"))).signature.outputs[0]).toMatchObject({ form: "sigmoid" });
    expect(resolveOnnxSignature(readOnnxFile(tableModel("raw"))).findings.some((f) => f.id === "onnx-scores-scores")).toBe(true);
  });

  it("is a picture, channels first, for a PyTorch-style input, scaled as the person says", () => {
    const info = readOnnxFile(channelsFirstModel());
    const resolved = resolveOnnxSignature(info, { scale: "-1..1" });
    expect(resolved.signature.input).toEqual({ kind: "image", height: 8, width: 8, channels: 3, fit: "stretch", scale: "-1..1", layout: "chw" });
    expect(resolved.findings.map((f) => f.id)).toEqual(expect.arrayContaining(["onnx-channels-first", "onnx-scale-assumed"]));
    expect(resolved.ready).toBe(true);
  });

  it("asks for raw numbers where a file's input is neither a table nor a picture, and stops where there is nothing to build a form from", () => {
    const ids = resolveOnnxSignature(readOnnxFile(idsModel()));
    expect(ids.signature.input).toEqual({ kind: "tensor", shape: [6], dtype: "int64" });
    expect(ids.ready).toBe(true);
    expect(ids.findings.map((f) => f.id)).toContain("onnx-raw-input");
    expect(ids.signature.outputs[0]).toMatchObject({ kind: "classes", name: "logits", form: "logits" });
    // A file whose weights live in other files cannot be carried as one.
    const external = resolveOnnxSignature({ ...readOnnxFile(tableModel()), externalData: true });
    expect(external.ready).toBe(false);
    expect(external.findings[0].id).toBe("onnx-external-data");
    // An input with a size that is left open, and one exported for a batch of 8.
    const open = readOnnxFile(tableModel());
    expect(resolveOnnxSignature({ ...open, inputs: [{ ...open.inputs[0], shape: ["batch", "length"] }] }).findings.some((f) => f.id === "onnx-input-size-open")).toBe(true);
    expect(resolveOnnxSignature({ ...open, inputs: [{ ...open.inputs[0], shape: [8, 4] }] }).findings.some((f) => f.id === "onnx-batch-fixed")).toBe(true);
    expect(resolveOnnxSignature({ ...open, inputs: [open.inputs[0], open.inputs[0]] }).findings.some((f) => f.id === "onnx-several-inputs")).toBe(true);
    expect(resolveOnnxSignature({ ...open, inputs: [{ ...open.inputs[0], type: "other", typeName: "float16" }] }).findings.some((f) => f.id === "onnx-input-type")).toBe(true);
  });
});

describe("a bundle made from an ONNX file", () => {
  const build = async (bytes: Uint8Array, corrections = {}, name = "imported") => {
    const info = readOnnxFile(bytes);
    const resolved = resolveOnnxSignature(info, corrections);
    const runtime = await runtimeFromDisk();
    const bundle = await buildImportedBundle({
      onnx: { bytes, info },
      signature: resolved.signature,
      name,
      runtime,
      open: (shell) => loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(shell.files)) }),
    });
    return { bundle, info, signature: resolved.signature, runtime };
  };

  it("carries the file as it was, sample inputs ONNX Runtime answered, and a page that runs it on ONNX Runtime Web", async () => {
    const bytes = tableModel("softmax");
    const { bundle } = await build(bytes, { classNames: ["low", "mid", "high"] });
    expect(bundle.manifest.model).toMatchObject({ format: "onnx", url: "model/model.onnx", onnx: { exporter: "imported (made by sklearn-onnx)", inputs: [{ name: "features", type: "float", shape: [null, 4] }] } });
    expect(bundle.manifest.runtime.backend).toBe("onnx");
    expect(bundle.files.find((f) => f.path === "model/model.onnx")!.bytes).toEqual(bytes);
    expect(bundle.testCount).toBeGreaterThanOrEqual(4);
    expect(decodeText(bundle.files.find((f) => f.path === "index.html")!)).toContain("onnxruntime-web");
    const loaded = await loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(bundle.files)) });
    const report = await loaded.runTests();
    expect(report.failures).toEqual([]);
    expect(report.total).toBe(bundle.testCount);
    const answer = (await loaded.predict({ feature_0: 0.3, feature_1: -0.2, feature_2: 0.5, feature_3: 0.1 })) as Record<string, { label: string; scores: Record<string, number> }>;
    expect(["low", "mid", "high"]).toContain(answer.scores.label);
    expect(Object.values(answer.scores.scores).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    loaded.dispose();
  });

  it("is made the same way every time", async () => {
    const bytes = tableModel("softmax");
    const a = await build(bytes);
    const b = await build(bytes);
    expect(a.bundle.hash).toBe(b.bundle.hash);
  });

  it("feeds a channels-first model its pictures the way it reads them: any size in, scaled and turned, the numbers a direct run gives", async () => {
    const bytes = channelsFirstModel();
    const { bundle } = await build(bytes, { scale: "-1..1", classNames: ["a", "b", "c"] });
    const loaded = await loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(bundle.files)) });
    expect((await loaded.runTests()).failures).toEqual([]);
    const width = 17;
    const height = 13;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 3) * 11) % 256;
    const [got] = await loaded.predictRaw({ width, height, data } as unknown as ImageData);
    // The same picture, scaled to 8 × 8 by the plain code and turned to channels first, run on the file directly.
    const { resizeToModel } = await import("@/lib/deploy/runtime/prep");
    const hwc = resizeToModel({ width, height, data }, 3, 8, 8).map((v) => v / 127.5 - 1);
    const chw = new Float32Array(3 * 8 * 8);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) for (let c = 0; c < 3; c++) chw[(c * 8 + y) * 8 + x] = hwc[(y * 8 + x) * 3 + c];
    const session = await ort.InferenceSession.create(bytes);
    const direct = await session.run({ pixel_values: new ort.Tensor("float32", chw, [1, 3, 8, 8]) });
    const wanted = Array.from(direct.probabilities.data as Float32Array);
    got.forEach((v, i) => expect(v).toBeCloseTo(wanted[i], 5));
    // And not the same as the picture fed the other way round, so the turning is what is tested.
    const notTurned = await session.run({ pixel_values: new ort.Tensor("float32", Float32Array.from(hwc), [1, 3, 8, 8]) });
    expect(Math.max(...Array.from(notTurned.probabilities.data as Float32Array).map((v, i) => Math.abs(v - wanted[i])))).toBeGreaterThan(1e-4);
    loaded.dispose();
  });

  it("feeds whole-number ids as 64-bit integers, and reads whole-number outputs as numbers", async () => {
    const bytes = idsModel();
    const { bundle } = await build(bytes);
    const loaded = await loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(bundle.files)) });
    expect((await loaded.runTests()).failures).toEqual([]);
    const [rows] = await loaded.predictRaw({ tensor: [1, 2, 3, 4, 5, 6] });
    const session = await ort.InferenceSession.create(bytes);
    const direct = await session.run({ input_ids: new ort.Tensor("int64", BigInt64Array.from([1, 2, 3, 4, 5, 6].map((v) => BigInt(v))), [1, 6]) });
    Array.from(direct.logits.data as Float32Array).forEach((v, i) => expect(rows[i]).toBeCloseTo(v, 5));
    loaded.dispose();
  });

  it("makes Python apps that need no TensorFlow", async () => {
    const { bundle } = await build(channelsFirstModel(), { classNames: ["a", "b", "c"] });
    const { loadPythonRuntime } = await import("@/lib/deploy/bundle/runtimeFiles");
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const python = await loadPythonRuntime(async (path) => new Uint8Array(await readFile(join(process.cwd(), "public", "deploy-runtime", path))));
    for (const id of ["streamlit", "gradio", "api", "notebook"] as const) {
      const files = buildTarget(id, bundle, {}, python).files;
      expect(decodeText(files.find((f) => f.path === "requirements.txt")!)).not.toMatch(/tensorflow|tf-keras/);
      expect(files.some((f) => f.path === "model/model.onnx")).toBe(true);
    }
  });

  it("is the same signature a TF.js model's signature is, so every page and app is made as for any model", async () => {
    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.dense({ units: 3, inputShape: [4] })] });
    const artifact = await serializeModelArtifact(model, { modelName: "x", kind: "model", modality: { input: "tabular", output: "regression" } });
    expect(resolveSignature({ artifact }).signature.input.kind).toBe(resolveOnnxSignature(readOnnxFile(tableModel())).signature.input.kind);
  });
});
