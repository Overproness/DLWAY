// Sanity checks for image explanations (M22, §3.2). A saliency map can look convincing and say nothing about the model: some methods draw much the same picture whatever the weights are (Adebayo
// et al., "Sanity checks for saliency maps", 2018). So the maps are tested against the check that matters: re-initialise the layers from the top down and see whether the map changes. A map that
// barely changes when the model's weights are thrown away is mostly the image's own edges, and is reported as such.

import type * as TF from "@tensorflow/tfjs";
import type { ImageMap } from "./methods";

type Tf = typeof TF;

/** A copy of a model (its topology and weights), through TensorFlow.js's own save and load, so a layer of any kind is copied the way the library copies it. */
export async function cloneModel(tf: Tf, model: TF.LayersModel): Promise<TF.LayersModel> {
  let artifacts: TF.io.ModelArtifacts | null = null;
  await model.save(tf.io.withSaveHandler(async (saved) => {
    artifacts = saved;
    return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" } };
  }));
  return tf.loadLayersModel(tf.io.fromMemory(artifacts!));
}

/** Replaces the weights of the layers from index `from` to the last with fresh random ones, scaled by each weight's own size (so the layer still outputs numbers of a similar order). */
export function randomiseFrom(tf: Tf, model: TF.LayersModel, from: number, seed = 1): void {
  model.layers.forEach((layer, index) => {
    if (index < from) return;
    const weights = layer.getWeights();
    if (weights.length === 0) return;
    const fresh = weights.map((w, i) => tf.tidy(() => {
      // a bias or a norm's offset starts at zero, a kernel at the old kernel's spread
      return w.rank === 1 ? tf.zerosLike(w) : tf.mul(tf.randomNormal(w.shape, 0, 1, "float32", seed + index * 31 + i), tf.moments(w).variance.sqrt().add(1e-6));
    }));
    layer.setWeights(fresh);
    fresh.forEach((t) => t.dispose());
  });
}

/** Spearman's rank correlation of two maps, flattened. */
export function spearman(a: ImageMap, b: ImageMap): number {
  const x = a.flat();
  const y = b.flat();
  const ranks = (values: number[]) => {
    const order = values.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0]);
    const out = new Array<number>(values.length);
    for (let i = 0; i < order.length; ) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return out;
  };
  const rx = ranks(x);
  const ry = ranks(y);
  const n = x.length;
  const mx = rx.reduce((s, v) => s + v, 0) / n;
  const my = ry.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (rx[i] - mx) * (ry[i] - my);
    sxx += (rx[i] - mx) ** 2;
    syy += (ry[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

export interface RandomisationResult {
  passed: boolean;
  /** The Spearman correlation of each image's map before and after, with all the layers above the first convolution re-initialised (the whole model, the cascade's end). */
  correlations: number[];
  mean: number;
  /** In words, for the badge. */
  text: string;
}

export const RANDOMISATION_LIMIT = 0.5;

/** The model-randomisation check. `explain` makes the map of one image for a model (the method under test); it is run on the model and on a copy of it with its weights re-initialised. */
export async function randomisationCheck(tf: Tf, model: TF.LayersModel, images: TF.Tensor3D[], explain: (model: TF.LayersModel, image: TF.Tensor3D) => ImageMap, seed = 1): Promise<RandomisationResult> {
  const copy = await cloneModel(tf, model);
  try {
    const before = images.map((image) => explain(model, image));
    randomiseFrom(tf, copy, 0, seed);
    const after = images.map((image) => explain(copy, image));
    const correlations = before.map((map, i) => spearman(map, after[i]));
    const mean = correlations.reduce((s, v) => s + Math.abs(v), 0) / Math.max(1, correlations.length);
    const passed = mean < RANDOMISATION_LIMIT;
    return {
      passed,
      correlations,
      mean,
      text: passed ? `Passed: the map changes when the model's weights are randomised (rank correlation ${mean.toFixed(2)}), so it depends on what the model learned.` : `Failed: the map barely changes when the model's weights are randomised (rank correlation ${mean.toFixed(2)}), so it mostly shows the image's own edges, not the model.`,
    };
  } finally {
    copy.dispose();
  }
}
