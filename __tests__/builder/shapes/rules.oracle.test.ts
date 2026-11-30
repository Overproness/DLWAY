// Every shape rule against TensorFlow.js itself: for a grid of settings and input shapes, the engine must agree with the real library on the output shape, on the
// number of weights, and on whether the layer refuses. About two thousand cases, generated, so a change to a rule or to the code generator that makes them
// disagree fails here and not on somebody's canvas.

import { describe, expect, it } from "vitest";
import { getDefaultConfig } from "@/components/studio/builder/layerRegistry";
import { RULES } from "@/components/studio/builder/shapes/rules";
import type { BuilderNodeData } from "@/components/studio/builder/types";
import { judge } from "./oracle";

type Config = Record<string, string | number>;
const node = (type: string, config: Config): BuilderNodeData => ({ id: "n", type, x: 0, y: 0, config: { ...getDefaultConfig(type), ...config } });

let compared = 0;
const failures: string[] = [];

/** One case: the engine's answer for the node on these inputs, held to TensorFlow.js's. */
function agree(type: string, config: Config, inputs: number[][]) {
  const n = node(type, config);
  const truth = judge(n, inputs);
  const mine = RULES[type]({ node: n, name: "Layer", inputs, ctx: {}, sources: inputs.map((_, i) => `Source ${i + 1}`) });
  const refused = (mine.issues ?? []).some((issue) => issue.severity === "error") || mine.output === null;
  const empty = truth.ok && truth.shape!.some((d) => d !== null && d <= 0);
  const label = `${type} ${JSON.stringify(config)} on ${JSON.stringify(inputs)}`;
  compared++;
  // TF.js checks a Reshape's element count only when data arrives, not when the model is built, and leaves a -1 as an open size until then. The engine's job is
  // to say both before training: it may refuse a Reshape TF.js builds (when the counts differ), and it fills in a -1.
  if (type === "reshape" && truth.ok) {
    const have = inputs[0].reduce((a, b) => a * b, 1);
    const target = String(n.config.shape).split(",").map((s) => parseInt(s.trim(), 10)).filter((x) => !isNaN(x));
    const fixed = target.filter((x) => x !== -1).reduce((a, b) => a * b, 1);
    const holes = target.filter((x) => x === -1).length;
    const consistent = holes === 0 ? fixed === have : holes === 1 && have % fixed === 0;
    if (consistent === refused) failures.push(`${label}: ${consistent ? "the counts agree but the engine refuses" : "the counts differ but the engine accepts"}`);
    else if (consistent && !truth.shape!.every((d, i) => d === null || d === mine.output![i])) failures.push(`${label}: shape ${JSON.stringify(mine.output)} but TF.js ${JSON.stringify(truth.shape)}`);
    return;
  }
  if (truth.ok && !empty) {
    if (refused) failures.push(`${label}: TF.js builds ${JSON.stringify(truth.shape)} but the engine refuses (${mine.issues?.map((i) => i.message).join(" | ")})`);
    else if (JSON.stringify(mine.output) !== JSON.stringify(truth.shape)) failures.push(`${label}: shape ${JSON.stringify(mine.output)} but TF.js ${JSON.stringify(truth.shape)}`);
    else if ((mine.params ?? 0) !== truth.params) failures.push(`${label}: ${mine.params ?? 0} weights but TF.js ${truth.params}`);
    else if ((mine.trainable ?? mine.params ?? 0) !== truth.trainable) failures.push(`${label}: ${mine.trainable} trainable but TF.js ${truth.trainable}`);
  } else if (!refused) {
    failures.push(`${label}: TF.js refuses (${truth.error ?? "an empty size"}) but the engine gives ${JSON.stringify(mine.output)}`);
  }
}

const grid = <T,>(...axes: T[][]): T[][] => axes.reduce<T[][]>((rows, axis) => rows.flatMap((row) => axis.map((value) => [...row, value])), [[]]);

