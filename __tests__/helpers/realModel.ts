// Real, loadable models for tests whose subject is not the model: the saved topology and weights an artifact carries, made by
// TF.js. A package page is proven to load its model, so a made-up topology ({ marker: "x" }) no longer does; these do. The models are
// untrained: their answers are arbitrary, and tests that need an answer fake the worker that gives it, as they always did.

import * as tf from "@tensorflow/tfjs";
import { serializeModelArtifact, type ModelArtifactFile } from "../../lib/ml/modelArtifact";

export type RealModelParts = Pick<ModelArtifactFile, "topology" | "weightSpecs" | "weightDataBase64">;

export type RealModelSpec =
  | { kind: "tabular"; inputs: number; classes: number }
  | { kind: "image"; height: number; width: number; channels: number; classes: number }
  | { kind: "text"; length: number; classes: number }
  /** One input feeding a shared layer and two outputs: `classes` softmax scores, and one number. */
  | { kind: "multi"; inputs: number; classes: number };

function build(spec: RealModelSpec): tf.LayersModel {
  switch (spec.kind) {
    case "tabular":
      return tf.sequential({ layers: [tf.layers.dense({ units: 4, activation: "relu", inputShape: [spec.inputs] }), tf.layers.dense({ units: spec.classes, activation: "softmax" })] });
    case "image":
      return tf.sequential({ layers: [tf.layers.flatten({ inputShape: [spec.height, spec.width, spec.channels] }), tf.layers.dense({ units: spec.classes, activation: "softmax" })] });
    case "text":
      return tf.sequential({
        layers: [tf.layers.embedding({ inputDim: 10000, outputDim: 4, inputLength: spec.length }), tf.layers.flatten(), tf.layers.dense({ units: spec.classes, activation: "softmax" })],
      });
    case "multi": {
      const input = tf.input({ shape: [spec.inputs] });
      const trunk = tf.layers.dense({ units: 4, activation: "relu" }).apply(input) as tf.SymbolicTensor;
      const species = tf.layers.dense({ units: spec.classes, activation: "softmax", name: "species" }).apply(trunk) as tf.SymbolicTensor;
      const width = tf.layers.dense({ units: 1, name: "width" }).apply(trunk) as tf.SymbolicTensor;
      return tf.model({ inputs: input, outputs: [species, width] });
    }
  }
}

/** The topology and weights of a real model of this shape, to spread into an artifact. */
export async function realModelParts(spec: RealModelSpec): Promise<RealModelParts> {
  const model = build(spec);
  try {
    const { topology, weightSpecs, weightDataBase64 } = await serializeModelArtifact(model, { modelName: "fixture", kind: "model" });
    return { topology, weightSpecs, weightDataBase64 };
  } finally {
    model.dispose();
  }
}
