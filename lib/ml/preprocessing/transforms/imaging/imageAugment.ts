import type { Transform, DataFrame, TransformResult } from "../../types";
import { registerTransform } from "../../registry";

interface Params {
  column: string;
  flipHorizontal: boolean;
  flipVertical: boolean;
  rotationRange: number;
  brightnessRange: number;
  cropFraction: number;
  applyAtInference: boolean;
  randomSeed: number;
}
interface State {
  flipHorizontal: boolean;
  flipVertical: boolean;
  rotationRange: number;
  brightnessRange: number;
  cropFraction: number;
  applyAtInference: boolean;
}

const imageAugment: Transform<Params, State> = {
  id: "image-augment",
  name: "Image Spatial Augmentation",
  category: "imaging",
  priority: 8,
  description: "Apply random flips, rotation, brightness, and crop augmentations. Uses TF.js image ops in the worker.",
  workerRequired: true,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      column: { type: "columns", label: "Image column", required: true, columnRole: "input", acceptedColumnTypes: ["string"], minColumns: 1, maxColumns: 1 },
      flipHorizontal: { type: "boolean", label: "Random horizontal flip", default: true },
      flipVertical: { type: "boolean", label: "Random vertical flip", default: false },
      rotationRange: { type: "number", label: "Max rotation (degrees)", minimum: 0, maximum: 180, default: 15 },
      brightnessRange: { type: "number", label: "Max brightness delta (0–1)", minimum: 0, maximum: 1, default: 0.1 },
      cropFraction: { type: "number", label: "Min crop fraction (0–1)", minimum: 0.1, maximum: 1, default: 0.9 },
      applyAtInference: { type: "boolean", label: "Apply augmentation at inference", default: false },
      randomSeed: { type: "number", label: "Random seed", default: 42 },
    },
    required: ["column"],
  },

  fit(_df: DataFrame, params: Params): State {
    return {
      flipHorizontal: params.flipHorizontal ?? true,
      flipVertical: params.flipVertical ?? false,
      rotationRange: params.rotationRange ?? 15,
      brightnessRange: params.brightnessRange ?? 0.1,
      cropFraction: params.cropFraction ?? 0.9,
      applyAtInference: params.applyAtInference ?? false,
    };
  },

  transform(df: DataFrame, params: Params, state: State): TransformResult {
    const col = df.columns.find(c => c.name === params.column);
    if (!col) return { df, diagnostics: [`Column "${params.column}" not found`] };

    // Actual augmentation uses TF.js image ops in the worker at render-time
    // For the pipeline runner, record the config and defer pixel-level ops
    return {
      df,
      diagnostics: [
        `image-augment: configured (flip_h=${state.flipHorizontal}, rot=${state.rotationRange}°, bright=±${state.brightnessRange}); applied per-batch in worker`,
      ],
    };
  },

  fitTransform(df: DataFrame, params: Params) {
    const state = this.fit(df, params);
    return { result: this.transform(df, params, state), state };
  },
};

registerTransform(imageAugment);
export { imageAugment };
