// Image explanations (M22, §3.1): which pixels, and which regions, a model's answer rests on. Three methods, each computed with TensorFlow.js from the model's own gradients, on the image as the
// model sees it:
//
//   saliency             |d score / d pixel|, the largest over the channels: one forward and one backward pass; a quick look that is noisy.
//   integrated gradients the gradient averaged along the straight path from a baseline (black) to the image, times how far each pixel moves from it. Its attributions add up to the change in the
//                        score between the baseline and the image (completeness), and the error in that is returned, so a map that does not add up says so.
//   Grad-CAM             the last convolution's feature maps weighted by how much each raises the class score, rectified and stretched to the image: where, not which pixels. A model that
//                        branches (residual, two paths) is looked at where its paths have come back together.
//
// The functions take the `tf` they run on, so the same code runs in the worker (where the model is) and in a test (TensorFlow.js on the CPU). A map is a plain array of rows of numbers, 0 to 1.

import type * as TF from "@tensorflow/tfjs";

type Tf = typeof TF;

export type ImageMap = number[][];

export interface ExplainOptions {
  /** The class whose score is explained: an index into the model's output. */
  classIndex: number;
}

/**
 * The column of `output` a class is: its value for each row. A model with one output unit (a sigmoid) gives class 1 (the second of two labels, as training encodes them);
 * class 0's score is what is left, so what raises it is what lowers the unit.
 */
function column(tf: Tf, output: TF.Tensor, classIndex: number): TF.Tensor {
  const classes = output.shape[output.shape.length - 1] ?? 1;
  if (classes < 2) return classIndex === 0 ? tf.neg(tf.sum(output, -1)) : tf.sum(output, -1);
  const mask = tf.oneHot(tf.tensor1d([classIndex], "int32"), classes).reshape([1, -1]);
  return tf.sum(tf.mul(output, mask), -1);
}

/** The model's score for a class on a batch: the output the explanation is of. A softmax's probability, as the deployed model gives it. */
function scoreOf(tf: Tf, model: TF.LayersModel, batch: TF.Tensor, classIndex: number): TF.Tensor {
  return column(tf, model.apply(batch, { training: false }) as TF.Tensor, classIndex);
}

/** Each map scaled to 0 to 1 over itself; a map that is flat is all zeros. */
export function normalise(values: number[][]): ImageMap {
  let lo = Infinity;
  let hi = -Infinity;
  for (const row of values) for (const v of row) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  return values.map((row) => row.map((v) => (span > 0 ? (v - lo) / span : 0)));
}

/** `image` is height × width × channels, as the model takes it (without the batch axis). */
export function saliency(tf: Tf, model: TF.LayersModel, image: TF.Tensor3D, options: ExplainOptions): ImageMap {
  return tf.tidy(() => {
    const gradient = tf.grad((x: TF.Tensor) => scoreOf(tf, model, x, options.classIndex).sum())(image.expandDims(0));
    const map = tf.max(tf.abs(gradient), -1).squeeze([0]);
    return normalise(map.arraySync() as number[][]);
  });
}

export interface IntegratedGradients {
  /** Attribution per pixel, summed over the channels, then taken absolute and scaled to 0 to 1 for display. */
  map: ImageMap;
  /** |sum of the attributions − (score at the image − score at the baseline)| / |that change|. Null when the two scores are the same. */
  completenessError: number | null;
  steps: number;
  /** The signed total of the attributions and the change it should equal, for showing next to the map. */
  attributed: number;
  expected: number;
}

const COMPLETENESS_LIMIT = 0.05;

