// A training run belongs to the project, design and dataset version it started with, however long it
// takes and wherever the person goes meanwhile.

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
  runId: 11,
  startedAt: Date.now() - 4000,
  epochs: Array.from({ length: epochs }, (_, index) => ({ epoch: index + 1, totalEpochs: epochs, loss: 1 / (index + 1), accuracy: 0.5 + index * 0.1 })),
});

const training = (overrides: Record<string, unknown> = {}) => ({ modelName: "iris-net", checkpointFrequency: 0, resume: false, epochs: 12, batchSize: 16, shuffle: true, earlyStoppingEnabled: false, earlyStoppingPatience: 3, startFrom: null, ...overrides });
const outputNode = { id: "o", type: "output", x: 0, y: 0, config: { targetColumn: "species" } };

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-2", "Second");
  projectStore.setActiveProjectId("proj-1");
  const saving = await import("../../../lib/ml/modelSaving");
  const context = await import("../../../lib/ml/runContext");
  const dataset = projectStore.upsertAsset({ type: "dataset", name: "iris.csv", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
  // Two versions of that dataset, as the Data Hub registers them.
  const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "iris.csv, v1", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 1 } }, "proj-1")!;
  const v2 = projectStore.upsertAsset({ id: "dsv_2", type: "datasetVersion", name: "iris.csv, v2", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 2 } }, "proj-1")!;
  projectStore.setActiveAsset("datasetId", dataset.id);
  const graph = projectStore.upsertAsset(
    { type: "modelGraph", name: "iris-net", status: "ready", module: "modelBuilder", inputs: [dataset.id], metadata: { graph: { nodes: [outputNode], connections: [], training: training() } } },
    "proj-1",
  )!;
  projectStore.setActiveAsset("modelGraphId", graph.id);
  const builderContext = (version: typeof v1 | null, overrides: Record<string, unknown> = {}) =>
    context.builderRunContext({
      modelGraphId: graph.id,
      design: { nodes: [outputNode], connections: [], training: training() },
      datasetId: dataset.id,
      datasetName: "iris.csv",
      datasetVersionId: version?.id ?? null,
      datasetVersionNumber: version ? Number(version.metadata.versionNumber) : null,
      ...overrides,
    });
  return { projectStore, saving, context, dataset, v1, v2, graph, builderContext };
}

describe("a run that ends after the person has opened another project", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is filed under the project it began in, with its graph and dataset, and nothing lands in the other", async () => {
    const { projectStore, saving, dataset, graph, builderContext } = await freshEnv();
    const context = builderContext(null)!;
    projectStore.setActiveProjectId("proj-2"); // while it trains
    const model = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(3), context });

    expect(model).not.toBeNull();
    const theirs = projectStore.getProjectAssets("proj-1");
    const record = theirs.find((asset) => asset.type === "trainingRun")!;
    expect(theirs.some((asset) => asset.type === "modelArtifact")).toBe(true);
    expect(record.inputs).toEqual([graph.id, dataset.id]);
    expect(record.metadata).toMatchObject({ modelGraphId: graph.id, datasetAssetId: dataset.id, epochsCompleted: 3 });
    expect(projectStore.getProjectAssets("proj-2")).toHaveLength(0);
    expect(saving.getKeptModel()).toMatchObject({ projectId: "proj-1", modelGraphId: graph.id });
  });

  it("is not linked to the other project's open graph or dataset when it never said which it used", async () => {
    const { projectStore, saving, context } = await freshEnv();
    const bound = context.editorRunContext()!;
    // The other project has a graph and dataset of its own, open — and the run's dataset name happens to match.
    const strange = projectStore.upsertAsset({ type: "dataset", name: "iris.csv", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-2")!;
    projectStore.setActiveProjectId("proj-2");
    projectStore.setActiveAsset("datasetId", strange.id);

    const model = await saving.keepTrainedModel(artifact("script-model"), { filename: "train.js", datasetName: "iris.csv", run: run(2), context: bound });
    expect(model).not.toBeNull();
    expect(projectStore.getProjectAssets("proj-1").some((asset) => asset.type === "modelArtifact")).toBe(true);
    expect(projectStore.getProjectAssets("proj-2").some((asset) => asset.type === "modelArtifact")).toBe(false);
    expect(model!.metadata.datasetAssetId).toBeUndefined();
  });

  it("records a folder model in the project it began in", async () => {
    const { projectStore, saving, graph, builderContext } = await freshEnv();
    const context = builderContext(null)!;
    projectStore.setActiveProjectId("proj-2");
    const record = saving.recordFolderModel({ name: "iris-net", path: "models/iris-net.json" }, { filename: "generated_model.js", datasetName: "iris.csv", run: run(2), context });

    expect(record).not.toBeNull();
    expect(projectStore.getAsset(record!.id, "proj-1")?.metadata).toMatchObject({ modelGraphId: graph.id, location: "folder" });
    expect(projectStore.getProjectAssets("proj-2")).toHaveLength(0);
  });

  it("keeps the model but drops the links when the project it began in is no longer open and it never named its graph", async () => {
    const { projectStore, saving } = await freshEnv();
    projectStore.setActiveProjectId("proj-2");
    // No context: the old behaviour, filed under whatever is open, and only linked to what is open.
    const model = await saving.keepTrainedModel(artifact("legacy"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(1) });
    expect(model).not.toBeNull();
    expect(projectStore.getProjectAssets("proj-2").some((asset) => asset.type === "modelArtifact")).toBe(true);
  });
});

