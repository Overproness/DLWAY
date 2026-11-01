// Reading a project's kept training runs back: what they ran on, how they went, and how to get back to
// the design they used.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";

function artifact(name: string): ModelArtifactFile {
  return {
    formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
    modality: { input: "tabular", output: "classification" }, inputShape: [2],
    featureNames: ["a", "b"], classNames: ["x", "y"], topology: {}, weightSpecs: [], weightDataBase64: "",
  };
}
const run = (epochs: number) => ({
  runId: 5,
  startedAt: Date.now() - 3000,
  epochs: Array.from({ length: epochs }, (_, i) => ({ epoch: i + 1, totalEpochs: epochs, loss: 1 / (i + 1), accuracy: 0.5 + i * 0.1, valLoss: 1.2 / (i + 1), valAccuracy: 0.4 + i * 0.1 })),
});
const training = (overrides: Record<string, unknown> = {}) => ({ modelName: "iris-net", checkpointFrequency: 0, resume: false, epochs: 12, batchSize: 16, ...overrides });
const output = { id: "o", type: "output", x: 0, y: 0, config: { targetColumn: "species" } };
const dense = { id: "d", type: "dense", x: 0, y: 0, config: { units: 8 } };

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-2", "Two");
  projectStore.setActiveProjectId("proj-1");
  const saving = await import("../../../lib/ml/modelSaving");
  const context = await import("../../../lib/ml/runContext");
  const history = await import("../../../lib/ml/runHistory");
  const designs = await import("../../../lib/ml/modelDesigns");
  const dataset = projectStore.upsertAsset({ type: "dataset", name: "iris.csv", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
  const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "iris.csv, v1", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 1 } }, "proj-1")!;
  const v2 = projectStore.upsertAsset({ id: "dsv_2", type: "datasetVersion", name: "iris.csv, v2", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 2 } }, "proj-1")!;
  const graph = designs.saveModelGraph("proj-1", null, { graph: { nodes: [dense, output] as never, connections: [] }, training: { ...training(), shuffle: true, earlyStoppingEnabled: false, earlyStoppingPatience: 3, startFrom: null } as never, gridSnap: true }, { activate: true })!;
  const train = async (version: typeof v1, epochs: number, name = "iris-net") =>
    saving.keepTrainedModel(artifact(name), {
      filename: "generated_model.js",
      datasetName: "iris.csv",
      run: run(epochs),
      context: context.builderRunContext({ modelGraphId: graph.id, design: { nodes: [dense, output], connections: [], training: training() }, datasetId: dataset.id, datasetName: "iris.csv", datasetVersionId: version.id, datasetVersionNumber: Number(version.metadata.versionNumber) })!,
    });
  return { projectStore, history, designs, dataset, v1, v2, graph, train };
}

