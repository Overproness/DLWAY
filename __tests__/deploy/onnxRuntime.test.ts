// A bundle that runs on ONNX Runtime, held to the same bundle on TF.js: the model is exported, the page loads ONNX Runtime instead of TF.js, and everything a person can give the model (a row
// of a table, a text, a picture of any size, raw numbers) comes out as the numbers TF.js gives, because the pictures are scaled and the texts cut by plain code that does what TF.js does.
// ONNX Runtime here is `onnxruntime-node`, handed to the runtime as a page hands it `ort`; in a browser it is the WebAssembly build, which the Edge smoke runs.

import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { describe, expect, it, vi } from "vitest";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBundle, OnnxNotWritten } from "@/lib/deploy/bundle/build";
import { asMemoryFiles, decodeText } from "@/lib/deploy/bundle/files";
import { pixelsOf } from "@/lib/deploy/bundle/tests";
import { ORT_INTEGRITY, ORT_URL, TFJS_URL } from "@/lib/deploy/pins";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import type { Ort } from "@/lib/deploy/runtime/onnx";
import { imageArray, readPixels, resizeToModel } from "@/lib/deploy/runtime/prep";
import { families } from "./families";
import { runtimeFromDisk, trainedArtifact, type Kind } from "./helpers";

vi.setConfig({ testTimeout: 120_000 });

// onnxruntime-node has what the runtime uses of ONNX Runtime; the browser build's `env.wasm` is the one thing it does not have, which the runtime allows for.
const node = ort as unknown as Ort;
const cpu = { session: { executionProviders: ["cpu"] } };
const signatureOf = async (kind: Kind) => {
  const artifact = await trainedArtifact(kind);
  const { resolveSignature } = await import("@/lib/deploy/signature/resolve");
  return { artifact, signature: resolveSignature({ artifact }).signature };
};

describe("a bundle that runs on ONNX Runtime", () => {
  it.each(["binary", "softmax", "regression", "multi"] as const)("writes a %s model as an ONNX file and a page that loads ONNX Runtime, not TF.js", async (kind) => {
    const { artifact, signature } = await signatureOf(kind);
    const runtime = await runtimeFromDisk();
    const onnx = await buildBundle({ artifact, signature, runtime, backend: "onnx" }, tf);
    const web = await buildBundle({ artifact, signature, runtime }, tf);

    expect(onnx.manifest.model).toMatchObject({ format: "onnx", url: "model/model.onnx", onnx: { opset: 17, inputs: [{ type: "float" }] } });
    expect(onnx.manifest.runtime).toMatchObject({ backend: "onnx", onnx: { url: ORT_URL, integrity: ORT_INTEGRITY } });
    expect(onnx.files.some((f) => f.path === "model/model.onnx")).toBe(true);
    expect(onnx.files.some((f) => f.path === "model/model.json" || f.path.endsWith(".bin"))).toBe(false);
    const html = decodeText(onnx.files.find((f) => f.path === "index.html")!);
    expect(html).toContain(`<script src="${ORT_URL}" integrity="${ORT_INTEGRITY}" crossorigin="anonymous"></script>`);
    expect(html).not.toContain(TFJS_URL);
    expect(decodeText(onnx.files.find((f) => f.path === "README.md")!)).toContain("ONNX");
    // The sample inputs and the answers to expect are TF.js's, whichever way the bundle runs.
    expect(decodeText(onnx.files.find((f) => f.path === "tests.json")!)).toBe(decodeText(web.files.find((f) => f.path === "tests.json")!));
    // The service worker keeps the library and its engine for the visitor who is offline.
    if (onnx.app.offline) {
      const worker = decodeText(onnx.files.find((f) => f.path === "sw.js")!);
      expect(worker).toContain(ORT_URL);
      expect(worker).toContain("ort-wasm-simd-threaded.wasm");
    }

    const onnxModel = await loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(onnx.files)) });
    const tfModel = await loadModel({ tf, source: memorySource(asMemoryFiles(web.files)) });
    expect(onnxModel.backend).toBe("onnx-cpu");
    expect(onnxModel.parameterCount).toBe(tfModel.parameterCount);
    const report = await onnxModel.runTests();
    expect(report.skipped).toBe(false);
    expect(report.failures).toEqual([]);
    expect(report.passed).toBe(report.total);
    const row = { x: 0.3, y: 0.8 };
    const asked = (await onnxModel.predict(row)) as Record<string, { kind: string; label?: string; value?: number }>;
    const wanted = (await tfModel.predict(row)) as Record<string, { kind: string; label?: string; value?: number }>;
    expect(Object.keys(asked)).toEqual(Object.keys(wanted));
    for (const key of Object.keys(wanted)) {
      expect(asked[key].kind).toBe(wanted[key].kind);
      expect(asked[key].label).toBe(wanted[key].label);
      if (wanted[key].value !== undefined) expect(asked[key].value).toBeCloseTo(wanted[key].value, 4);
    }
    onnxModel.dispose();
    tfModel.dispose();
  });

  it("is refused a model it was not given ONNX Runtime for, in words", async () => {
    const { artifact, signature } = await signatureOf("binary");
    const bundle = await buildBundle({ artifact, signature, runtime: await runtimeFromDisk(), backend: "onnx" }, tf);
    await expect(loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) })).rejects.toThrow(/ONNX Runtime is not loaded/);
    const web = await buildBundle({ artifact, signature, runtime: await runtimeFromDisk() }, tf);
    await expect(loadModel({ ort: node, source: memorySource(asMemoryFiles(web.files)) })).rejects.toThrow(/TensorFlow\.js is not loaded/);
  });

  it("says which layer stops a model from being written as ONNX, and the TF.js bundle of it is unaffected", async () => {
    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.dense({ units: 4, inputShape: [3] }), tf.layers.reshape({ targetShape: [2, 2, 1] }), tf.layers.upSampling2d({ size: [2, 2] }), tf.layers.flatten(), tf.layers.dense({ units: 1 })] });
    const artifact = await serializeModelArtifact(model, { modelName: "odd", kind: "model", modality: { input: "tabular", output: "regression" }, featureNames: ["a", "b", "c"] });
    const { resolveSignature } = await import("@/lib/deploy/signature/resolve");
    const signature = resolveSignature({ artifact }).signature;
    const runtime = await runtimeFromDisk();
    const failure = await buildBundle({ artifact, signature, runtime, backend: "onnx" }, tf).catch((error) => error);
    expect(failure).toBeInstanceOf(OnnxNotWritten);
    expect((failure as OnnxNotWritten).unsupported[0]).toMatchObject({ className: "UpSampling2D" });
    expect((await buildBundle({ artifact, signature, runtime }, tf)).manifest.model.format).toBe("tfjs-layers");
  });
});

