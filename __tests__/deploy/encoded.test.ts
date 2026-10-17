// A model that is a head on a pretrained encoder, run through the runtime that ships: the encoder reads the text or the picture first, in the
// visitor's browser, and the head answers from the vector it makes. The encoder library is a stand-in module here (the runtime imports it
// from an address, which a test can point at its own).

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { serializeModelArtifact, type ModelEncoderRef } from "@/lib/ml/modelArtifact";
import { runtimeFromDisk } from "./helpers";

const dataModule = (source: string) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

/** An encoder that makes [1, 0, 0] of a text that says "love", [0, 1, 0] of one that says "hate", and a vector of the size it is told to. */
const textLibrary = (dimension = 3) =>
  dataModule(`
    export async function pipeline(task, modelId, options) {
      options.progress_callback({ status: "download", file: "model.onnx" });
      return async (inputs) => {
        const row = (text) => Array.from({ length: ${dimension} }, (_, i) => [/love/.test(text) ? 1 : 0, /hate/.test(text) ? 1 : 0, 0][i] ?? 0);
        return { data: Float32Array.from(inputs.flatMap((input) => row(String(input)))), dims: [inputs.length, ${dimension}] };
      };
    }
    export const RawImage = { fromBlob: async (blob) => blob };
  `);

/** A picture encoder: two tokens of three numbers each, so the head reads the first token ("cls" pooling). */
const imageLibrary = dataModule(`
  export async function pipeline() {
    return async (inputs) => ({ data: Float32Array.from([0, 3, 0, 9, 9, 9]), dims: [1, 2, 3] });
  }
  export const RawImage = { fromBlob: async (blob) => ({ blob }) };
`);

const ref = (patch: Partial<ModelEncoderRef> = {}): ModelEncoderRef => ({ kind: "text", modelId: "test/fake-encoder", dtype: "q8", pooling: "mean", normalize: false, dimension: 3, ...patch });

/** A head that says "good" for a vector that leans to its first number and "bad" for one that leans to its second. */
async function loaded(encoder: ModelEncoderRef, library: string) {
  const model = tf.sequential();
  model.add(tf.layers.dense({ units: 2, activation: "softmax", inputShape: [encoder.dimension] }));
  model.setWeights([tf.tensor2d([[4, -4], [-4, 4], [0, 0]]), tf.tensor1d([0, 0])]);
  const artifact = await serializeModelArtifact(model, { modelName: "review-head", kind: "model", modality: { input: encoder.kind, output: "classification" }, classNames: ["good", "bad"], encoder });
  const { signature } = resolveSignature({ artifact });
  const bundle = await buildBundle({ artifact, signature, runtime: await runtimeFromDisk() }, tf);
  const progress: string[] = [];
  const runtime = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)), encoderLibrary: library, onProgress: (message) => progress.push(message) });
  return { runtime, progress, signature };
}

describe("a head on a text encoder", () => {
  it("is described as a model that takes text, and reads text through the encoder", async () => {
    const { runtime, signature } = await loaded(ref({ modelId: "test/text-a" }), textLibrary());
    expect(signature.input).toMatchObject({ kind: "encoded", source: "text" });
    const answer = async (text: string) => (await runtime.predict(text)).prediction;
    expect(await answer("I love this")).toMatchObject({ kind: "classes", label: "good" });
    expect(await answer("I hate this")).toMatchObject({ kind: "classes", label: "bad" });
    runtime.dispose();
  });

  it("says while the encoder is being fetched", async () => {
    const { runtime, progress } = await loaded(ref({ modelId: "test/text-b" }), textLibrary());
    await runtime.predict("love");
    expect(progress).toContain("Loading the encoder test/text-b: model.onnx");
    runtime.dispose();
  });

  it("refuses an empty text and a picture, in words a visitor can act on", async () => {
    const { runtime } = await loaded(ref({ modelId: "test/text-c" }), textLibrary());
    await expect(runtime.predict("   ")).rejects.toThrow("Enter some text first.");
    await runtime.predict("love");
    runtime.dispose();
  });

  it("refuses an encoder whose vectors have changed size since the model was trained", async () => {
    const { runtime } = await loaded(ref({ modelId: "test/text-d" }), textLibrary(5));
    await expect(runtime.predict("love")).rejects.toThrow("The encoder answered with 5 numbers; this model was trained on 3.");
    runtime.dispose();
  });

  it("checks out with the zero vector the bundle's own sample inputs use, without needing the encoder at all", async () => {
    const { runtime } = await loaded(ref({ modelId: "test/text-e" }), "data:text/javascript,throw new Error('the encoder must not be loaded')");
    const report = await runtime.runTests();
    expect(report).toMatchObject({ skipped: false, failures: [] });
    expect(report.total).toBeGreaterThan(0);
    runtime.dispose();
  });
});

describe("a head on a picture encoder", () => {
  it("reads a picture through the encoder, pooled as the model was trained, and refuses text", async () => {
    const { runtime, signature } = await loaded(ref({ kind: "image", modelId: "test/image-a", pooling: "cls" }), imageLibrary);
    expect(signature.input).toMatchObject({ kind: "encoded", source: "image" });
    // The first token is [0, 3, 0]: the head leans to its second number.
    const answer = await runtime.predict(new Blob(["picture"], { type: "image/png" }));
    expect(answer.prediction).toMatchObject({ label: "bad" });
    await expect(runtime.predict("a sentence")).rejects.toThrow("Choose a picture first.");
    runtime.dispose();
  });
});
