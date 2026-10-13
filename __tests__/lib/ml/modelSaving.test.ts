// What a finished builder run leaves behind: the model, the run that made it, and the way back from
// either to the model graph and the dataset. These links are what "Fine-tune", "Deploy" and "Open its
// design" on a finished run stand on.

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
  runId: 7,
  startedAt: Date.now() - 4000,
  epochs: Array.from({ length: epochs }, (_, index) => ({ epoch: index + 1, totalEpochs: epochs, loss: 1 / (index + 1), accuracy: 0.5 + index * 0.1, valLoss: 1.2 / (index + 1), valAccuracy: 0.45 + index * 0.1 })),
});

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const saving = await import("../../../lib/ml/modelSaving");
  const browserModels = await import("../../../lib/ml/browserModels");
  const navigation = await import("../../../lib/studioNavigation");
  // A model graph and a dataset, active, as they are when Train is pressed.
  const dataset = projectStore.upsertAsset({ type: "dataset", name: "iris.csv", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
  projectStore.setActiveAsset("datasetId", dataset.id);
  const graph = projectStore.upsertAsset(
    {
      type: "modelGraph", name: "iris-net", status: "ready", module: "modelBuilder", inputs: [dataset.id],
      metadata: { graph: { nodes: [{ id: "o", type: "output", x: 0, y: 0, config: { targetColumn: "species" } }], connections: [], training: { modelName: "iris-net", epochs: 12, batchSize: 16 } } },
    },
    "proj-1",
  )!;
  projectStore.setActiveAsset("modelGraphId", graph.id);
  return { projectStore, saving, browserModels, navigation, dataset, graph };
}

describe("lib/ml/modelSaving.ts, a run of the builder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("keeps the model, records the run, and links both to the graph and the dataset", async () => {
    const { projectStore, saving, dataset, graph } = await freshEnv();
    const model = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(3) });
    expect(model).not.toBeNull();

    const runs = projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "trainingRun");
    expect(runs).toHaveLength(1);
    const record = runs[0];
    expect(record.module).toBe("modelBuilder");
    expect(record.inputs).toEqual([graph.id, dataset.id]);
    expect(record.metadata).toMatchObject({
      kind: "train",
      method: "from-scratch",
      modelGraphId: graph.id,
      datasetAssetId: dataset.id,
      modelPath: `browser:${model!.id}`,
      modelAssetId: model!.id,
      epochsCompleted: 3,
      hyperparams: { epochs: 12, batchSize: 16 },
    });
    expect(record.metadata.metrics).toMatchObject({ loss: 1 / 3, valLoss: 1.2 / 3 });
    expect((record.metadata.history as unknown[]).length).toBe(3);

    // The model says what it came from, and the run lists it among its outputs.
    expect(model!.inputs).toEqual([record.id]);
    expect(model!.metadata).toMatchObject({ modelGraphId: graph.id, trainingRunId: record.id, datasetAssetId: dataset.id, targetColumn: "species" });
    expect(projectStore.getAsset(record.id, "proj-1")!.outputs).toContain(model!.id);
  });

  it("remembers the text column of a head drawn on an encoder, which the steps that score a model on a table read it from", async () => {
    const { projectStore, saving } = await freshEnv();
    const headGraph = projectStore.upsertAsset(
      {
        type: "modelGraph", name: "review-head", status: "ready", module: "modelBuilder", inputs: [],
        metadata: { graph: { nodes: [{ id: "t", type: "hf_text", x: 0, y: 0, config: { column: " review " } }, { id: "o", type: "output", x: 0, y: 0, config: { targetColumn: "sentiment" } }], connections: [], training: { modelName: "review-head", epochs: 5, batchSize: 16 } } },
      },
      "proj-1",
    )!;
    projectStore.setActiveAsset("modelGraphId", headGraph.id);
    const encoder = { kind: "text" as const, modelId: "Xenova/all-MiniLM-L6-v2", dtype: "q8" as const, pooling: "mean" as const, normalize: true, dimension: 2 };
    const head = await saving.keepTrainedModel({ ...artifact("review-head"), featureNames: undefined, encoder }, { filename: "generated_model.js", run: run(2) });
    expect(head!.metadata).toMatchObject({ inputColumn: "review", targetColumn: "sentiment", encoder });

    // A model that is not a head on an encoder reads table columns, so it has no single input column to remember.
    const plain = await saving.keepTrainedModel(artifact("plain-net"), { filename: "generated_model.js", run: run(2) });
    expect(plain!.metadata.inputColumn).toBeUndefined();
  });

  it("announces what it kept, for the run that kept it", async () => {
    const { saving, graph } = await freshEnv();
    const seen: unknown[] = [];
    const stop = saving.subscribeKeptModel(() => seen.push(saving.getKeptModel()));
    const model = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2) });
    stop();
    expect(saving.getKeptModel()).toEqual({ runId: 7, projectId: "proj-1", name: "iris-net", location: "browser", path: `browser:${model!.id}`, assetId: model!.id, trainingRunId: expect.any(String), modelGraphId: graph.id });
    expect(seen).toHaveLength(1);
  });

  it("finds the design of a kept model, and says when the graph has been edited since", async () => {
    const { projectStore, saving, graph } = await freshEnv();
    const model = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2) });
    const path = `browser:${model!.id}`;
    expect(saving.designOfModel(path)).toMatchObject({ graphAssetId: graph.id, graphName: "iris-net", changedSince: false, inherited: false });

    await new Promise((resolve) => setTimeout(resolve, 1100));
    projectStore.upsertAsset({ ...projectStore.getAsset(graph.id, "proj-1")!, metadata: { graph: { nodes: [], connections: [], training: {} } } }, "proj-1");
    expect(saving.designOfModel(path)).toMatchObject({ changedSince: true });
  });

  it("follows a tuned model back to the design of the model it was tuned from", async () => {
    const { saving, browserModels, graph } = await freshEnv();
    const base = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2) });
    const tuned = await browserModels.registerBrowserModel("proj-1", { ...artifact("iris-net-tuned"), savedAt: "2026-01-02T00:00:00.000Z" }, { module: "fineTune", metadata: { fineTunedFrom: base!.id } });
    expect(saving.designOfModel(`browser:${tuned!.asset.id}`)).toMatchObject({ graphAssetId: graph.id, inherited: true });
  });

  it("has no design for a model that did not come from a graph", async () => {
    const { saving, browserModels } = await freshEnv();
    const imported = await browserModels.registerBrowserModel("proj-1", artifact("imported"));
    expect(saving.designOfModel(`browser:${imported!.asset.id}`)).toBeNull();
    expect(saving.designOfModel("models/not-there.json")).toBeNull();
  });

  it("records a run whose model went into the project folder, once per model file", async () => {
    const { projectStore, saving, graph } = await freshEnv();
    const first = saving.recordFolderModel({ name: "iris-net", path: "models/iris-net.json" }, { filename: "generated_model.js", datasetName: "iris.csv", run: run(2) });
    const again = saving.recordFolderModel({ name: "iris-net", path: "models/iris-net.json" }, { filename: "generated_model.js", datasetName: "iris.csv", run: run(4) });
    expect(again!.id).toBe(first!.id);
    expect(projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "trainingRun")).toHaveLength(1);
    expect(projectStore.getAsset(first!.id, "proj-1")!.metadata).toMatchObject({ location: "folder", modelPath: "models/iris-net.json", epochsCompleted: 4 });
    expect(saving.getKeptModel()).toMatchObject({ location: "folder", path: "models/iris-net.json", assetId: null });
    expect(saving.designOfModel("models/iris-net.json")).toMatchObject({ graphAssetId: graph.id });
  });

  it("records nothing about a run that did not come from the builder's code", async () => {
    const { projectStore, saving } = await freshEnv();
    const model = await saving.keepTrainedModel(artifact("script-model"), { filename: "train.js", datasetName: "iris.csv", run: run(2) });
    expect(model).not.toBeNull();
    expect(projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "trainingRun")).toHaveLength(0);
    expect(saving.recordFolderModel({ name: "x", path: "models/x.json" }, { filename: "train.js" })).toBeNull();
  });

  it("opens the design: the graph becomes the active one, and the builder is asked for", async () => {
    const { projectStore, saving, navigation, graph } = await freshEnv();
    const model = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2) });
    const other = projectStore.upsertAsset({ type: "modelGraph", name: "other", status: "ready", module: "modelBuilder", inputs: [], metadata: { graph: { nodes: [], connections: [], training: {} } } }, "proj-1")!;
    projectStore.setActiveAsset("modelGraphId", other.id);

    const seen: unknown[] = [];
    window.addEventListener(navigation.OPEN_VIEW_EVENT, (event) => seen.push((event as CustomEvent).detail));
    expect(saving.openModelDesign(`browser:${model!.id}`)).toBe(true);
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(graph.id);
    expect(seen).toEqual([{ view: "model" }]);
    expect(saving.openModelDesign("browser:unknown")).toBe(false);
  });

  it("names the model when it asks Fine-Tune or Deployment to open", async () => {
    const { saving, navigation } = await freshEnv();
    const seen: unknown[] = [];
    window.addEventListener(navigation.OPEN_VIEW_EVENT, (event) => seen.push((event as CustomEvent).detail));
    saving.openFineTuneWith("browser:abc");
    saving.openDeploymentWith("models/m.json");
    expect(seen).toEqual([
      { view: "finetune", target: { modelPath: "browser:abc" } },
      { view: "deploy", tab: "trained", target: { modelPath: "models/m.json" } },
    ]);
    expect(navigation.consumeOpenViewRequest("finetune")).toBeNull();
    expect(navigation.consumeOpenViewRequest("deploy")).toEqual({ view: "deploy", tab: "trained", target: { modelPath: "models/m.json" } });
  });
});
