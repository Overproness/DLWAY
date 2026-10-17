// ONNX files made by the tools people really use, brought in to be deployed: torch.onnx.export (the TorchScript exporter every tutorial shows, and the default exporter of current PyTorch) and
// skl2onnx. importOnnx.test.ts holds the reader, the signature and the runtime to files DLWAY wrote to look like these; this holds them to the files themselves, which scripts/make-real-onnx-fixtures.py
// wrote (the versions of the tools are in the manifest beside them) together with what each framework answered for one fixed input. Every file that is offered must give, in the page's own runtime,
// the numbers its framework gave; every file that cannot be must be refused in words that say how to export it again.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ort from "onnxruntime-node";
import { describe, expect, it, vi } from "vitest";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { buildImportedBundle } from "@/lib/deploy/bundle/importOnnx";
import { readOnnxFile } from "@/lib/deploy/import/onnxReader";
import { resolveOnnxSignature } from "@/lib/deploy/import/onnxSignature";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import type { Ort } from "@/lib/deploy/runtime/onnx";
import { runtimeFromDisk } from "./helpers";

vi.setConfig({ testTimeout: 120_000 });
const node = ort as unknown as Ort;
const cpu = { session: { executionProviders: ["cpu"] } };
const dir = join(process.cwd(), "__tests__/deploy/fixtures/real-onnx");

interface Case {
  file: string;
  tool: string;
  input: string;
  sample: number[][];
  dtype: string;
  expected: Record<string, number[]>;
  classes?: number;
  error?: string;
}
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { tools: Record<string, string>; cases: Case[] };
const bytesOf = (c: Case) => new Uint8Array(readFileSync(join(dir, c.file)));
const named = (file: string) => manifest.cases.find((c) => c.file === file)!;

async function bundleOf(c: Case, corrections = {}) {
  const bytes = bytesOf(c);
  const info = readOnnxFile(bytes);
  const resolved = resolveOnnxSignature(info, corrections);
  const bundle = await buildImportedBundle({
    onnx: { bytes, info },
    signature: resolved.signature,
    name: c.file,
    runtime: await runtimeFromDisk(),
    open: (shell) => loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(shell.files)) }),
  });
  const loaded = await loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(bundle.files)) });
  return { info, resolved, bundle, loaded };
}

const close = (got: number[], want: number[], digits = 5) => {
  expect(got).toHaveLength(want.length);
  got.forEach((v, i) => expect(v).toBeCloseTo(want[i], digits));
};

describe("the fixtures themselves", () => {
  it("were written by the tools they say, and ONNX Runtime gives the numbers the frameworks gave", async () => {
    expect(manifest.tools.torch).toBeTruthy();
    expect(manifest.tools.skl2onnx).toBeTruthy();
    for (const c of manifest.cases) {
      expect(c.error, c.file).toBeUndefined();
      if (c.file.includes("zipmap") || c.file.includes("external")) continue; // refused on import: the cases below
      const session = await ort.InferenceSession.create(bytesOf(c), { executionProviders: ["cpu"] });
      const flat = c.sample.flat(4) as number[];
      const shape = c.input === "pixel_values" ? [1, 3, 8, 8] : [c.sample.length, c.sample[0].length];
      const tensor = c.dtype.startsWith("int") ? new ort.Tensor("int64", BigInt64Array.from(flat.map((v) => BigInt(v))), shape) : new ort.Tensor("float32", Float32Array.from(flat), shape);
      const result = await session.run({ [c.input]: tensor });
      for (const [name, want] of Object.entries(c.expected)) close(Array.from(result[name].data as ArrayLike<number | bigint>, Number), want);
    }
  });
});

