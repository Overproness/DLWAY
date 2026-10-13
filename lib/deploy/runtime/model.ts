// Loading a bundle's model and asking it things: the runtime proper. The Studio's preview, a published site and the check
// engine all go through this one file, so what is tested is what ships.
//
// It needs a TF.js (`tf`) handed to it rather than importing one: a page brings its own from the CDN, the Studio brings
// the one it already has, and a test brings one that runs on the CPU.

import type * as TfNamespace from "@tensorflow/tfjs";
import { MANIFEST_PATH, type BundleManifest, type BundleTestCase, type BundleTestFile } from "../bundle/manifest";
import type { ModelSignature } from "../signature/types";
import { decodeOutput, type OutputResult } from "./decode";
import { dirOf, type FileSource } from "./files";
import { encodeInput, imageTensor, tabularRow, tokenize, type FieldValues, type ImageSource, type Tf } from "./prep";

/** What a person gives a model, by the kind of input its signature says it takes. */
export type PredictInput =
  /** A tabular model: a value for each field, by the field's name. */
  | FieldValues
  /** A text model, or a head on a text encoder. */
  | string
  /** A picture model, or a head on a picture encoder. */
  | ImageSource
  /** Any model, for a developer: the raw numbers of one input. */
  | { tensor: number[]; shape?: number[] };

export interface TestReport {
  total: number;
  passed: number;
  /** The cases whose answers were not the Studio's, with how far off the worst number was. */
  failures: { label: string; worstDifference: number; message?: string }[];
  /** The bundle carries no test cases. */
  skipped: boolean;
}

export interface LoadedModel {
  manifest: BundleManifest;
  signature: ModelSignature;
  /** The TF.js backend in use ("webgl", "webgpu", "wasm", "cpu"). */
  backend: string;
  parameterCount: number;
  /** The raw rows the model answers with, one per output. */
  predictRaw(input: PredictInput): Promise<number[][]>;
  /** The raw rows for one all-zero input of this shape (without the batch dimension). Any kind of model has one, which is why checks use it. */
  predictZeros(shape: number[]): Promise<number[][]>;
  /** The model's answer, read by its signature and keyed by each output's name. */
  predict(input: PredictInput): Promise<Record<string, OutputResult>>;
  /** Runs the bundle's own test cases and says whether this copy answers as the Studio did. */
  runTests(): Promise<TestReport>;
  dispose(): void;
}

export interface LoadOptions {
  tf: Tf;
  source: FileSource;
  /** Said while something slow happens (an encoder downloading). */
  onProgress?: (message: string) => void;
}

interface WeightGroup {
  paths: string[];
  weights: TfNamespace.io.WeightsManifestEntry[];
}

function concat(buffers: ArrayBuffer[]): ArrayBuffer {
  if (buffers.length === 1) return buffers[0];
  const out = new Uint8Array(buffers.reduce((sum, b) => sum + b.byteLength, 0));
  let offset = 0;
  for (const buffer of buffers) {
    out.set(new Uint8Array(buffer), offset);
    offset += buffer.byteLength;
  }
  return out.buffer;
}

