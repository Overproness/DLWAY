// A classical model's run is a run like a network's: listed in the Builder's Runs tab and in Experiments, with its scores, its model and its data.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { churnRows, node, runClassicalScript } from "../helpers/classicalHarness";
import type { RunContext } from "@/lib/ml/runContext";

// Each test loads the project store afresh and fits a forest, which takes a few seconds on a busy computer.
describe("recording a classical run", { timeout: 30_000 }, () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("@/lib/project-store");
    await store.initProjectStore();
    store.ensureProject("proj-1", "proj-1");
    store.setActiveProjectId("proj-1");
    const modules = {
      store,
      evaluation: await import("@/lib/ml/runEvaluation"),
      saving: await import("@/lib/ml/modelSaving"),
      history: await import("@/lib/ml/runHistory"),
      experiments: await import("@/lib/experiments/index"),
      errors: await import("@/lib/ml/errors/sources"),
    };
    const graph = store.upsertAsset({ type: "modelGraph", name: "Churn forest", module: "modelBuilder", status: "ready", metadata: {} }, "proj-1")!;
    const dataset = store.upsertAsset({ type: "dataSource", name: "churn.csv", module: "dataHub", status: "ready", metadata: {} }, "proj-1")!;
    const version = store.upsertAsset({ type: "datasetVersion", name: "churn.csv, v2", module: "dataHub", status: "ready", metadata: { datasetId: dataset.id, versionNumber: 2 } }, "proj-1")!;
    const context: RunContext = {
      source: "builder", projectId: "proj-1", modelGraphId: graph.id, datasetId: dataset.id, datasetName: "churn.csv", datasetVersionId: version.id, datasetVersionNumber: 2,
      design: { nodes: [{ id: "rf", type: "random_forest", config: { numTrees: 12, maxDepth: 5 } }], connections: [], training: { modelName: "Churn forest", epochs: 10, batchSize: 32, runSeed: 5, group: "g1" } },
    };
    return { ...modules, graph, dataset, version, context };
  }

  async function train(env: Awaited<ReturnType<typeof setup>>, filename = "generated_model.js") {
    const data = churnRows(200).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
    const script = runClassicalScript([node("random_forest", { numTrees: 12, maxDepth: 5 })], data, "Churn", { seed: 5 });
    const result = await env.evaluation.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "Churn forest", inputs: [env.graph.id, env.dataset.id, env.version.id] });
    const run = env.saving.recordClassicalTraining({ model: result.model!, algorithm: "random_forest_classifier", seed: 5, evaluations: result.evaluations, startedAt: 1000, endedAt: 4000 }, { filename, context: env.context });
    return { result, run };
  }

  it("lists it in the Runs tab and in Experiments, with its scores, its model and its data", async () => {
    const env = await setup();
    const { result } = await train(env);

    const [summary] = env.history.listTrainingRuns("proj-1");
    expect(summary).toMatchObject({ classical: true, algorithm: "random_forest_classifier", modelName: "Churn forest", dataVersionId: env.version.id, datasetName: "churn.csv", datasetVersionNumber: 2, epochsCompleted: 0, durationMs: 3000 });
    expect(summary.metrics!.testAccuracy).toBeGreaterThan(0.5);
    expect(summary.metrics!.accuracy).toBeGreaterThan(0.5);
    expect(summary.modelPath).toBe(`browser:${result.model!.id}`);

    const [row] = env.experiments.rowsOfProject("proj-1");
    expect(row).toMatchObject({ kind: "builder", status: "completed", seed: 5, group: "g1", modelAssetId: result.model!.id });
    expect(row.metrics.testAccuracy ?? row.metrics.valAccuracy).toBeGreaterThan(0.5);
    // The columns are the forest's own settings, not a network's.
    expect(row.params["layers.random forest 1.numTrees"]).toBe(12);
    expect(row.params.epochs).toBeUndefined();
    expect(row.params.batchSize).toBeUndefined();

    // From the row, error analysis finds the evaluation and the data it scored.
    const evaluation = env.errors.evaluationOfModel(env.store.getProjectAssets("proj-1"), row.modelAssetId!);
    expect(evaluation).not.toBeNull();
    expect(env.errors.versionOfEvaluation("proj-1", evaluation!.id)).toBe(env.version.id);
  });

  it("records every run, even when the model it fits is one already kept, and nothing for a script that is not the Builder's", async () => {
    const env = await setup();
    const first = await train(env);
    const second = await train(env);
    expect(second.result.model!.id).toBe(first.result.model!.id); // the same rows and seed give the same file
    expect(env.history.listTrainingRuns("proj-1")).toHaveLength(2);
    expect((await train(env, "my_script.js")).run).toBeNull();
    expect(env.history.listTrainingRuns("proj-1")).toHaveLength(2);
  });

  it("names a regression's figures by the rows they were measured on", async () => {
    const { classicalRunMetrics } = await import("@/lib/ml/classical/runMetrics");
    const metrics = { kind: "regression" as const, total: 4, mae: 1, mse: 4, rmse: 2, r2: null };
    expect(classicalRunMetrics([{ partition: "train", metrics }, { partition: "val", metrics: { ...metrics, rmse: 3, r2: 0.5 } }])).toEqual({ rmse: 2, valRmse: 3, valR2: 0.5 });
  });
});
