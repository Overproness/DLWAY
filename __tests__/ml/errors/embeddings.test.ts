// Grouping by what the model learned (M13): the layer before the answer, read by the same worker script the page runs, and the map drawn from it.
import { describe, expect, it } from "vitest";
import { embedRows } from "@/lib/pipelines/ml/predictRows";
import { insidePolygon, mapOf } from "@/lib/ml/errors/embeddings";
import { denseNetwork, tf, tfNodeWorkerFactory } from "../../helpers/tfNodeWorker";
import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";

const artifact = {} as ModelArtifactFile; // the stand-in worker builds the model itself

describe("what the model learned inside", () => {
  it("reads the layer before the answer, skipping a dropout, for every row in order", async () => {
    // 2 inputs → Dense(3, relu) with known weights → Dropout → Dense(1, sigmoid)
    const build = () => {
      const input = tf.input({ shape: [2] });
      const hidden = tf.layers.dense({ units: 3, activation: "relu", name: "hidden", weights: [tf.tensor2d([[1, 0, 2], [0, 1, -1]]), tf.tensor1d([0, 0, 0])] }).apply(input) as tf.SymbolicTensor;
      const dropped = tf.layers.dropout({ rate: 0.5, name: "drop" }).apply(hidden) as tf.SymbolicTensor;
      const out = tf.layers.dense({ units: 1, activation: "sigmoid", name: "answer" }).apply(dropped) as tf.SymbolicTensor;
      return tf.model({ inputs: input, outputs: out });
    };
    const rows = [[1, 2], [3, 0], [0, 5], [2, 2]];
    const { rows: vectors, layer } = await embedRows({ artifact, features: rows, batchSize: 3, workerFactory: tfNodeWorkerFactory(build) });
    expect(layer).toBe("hidden");
    expect(vectors).toHaveLength(4);
    // relu([x, y, 2x − y])
    expect(vectors[0]).toEqual([1, 2, 0]);
    expect(vectors[1]).toEqual([3, 0, 6]);
    expect(vectors[3]).toEqual([2, 2, 2]);
  });

  it("refuses a model with no layer before its answer", async () => {
    const build = () => denseNetwork(2, [{ kernel: [[1], [1]], bias: [0], activation: "sigmoid" }]);
    await expect(embedRows({ artifact, features: [[1, 2]], workerFactory: tfNodeWorkerFactory(build) })).rejects.toThrow(/no layer before its answer/);
  });
});

describe("the map", () => {
  it("puts the direction of most spread first, and gives the same picture every time", () => {
    // Points along the line y = 2x, with a little noise across it: the first axis is the line.
    const points = Array.from({ length: 50 }, (_, i) => [i, 2 * i + (i % 2 ? 0.5 : -0.5), 7]);
    const a = mapOf(points);
    const b = mapOf(points);
    expect(a.x).toEqual(b.x);
    expect(a.explained[0]).toBeGreaterThan(0.6);
    expect(a.explained[0] + a.explained[1]).toBeLessThanOrEqual(1 + 1e-9);
    // Along the first axis the points keep their order (up to the axis' sign).
    const sign = Math.sign(a.x[49] - a.x[0]);
    for (let i = 1; i < 50; i++) expect(Math.sign(a.x[i] - a.x[i - 1])).toBe(sign);
  });

  it("selects the points inside a drawn line", () => {
    const square: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(insidePolygon(5, 5, square)).toBe(true);
    expect(insidePolygon(15, 5, square)).toBe(false);
    expect(insidePolygon(-1, -1, square)).toBe(false);
  });
});