/** Reads the manifest of a bundle and checks it is one this runtime understands. */
export async function readManifest(source: FileSource): Promise<BundleManifest> {
  let manifest: BundleManifest;
  try {
    manifest = JSON.parse(await source.readText(MANIFEST_PATH)) as BundleManifest;
  } catch (error) {
    throw new Error(`Could not read ${MANIFEST_PATH}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (manifest?.kind !== "dlway-bundle") throw new Error(`${MANIFEST_PATH} is not a DLWAY bundle.`);
  if (manifest.formatVersion !== 1) throw new Error(`This bundle is format ${String(manifest.formatVersion)}; this runtime reads format 1. Use the runtime that came with the bundle.`);
  return manifest;
}

/** Loads a bundle's model, ready to answer. */
export async function loadModel({ tf, source, onProgress }: LoadOptions): Promise<LoadedModel> {
  const manifest = await readManifest(source);
  const { signature } = manifest;

  const modelJson = JSON.parse(await source.readText(manifest.model.url)) as { modelTopology: unknown; weightsManifest?: WeightGroup[] };
  const dir = dirOf(manifest.model.url);
  const groups = modelJson.weightsManifest ?? [];
  const paths = groups.flatMap((g) => g.paths);
  const weightSpecs = groups.flatMap((g) => g.weights);
  const weightData = paths.length > 0 ? concat(await Promise.all(paths.map((p) => source.read(dir + p)))) : new ArrayBuffer(0);
  const model = await tf.loadLayersModel(tf.io.fromMemory(modelJson.modelTopology as object, weightSpecs, weightData));

  /** The tensor a model reads for one input. The caller disposes it. */
  async function tensorFor(input: PredictInput): Promise<TfNamespace.Tensor> {
    const kind = signature.input;
    switch (kind.kind) {
      case "tabular":
        return tf.tensor2d([tabularRow(kind.fields, input as FieldValues)]);
      case "text": {
        if (typeof input !== "string") throw new Error("This model reads text. Give it a string.");
        return tf.tensor2d([tokenize(input, kind.maxLength, kind.tokenizer.vocabSize)], [1, kind.maxLength], "int32");
      }
      case "image":
        return imageTensor(tf, input as ImageSource, kind);
      case "encoded": {
        const vector = await encodeInput(kind.encoder, input as string | Blob, onProgress);
        return tf.tensor2d([Array.from(vector)], [1, vector.length]);
      }
      case "tensor": {
        const raw = input as { tensor: number[]; shape?: number[] };
        if (!raw || !Array.isArray(raw.tensor)) throw new Error("Give this model { tensor: number[], shape?: number[] }.");
        return tf.tensor(raw.tensor, [1, ...(raw.shape ?? kind.shape)]);
      }
      case "audio":
        throw new Error("Audio input is not supported yet.");
    }
  }

  /** Runs the model on a tensor and reads every output as a row of numbers. Disposes the tensor. */
  async function run(x: TfNamespace.Tensor): Promise<number[][]> {
    let output: TfNamespace.Tensor | TfNamespace.Tensor[];
    try {
      output = tf.tidy(() => model.predict(x)) as TfNamespace.Tensor | TfNamespace.Tensor[];
    } finally {
      x.dispose();
    }
    const outputs = Array.isArray(output) ? output : [output];
    try {
      return await Promise.all(outputs.map(async (t) => Array.from(await t.data())));
    } finally {
      outputs.forEach((t) => t.dispose());
    }
  }

  const predictRaw = async (input: PredictInput) => run(await tensorFor(input));

  const predict = async (input: PredictInput) => {
    const rows = await predictRaw(input);
    if (rows.length !== signature.outputs.length) {
      throw new Error(`The model answered with ${rows.length} output${rows.length === 1 ? "" : "s"}, but its signature lists ${signature.outputs.length}.`);
    }
    const results: Record<string, OutputResult> = {};
    rows.forEach((row, i) => {
      const result = decodeOutput(signature.outputs[i], row);
      results[result.name in results ? `${result.name}_${i}` : result.name] = result;
    });
    return results;
  };

  const predictZeros = (shape: number[]) => run(tf.zeros([1, ...shape]));

  const rowsFor = (testCase: BundleTestCase): Promise<number[][]> => {
    if (testCase.kind === "values") return predictRaw(testCase.values);
    if (testCase.kind === "text") return predictRaw(testCase.text);
    return predictZeros(testCase.shape);
  };

  async function runTests(): Promise<TestReport> {
    if (!manifest.tests) return { total: 0, passed: 0, failures: [], skipped: true };
    const file = JSON.parse(await source.readText(manifest.tests.url)) as BundleTestFile;
    const { abs, rel } = file.tolerance;
    const failures: TestReport["failures"] = [];
    for (const testCase of file.cases) {
      try {
        const rows = await rowsFor(testCase);
        let worst = 0;
        let shapeOk = rows.length === testCase.expected.length;
        for (let i = 0; shapeOk && i < rows.length; i++) {
          shapeOk = rows[i].length === testCase.expected[i].length;
          for (let j = 0; shapeOk && j < rows[i].length; j++) {
            const expected = testCase.expected[i][j];
            const difference = Math.abs(rows[i][j] - expected);
            // `!(x <= y)` so a NaN answer fails instead of passing every comparison.
            if (!(difference <= abs + rel * Math.abs(expected))) worst = Math.max(worst, Number.isNaN(difference) ? Infinity : difference);
          }
        }
        if (!shapeOk) failures.push({ label: testCase.label, worstDifference: Infinity, message: "The answer has a different shape from the Studio's." });
        else if (worst > 0) failures.push({ label: testCase.label, worstDifference: worst });
      } catch (error) {
        failures.push({ label: testCase.label, worstDifference: Infinity, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return { total: file.cases.length, passed: file.cases.length - failures.length, failures, skipped: false };
  }

  return { manifest, signature, backend: tf.getBackend(), parameterCount: model.countParams(), predictRaw, predictZeros, predict, runTests, dispose: () => model.dispose() };
}