/** Integrated gradients from `baseline` (black when left out) to the image, in `steps` equal parts, in batches of 25. The steps are doubled once when the attributions do not add up to within 5%. */
export function integratedGradients(tf: Tf, model: TF.LayersModel, image: TF.Tensor3D, options: ExplainOptions & { steps?: number; baseline?: TF.Tensor3D }): IntegratedGradients {
  const run = (steps: number): IntegratedGradients => {
    // tf.tidy is typed for tensors; what comes out here is plain numbers and arrays
    return (tf.tidy as unknown as <T>(fn: () => T) => T)(() => {
      const base = options.baseline ?? tf.zerosLike(image);
      const delta = tf.sub(image, base);
      const total = tf.zerosLike(image) as TF.Tensor3D;
      let sum: TF.Tensor = total;
      const batchSize = 25;
      for (let start = 0; start < steps; start += batchSize) {
        const alphas = Array.from({ length: Math.min(batchSize, steps - start) }, (_, i) => (start + i + 1) / steps);
        const points = tf.stack(alphas.map((a) => tf.add(base, tf.mul(delta, a))));
        const gradient = tf.grad((x: TF.Tensor) => scoreOf(tf, model, x, options.classIndex).sum())(points);
        sum = tf.add(sum, tf.sum(gradient, 0));
      }
      const attribution = tf.mul(tf.div(sum, steps), delta);
      const at = (x: TF.Tensor3D) => scoreOf(tf, model, x.expandDims(0), options.classIndex).dataSync()[0];
      const expected = at(image) - at(base as TF.Tensor3D);
      const attributed = attribution.sum().dataSync()[0];
      const map = normalise(tf.abs(tf.sum(attribution, -1)).arraySync() as number[][]);
      return { map, completenessError: Math.abs(expected) > 1e-9 ? Math.abs(attributed - expected) / Math.abs(expected) : null, steps, attributed, expected };
    });
  };
  const first = run(options.steps ?? 50);
  if (first.completenessError !== null && first.completenessError > COMPLETENESS_LIMIT) return run(first.steps * 2);
  return first;
}

type Node = { inputTensors: TF.SymbolicTensor[]; outputTensors: TF.SymbolicTensor[] };
const nodesOf = (layer: TF.layers.Layer) => (layer as unknown as { inboundNodes: Node[] }).inboundNodes;
/** Layers that only make the picture smaller or larger: their output says no more than what went into them. */
const RESIZING = /Pooling|ZeroPadding|UpSampling|Cropping|Reshape/;

/** Whether a layer's output keeps a picture's shape (height × width × channels). */
function givesFeatureMaps(layer: TF.layers.Layer): boolean {
  const shape = (layer as unknown as { outputShape: unknown }).outputShape;
  return Array.isArray(shape) && shape.length === 4 && !Array.isArray(shape[0]);
}

/**
 * The layer Grad-CAM looks at: for a plain stack, the last Conv2D; for a model that branches (a residual or two-path network), the last layer that still gives feature maps after a
 * convolution, which is where its branches have come back together. Or the layer called `layerName`. Null when there is no convolution.
 */
export function convLayerOf(model: TF.LayersModel, layerName?: string): { index: number; name: string } | null {
  const layers = model.layers.map((layer, index) => ({ layer, index }));
  const firstConv = layers.findIndex(({ layer }) => layer.getClassName() === "Conv2D");
  if (firstConv < 0) return null;
  const sequential = model.getClassName() === "Sequential";
  const found = layers.filter(({ layer, index }) => {
    if (layerName) return layer.name === layerName && givesFeatureMaps(layer);
    if (sequential) return layer.getClassName() === "Conv2D";
    return index >= firstConv && givesFeatureMaps(layer) && !RESIZING.test(layer.getClassName());
  });
  const last = found[found.length - 1];
  return last ? { index: last.index, name: last.layer.name } : null;
}

/** The output of a softmax or sigmoid ending read as its logits, so that a probability near 1 still has a gradient; null when the layer is not one. */
function asLogits(tf: Tf, layer: TF.layers.Layer, input: TF.Tensor): { value: TF.Tensor; softmax: boolean } | null {
  const activation = (layer.getConfig() as { activation?: string }).activation;
  if (layer.getClassName() === "Dense" && (activation === "softmax" || activation === "sigmoid")) {
    const [kernel, bias] = layer.getWeights();
    const product = tf.matMul(input as TF.Tensor2D, kernel as TF.Tensor2D);
    return { value: bias ? tf.add(product, bias) : product, softmax: activation === "softmax" };
  }
  if (layer.getClassName() === "Softmax" || (layer.getClassName() === "Activation" && (activation === "softmax" || activation === "sigmoid"))) {
    return { value: input, softmax: layer.getClassName() === "Softmax" || activation === "softmax" };
  }
  return null;
}