describe("what a run records about its design and dataset version", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("names the dataset version on the run and on the model, and links the version into the lineage", async () => {
    const { projectStore, saving, v2, builderContext } = await freshEnv();
    const model = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2), context: builderContext(v2)! });
    const record = projectStore.getProjectAssets("proj-1").find((asset) => asset.type === "trainingRun")!;

    expect(record.metadata).toMatchObject({ dataVersionId: "dsv_2", datasetVersionNumber: 2 });
    expect(record.inputs).toContain("dsv_2");
    expect(model!.metadata).toMatchObject({ dataVersionId: "dsv_2", datasetVersionNumber: 2 });
    expect(projectStore.getAsset("dsv_2", "proj-1")!.outputs).toContain(record.id);
    // The other version is not claimed.
    expect(projectStore.getAsset("dsv_1", "proj-1")!.outputs).not.toContain(record.id);
  });

  it("keeps two models trained on two versions apart", async () => {
    const { projectStore, saving, v1, v2, builderContext } = await freshEnv();
    const first = await saving.keepTrainedModel(artifact("iris-net-v1"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2), context: builderContext(v1)! });
    const second = await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(4), context: builderContext(v2)! });

    expect(first!.id).not.toBe(second!.id);
    expect(first!.metadata.dataVersionId).toBe("dsv_1");
    expect(second!.metadata.dataVersionId).toBe("dsv_2");
    const records = projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "trainingRun");
    expect(records.map((record) => record.metadata.dataVersionId).sort()).toEqual(["dsv_1", "dsv_2"]);
    expect(records.find((record) => record.metadata.dataVersionId === "dsv_1")!.metadata.epochsCompleted).toBe(2);
    expect(records.find((record) => record.metadata.dataVersionId === "dsv_2")!.metadata.epochsCompleted).toBe(4);
  });

  it("keeps the design the run began with, whatever is done to the graph afterwards", async () => {
    const { projectStore, saving, graph, builderContext } = await freshEnv();
    const context = builderContext(null, { design: { nodes: [outputNode], connections: [], training: training({ epochs: 12, batchSize: 16 }) } })!;
    // The graph is edited while the run is going.
    projectStore.upsertAsset(
      { ...projectStore.getAsset(graph.id, "proj-1")!, metadata: { graph: { nodes: [], connections: [], training: training({ epochs: 99, batchSize: 8 }) } } },
      "proj-1",
    );
    await saving.keepTrainedModel(artifact("iris-net"), { filename: "generated_model.js", datasetName: "iris.csv", run: run(2), context });
    const record = projectStore.getProjectAssets("proj-1").find((asset) => asset.type === "trainingRun")!;

    expect(record.metadata.hyperparams).toMatchObject({ epochs: 12, batchSize: 16 });
    expect(record.metadata.design).toMatchObject({ nodes: [outputNode], training: { epochs: 12 } });
    // The target column comes from the design it ran, not the edited one.
    expect(projectStore.getProjectAssets("proj-1").find((asset) => asset.type === "modelArtifact")!.metadata.targetColumn).toBe("species");
  });

  it("does not let the snapshot change when the live graph it was copied from does", async () => {
    const { context } = await freshEnv();
    const design = { nodes: [outputNode] as unknown[], connections: [] as unknown[], training: training() };
    const bound = context.builderRunContext({ modelGraphId: "g", design, datasetId: null, datasetName: null, datasetVersionId: null, datasetVersionNumber: null })!;
    design.nodes.push({ id: "extra", type: "dense", x: 0, y: 0, config: {} });
    expect(bound.design!.nodes).toHaveLength(1);
  });
});

describe("modelNameForVersion", () => {
  it("keeps the name for the current version and names the model for any other", async () => {
    vi.resetModules();
    const { modelNameForVersion } = await import("../../../lib/ml/runContext");
    expect(modelNameForVersion("iris-net", 3, 3)).toBe("iris-net");
    expect(modelNameForVersion("iris-net", 2, 3)).toBe("iris-net-v2");
    // After a rollback the newest is no longer the current one, and is named for itself.
    expect(modelNameForVersion("iris-net", 3, 2)).toBe("iris-net-v3");
    expect(modelNameForVersion("iris-net", null, 3)).toBe("iris-net");
    expect(modelNameForVersion("iris-net", 2, null)).toBe("iris-net");
    expect(modelNameForVersion("  ", 2, 3)).toBe("  ");
    expect(modelNameForVersion(" iris-net ", 2, 3)).toBe("iris-net-v2");
  });
});
