import * as tf from "@tensorflow/tfjs";

/** Builds a batched numeric tensor from named feature values, ordered to match the saved model's training columns. */
export function preprocessTabular(
  values: Record<string, number>,
  inputShape: number[],
  featureNames?: string[],
): tf.Tensor {
  const width = inputShape[0] || featureNames?.length || Object.keys(values).length || 1;
  const ordered =
    featureNames && featureNames.length > 0
      ? featureNames.map((name) => Number(values[name]) || 0)
      : Object.values(values).map((v) => Number(v) || 0);
  while (ordered.length < width) ordered.push(0);
  return tf.tensor2d([ordered.slice(0, width)], [1, width]);
}