describe("lib/ml/runHistory.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("lists a project's runs newest first, each naming its dataset, version, design and model", async () => {
    const { history, graph, v1, v2, train } = await freshEnv();
    await train(v1, 2, "iris-net-v1");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await train(v2, 4);

    const runs = history.listTrainingRuns("proj-1");
    expect(runs.map((r) => [r.datasetVersionNumber, r.epochsCompleted])).toEqual([[2, 4], [1, 2]]);
    expect(runs[0]).toMatchObject({
      source: "builder", modelGraphId: graph.id, designName: "iris-net", datasetName: "iris.csv", dataVersionId: "dsv_2",
      modelName: "iris-net", location: "browser", hasDesignSnapshot: true, designChangedSince: false,
    });
    expect(runs[0].modelPath).toMatch(/^browser:/);
    expect(runs[0].history).toHaveLength(4);
    expect(runs[0].metrics).toMatchObject({ loss: 0.25, valLoss: 0.3 });
    expect(runs[0].durationMs).toBeGreaterThan(0);
  });

  it("reads only this project's runs, and can be limited to one design", async () => {
    const { projectStore, history, designs, v1, train } = await freshEnv();
    await train(v1, 2);
    const other = designs.createModelDesign("proj-1", { name: "other" })!;
    projectStore.upsertAsset({ type: "trainingRun", name: "other, training", status: "ready", module: "modelBuilder", inputs: [other.id], metadata: { kind: "train", modelGraphId: other.id, epochsCompleted: 1 } }, "proj-1");
    projectStore.upsertAsset({ type: "trainingRun", name: "foreign", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", epochsCompleted: 9 } }, "proj-2");

    expect(history.listTrainingRuns("proj-1")).toHaveLength(2);
    expect(history.listTrainingRuns("proj-1", { modelGraphId: other.id })).toHaveLength(1);
    expect(history.listTrainingRuns("proj-2").map((r) => r.epochsCompleted)).toEqual([9]);
    expect(history.listTrainingRuns(null)).toEqual([]);
    expect(history.listTrainingRuns("not-a-project")).toEqual([]);
  });

  it("includes a pipeline's training step, and leaves out fine-tunes", async () => {
    const { projectStore, history } = await freshEnv();
    projectStore.upsertAsset(
      { type: "trainingRun", name: "piped, training", status: "ready", module: "modelBuilder", inputs: [], metadata: { engine: "tfjs", source: "pipeline", dataVersionId: "dsv_2", modelGraphAssetId: "g", epochsCompleted: 7, metrics: { epoch: 7, totalEpochs: 7, loss: 0.1, accuracy: 0.9 } } },
      "proj-1",
    );
    projectStore.upsertAsset({ type: "trainingRun", name: "tuned", status: "ready", module: "fineTune", inputs: [], metadata: { kind: "fineTune" } }, "proj-1");

    const runs = history.listTrainingRuns("proj-1");
    expect(runs).toHaveLength(1);
    // The version number is found from the version asset when the run recorded only its id.
    expect(runs[0]).toMatchObject({ source: "pipeline", dataVersionId: "dsv_2", datasetVersionNumber: 2, epochsCompleted: 7 });
    expect(runs[0].metrics).toMatchObject({ loss: 0.1, accuracy: 0.9 });
  });

  it("says when the design has been edited since a run, and when it is gone", async () => {
    const { projectStore, history, designs, graph, v1, train } = await freshEnv();
    await train(v1, 2);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    projectStore.upsertAsset({ ...projectStore.getAsset(graph.id, "proj-1")!, metadata: { graph: { nodes: [], connections: [], training: training() } } }, "proj-1");
    expect(history.listTrainingRuns("proj-1")[0]).toMatchObject({ designName: "iris-net", designChangedSince: true });

    designs.deleteModelDesign("proj-1", graph.id);
    expect(history.listTrainingRuns("proj-1")[0]).toMatchObject({ designName: null, designChangedSince: false, hasDesignSnapshot: true });
  });

  it("restores the design a run used as a new model, even after the original was edited and deleted", async () => {
    const { projectStore, history, designs, graph, v1, train } = await freshEnv();
    await train(v1, 2);
    const runId = history.listTrainingRuns("proj-1")[0].id;
    designs.deleteModelDesign("proj-1", graph.id);

    const restored = history.restoreDesignFromRun("proj-1", runId)!;
    expect(restored.name).toBe("iris-net (run, v1)");
    const stored = restored.metadata.graph as { nodes: { id: string }[]; training: { modelName: string; epochs: number } };
    expect(stored.nodes.map((n) => n.id)).toEqual(["d", "o"]);
    expect(stored.training).toMatchObject({ modelName: "iris-net (run, v1)", epochs: 12 });
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(restored.id);
  });

  it("cannot restore a design from a run that did not keep one", async () => {
    const { projectStore, history } = await freshEnv();
    const bare = projectStore.upsertAsset({ type: "trainingRun", name: "old", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", epochsCompleted: 1 } }, "proj-1")!;
    expect(history.designOfRun("proj-1", bare.id)).toBeNull();
    expect(history.restoreDesignFromRun("proj-1", bare.id)).toBeNull();
  });

  it("reads a run from before runs said where they ran as a browser run", async () => {
    const { history, v1, train } = await freshEnv();
    await train(v1, 2);
    expect(history.listTrainingRuns("proj-1")[0]).toMatchObject({ runtime: "browser-tfjs", seed: null, hardware: null, ranOn: "Browser", portableRunPath: null, runStatus: "completed", failure: null, modelNote: null });
  });

  it("reads where a run read from the project folder ran, what it ran with and how it ended", async () => {
    const { projectStore, history } = await freshEnv();
    const base = { kind: "train", epochsCompleted: 4, totalEpochs: 10, ranAt: 5000, metrics: { loss: 0.3 }, history: [{ epoch: 1, loss: 1 }] };
    projectStore.upsertAsset({ type: "trainingRun", name: "gpu run", status: "ready", module: "modelBuilder", inputs: [], metadata: { ...base, runtime: "native-pytorch", seed: 7, hardware: { device: "cuda", name: "NVIDIA GeForce RTX 3050 Laptop GPU", memoryGB: 6, cuda: "13.2" }, runner: { app: "desktop", version: "1" }, portableRunPath: "dlway/runs/run_a", runStatus: "stopped" } }, "proj-1");
    projectStore.upsertAsset({ type: "trainingRun", name: "broken run", status: "failed", module: "modelBuilder", inputs: [], metadata: { ...base, ranAt: 4000, runtime: "native-pytorch", hardware: { device: "cpu" }, runner: { app: "runner", version: "1" }, runStatus: "failed", runError: { code: "OUT_OF_MEMORY", message: "CUDA out of memory" }, modelNote: "the run failed (OUT_OF_MEMORY)" } }, "proj-1");
    const [gpu, broken] = history.listTrainingRuns("proj-1");
    expect(gpu).toMatchObject({ runtime: "native-pytorch", seed: 7, hardware: { device: "cuda", name: "NVIDIA GeForce RTX 3050 Laptop GPU", memoryGB: 6, cuda: "13.2" }, ranOn: "RTX 3050 Laptop GPU · Desktop", portableRunPath: "dlway/runs/run_a", runStatus: "stopped" });
    expect(broken).toMatchObject({ ranOn: "CPU · Python runner", runStatus: "failed", failure: { code: "OUT_OF_MEMORY", message: "CUDA out of memory" }, modelNote: "the run failed (OUT_OF_MEMORY)", modelPath: null });
  });
});