describe("a PyTorch model exported to ONNX", () => {
  it("is a table of numbered columns with raw class scores, whether the TorchScript exporter or the default one wrote it, and gives PyTorch's numbers", async () => {
    for (const file of ["torch-mlp-legacy.onnx", "torch-mlp-default.onnx", "torch-mlp-fixed.onnx"]) {
      const c = named(file);
      const { info, resolved, loaded } = await bundleOf(c, { classNames: ["a", "b", "c"] });
      expect(info.producer, file).toBe("pytorch");
      expect(info.externalData, file).toBe(false);
      expect(resolved.ready, file).toBe(true);
      expect(resolved.signature.input, file).toMatchObject({ kind: "tabular", fields: [{ name: "feature_0" }, { name: "feature_1" }, { name: "feature_2" }, { name: "feature_3" }] });
      expect(resolved.signature.outputs, file).toEqual([{ kind: "classes", name: "logits", labels: ["a", "b", "c"], form: "logits", topK: 3 }]);
      expect((await loaded.runTests()).failures, file).toEqual([]);
      const [logits] = await loaded.predictTensor({ data: Float32Array.from(c.sample[0]), shape: [4] });
      close(logits, c.expected.logits);
      const answer = (await loaded.predict(Object.fromEntries(c.sample[0].map((v, i) => [`feature_${i}`, v])))) as Record<string, { label: string; scores: Record<string, number> }>;
      expect(Object.values(answer.logits.scores).reduce((a, b) => a + b, 0), file).toBeCloseTo(1, 5);
      loaded.dispose();
    }
    // The default exporter writes a later opset than the one DLWAY writes, and ONNX Runtime reads both.
    expect(readOnnxFile(bytesOf(named("torch-mlp-default.onnx"))).opset).toBeGreaterThan(17);
  });

  it("is a picture with the channels first, ending in a softmax, and gives PyTorch's numbers for the picture as PyTorch read it", async () => {
    const c = named("torch-cnn-legacy.onnx");
    const { resolved, loaded } = await bundleOf(c, { classNames: ["a", "b", "c"] });
    expect(resolved.ready).toBe(true);
    expect(resolved.signature.input).toEqual({ kind: "image", height: 8, width: 8, channels: 3, fit: "stretch", scale: "0..1", layout: "chw" });
    expect(resolved.signature.outputs[0]).toMatchObject({ kind: "classes", name: "probabilities", form: "softmax" });
    expect((await loaded.runTests()).failures).toEqual([]);
    const [probabilities] = await loaded.predictTensor({ data: Float32Array.from((c.sample as unknown as number[][][][])[0].flat(2)), shape: [3, 8, 8] });
    close(probabilities, c.expected.probabilities);
    loaded.dispose();
  });

  it("takes token ids as 64-bit integers, as raw numbers, and gives PyTorch's numbers", async () => {
    const c = named("torch-words-legacy.onnx");
    const { resolved, loaded } = await bundleOf(c);
    expect(resolved.ready).toBe(true);
    expect(resolved.signature.input).toEqual({ kind: "tensor", shape: [6], dtype: "int64" });
    expect((await loaded.runTests()).failures).toEqual([]);
    const [logits] = await loaded.predictRaw({ tensor: c.sample[0] });
    close(logits, c.expected.logits);
    loaded.dispose();
  });
});

describe("a model that cannot travel as one file", () => {
  it("is refused when PyTorch's default exporter wrote the weights of a larger model beside the file, with the option that keeps them inside", () => {
    const c = named("torch-big-external.onnx");
    expect((c as unknown as { weightsBesideFile: boolean }).weightsBesideFile).toBe(true);
    const info = readOnnxFile(bytesOf(c));
    expect(info.externalData).toBe(true);
    const resolved = resolveOnnxSignature(info);
    expect(resolved.ready).toBe(false);
    const finding = resolved.findings.find((f) => f.id === "onnx-external-data")!;
    expect(finding.severity).toBe("blocking");
    expect(finding.fix).toContain("external_data=False");
  });
});

describe("a scikit-learn model converted by skl2onnx", () => {
  it("is refused when the probabilities are a list of maps (the converter's default), with the option that fixes it", () => {
    const resolved = resolveOnnxSignature(readOnnxFile(bytesOf(named("sklearn-logistic-zipmap.onnx"))));
    expect(resolved.ready).toBe(false);
    const finding = resolved.findings.find((f) => f.id === "onnx-output-not-tensor")!;
    expect(finding.severity).toBe("blocking");
    expect(finding.message).toMatch(/"output_probability" is a list of maps \(the ZipMap/);
    expect(finding.fix).toContain("'zipmap': False");
  });

  it("reads a classifier's probabilities as probabilities, beside the label it names, and gives scikit-learn's numbers", async () => {
    for (const file of ["sklearn-logistic.onnx", "sklearn-pipeline.onnx", "sklearn-forest.onnx"]) {
      const c = named(file);
      const { info, resolved, loaded } = await bundleOf(c, { classNames: ["low", "mid", "high"] });
      expect(info.producer, file).toBe("skl2onnx");
      expect(resolved.ready, file).toBe(true);
      expect(resolved.signature.outputs, file).toEqual([
        { kind: "tensor", name: "label" },
        { kind: "classes", name: "probabilities", labels: ["low", "mid", "high"], form: "softmax", topK: 3 },
      ]);
      // They are not made into probabilities a second time.
      expect(resolved.findings.map((f) => f.id), file).not.toContain("onnx-scores-probabilities");
      expect((await loaded.runTests()).failures, file).toEqual([]);
      const rows = await loaded.predictTensor({ data: Float32Array.from(c.sample[0]), shape: [4] });
      expect(rows[0], file).toEqual(c.expected.label);
      close(rows[1], c.expected.probabilities);
      const answer = (await loaded.predict(Object.fromEntries(c.sample[0].map((v, i) => [`feature_${i}`, v])))) as Record<string, { label: string; scores: Record<string, number> }>;
      const wanted = ["low", "mid", "high"][c.expected.label[0]];
      expect(answer.probabilities.label, file).toBe(wanted);
      close(Object.values(answer.probabilities.scores), c.expected.probabilities);
      loaded.dispose();
    }
  });

  it("is a number out for a regressor, and gives scikit-learn's number", async () => {
    const c = named("sklearn-boosting-regressor.onnx");
    const { resolved, loaded } = await bundleOf(c);
    expect(resolved.ready).toBe(true);
    expect(resolved.signature.outputs).toEqual([{ kind: "number", name: "variable", decimals: 4 }]);
    expect((await loaded.runTests()).failures).toEqual([]);
    const [value] = await loaded.predictTensor({ data: Float32Array.from(c.sample[0]), shape: [4] });
    close(value, c.expected.variable);
    loaded.dispose();
  });
});
