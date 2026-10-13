// Expected gradients on real TensorFlow.js networks (CPU, in this process). The worker script is the one the browser runs.
import { describe, it, expect } from "vitest";
import { denseNetwork, tfNodeWorkerFactory } from "../../helpers/tfNodeWorker";
import { expectedGradients, makeAdditive } from "../../../lib/ml/explain/expectedGradients";
import { explainNeural } from "../../../lib/ml/explain/neural";
import { meanAbsShap } from "../../../lib/ml/explain/types";
import { makeRandom } from "../../../lib/ml/explain/random";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";

const artifact = {
  formatVersion: 1,
  kind: "model",
  modelName: "net",
  savedAt: "now",
  framework: "tfjs",
  modality: { input: "tabular", output: "classification" },
  inputShape: [3],
  classNames: ["No", "Yes"],
  featureNames: ["a", "b", "c"],
  topology: {},
  weightSpecs: [],
  weightDataBase64: "",
} as unknown as ModelArtifactFile;

const random = makeRandom(11);
const background = Array.from({ length: 10 }, () => [random() * 4 - 2, random() * 4 - 2, random() * 4 - 2]);
const rows = Array.from({ length: 6 }, () => [random() * 4 - 2, random() * 4 - 2, random() * 4 - 2]);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Three inputs; the third is ignored (its weights are zero).
const hidden = { kernel: [[1.2, -0.7, 0.4, 0.9], [-0.8, 0.5, 1.1, -0.3], [0, 0, 0, 0]], bias: [0.1, -0.2, 0.05, 0], activation: "relu" as const };
const sigmoidNet = () => denseNetwork(3, [hidden, { kernel: [[1.5], [-1.1], [0.8], [0.6]], bias: [-0.1], activation: "sigmoid" }]);
const softmaxNet = () => denseNetwork(3, [hidden, { kernel: [[1, -1, 0.2], [0.3, 0.8, -1], [-0.5, 0.4, 1.2], [0.7, -0.6, 0.1]], bias: [0, 0.1, -0.1], activation: "softmax" }]);
const linearNet = () => denseNetwork(3, [{ kernel: [[3], [-2], [0]], bias: [0.5], activation: "linear" }]);

