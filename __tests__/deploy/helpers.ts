// Shared by the deployment tests: real tiny models, trained and saved the way a run saves them, and the built runtime read from disk.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { serializeModelArtifact, type ModelArtifactFile, type ModelHeadInfo } from "@/lib/ml/modelArtifact";
import { loadHubRuntimeFiles, loadRuntimeFiles, type RuntimeFiles } from "@/lib/deploy/bundle/runtimeFiles";
import { buildBundle, type BuiltBundle } from "@/lib/deploy/bundle/build";
import { resolveSignature } from "@/lib/deploy/signature/resolve";

export const runtimeDir = join(process.cwd(), "public", "deploy-runtime");

/** The runtime the repository ships, read from disk through the same function the Studio reads it with over HTTP. */
export const runtimeFromDisk = (): Promise<RuntimeFiles> => loadRuntimeFiles(async (path) => new Uint8Array(await readFile(join(runtimeDir, path))));

const rows = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const x = (i: number) => ((i * 37) % 100) / 100;
const y = (i: number) => ((i * 53) % 100) / 100;

export type Kind = "binary" | "softmax" | "regression" | "multi";

/** A model trained for a few epochs on made-up data, saved as the artifact a run keeps. */
export async function trainedArtifact(kind: Kind, name = `${kind}-model`): Promise<ModelArtifactFile> {
  tf.randomUniform([1]).dispose(); // touch the backend before the first layer is built
  const xs = tf.tensor2d(rows(60, (i) => [x(i), y(i)]));
  const common = { featureNames: ["x", "y"], modality: { input: "tabular", output: "classification" } as const };
  const dense = (units: number, activation?: string, inputShape?: number[]) => tf.layers.dense({ units, ...(activation ? { activation: activation as "relu" } : {}), ...(inputShape ? { inputShape } : {}) });
  try {
    if (kind === "multi") {
      const input = tf.input({ shape: [2] });
      const trunk = dense(6, "relu").apply(input) as tf.SymbolicTensor;
      const species = tf.layers.dense({ units: 3, activation: "softmax", name: "species" }).apply(trunk) as tf.SymbolicTensor;
      const total = tf.layers.dense({ units: 1, name: "total" }).apply(trunk) as tf.SymbolicTensor;
      const model = tf.model({ inputs: input, outputs: [species, total] });
      model.compile({ optimizer: tf.train.adam(0.1), loss: ["categoricalCrossentropy", "meanSquaredError"] });
      const cls = tf.oneHot(tf.tensor1d(rows(60, (i) => Math.floor(x(i) * 2.99)), "int32"), 3);
      const reg = tf.tensor2d(rows(60, (i) => [x(i) * 2 + y(i)]));
      await model.fit(xs, [cls, reg], { epochs: 8, verbose: 0 });
      const heads: ModelHeadInfo[] = [
        { name: "species", targetColumn: "band", taskType: "classification", classNames: ["low", "mid", "high"] },
        { name: "total", targetColumn: "total", taskType: "regression" },
      ];
      return await serializeModelArtifact(model, { modelName: name, kind: "model", modality: { input: "tabular", output: "unknown" }, featureNames: ["x", "y"], heads });
    }
    const outUnits = kind === "softmax" ? 3 : 1;
    const model = tf.sequential({ layers: [dense(6, "relu", [2]), dense(outUnits, kind === "binary" ? "sigmoid" : kind === "softmax" ? "softmax" : undefined)] });
    if (kind === "regression") {
      model.compile({ optimizer: tf.train.adam(0.1), loss: "meanSquaredError" });
      await model.fit(xs, tf.tensor2d(rows(60, (i) => [x(i) * 2 + y(i)])), { epochs: 8, verbose: 0 });
      return await serializeModelArtifact(model, { modelName: name, kind: "model", modality: { input: "tabular", output: "regression" }, featureNames: ["x", "y"] });
    }
    const target = kind === "binary" ? tf.tensor2d(rows(60, (i) => [x(i) > 0.5 ? 1 : 0])) : tf.oneHot(tf.tensor1d(rows(60, (i) => Math.floor(x(i) * 2.99)), "int32"), 3);
    model.compile({ optimizer: tf.train.adam(0.1), loss: kind === "binary" ? "binaryCrossentropy" : "categoricalCrossentropy" });
    await model.fit(xs, target, { epochs: 8, verbose: 0 });
    return await serializeModelArtifact(model, { modelName: name, kind: "model", ...common, classNames: kind === "binary" ? ["no", "yes"] : ["low", "mid", "high"] });
  } finally {
    xs.dispose();
  }
}

/** A bundle of a trained model, built the way the Studio builds one. */
export async function builtBundle(kind: Kind, backend: "tfjs" | "onnx" = "tfjs"): Promise<{ artifact: ModelArtifactFile; bundle: BuiltBundle }> {
  const artifact = await trainedArtifact(kind);
  const { signature } = resolveSignature({ artifact });
  return { artifact, bundle: await buildBundle({ artifact, signature, runtime: await runtimeFromDisk(), backend }, tf) };
}

/** The Hugging Face page's runtime the repository ships, read from disk through the same function the Studio reads it with. */
export const hubRuntimeFromDisk = (): Promise<RuntimeFiles> => loadHubRuntimeFiles(async (path) => new Uint8Array(await readFile(join(runtimeDir, path))));
