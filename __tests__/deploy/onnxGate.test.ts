// The gate an ONNX export passes before it is offered: TensorFlow.js answers inputs made from the shape of the model's input, ONNX Runtime answers them again from the ONNX file, and the
// two must agree. Here ONNX Runtime is `onnxruntime-node`, standing in for the Studio's sandboxed frame (which runs the same steps on ONNX Runtime Web: scripts/deploy-onnx-smoke.mjs).

import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { describe, expect, it, vi } from "vitest";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { runOnnxCheck } from "@/lib/deploy/onnx/check";
import { answerInProcess, prepareGate } from "@/lib/deploy/onnx/gate";
import { compareParity, judgeGate, parityCases } from "@/lib/deploy/onnx/parity";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import type { Ort } from "@/lib/deploy/runtime/onnx";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { families } from "./families";
import { runtimeFromDisk } from "./helpers";

vi.setConfig({ testTimeout: 120_000 });
const node = ort as unknown as Ort;
const cpu = { session: { executionProviders: ["cpu"] } };

describe("the ONNX gate", () => {
  it.each(families.map((f) => [f.name, f] as const))("passes %s", async (_name, family) => {
    tf.randomUniform([1]).dispose();
    const model = family.model();
    if (family.fit) await family.fit(model);
    const artifact = await serializeModelArtifact(model, {
      modelName: family.name,
      kind: "model",
      modality: family.modality ?? { input: "tabular", output: "classification" },
      ...(family.modality?.input === "text" ? { tokenizer: { scheme: "hashing-v1", vocabSize: 200 } } : {}),
    });
    const prepared = await prepareGate({ artifact, signature: family.signature(model), name: family.name, runtime: await runtimeFromDisk(), tf });
    if (!prepared.ok) throw new Error(prepared.reason);
    expect(prepared.cases.length).toBeGreaterThanOrEqual(8);
    expect(prepared.onnxBytes).toBeGreaterThan(100);
    const verdict = judgeGate(await answerInProcess(prepared, node, cpu), prepared.expected);
    expect(verdict.message).toMatch(/^ONNX Runtime Web gave TensorFlow\.js's numbers/);
    expect(verdict.ok).toBe(true);
    expect(verdict.parity.cases).toBe(prepared.cases.length);
    expect(verdict.tests.passed).toBe(verdict.tests.total);
    model.dispose();
  });

  it("does not pass an export whose numbers differ, and says whether the sample inputs or the others found it", async () => {
    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.dense({ units: 4, activation: "relu", inputShape: [3] }), tf.layers.dense({ units: 2, activation: "softmax" })] });
    const artifact = await serializeModelArtifact(model, { modelName: "two", kind: "model", modality: { input: "tabular", output: "classification" }, featureNames: ["a", "b", "c"], classNames: ["no", "yes"] });
    const { signature } = resolveSignature({ artifact });
    const prepared = await prepareGate({ artifact, signature, name: "two", runtime: await runtimeFromDisk(), tf });
    if (!prepared.ok) throw new Error(prepared.reason);
    const answer = await answerInProcess(prepared, node, cpu);
    expect(judgeGate(answer, prepared.expected).ok).toBe(true);
    // TensorFlow.js "answered" differently from what ONNX Runtime did on one of the raw inputs.
    const moved = prepared.expected.map((rows, i) => (i === 3 ? rows.map((row) => row.map((v) => v + 0.05)) : rows));
    const verdict = judgeGate(answer, moved);
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toMatch(/inputs made from the shape of the model's input/);
    expect(verdict.parity.worst).toBeCloseTo(0.05, 3);
    // And a sample input of the bundle's own that ONNX Runtime got wrong.
    const failed = judgeGate({ ...answer, report: { ...answer.report, passed: answer.report.total - 1, failures: [{ label: "a", worstDifference: 0.3 }] } }, prepared.expected);
    expect(failed.ok).toBe(false);
    expect(failed.message).toMatch(/different answers from TensorFlow\.js on 1 of/);
  });

  it("runs the whole check in one call: passed when ONNX Runtime agrees, failed with the reason when the model cannot be run, unavailable for a layer it cannot write", async () => {
    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.dense({ units: 4, activation: "relu", inputShape: [3] }), tf.layers.dense({ units: 2, activation: "softmax" })] });
    const artifact = await serializeModelArtifact(model, { modelName: "check", kind: "model", modality: { input: "tabular", output: "classification" }, featureNames: ["a", "b", "c"], classNames: ["no", "yes"] });
    const { signature } = resolveSignature({ artifact });
    const runtime = await runtimeFromDisk();
    const stages: string[] = [];
    const open = (bundle: { files: { path: string; bytes: Uint8Array }[] }) => loadModel({ ort: node, onnx: cpu, source: memorySource(asMemoryFiles(bundle.files as never)) });
    const passed = await runOnnxCheck({ artifact, signature, name: "check", runtime, tf: tf as never, open: open as never, onStage: (stage) => stages.push(stage) });
    expect(passed.status).toBe("passed");
    if (passed.status === "passed") expect(passed.verdict.message).toMatch(/gave TensorFlow\.js's numbers/);
    expect(stages).toEqual(["Running it on ONNX Runtime Web"]);
    const broken = await runOnnxCheck({ artifact, signature, name: "check", runtime, tf: tf as never, open: (async () => { throw new Error("the frame did not start"); }) as never });
    expect(broken).toMatchObject({ status: "failed", message: expect.stringMatching(/could not run the model: the frame did not start/) });
    const odd = tf.sequential({ layers: [tf.layers.dense({ units: 4, inputShape: [4] }), tf.layers.reshape({ targetShape: [2, 2, 1] }), tf.layers.upSampling2d({ size: [2, 2] }), tf.layers.flatten(), tf.layers.dense({ units: 1 })] });
    const oddArtifact = await serializeModelArtifact(odd, { modelName: "odd", kind: "model", modality: { input: "tabular", output: "regression" }, featureNames: ["a", "b", "c", "d"] });
    expect(await runOnnxCheck({ artifact: oddArtifact, signature: resolveSignature({ artifact: oddArtifact }).signature, name: "odd", runtime, tf: tf as never, open: open as never })).toMatchObject({ status: "unavailable", unsupported: [{ className: "UpSampling2D" }] });
  });

  it("says what stops a model from being written as ONNX", async () => {
    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.dense({ units: 4, inputShape: [4] }), tf.layers.reshape({ targetShape: [2, 2, 1] }), tf.layers.upSampling2d({ size: [2, 2] }), tf.layers.flatten(), tf.layers.dense({ units: 1 })] });
    const artifact = await serializeModelArtifact(model, { modelName: "odd", kind: "model", modality: { input: "tabular", output: "regression" }, featureNames: ["a", "b", "c", "d"] });
    const { signature } = resolveSignature({ artifact });
    const prepared = await prepareGate({ artifact, signature, name: "odd", runtime: await runtimeFromDisk(), tf });
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(prepared.unsupported[0]).toMatchObject({ className: "UpSampling2D" });
  });

  it("makes inputs of the model's shape: whole numbers below the vocabulary for a text, a spread of ranges for numbers, the same every time", () => {
    const text = parityCases([{ name: "input", type: "int32", shape: [null, 8] }], { vocabSize: 50, count: 6 });
    expect(text).toHaveLength(6);
    expect(text[0].shape).toEqual([8]);
    expect(text.every((c) => c.dtype === "int32" && c.data.every((v) => Number.isInteger(v) && v >= 0 && v < 50))).toBe(true);
    const numbers = parityCases([{ name: "input", type: "float", shape: [null, 4, 4, 3] }], { count: 8 });
    expect(numbers[0].shape).toEqual([4, 4, 3]);
    expect(numbers[0].data).toHaveLength(48);
    expect(Math.max(...numbers[1].data)).toBeLessThanOrEqual(1);
    expect(Math.min(...numbers[1].data)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...numbers[2].data.map(Math.abs))).toBeGreaterThan(1);
    expect(parityCases([{ name: "input", type: "float", shape: [null, 4] }], { count: 3 })).toEqual(parityCases([{ name: "input", type: "float", shape: [null, 4] }], { count: 3 }));
    expect(compareParity([[[1, 2]]], [[[1, 2.0000001]]]).ok).toBe(true);
    expect(compareParity([[[1, 2]]], [[[1, 2, 3]]]).ok).toBe(false);
    expect(compareParity([[[Number.NaN]]], [[[1]]]).ok).toBe(false);
  });
});