/**
 * A model run layer by layer on values, whatever the shape of its graph. `replace` gives a layer's output another value (the gradient is then taken with respect to it); the layer
 * before the model's output is read as logits. Returns the score's input and, when asked, one layer's output.
 */
function runGraph(tf: Tf, model: TF.LayersModel, x: TF.Tensor, options: { replace?: { name: string; value: TF.Tensor }; capture?: string }): { output: TF.Tensor; softmax: boolean; captured: TF.Tensor | null } {
  const values = new Map<string, TF.Tensor>([[model.inputs[0].name, x]]);
  const outputName = model.outputs[0].name;
  let captured: TF.Tensor | null = null;
  let softmax = false;
  const sequential = model.getClassName() === "Sequential";
  let previous = x;
  for (const layer of model.layers) {
    if (layer.getClassName() === "InputLayer") continue;
    // A Sequential's layers feed one another in order; any other model says which tensors each layer takes.
    const node = sequential ? null : nodesOf(layer).find((n) => n.inputTensors.every((t) => values.has(t.name)));
    if (!sequential && !node) throw new Error(`The model could not be followed at ${layer.name}.`);
    const inputs = sequential ? [previous] : node!.inputTensors.map((t) => values.get(t.name)!);
    const last = sequential ? layer === model.layers[model.layers.length - 1] : node!.outputTensors[0].name === outputName;
    let value: TF.Tensor;
    if (options.replace && layer.name === options.replace.name) value = options.replace.value;
    else {
      const logits = last && inputs.length === 1 ? asLogits(tf, layer, inputs[0]) : null;
      if (logits) softmax = logits.softmax;
      value = logits ? logits.value : (layer.apply(inputs.length === 1 ? inputs[0] : inputs, { training: false }) as TF.Tensor);
    }
    if (options.capture === layer.name) captured = value;
    previous = value;
    if (!sequential) values.set(node!.outputTensors[0].name, value);
  }
  const output = sequential ? previous : values.get(outputName);
  if (!output) throw new Error("The model's output was not reached.");
  return { output, softmax, captured };
}

/** Grad-CAM: the feature maps A of a convolution, weighted by the mean over space of the gradient of the class score with respect to A, summed, rectified, stretched to the image. */
export function gradCam(tf: Tf, model: TF.LayersModel, image: TF.Tensor3D, options: ExplainOptions & { layerName?: string }): { map: ImageMap; layer: string } | { error: string } {
  const conv = convLayerOf(model, options.layerName);
  if (!conv) return { error: "This model has no convolution layer to look at." };
  if (model.inputs.length !== 1 || model.outputs.length !== 1) return { error: "Grad-CAM works on a model with one input and one output." };
  return tf.tidy(() => {
    const x = image.expandDims(0);
    const A = runGraph(tf, model, x, { capture: conv.name }).captured as TF.Tensor4D;
    // The score is the class's log-probability, worked from the logits (before the softmax): a probability near 1 has almost no gradient and a bare logit says nothing about the other classes.
    // A sigmoid output is taken as its logit.
    const head = (a: TF.Tensor) => {
      const run = runGraph(tf, model, x, { replace: { name: conv.name, value: a } });
      const scores = run.softmax ? tf.logSoftmax(run.output) : run.output;
      return tf.sum(column(tf, scores, options.classIndex));
    };
    const gradient = tf.grad(head)(A);
    const weights = tf.mean(gradient, [1, 2], true);
    const cam = tf.relu(tf.sum(tf.mul(weights, A), -1, true));
    const resized = tf.image.resizeBilinear(cam as TF.Tensor4D, [image.shape[0], image.shape[1]]);
    return { map: normalise(resized.squeeze([0, 3]).arraySync() as number[][]), layer: conv.name };
  });
}

/** How much of a map's weight lies inside a region (the rows and columns, half open): 1 when all of it does. For a test, and for saying "most of this is on the object". */
export function massInside(map: ImageMap, region: { top: number; left: number; bottom: number; right: number }): number {
  let inside = 0;
  let total = 0;
  map.forEach((row, y) => row.forEach((v, x) => {
    total += v;
    if (y >= region.top && y < region.bottom && x >= region.left && x < region.right) inside += v;
  }));
  return total > 0 ? inside / total : 0;
}
