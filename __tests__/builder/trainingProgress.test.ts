// Progress within an epoch (kind "batch"): what the generated code reports, how the run console keeps it, and where the
// Model Builder's progress bar then stands.
import { describe, it, expect, beforeEach } from "vitest";
import type * as TF from "@tensorflow/tfjs";
import { getDefaultConfig } from "../../components/studio/builder/layerRegistry";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/types";
import { beginRun, getRunConsole, reportRunMetrics, trainingProgress } from "../../lib/studio/runConsole";

describe("the run console and batch reports", () => {
  beforeEach(() => beginRun("tfjs", "node generated_model.js"));

  it("keeps the latest batch report apart from the run's result", () => {
    reportRunMetrics({ kind: "batch", epoch: 1, totalEpochs: 5, batch: 40, totalBatches: 100 });
    reportRunMetrics({ kind: "batch", epoch: 1, totalEpochs: 5, batch: 70, totalBatches: 100 });
    const run = getRunConsole();
    expect(run.progress).toMatchObject({ epoch: 1, totalEpochs: 5, batch: 70, totalBatches: 100 });
    expect(run.result).toBeNull();
    expect(run.epochs).toEqual([]);
  });

  it("ignores a batch report it cannot place", () => {
    reportRunMetrics({ kind: "batch", epoch: 1, batch: 3 });
    expect(getRunConsole().progress).toBeNull();
  });

  it("forgets the last run's progress when a new run starts", () => {
    reportRunMetrics({ kind: "batch", epoch: 2, totalEpochs: 2, batch: 9, totalBatches: 10 });
    beginRun("tfjs", "node generated_model.js");
    expect(getRunConsole().progress).toBeNull();
  });
});

describe("where the progress bar stands", () => {
  it("moves within an epoch: epoch 4 of 5, half done, is 70% of the run", () => {
    const at = Date.now();
    const p = trainingProgress({ running: true, progress: { epoch: 4, totalEpochs: 5, batch: 50, totalBatches: 100, at } }, [1, 2, 3].map((epoch) => ({ epoch, totalEpochs: 5 })));
    expect(p).toMatchObject({ epoch: 4, totalEpochs: 5, batch: 50, totalBatches: 100 });
    expect(p!.fraction).toBeCloseTo(0.7);
  });

  it("counts finished epochs only, once the epoch the batches belonged to has reported", () => {
    const p = trainingProgress({ running: true, progress: { epoch: 3, totalEpochs: 5, batch: 100, totalBatches: 100, at: 0 } }, [1, 2, 3].map((epoch) => ({ epoch, totalEpochs: 5 })));
    expect(p).toMatchObject({ epoch: 3, fraction: 0.6 });
    expect(p!.totalBatches).toBeUndefined();
  });

  it("shows the first epoch moving before any epoch has finished", () => {
    const p = trainingProgress({ running: true, progress: { epoch: 1, totalEpochs: 10, batch: 25, totalBatches: 100, at: 0 } }, []);
    expect(p!.fraction).toBeCloseTo(0.025);
  });

  it("has nothing to show before anything says how many epochs there are, and drops batch progress once the run ends", () => {
    expect(trainingProgress({ running: true, progress: null }, [])).toBeNull();
    const ended = trainingProgress({ running: false, progress: { epoch: 2, totalEpochs: 2, batch: 5, totalBatches: 10, at: 0 } }, [{ epoch: 1, totalEpochs: 2 }]);
    expect(ended).toMatchObject({ epoch: 1, fraction: 0.5 });
  });
});

// ─── In the generated code, run for real ────────────────────────────────────

const node = (id: string, type: string, config: Record<string, string | number> = {}): BuilderNodeData => ({ id, type, x: 0, y: 0, config: { ...getDefaultConfig(type), ...config } });
const link = (from: string, to: string): Connection => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

function dataset(rows: number): BoundDataset {
  const headers = ["f1", "f2", "label"];
  const records = Array.from({ length: rows }, (_, i) => ({ f1: (i % 7) / 7, f2: (i % 5) / 5, label: i % 2 ? "a" : "b" } as Record<string, string | number>));
  return { name: "progress.csv", headers, rows: records.map((record) => headers.map((header) => record[header])), records };
}

describe("generated code: progress within an epoch", () => {
  it("reports which batch of how many, on TF.js's own timer, for the rows it trains on", async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const data = dataset(2000);
    const nodes = [node("in", "input", { shape: "2" }), node("h", "dense", { units: 16, activation: "relu" }), node("o", "dense", { units: 2, activation: "softmax" }), node("out", "output", { targetColumn: "label", taskType: "classification" })];
    const connections = [link("in", "h"), link("h", "o"), link("o", "out")];
    const code = generateTFJSCode(nodes, connections, data, { epochs: 2, batchSize: 4, shuffle: false, modelName: "progress" });
    expect(code).toContain("onYield: async (epoch, batch) => { __progress(epoch, batch + 1, __progressSteps); },");

    const batches: Record<string, number>[] = [];
    const epochs: Record<string, unknown>[] = [];
    const dlway = {
      saveModel: async () => undefined,
      saveCheckpoint: async () => undefined,
      loadCheckpoint: async () => null,
      reportMetrics: (metrics: Record<string, unknown>) => {
        if (metrics.kind === "batch") batches.push(metrics as Record<string, number>);
        if (metrics.kind === "epoch") epochs.push(metrics);
      },
    };
    const quiet = { log: () => undefined, warn: () => undefined, error: () => undefined };
    const body = new Function("require", "dlway", "console", "hubData", "dataHeaders", "dataName", `return (async () => {\n${code}\n})();`);
    await body((): typeof TF => tf, dlway, quiet, data.records, data.headers, data.name);

    expect(epochs).toHaveLength(2);
    expect(batches.length).toBeGreaterThan(0);
    // 2,000 rows, a fifth held out for validation: 1,600 trained on, in batches of 4.
    for (const report of batches) {
      expect(report.totalBatches).toBe(400);
      expect(report.totalEpochs).toBe(2);
      expect([1, 2]).toContain(report.epoch);
      expect(report.batch).toBeGreaterThanOrEqual(1);
      expect(report.batch).toBeLessThanOrEqual(400);
    }
  }, 120000);
});