describe("expected gradients", () => {
  it("is exact for a linear network: weight times how far the row is from the average background row", async () => {
    // 20 points over 10 background rows: every background row is used twice, so the average is exact.
    const out = await expectedGradients({ artifact, classIndex: -1, rows, background, samples: 20, seed: 1, workerFactory: tfNodeWorkerFactory(linearNet) });
    const average = [0, 1, 2].map((j) => mean(background.map((b) => b[j])));
    rows.forEach((x, i) => {
      expect(out.values[i][0]).toBeCloseTo(3 * (x[0] - average[0]), 4);
      expect(out.values[i][1]).toBeCloseTo(-2 * (x[1] - average[1]), 4);
      expect(out.values[i][2]).toBeCloseTo(0, 6);
      expect(out.predictions[i]).toBeCloseTo(3 * x[0] - 2 * x[1] + 0.5, 4);
    });
    expect(out.base).toBeCloseTo(3 * average[0] - 2 * average[1] + 0.5, 4);
    expect(out.gap).toBeLessThan(1e-4);
  });

  it("adds up to the answer for a sigmoid network, and the estimate was close before it was made to", async () => {
    const out = await expectedGradients({ artifact, classIndex: 1, rows, background, samples: 200, seed: 3, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    out.values.forEach((row, i) => expect(out.base + row.reduce((a, b) => a + b, 0)).toBeCloseTo(out.predictions[i], 6));
    // Stratified points keep the raw estimate near the truth: a few hundredths of a probability at most.
    expect(out.gap).toBeLessThan(0.02);
    // The ignored input has no gradient at all.
    for (const row of out.values) expect(Math.abs(row[2])).toBeLessThan(1e-4);
    // Predictions are probabilities.
    for (const p of out.predictions) expect(p).toBeGreaterThan(0);
  });

  it("the gap shrinks with more points on the line", async () => {
    const few = await expectedGradients({ artifact, classIndex: 1, rows, background, samples: 5, seed: 3, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    const many = await expectedGradients({ artifact, classIndex: 1, rows, background, samples: 400, seed: 3, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    expect(many.gap).toBeLessThan(few.gap);
  });

  it("explains the chosen class of a softmax network, and the chances of all classes add to one", async () => {
    const classes = await Promise.all([0, 1, 2].map((classIndex) => expectedGradients({ artifact, classIndex, rows, background, samples: 100, seed: 5, workerFactory: tfNodeWorkerFactory(softmaxNet) })));
    classes.forEach((out) =>
      out.values.forEach((row, i) => {
        expect(out.base + row.reduce((a, b) => a + b, 0)).toBeCloseTo(out.predictions[i], 6);
      }),
    );
    rows.forEach((_, i) => expect(classes.reduce((s, c) => s + c.predictions[i], 0)).toBeCloseTo(1, 4));
    expect(classes.reduce((s, c) => s + c.base, 0)).toBeCloseTo(1, 4);
    // The three classes' attributions cancel in each feature (the chances sum to one whatever the row is) once the gaps are closed.
    const summed = rows.map((_, i) => [0, 1, 2].map((j) => classes.reduce((s, c) => s + c.values[i][j], 0)));
    summed.flat().forEach((v) => expect(Math.abs(v)).toBeLessThan(0.05));
  });

  it("explains the other class of a single sigmoid unit as its mirror image", async () => {
    const yes = await expectedGradients({ artifact, classIndex: 1, rows, background, samples: 50, seed: 2, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    const no = await expectedGradients({ artifact, classIndex: 0, rows, background, samples: 50, seed: 2, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    expect(no.base).toBeCloseTo(1 - yes.base, 5);
    rows.forEach((_, i) => {
      expect(no.predictions[i]).toBeCloseTo(1 - yes.predictions[i], 5);
      yes.values[i].forEach((v, j) => expect(no.values[i][j]).toBeCloseTo(-v, 5));
    });
  });

  it("gives the same numbers for the same seed and different ones for another", async () => {
    const run = (seed: number) => expectedGradients({ artifact, classIndex: 1, rows, background, samples: 30, seed, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    const [a, b, c] = [await run(9), await run(9), await run(10)];
    expect(b.values).toEqual(a.values);
    expect(c.values).not.toEqual(a.values);
  });

  it("reports progress as chunks of rows finish and keeps the rows in order", async () => {
    const many = Array.from({ length: 230 }, (_, i) => [i / 100, 1 - i / 200, 0]);
    const seen: number[] = [];
    // 200 points per row and 20,000 pairs per chunk: 100 rows per chunk.
    const out = await expectedGradients({ artifact, classIndex: -1, rows: many, background, samples: 200, seed: 1, workerFactory: tfNodeWorkerFactory(linearNet), onProgress: (done) => seen.push(done) });
    expect(seen).toEqual([100, 200, 230]);
    expect(out.predictions[229]).toBeCloseTo(3 * 2.29 - 2 * (1 - 229 / 200) + 0.5, 3);
  });

  it("refuses to run with nothing to explain or nothing to compare against", async () => {
    const factory = tfNodeWorkerFactory(linearNet);
    await expect(expectedGradients({ artifact, classIndex: -1, rows: [], background, samples: 10, seed: 1, workerFactory: factory })).rejects.toThrow(/no rows/);
    await expect(expectedGradients({ artifact, classIndex: -1, rows, background: [], samples: 10, seed: 1, workerFactory: factory })).rejects.toThrow(/background/);
  });

  it("surfaces an error from the network", async () => {
    // A model whose output has fewer columns than the class asked for.
    await expect(expectedGradients({ artifact, classIndex: 7, rows, background, samples: 10, seed: 1, workerFactory: tfNodeWorkerFactory(softmaxNet) })).rejects.toThrow();
  });
});

describe("making an estimate add up", () => {
  it("shares the leftover in proportion to each value, and leaves a row that already adds up alone", () => {
    const { values, gap } = makeAdditive([[0.3, 0.1, 0], [0.2, 0.2, 0]], 0.5, [1, 0.9]);
    // Row 0: 0.5 + 0.4 = 0.9 against 1: 0.1 left, shared 3:1 between the first two.
    expect(values[0][0]).toBeCloseTo(0.3 + 0.075, 9);
    expect(values[0][1]).toBeCloseTo(0.1 + 0.025, 9);
    expect(values[0][2]).toBe(0);
    expect(values[1]).toEqual([0.2, 0.2, 0]);
    expect(gap).toBeCloseTo(0.05, 9);
  });

  it("spreads the leftover evenly when every value is zero", () => {
    const { values } = makeAdditive([[0, 0, 0]], 0.2, [0.5]);
    values[0].forEach((v) => expect(v).toBeCloseTo(0.1, 12));
  });
});

describe("explaining a neural network by gradients", () => {
  const records = Array.from({ length: 120 }, (_, i) => ({ a: ((i * 7) % 40) / 10 - 2, b: ((i * 13) % 40) / 10 - 2, c: ((i * 5) % 40) / 10 - 2, Churn: i % 2 ? "Yes" : "No" }));
  const metadata = { storage: "browser", taskType: "classification", targetColumn: "Churn", classNames: ["No", "Yes"] };

  it("is the default, gives no credit to the ignored column, and adds up", async () => {
    const explanation = await explainNeural({ artifact, modelName: "net", metadata, records, background: records.slice(0, 40), preset: "quick", workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    expect(explanation.method).toBe("expected-gradients");
    expect(explanation.exact).toBe(false);
    expect(explanation.target).toMatchObject({ scale: "probability", positiveClass: "Yes" });
    expect(explanation.rows).toHaveLength(50);
    expect(explanation.settings).toMatchObject({ rowsExplained: 50, backgroundRows: 20, samples: 100 });
    expect(explanation.settings.gap).toBeLessThan(0.03);
    for (const row of explanation.rows) expect(explanation.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 6);
    const [a, b, c] = meanAbsShap(explanation);
    expect(a.impact).toBeGreaterThan(0.02);
    expect(b.impact).toBeGreaterThan(0.02);
    expect(c.impact).toBeLessThan(1e-4);
  });

  it("agrees with Kernel SHAP on which columns matter, and lands near its values", async () => {
    const make = (method: "gradients" | "kernel") => explainNeural({ artifact, modelName: "net", metadata, records, background: records.slice(0, 40), preset: "quick", method, seed: 2, workerFactory: tfNodeWorkerFactory(sigmoidNet) });
    const gradients = await make("gradients");
    const kernel = await make("kernel");
    expect(kernel.method).toBe("kernel-shap");
    const g = meanAbsShap(gradients).map((f) => f.impact);
    const k = meanAbsShap(kernel).map((f) => f.impact);
    // Same order of importance, and the same size within a modest factor (they answer slightly different questions for a network with interactions).
    expect([...g.keys()].sort((x, y) => g[y] - g[x])).toEqual([...k.keys()].sort((x, y) => k[y] - k[x]));
    expect(g[0] / k[0]).toBeGreaterThan(0.5);
    expect(g[0] / k[0]).toBeLessThan(2);
  });

  it("explains the predicted number of a regression network", async () => {
    const regression = { storage: "browser", taskType: "regression", targetColumn: "Churn", classNames: [] };
    const numeric = records.map((r) => ({ ...r, Churn: 1 }));
    const explanation = await explainNeural({ artifact, modelName: "net", metadata: regression, records: numeric, background: numeric.slice(0, 40), workerFactory: tfNodeWorkerFactory(linearNet) });
    expect(explanation.method).toBe("expected-gradients");
    expect(explanation.target).toMatchObject({ scale: "value" });
    // Linear in a and b: the third column gets exactly nothing.
    const [, , c] = meanAbsShap(explanation);
    expect(c.impact).toBeLessThan(1e-6);
    for (const row of explanation.rows) expect(explanation.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 6);
  });

  it("falls back to Kernel SHAP, and says so, when no gradients come back", async () => {
    // A worker that answers every run with predictions only (as the prediction script does): the gradient run finds nothing it asked for.
    const predictionsOnly = () => {
      const w = {
        onmessage: null as ((e: { data: unknown }) => void) | null,
        onerror: null,
        postMessage(message: unknown) {
          const m = message as { id: unknown; payload: { features?: number[][] } };
          const predictions = (m.payload.features ?? []).map(([a]) => [1 / (1 + Math.exp(-a))]);
          queueMicrotask(() => [{ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions } }, { type: "done" }].forEach((reply) => w.onmessage?.({ data: { id: m.id, ...reply } })));
        },
        terminate() {},
      };
      queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
      return w as never;
    };
    const explanation = await explainNeural({ artifact, modelName: "net", metadata, records, background: records.slice(0, 40), preset: "quick", workerFactory: predictionsOnly });
    expect(explanation.method).toBe("kernel-shap");
    expect(explanation.settings.note).toMatch(/Gradients could not be taken.*Kernel SHAP was used instead/);
    for (const row of explanation.rows) expect(explanation.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 6);
  });

  it("does not fall back when stopped", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(explainNeural({ artifact, modelName: "net", metadata, records, background: records.slice(0, 40), signal: controller.signal, workerFactory: tfNodeWorkerFactory(sigmoidNet) })).rejects.toThrow(/Cancelled|abort/i);
  });
});