describe("ONNX Runtime and TF.js on every kind of input", () => {
  it.each(families.map((f) => [f.name, f] as const))("%s answers as TF.js does, for what a person gives it", async (_name, family) => {
    tf.randomUniform([1]).dispose();
    const model = family.model();
    if (family.fit) await family.fit(model);
    const artifact = await serializeModelArtifact(model, {
      modelName: family.name,
      kind: "model",
      modality: family.modality ?? { input: "tabular", output: "classification" },
      ...(family.modality?.input === "text" ? { tokenizer: { scheme: "hashing-v1", vocabSize: 200 } } : {}),
    });
    const signature = family.signature(model);
    const runtime = await runtimeFromDisk();
    const onnx = await buildBundle({ artifact, signature, runtime, backend: "onnx" }, tf);
    const web = await buildBundle({ artifact, signature, runtime }, tf);
    const onnxModel = await loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(onnx.files)) });
    const tfModel = await loadModel({ tf, source: memorySource(asMemoryFiles(web.files)) });

    const report = await onnxModel.runTests();
    expect(report.failures).toEqual([]);
    for (const input of family.inputs(model)) {
      const given = typeof input === "object" && input !== null && "pixels" in input ? pixelsOf((input as { pixels: { width: number; height: number; data: string } }).pixels) : input;
      const wanted = await tfModel.predictRaw(given as never);
      const got = await onnxModel.predictRaw(given as never);
      expect(got.length).toBe(wanted.length);
      got.forEach((row, i) => {
        expect(row.length).toBe(wanted[i].length);
        row.forEach((value, j) => expect(Math.abs(value - wanted[i][j])).toBeLessThanOrEqual(1e-3 + 1e-3 * Math.abs(wanted[i][j])));
      });
    }
    onnxModel.dispose();
    tfModel.dispose();
    model.dispose();
  });
});

describe("a picture, scaled by plain code", () => {
  const picture = (width: number, height: number) => {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 3) * 11) % 256;
    return { width, height, data };
  };

  it.each([
    [17, 13, 8, 8, 3],
    [5, 9, 12, 7, 3],
    [8, 8, 8, 8, 3],
    [31, 4, 6, 10, 1],
    [6, 6, 4, 4, 4],
  ] as const)("makes the numbers tf.image.resizeBilinear makes: %i×%i to %i×%i, %i channels", async (width, height, outW, outH, channels) => {
    const pixels = picture(width, height);
    const wanted = tf.tidy(() => tf.image.resizeBilinear(tf.browser.fromPixels(pixels as unknown as ImageData, channels), [outH, outW]));
    const expected = await wanted.data();
    wanted.dispose();
    const got = resizeToModel(await readPixels(pixels as unknown as ImageData), channels, outH, outW);
    expect(got.length).toBe(expected.length);
    let worst = 0;
    for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - expected[i]));
    expect(worst).toBeLessThan(1e-3);
  });

  it("scales to 0..1 or -1..1 as the model was trained", async () => {
    const pixels = picture(4, 4) as unknown as ImageData;
    const zeroToOne = await imageArray(pixels, { kind: "image", width: 4, height: 4, channels: 3, scale: "0..1" } as never);
    const minusOne = await imageArray(pixels, { kind: "image", width: 4, height: 4, channels: 3, scale: "-1..1" } as never);
    expect(Math.max(...zeroToOne)).toBeLessThanOrEqual(1);
    expect(Math.min(...zeroToOne)).toBeGreaterThanOrEqual(0);
    minusOne.forEach((value, i) => expect(value).toBeCloseTo(zeroToOne[i] * 2 - 1, 5));
  });
});