describe("every rule agrees with TensorFlow.js", () => {
  it("Dense, Embedding, Flatten, Reshape", () => {
    for (const [units, bias, shape] of grid<unknown>([1, 7, 64], ["true", "false"], [[5], [1], [7, 3], [4, 4, 2], [2, 3, 4, 5]]) as [number, string, number[]][]) agree("dense", { units, use_bias: bias }, [shape]);
    for (const shape of [[5], [4, 4], [3, 4, 2], [2, 2, 2, 2], [1]]) agree("flatten", {}, [shape]);
    for (const [target, shape] of grid<unknown>(["4,4,1", "16", "2,8", "-1,4", "-1", "8,-1,2", "3,5", "-1,-1,2", "0,4", ""], [[16], [4, 4], [2, 2, 4], [12]]) as [string, number[]][]) agree("reshape", { shape: target }, [shape]);
    for (const [vocabulary, width, shape] of grid<unknown>([10, 100], [4, 16], [[5], [3, 2], [1]]) as [number, number, number[]][]) agree("embedding", { num_embeddings: vocabulary, embedding_dim: width }, [shape]);
  });

  it("convolutions of every rank, over every padding and stride", () => {
    const sizes = [1, 2, 3, 5, 8, 13];
    for (const [filters, kernel, stride, padding] of grid<unknown>([1, 4], [1, 2, 3, 5], [1, 2, 3], ["same", "valid"]) as [number, number, number, string][]) {
      const config = { out_channels: filters, kernel_size: kernel, stride, padding };
      for (const size of sizes) for (const channels of [1, 3]) {
        agree("conv1d", config, [[size, channels]]);
        agree("conv2d", config, [[size, Math.max(1, size - 1), channels]]);
        agree("depthwise_conv2d", config, [[size, size, channels]]);
        agree("separable_conv2d", config, [[size, size, channels]]);
        agree("conv2d_transpose", config, [[Math.min(size, 6), Math.min(size, 6), channels]]);
      }
      agree("conv3d", { ...config, out_channels: 2 }, [[4, 5, 6, 2]]);
      agree("conv3d", { ...config, out_channels: 2 }, [[1, 1, 1, 1]]);
      // Wrong ranks.
      // (TF.js's DepthwiseConv2D wrongly accepts a four-axis example and returns three axes; the engine does not copy that.)
      for (const shape of [[16], [6, 3], [4, 4, 2], [2, 2, 2, 2]]) for (const type of ["conv1d", "conv2d", "separable_conv2d", "depthwise_conv2d", "conv2d_transpose"]) if (!(type === "depthwise_conv2d" && shape.length === 4)) agree(type, config, [shape]);
    }
  });

  it("pooling, over every window and stride", () => {
    for (const [kernel, stride, size] of grid<unknown>([1, 2, 3, 4], [0, 1, 2, 3], [1, 2, 3, 4, 7, 8, 13]) as [number, number, number][]) {
      const config = { kernel_size: kernel, stride };
      for (const channels of [1, 4]) {
        agree("max_pool1d", config, [[size, channels]]);
        agree("avg_pool1d", config, [[size, channels]]);
        agree("max_pool2d", config, [[size, size + 1, channels]]);
        agree("avg_pool2d", config, [[size + 1, size, channels]]);
      }
      agree("max_pool2d", config, [[size]]);
      agree("avg_pool1d", config, [[size, 2, 2]]);
    }
    for (const shape of [[4, 4, 3], [1, 1, 5], [8], [4, 3]]) for (const type of ["global_avg_pool2d", "global_max_pool2d"]) agree(type, {}, [shape]);
  });

  it("recurrent layers: stacked, both ways, with and without every step", () => {
    for (const type of ["lstm", "gru", "simple_rnn"]) {
      for (const [units, layers, both, sequences, shape] of grid<unknown>([1, 6], [1, 2, 3], ["false", "true"], ["false", "true"], [[5, 3], [1, 1], [7], [4, 4, 2]]) as [number, number, string, string, number[]][]) {
        agree(type, { hidden_size: units, num_layers: layers, bidirectional: both, return_sequences: sequences }, [shape]);
      }
    }
  });

  it("normalisation, activations, dropout and the layers that pass a shape through", () => {
    for (const shape of [[6], [4, 4, 3], [5, 2], [1]]) {
      agree("batch_norm", {}, [shape]);
      agree("layer_norm", {}, [shape]);
      for (const type of ["dropout", "relu", "leaky_relu", "gelu", "silu", "softmax", "sigmoid", "tanh_act"]) agree(type, {}, [shape]);
    }
  });

  it("merges: Add, Multiply, Average, Concatenate on every axis", () => {
    const pairs: number[][][] = [
      [[4], [4]], [[4], [5]], [[4, 4, 3], [4, 4, 3]], [[4, 4, 3], [4, 4, 5]], [[4, 4, 3], [2, 2, 3]], [[4, 4, 1], [4, 4, 3]], [[4, 4, 3], [4, 3]], [[6, 2], [6, 2]], [[6, 2], [3, 2]], [[8, 8, 1], [4, 4, 1]],
      [[4], [4], [4]], [[4, 4, 2], [4, 4, 2], [4, 4, 3]],
    ];
    for (const inputs of pairs) {
      for (const type of ["add", "multiply", "average"]) agree(type, {}, inputs);
      for (const axis of [-1, 1, 2, 3, 0, -2, -3]) {
        // TF.js builds a join on the batch axis or past the last axis without complaint, and fails on the first batch. The engine says so up front.
        const rank = inputs[0].length;
        const real = axis !== 0 && axis <= rank && axis >= -rank;
        if (real) agree("concatenate", { axis }, inputs);
        else {
          const mine = RULES.concatenate({ node: node("concatenate", { axis }), name: "Layer", inputs, ctx: {}, sources: inputs.map((_, i) => `S${i}`) });
          compared++;
          if (mine.output !== null) failures.push(`concatenate axis ${axis} on ${JSON.stringify(inputs)}: the engine accepts an axis that is not one`);
        }
      }
    }
  });

  it("attention, made of TF.js layers, and the dropouts that drop whole channels", () => {
    for (const [heads, dim, shape] of grid<unknown>([1, 2, 4], [8, 16], [[5, 6], [3, 12], [1, 4]]) as [number, number, number[]][]) for (const type of ["multi_head_attention", "self_attention"]) agree(type, { embed_dim: dim, num_heads: heads, dropout: 0.1 }, [shape]);
    for (const shape of [[4, 3], [6, 2]]) agree("spatial_dropout1d", { p: 0.3 }, [shape]);
    for (const shape of [[4, 4, 3], [2, 3, 5]]) agree("spatial_dropout2d", { p: 0.3 }, [shape]);
    for (const shape of [[5], [4, 3], [2, 3, 5]]) agree("alpha_dropout", { p: 0.2 }, [shape]);
    for (const [activation, shape] of grid<unknown>(["leaky_relu", "silu"], [[6], [4, 4, 2]]) as [string, number[]][]) {
      if (shape.length === 1) agree("dense", { units: 4, activation }, [shape]);
      else agree("conv2d", { out_channels: 4, activation }, [shape]);
    }
  });

  it("compared about two thousand cases, and none disagreed", () => {
    expect(compared).toBeGreaterThan(1900);
    expect(failures.slice(0, 15)).toEqual([]);
  });
});
