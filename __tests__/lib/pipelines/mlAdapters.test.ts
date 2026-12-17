// Split → Train → Evaluate, run through the real adapters with a fake DuckDB engine and a fake TF.js
// worker (neither can run under Vitest's Node environment). Dataset storage, versions, lineage and
// model storage all run for real; what's faked is only SQL execution and TensorFlow itself.

import "fake-indexeddb/auto";
import { arrowPageFromRows } from "../../helpers/arrowPageFromRows";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { realModelParts, type RealModelParts } from "../../helpers/realModel";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";
import type { BoundDataset } from "../../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData } from "../../../components/studio/builder/BuilderCanvas";

/** CSV-backed fake engine that keeps text as text (numbers become numbers)(?:, |: |\. | - )the split column is text. */
function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number)[][] }>();
  const cell = (s: string): string | number => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);
  const query = async (sql: string): Promise<EngineQueryResult> => {
    for (const [name, table] of tables) {
      if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
    }
    return { columns: [], rowCount: 0, rows: [] };
  };
  return {
    query,
    // The same tables as query, as the columnar page a version's rows are read with.
    queryArrow: async (sql: string) => arrowPageFromRows(await query(sql)),
    registerFile: async (name, file) => {
      const lines = (await file.text()).trim().split("\n");
      tables.set(name, { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",").map(cell)) });
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

type Reply = Record<string, unknown>;
interface FakeWorker extends TfjsWorkerLike {
  runs: Record<string, unknown>[];
  terminated: boolean;
}

/** `onRun` returns the worker's replies to one "run" message, or "hang" to never answer. */
function fakeWorkerFactory(onRun: (message: Record<string, unknown>) => Reply[] | "hang"): { factory: () => TfjsWorkerLike; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const factory = () => {
    const worker: FakeWorker = {
      runs: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as Record<string, unknown>;
        worker.runs.push(m);
        const replies = onRun(m);
        if (replies === "hang") return;
        queueMicrotask(() => replies.forEach((reply) => worker.onmessage?.({ data: { id: m.id, ...reply } })));
      },
      terminate() {
        worker.terminated = true;
      },
    };
    workers.push(worker);
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return { factory, workers };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const modelStore = await import("../../../lib/ml/modelArtifactStore");
  const { splitDatasetAdapter } = await import("../../../lib/pipelines/adapters/splitDatasetAdapter");
  const { trainModelGraphAdapter } = await import("../../../lib/pipelines/adapters/trainModelGraphAdapter");
  const { evaluateModelAdapter } = await import("../../../lib/pipelines/adapters/evaluateModelAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, modelStore, splitDatasetAdapter, trainModelGraphAdapter, evaluateModelAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** 30 flowers, 10 per class; the class follows sepal_length (< 5 setosa, < 7 versicolor, else virginica). */
function irisCsv(): string {
  const rows: string[] = ["sepal_length,sepal_width,species"];
  const names = ["setosa", "versicolor", "virginica"];
  for (let c = 0; c < 3; c++) for (let j = 0; j < 10; j++) rows.push(`${(4 + c * 1.5 + j * 0.1).toFixed(1)},3,${names[c]}`);
  return rows.join("\n");
}

async function addCsvVersion(env: Env, datasetId: string, csvText: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 30, columnCount: 3 },
  });
}

async function readCsv(env: Env, versionId: string): Promise<string[]> {
  const version = env.useDatasetStore.getState().versions[versionId];
  const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  return (await (await env.opfs.getBlobByHash("proj-1", asset!.blob!.hash))!.text()).trim().split("\n");
}

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, extra: Partial<ExecuteContext<T>> = {}): ExecuteContext<T> {
  return {
    projectId: "proj-1",
    definitionId: "def-1",
    runId: "run-1",
    nodeId: "node-1",
    attemptId: "a1",
    config,
    inputs,
    runtimeServices: { engine: makeFakeEngine() },
    ...extra,
  };
}

const splitConfig = { projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "stratified" as const, randomSeed: 42, stratifyColumn: "species" };

async function setupIris(env: Env) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "iris", kind: "tabular", origin: "data_hub" });
  const version = await addCsvVersion(env, dataset.id, irisCsv());
  const input: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
  return { dataset, version, input };
}

const modelGraph: SavedModelGraph = {
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "28,28,1" } },
    { id: "h", type: "dense", x: 0, y: 0, config: { units: 8, activation: "relu" } },
    { id: "last", type: "dense", x: 0, y: 0, config: { units: 3, activation: "softmax" } },
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "species", taskType: "classification" } },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
    { id: "c2", fromNode: "h", fromPort: 0, toNode: "last", toPort: 0 },
    { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
  ],
  training: { modelName: "iris-net", epochs: 3, batchSize: 8 },
};

function trainedArtifact(): ModelArtifactFile {
  return {
    formatVersion: 1, kind: "model", modelName: "iris-net", savedAt: new Date(0).toISOString(), framework: "tfjs",
    modality: { input: "tabular", output: "classification" }, inputShape: [2],
    featureNames: ["sepal_length", "sepal_width"], classNames: ["setosa", "versicolor", "virginica"],
    topology: { marker: "topology" }, weightSpecs: [], weightDataBase64: "",
  };
}

/** A worker that "trains": reports every epoch, then hands back a model. */
const trainingWorker = (epochs = 3) => (m: Record<string, unknown>): Reply[] => [
  ...Array.from({ length: epochs }, (_, i) => ({ type: "metrics", metrics: { kind: "epoch", epoch: i + 1, totalEpochs: epochs, loss: 1 / (i + 1), accuracy: 0.5 + i * 0.2 } })),
  ...(m.captureModelArtifacts ? [{ type: "model-artifact", name: "iris-net", artifact: trainedArtifact() }] : []),
  { type: "done" },
];

describe("ml.splitDataset", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("splits stratified and seeded into a dedicated 'split' dataset, leaving its input alone", async () => {
    const env = await freshEnv();
    const { dataset, version, input } = await setupIris(env);

    const result = await env.splitDatasetAdapter.execute(ctxFor(splitConfig, { data: input }));
    expect(result.ok).toBe(true);
    const partitions = result.outputs.partitions;
    expect(partitions.kind).toBe("DatasetPartitions");
    expect(partitions.assetId).not.toBe(dataset.id);
    expect(env.useDatasetStore.getState().datasets[partitions.assetId!].name).toBe("iris (split)");
    expect(env.useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(version.id);

    const lines = await readCsv(env, partitions.versionId!);
    expect(lines[0]).toBe("sepal_length,sepal_width,species,split");
    const counts = { train: 0, val: 0, test: 0 } as Record<string, number>;
    const perClassTrain: Record<string, number> = {};
    for (const line of lines.slice(1)) {
      const [, , species, split] = line.split(",");
      counts[split]++;
      if (split === "train") perClassTrain[species] = (perClassTrain[species] ?? 0) + 1;
    }
    expect(counts).toEqual({ train: 21, val: 6, test: 3 }); // 7 / 2 / 1 of each class
    expect(perClassTrain).toEqual({ setosa: 7, versicolor: 7, virginica: 7 });
    expect(env.projectStore.getAsset(partitions.versionId!, "proj-1")?.inputs).toContain(version.id);
  });

  it("gives the same split for the same seed, and a different one for another", async () => {
    const env = await freshEnv();
    const { input } = await setupIris(env);
    const run = async (seed: number, nodeId: string) => {
      const r = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, randomSeed: seed }, { data: input }, { nodeId }));
      return (await readCsv(env, r.outputs.partitions.versionId!)).join("\n");
    };
    const a = await run(42, "n-a");
    const b = await run(42, "n-b");
    const c = await run(7, "n-c");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("replaces a split column that is already there instead of adding a second", async () => {
    const env = await freshEnv();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "pre-split", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id, "a,split\n1,train\n2,train\n3,val\n4,test\n5,test\n6,test");
    const result = await env.splitDatasetAdapter.execute(
      ctxFor({ ...splitConfig, splitMode: "random" as const, stratifyColumn: undefined }, { data: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id } }),
    );
    expect(result.ok).toBe(true);
    const header = (await readCsv(env, result.outputs.partitions.versionId!))[0];
    expect(header).toBe("a,split");
  });

  it("refuses to stratify on a column that looks like an ID, or on one that doesn't exist", async () => {
    const env = await freshEnv();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "ids", kind: "tabular", origin: "data_hub" });
    const rows = Array.from({ length: 60 }, (_, i) => `${i},${i % 2}`);
    const version = await addCsvVersion(env, dataset.id, ["customer_id,y", ...rows].join("\n"));
    const data: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };

    const idLike = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, stratifyColumn: "customer_id" }, { data }));
    expect(idLike.ok).toBe(false);
    expect(idLike.reason).toMatch(/looks like an ID/);

    const missing = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, stratifyColumn: "nope" }, { data }));
    expect(missing.ok).toBe(false);
    expect(missing.reason).toMatch(/isn't in this dataset/);
  });

  it("validate() rejects fractions that leave no test rows and a stratified split with no column", async () => {
    const env = await freshEnv();
    const noTest = await env.splitDatasetAdapter.validate({ ...splitConfig, trainFraction: 0.8, valFraction: 0.2 });
    expect(noTest.ok).toBe(false);
    expect(noTest.issues[0].message).toMatch(/leave some rows for the test set/);
    const noColumn = await env.splitDatasetAdapter.validate({ ...splitConfig, stratifyColumn: undefined });
    expect(noColumn.ok).toBe(false);
    expect((await env.splitDatasetAdapter.validate(splitConfig)).ok).toBe(true);
  });
});

describe("ml.trainModelGraph and ml.evaluateModel", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function splitIris(env: Env) {
    const iris = await setupIris(env);
    const split = await env.splitDatasetAdapter.execute(ctxFor(splitConfig, { data: iris.input }));
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Iris net", module: "modelBuilder", status: "ready", metadata: { graph: modelGraph } }, "proj-1")!;
    return { ...iris, partitions: split.outputs.partitions, graphAsset };
  }

  it("trains in a dedicated worker, reports progress, stores the model in browser storage and registers assets", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const { factory, workers } = fakeWorkerFactory(trainingWorker(3));
    const progress: [number | null, string | undefined][] = [];

    const result = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id }, { data: partitions }, {
        runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory },
        onProgress: (fraction, message) => progress.push([fraction, message]),
      }),
    );

    expect(result.ok).toBe(true);
    const model = result.outputs.model;
    expect(model.kind).toBe("ModelArtifact");

    // What the worker was given: every row as data (not inlined in the script), and a script sized to the data.
    const run = workers[0].runs[0] as { code: string; payload: { hubData: Record<string, unknown>[]; dataHeaders: string[] }; captureModelArtifacts: boolean };
    expect(run.captureModelArtifacts).toBe(true);
    expect(run.payload.hubData).toHaveLength(30);
    expect(run.payload.dataHeaders).toEqual(["sepal_length", "sepal_width", "species", "split"]);
    expect(run.code).toContain("dlway.payload.hubData");
    expect(run.code).toContain("inputShape: [2]");
    expect(workers[0].terminated).toBe(true); // a step's worker never outlives the step

    // Reports are throttled (a long run has thousands of epochs): the first epoch and the last
    // always get through; the ones in between arriving in the same instant are dropped.
    const messages = progress.map(([, message]) => message);
    expect(messages).toContain("Epoch 1/3 · loss 1.0000 · acc 50.0%");
    expect(messages).toContain("Epoch 3/3 · loss 0.3333 · acc 90.0%");
    expect(messages).not.toContain("Epoch 2/3 · loss 0.5000 · acc 70.0%");
    expect(progress.filter(([f]) => f === 1)).toHaveLength(1);

    // The model is in browser storage, content-addressed, and registered with what it needs to be reused.
    const asset = env.projectStore.getAsset(model.assetId!, "proj-1")!;
    expect(asset.type).toBe("modelArtifact");
    expect(asset.metadata).toMatchObject({ storage: "browser", targetColumn: "species", taskType: "classification", featureNames: ["sepal_length", "sepal_width"], classNames: ["setosa", "versicolor", "virginica"], epochs: 3 });
    expect(await env.modelStore.loadModelArtifact("proj-1", asset.metadata.hash as string)).toEqual(trainedArtifact());

    const trainingRun = env.projectStore.getAsset(asset.inputs[0], "proj-1")!;
    expect(trainingRun.type).toBe("trainingRun");
    expect(trainingRun.inputs).toEqual(expect.arrayContaining([partitions.versionId!, graphAsset.id]));
    expect(trainingRun.metadata).toMatchObject({ source: "pipeline", rows: { train: 21, val: 6, test: 3, droppedMissingTarget: 0 } });
    expect(typeof trainingRun.metadata.codeHash).toBe("string");
  });

  it("keeps a capsule on the run: its seed, the script and data it ran on, its epochs, its environment and its design", async () => {
    const env = await freshEnv();
    const { partitions } = await splitIris(env);
    const seeded = { ...modelGraph, training: { ...modelGraph.training, seed: 7 } };
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Iris net", module: "modelBuilder", status: "ready", metadata: { graph: seeded } }, "proj-1")!;
    const { factory, workers } = fakeWorkerFactory((m) => [{ type: "run-info", info: { backend: "webgl", tfjs: "4.22.0", seed: 7 } }, ...trainingWorker(3)(m)]);

    const result = await env.trainModelGraphAdapter.execute(ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const model = env.projectStore.getAsset(result.outputs.model.assetId!, "proj-1")!;
    const run = env.projectStore.getAsset(model.inputs[0], "proj-1")!;
    expect(run.metadata).toMatchObject({ seed: 7, modelName: "iris-net", modelAssetId: model.id, totalEpochs: 3 });
    expect(run.metadata.history).toHaveLength(3);

    const { capsuleOfRun } = await import("../../../lib/repro/capsule/read");
    const read = (await capsuleOfRun(run, "proj-1"))!;
    expect(read).toMatchObject({ recorded: true, intact: true });
    expect(read.capsule.run.kind).toBe("pipeline-step");
    expect(read.capsule.training).toMatchObject({ seed: 7, seeded: true });
    expect(read.capsule.data).toMatchObject({ versionId: partitions.versionId, rows: 30, target: "species" });
    expect(read.capsule.environment.tfjs).toMatchObject({ backend: "webgl", version: "4.22.0" });
    expect(read.capsule.results.history).toHaveLength(3);
    const { projectBlobs } = await import("../../../lib/repro/capsule/blobs");
    expect(await projectBlobs("proj-1").get(read.capsule.code!.blob)).toBe((workers[0].runs[0] as { code: string }).code);

    const { listTrainingRuns, designOfRun } = await import("../../../lib/ml/runHistory");
    expect(listTrainingRuns("proj-1")[0]).toMatchObject({ source: "pipeline", seed: 7, hasDesignSnapshot: true, modelName: "iris-net" });
    expect(designOfRun("proj-1", run.id)?.graph.connections).toHaveLength(3);

    // The data's hash is the one the version has, so a capsule file can carry the rows.
    const { currentDataRowsHashed } = await import("../../../lib/repro/verify/data");
    const now = await currentDataRowsHashed("proj-1", partitions.assetId!, partitions.versionId!, makeFakeEngine());
    expect(now.ok ? "" : now.reason).toBe("");
    expect(now).toMatchObject({ ok: true, contentHash: read.capsule.data!.contentHash });
  });

  it("draws a seed for a design that pins none, and records the one it drew", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const { factory, workers } = fakeWorkerFactory(trainingWorker(1));
    const result = await env.trainModelGraphAdapter.execute(ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const run = env.projectStore.getAsset(env.projectStore.getAsset(result.outputs.model.assetId!, "proj-1")!.inputs[0], "proj-1")!;
    expect(Number.isInteger(run.metadata.seed)).toBe(true);
    expect((workers[0].runs[0] as { code: string }).code).toContain(String(run.metadata.seed));
    // The worker said nothing of itself: the capsule says so rather than guessing.
    const capsule = run.metadata.capsule as { notRecorded: { field: string }[]; training: { seeded: boolean } };
    expect(capsule.training.seeded).toBe(false);
    expect(capsule.notRecorded.map((entry) => entry.field)).toContain("environment.tfjs");
  });

  it("fails the step when the script errors, and when it finishes without saving a model", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const config = { projectId: "proj-1", modelGraphAssetId: graphAsset.id };

    const crashing = fakeWorkerFactory(() => [{ type: "run-error", text: "ReferenceError: x is not defined" }, { type: "done" }]);
    const crashed = await env.trainModelGraphAdapter.execute(ctxFor(config, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: crashing.factory } }));
    expect(crashed.ok).toBe(false);
    expect(crashed.reason).toBe("Training failed: ReferenceError: x is not defined");

    const silent = fakeWorkerFactory(() => [{ type: "done" }]);
    const noModel = await env.trainModelGraphAdapter.execute(ctxFor(config, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: silent.factory } }));
    expect(noModel.ok).toBe(false);
    expect(noModel.reason).toMatch(/without producing a model/);
  });

  it("stops training and terminates the worker when the step is cancelled", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const { factory, workers } = fakeWorkerFactory(() => "hang");
    const controller = new AbortController();

    const pending = env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id }, { data: partitions }, {
        runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory },
        cancellationSignal: controller.signal,
      }),
    );
    await vi.waitFor(() => expect(workers[0]?.runs.length).toBe(1));
    controller.abort();

    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Cancelled.");
    expect(workers[0].terminated).toBe(true);
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(0); // nothing half-registered
  });

  it("refuses data with no split column or no training rows, and a graph whose layers don't fit the data", async () => {
    const env = await freshEnv();
    const { input, partitions, graphAsset } = await splitIris(env);
    const config = { projectId: "proj-1", modelGraphAssetId: graphAsset.id };
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(trainingWorker()).factory };

    const noSplit = await env.trainModelGraphAdapter.execute(ctxFor(config, { data: input }, { runtimeServices }));
    expect(noSplit.reason).toMatch(/no "split" column/);

    const wrongSize = env.projectStore.upsertAsset(
      { type: "modelGraph", name: "wrong", module: "modelBuilder", status: "ready", metadata: { graph: { ...modelGraph, nodes: modelGraph.nodes.map((n) => (n.id === "last" ? { ...n, config: { ...n.config, units: 2 } } : n)) } } },
      "proj-1",
    )!;
    const mismatch = await env.trainModelGraphAdapter.execute(ctxFor({ projectId: "proj-1", modelGraphAssetId: wrongSize.id }, { data: partitions }, { runtimeServices }));
    expect(mismatch.ok).toBe(false);
    expect(mismatch.reason).toMatch(/has 2 units.*needs 3/);
  });

  it("validate() catches an unusable graph before anything runs", async () => {
    const env = await freshEnv();
    const noTarget = env.projectStore.upsertAsset(
      { type: "modelGraph", name: "no target", module: "modelBuilder", status: "ready", metadata: { graph: { ...modelGraph, nodes: modelGraph.nodes.filter((n) => n.type !== "output") } } },
      "proj-1",
    )!;
    const bad = await env.trainModelGraphAdapter.validate({ projectId: "proj-1", modelGraphAssetId: noTarget.id });
    expect(bad.ok).toBe(false);
    expect(bad.issues[0].message).toMatch(/Output node/);

    const gone = await env.trainModelGraphAdapter.validate({ projectId: "proj-1", modelGraphAssetId: "missing" });
    expect(gone.ok).toBe(false);
  });

  /** Predicts from sepal_length alone, the way the fake dataset's classes are defined. */
  const predictByLength = (confuseVirginica = false) => (m: Record<string, unknown>): Reply[] => {
    const { features } = (m.payload as { features: number[][] });
    const predictions = features.map(([length]) => {
      if (length < 5) return [1, 0, 0];
      if (length < 7) return [0, 1, 0];
      return confuseVirginica ? [0, 1, 0] : [0, 0, 1];
    });
    return [{ type: "metrics", metrics: { kind: "predictions", predictions } }, { type: "done" }];
  };

  async function trainedModel(env: Env, partitions: ArtifactReference, graphAssetId: string): Promise<ArtifactReference> {
    const training = fakeWorkerFactory(trainingWorker(2));
    const trained = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAssetId }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: training.factory } }),
    );
    return trained.outputs.model;
  }

  it("evaluates a model on the test partition: predictions, metrics and an evaluation asset with lineage", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const model = await trainedModel(env, partitions, graphAsset.id);
    const { factory, workers } = fakeWorkerFactory(predictByLength(true));

    const result = await env.evaluateModelAdapter.execute(
      ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }),
    );

    expect(result.ok).toBe(true);
    const evaluation = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    expect(result.outputs.metrics.kind).toBe("MetricSet");
    expect(evaluation.type).toBe("evaluationRun");
    expect(evaluation.inputs).toEqual(expect.arrayContaining([model.assetId!, partitions.versionId!]));

    // The worker was given the model and one feature row per test row (3 rows, encoded like training).
    const payload = (workers[0].runs[0] as { payload: { artifact: ModelArtifactFile; features: number[][] } }).payload;
    expect(payload.artifact.featureNames).toEqual(["sepal_length", "sepal_width"]);
    expect(payload.features).toHaveLength(3);
    expect(payload.features.every((row) => row.length === 2)).toBe(true);

    // One virginica in the test set was predicted versicolor: 2 of 3 right.
    const metrics = evaluation.metadata.metrics as { accuracy: number; confusion: number[][]; perClass: { label: string; recall: number }[] };
    expect(metrics.accuracy).toBeCloseTo(2 / 3);
    expect(metrics.confusion).toEqual([[1, 0, 0], [0, 1, 0], [0, 1, 0]]);
    expect(metrics.perClass.find((c) => c.label === "virginica")!.recall).toBe(0);
    expect(evaluation.metadata.rows).toEqual({ scored: 3, excludedMissingTarget: 0, excludedUnknownLabel: 0 });

    // The rows' own predictions are kept with the record (by position in the data), and say the same thing as the confusion matrix.
    const { loadRowPredictions } = await import("../../../lib/ml/errors/store");
    const kept = await loadRowPredictions("proj-1", evaluation.metadata);
    expect(kept).not.toBeNull();
    expect(kept!.keyKind).toBe("position");
    expect(kept!.keys).toHaveLength(3);
    expect(kept!.classes).toEqual(["setosa", "versicolor", "virginica"]);
    expect(kept!.actual.map((a, i) => (a === kept!.predicted[i] ? 0 : 1)).reduce<number>((a, b) => a + b, 0)).toBe(1);
  });

  it("also records the metrics that need scores (ROC-AUC, PR-AUC, log loss, curves), and can score the train rows", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const model = await trainedModel(env, partitions, graphAsset.id);
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(predictByLength(false)).factory };

    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "train" as const }, { model, data: partitions }, { runtimeServices, nodeId: "eval-train" }));
    expect(result.ok).toBe(true);
    expect(result.diagnostics.join(" ")).toMatch(/accuracy 100\.0%, ROC-AUC 1\.000/);
    const evaluation = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    expect(evaluation.metadata.partition).toBe("train");
    const scores = evaluation.metadata.scores as { rocAuc: { macro: number; weighted: number; perClass: number[] }; prAuc: { macro: number }; logLoss: number; curves: { class: string; roc: unknown[] }[] };
    expect(scores.rocAuc.macro).toBe(1);
    expect(scores.rocAuc.weighted).toBe(1);
    expect(scores.rocAuc.perClass).toEqual([1, 1, 1]);
    expect(scores.prAuc.macro).toBe(1);
    expect(scores.logLoss).toBeCloseTo(0, 12);
    expect(scores.curves.map((c) => c.class)).toEqual(["setosa", "versicolor", "virginica"]);
    expect(scores.curves[0].roc.length).toBeGreaterThanOrEqual(3);

    // A model that mixes up virginica for versicolor does not rank perfectly.
    const confused = fakeWorkerFactory(predictByLength(true)).factory;
    const worse = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: confused }, nodeId: "eval-confused" }));
    const worseScores = env.projectStore.getAsset(worse.outputs.metrics.assetId!, "proj-1")!.metadata.scores as { rocAuc: { macro: number }; logLoss: number };
    expect(worseScores.rocAuc.macro).toBeLessThan(1);
    expect(worseScores.logLoss).toBeGreaterThan(1);
  });

  it("scores a perfect model at 100% and fails clearly when the partition is empty", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset, input } = await splitIris(env);
    const model = await trainedModel(env, partitions, graphAsset.id);
    const { factory } = fakeWorkerFactory(predictByLength(false));
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: factory };

    const perfect = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "val" as const }, { model, data: partitions }, { runtimeServices }));
    expect(perfect.ok).toBe(true);
    expect((env.projectStore.getAsset(perfect.outputs.metrics.assetId!, "proj-1")!.metadata.metrics as { accuracy: number }).accuracy).toBe(1);

    // A split with no validation rows has nothing to evaluate on for "val".
    const noVal = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, valFraction: 0, stratifyColumn: "species" }, { data: input }, { nodeId: "node-2" }));
    const empty = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "val" as const }, { model, data: noVal.outputs.partitions }, { runtimeServices }));
    expect(empty.ok).toBe(false);
    expect(empty.reason).toMatch(/no usable "val" rows/);
  });

  it("refuses an unconnected model, data without the model's columns, and a prediction failure", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await splitIris(env);
    const model = await trainedModel(env, partitions, graphAsset.id);
    const good = fakeWorkerFactory(predictByLength()).factory;

    const noModel = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: good } }));
    expect(noModel.reason).toMatch(/"model" input isn't connected/);

    const other = await env.useDatasetStore.getState().addDataset({ name: "other", kind: "tabular", origin: "data_hub" });
    const otherVersion = await addCsvVersion(env, other.id, "x,species,split\n1,setosa,test\n2,setosa,test");
    const wrongColumns = await env.evaluateModelAdapter.execute(
      ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: { kind: "DatasetPartitions", projectId: "proj-1", assetId: other.id, versionId: otherVersion.id } }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: good } }),
    );
    expect(wrongColumns.reason).toMatch(/missing the model's feature column\(s\): sepal_length, sepal_width/);

    const crashing = fakeWorkerFactory(() => [{ type: "run-error", text: "Error: Input shape mismatch" }, { type: "done" }]).factory;
    const crashed = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: crashing } }));
    expect(crashed.reason).toBe("Prediction failed: Error: Input shape mismatch");
  });
});

// ── A model with two outputs ─────────────────────────────────────────────────────────────────

describe("multi-output models: train, evaluate and predict one output at a time", () => {
  // A package's page is proven to load its model, so the model with two outputs is a real (untrained) one. What it answers is still
  // faked, by the worker.
  let multiParts: RealModelParts;
  beforeAll(async () => {
    multiParts = await realModelParts({ kind: "multi", inputs: 1, classes: 3 });
  });

  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const twoHeads = [
    { name: "species", targetColumn: "species", taskType: "classification" as const, classNames: ["setosa", "versicolor", "virginica"] },
    { name: "width", targetColumn: "sepal_width", taskType: "regression" as const },
  ];

  const multiGraph: SavedModelGraph = {
    nodes: [
      { id: "in", type: "input", x: 0, y: 0, config: { shape: "28,28,1" } },
      { id: "h", type: "dense", x: 0, y: 0, config: { units: 8, activation: "relu" } },
      { id: "out1", type: "output", x: 0, y: 0, config: { name: "species", targetColumn: "species", taskType: "classification" } },
      { id: "out2", type: "output", x: 0, y: 0, config: { name: "width", targetColumn: "sepal_width", taskType: "regression" } },
    ],
    connections: [
      { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
      { id: "c2", fromNode: "h", fromPort: 0, toNode: "out1", toPort: 0 },
    ],
    training: { modelName: "iris-multi", epochs: 2, batchSize: 8 },
  };

  const multiArtifact = (withHeads = true): ModelArtifactFile => ({
    formatVersion: 1, kind: "model", modelName: "iris-multi", savedAt: new Date(0).toISOString(), framework: "tfjs",
    modality: { input: "tabular", output: "unknown" }, inputShape: [1], featureNames: ["sepal_length"],
    ...(withHeads ? { heads: twoHeads } : {}),
    topology: multiParts.topology, weightSpecs: multiParts.weightSpecs, weightDataBase64: multiParts.weightDataBase64,
  });

  const multiTrainingWorker = (withHeads = true) => (m: Record<string, unknown>): Reply[] => [
    { type: "metrics", metrics: { kind: "epoch", epoch: 1, totalEpochs: 2, loss: 1 } },
    { type: "metrics", metrics: { kind: "epoch", epoch: 2, totalEpochs: 2, loss: 0.5 } },
    ...(m.captureModelArtifacts ? [{ type: "model-artifact", name: "iris-multi", artifact: multiArtifact(withHeads) }] : []),
    { type: "done" },
  ];

  /** Answers for whichever output the step asked for: class scores from sepal_length for `species`, the constant 3 for `width`. */
  const multiPredictWorker = () => (m: Record<string, unknown>): Reply[] => {
    const { features, headIndex } = m.payload as { features: number[][]; headIndex: number };
    const predictions = features.map(([length]) => (headIndex === 0 ? (length < 5 ? [1, 0, 0] : length < 7 ? [0, 1, 0] : [0, 0, 1]) : [3]));
    return [{ type: "metrics", metrics: { kind: "predictions", predictions } }, { type: "done" }];
  };

  async function setup(env: Env, withHeads = true) {
    const iris = await setupIris(env);
    const split = await env.splitDatasetAdapter.execute(ctxFor(splitConfig, { data: iris.input }));
    const partitions = split.outputs.partitions;
    const graph = env.projectStore.upsertAsset({ type: "modelGraph", name: "Multi net", module: "modelBuilder", status: "ready", metadata: { graph: multiGraph } }, "proj-1")!;
    const training = fakeWorkerFactory(multiTrainingWorker(withHeads));
    const trained = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graph.id }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: training.factory } }),
    );
    return { ...iris, partitions, graph, trained, training };
  }

  it("trains a graph with two Output nodes and records every output on the model", async () => {
    const env = await freshEnv();
    const { trained, training } = await setup(env);
    expect(trained.ok).toBe(true);
    expect(trained.diagnostics[0]).toMatch(/with 2 outputs \((species, width|width, species)\)/);
    // the script is the functional multi-output model, told about both targets
    const run = training.workers[0].runs[0] as { code: string; payload: { dataHeaders: string[] } };
    expect(run.code).toContain("tf.model({ inputs: __input, outputs: [");
    expect(run.code).toContain("tf.input({ shape: [1] })"); // only sepal_length feeds it: both targets are set aside
    const asset = env.projectStore.getAsset(trained.outputs.model.assetId!, "proj-1")!;
    expect(asset.metadata).toMatchObject({ targetColumn: "species", taskType: "classification" });
    expect(asset.metadata.heads).toEqual([
      { name: "species", targetColumn: "species", taskType: "classification" },
      { name: "width", targetColumn: "sepal_width", taskType: "regression" },
    ]);
    const stored = await env.modelStore.loadModelArtifact("proj-1", asset.metadata.hash as string);
    expect(stored?.heads).toHaveLength(2);
  });

  it("fails, rather than register a model nothing can score, when the trained file doesn't say what its outputs are", async () => {
    const env = await freshEnv();
    const { trained } = await setup(env, false);
    expect(trained.ok).toBe(false);
    expect(trained.reason).toContain("didn't record its outputs");
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(0);
  });

  it("scores the first output by default and any other by name, each with its own kind of metrics", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const worker = fakeWorkerFactory(multiPredictWorker());
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory };

    const first = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model: trained.outputs.model, data: partitions }, { runtimeServices, nodeId: "eval-species" }));
    expect(first.ok).toBe(true);
    expect((worker.workers[0].runs[0] as { payload: { headIndex: number } }).payload.headIndex).toBe(0);
    const speciesEval = env.projectStore.getAsset(first.outputs.metrics.assetId!, "proj-1")!;
    expect(speciesEval.name).toBe("iris-multi [species]: test evaluation");
    expect(speciesEval.metadata).toMatchObject({ head: "species", targetColumn: "species" });
    expect((speciesEval.metadata.metrics as { kind: string; accuracy: number }).kind).toBe("classification");
    expect((speciesEval.metadata.metrics as { accuracy: number }).accuracy).toBe(1);

    const second = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, head: "width" }, { model: trained.outputs.model, data: partitions }, { runtimeServices, nodeId: "eval-width" }));
    expect(second.ok).toBe(true);
    expect((worker.workers[1].runs[0] as { payload: { headIndex: number } }).payload.headIndex).toBe(1);
    const widthEval = env.projectStore.getAsset(second.outputs.metrics.assetId!, "proj-1")!;
    expect(widthEval.name).toBe("iris-multi [width]: test evaluation");
    expect(widthEval.metadata).toMatchObject({ head: "width", targetColumn: "sepal_width", taskType: "regression" });
    expect((widthEval.metadata.metrics as { kind: string; mae: number }).kind).toBe("regression");
    expect((widthEval.metadata.metrics as { mae: number }).mae).toBe(0);
  });

  it("names the outputs when asked for one the model doesn't have, and refuses to pick one on a single-output model", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(multiPredictWorker()).factory };
    const unknown = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, head: "height" }, { model: trained.outputs.model, data: partitions }, { runtimeServices }));
    expect(unknown.ok).toBe(false);
    expect(unknown.reason).toBe('Model "iris-multi" has no output called "height", its outputs are "species", "width".');

    const graph = env.projectStore.upsertAsset({ type: "modelGraph", name: "Single", module: "modelBuilder", status: "ready", metadata: { graph: modelGraph } }, "proj-1")!;
    const single = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graph.id }, { data: partitions }, { nodeId: "single", runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(trainingWorker(2)).factory } }),
    );
    const picked = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, head: "species" }, { model: single.outputs.model, data: partitions }, { runtimeServices }));
    expect(picked.reason).toContain("has a single output");
  });

  it("adds the chosen output's prediction columns to the data, each named for the output it came from", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const { batchPredictAdapter } = await import("../../../lib/pipelines/adapters/batchPredictAdapter");
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(multiPredictWorker()).factory };
    // (each step of a run has its own node: two steps sharing one would share an output dataset)
    const result = await batchPredictAdapter.execute(ctxFor({ projectId: "proj-1", head: "width" }, { model: trained.outputs.model, data: partitions }, { runtimeServices, nodeId: "predict-width" }));
    expect(result.ok).toBe(true);
    const header = (await readCsv(env, result.outputs.predictions.versionId!))[0].split(",");
    expect(header).toEqual(expect.arrayContaining(["prediction_width", "prediction_status"]));
    expect(header).not.toContain("prediction_confidence_width"); // a regression output has no confidence
    expect(header).not.toContain("prediction_species");

    const species = await batchPredictAdapter.execute(ctxFor({ projectId: "proj-1" }, { model: trained.outputs.model, data: partitions }, { runtimeServices, nodeId: "predict-species" }));
    const speciesHeader = (await readCsv(env, species.outputs.predictions.versionId!))[0].split(",");
    expect(speciesHeader).toEqual(expect.arrayContaining(["prediction_species", "prediction_confidence_species", "prob_species_setosa", "prob_species_virginica"]));
  });

  it("packages a model with several outputs: every output is smoke-checked, the page shows them all, and the manifest lists them", async () => {
    const env = await freshEnv();
    const { trained } = await setup(env);
    const { buildPackageAdapter } = await import("../../../lib/pipelines/adapters/buildPackageAdapter");
    const { readPackageFile } = await import("../../../lib/ml/deploymentPackages");
    const worker = fakeWorkerFactory(multiPredictWorker());
    const packaged = await buildPackageAdapter.execute(
      ctxFor({ projectId: "proj-1", targets: ["browserDemo", "modelFile"], smokeCheck: true } as never, { model: trained.outputs.model }, { runtimeServices: { tfjsWorkerFactory: worker.factory } }),
    );
    expect(packaged.ok).toBe(true);
    // one check per output, each asking the model for its own output
    expect(worker.workers.map((w) => (w.runs[0] as { payload: { headIndex: number } }).payload.headIndex)).toEqual([0, 1]);
    const asset = env.projectStore.getAsset(packaged.outputs.package.assetId!, "proj-1")!;
    expect(asset.metadata.smokeCheck).toMatchObject({ status: "passed" });
    expect((asset.metadata.smokeCheck as { message: string }).message).toContain("species:");
    expect((asset.metadata.smokeCheck as { message: string }).message).toContain("width:");
    const files = asset.metadata.files as { name: string; role: string; hash: string; size: number; contentType: string }[];
    const manifestEntry = files.find((f) => f.role === "manifest")!;
    const manifest = JSON.parse(await (await readPackageFile("proj-1", manifestEntry as never))!.text());
    expect(manifest.model.heads.map((h: { name: string }) => h.name)).toEqual(["species", "width"]);
    const page = await (await readPackageFile("proj-1", files.find((f) => f.role === "browserDemo") as never))!.text();
    // The page is the deployment module's web app, and its signature lists both outputs, each read by its own task.
    expect(page).toContain("DLWAY.mountApp");
    expect(manifest.page).toMatchObject({ kind: "dlway-web-app" });
    const bundle = JSON.parse(JSON.parse(page.match(/var files = (\{[\s\S]*?\});\nvar binary/)![1])["dlway.json"]);
    expect(bundle.signature.outputs.map((o: { kind: string; name: string }) => [o.name, o.kind])).toEqual([["species", "classes"], ["width", "number"]]);
  });

  it("fails the package when one of the outputs gives an answer that isn't a finite number", async () => {
    const env = await freshEnv();
    const { trained } = await setup(env);
    const { buildPackageAdapter } = await import("../../../lib/pipelines/adapters/buildPackageAdapter");
    const broken = fakeWorkerFactory((m) => {
      const { headIndex } = m.payload as { headIndex: number };
      return [{ type: "metrics", metrics: { kind: "predictions", predictions: [headIndex === 0 ? [1, 0, 0] : [Number.NaN]] } }, { type: "done" }];
    });
    const packaged = await buildPackageAdapter.execute(ctxFor({ projectId: "proj-1", targets: ["modelFile"], smokeCheck: true } as never, { model: trained.outputs.model }, { runtimeServices: { tfjsWorkerFactory: broken.factory } }));
    expect(packaged.ok).toBe(false);
    expect(packaged.reason).toContain("Smoke check failed");
    expect(packaged.reason).toContain("width:");
  });

  const tuneConfig = { projectId: "proj-1", epochs: 2, batchSize: 8, learningRate: 0.001, trainableLayers: 0 };
  const tuneWorker = (m: Record<string, unknown>): Reply[] => [
    { type: "metrics", metrics: { kind: "fineTune", epoch: 1, totalEpochs: 2, loss: 0.9 } },
    { type: "metrics", metrics: { kind: "fineTune", epoch: 2, totalEpochs: 2, loss: 0.5 } },
    ...(m.captureModelArtifacts ? [{ type: "model-artifact", name: "iris-multi (tuned)", artifact: { ...multiArtifact(), modelName: "iris-multi (tuned)" } }] : []),
    { type: "done" },
  ];

  it("fine-tunes a model with several outputs on all of them: each is fitted against its own column, and the new model records them", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const { fineTuneModelAdapter } = await import("../../../lib/pipelines/adapters/fineTuneModelAdapter");
    const worker = fakeWorkerFactory(tuneWorker);
    const tuned = await fineTuneModelAdapter.execute(ctxFor(tuneConfig as never, { model: trained.outputs.model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory } }));
    expect(tuned.ok).toBe(true);
    expect(tuned.diagnostics[0]).toContain("(2 outputs)");
    const run = worker.workers[0].runs[0] as { code: string; payload: { rows: Record<string, unknown>[]; valRows: Record<string, unknown>[] } };
    expect(run.code).toContain('loss: { "species": "categoricalCrossentropy", "width": "meanSquaredError" }');
    expect(run.code).toContain("const HEADS = ");
    expect(run.code).toContain("Object.values(ys).forEach");
    expect(run.code).toContain('"heads":[{"name":"species"'); // the new model is saved with its outputs
    // every row carries the feature and both targets
    expect(Object.keys(run.payload.rows[0]).sort()).toEqual(["sepal_length", "sepal_width", "species"]);
    const asset = env.projectStore.getAsset(tuned.outputs.model.assetId!, "proj-1")!;
    expect(asset.metadata.heads).toEqual([
      { name: "species", targetColumn: "species", taskType: "classification" },
      { name: "width", targetColumn: "sepal_width", taskType: "regression" },
    ]);
    expect(asset.metadata).toMatchObject({ fineTunedFrom: trained.outputs.model.assetId, targetColumn: "species" });
    const stored = await env.modelStore.loadModelArtifact("proj-1", asset.metadata.hash as string);
    expect(stored?.heads).toHaveLength(2);
    // and the tuned model is scored like any other multi-output one
    const scoring = fakeWorkerFactory(multiPredictWorker());
    const evaluated = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, head: "width" }, { model: tuned.outputs.model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: scoring.factory }, nodeId: "eval-tuned" }));
    expect(evaluated.ok).toBe(true);
    expect((scoring.workers[0].runs[0] as { payload: { headIndex: number } }).payload.headIndex).toBe(1);
  });

  it("leaves out a row when any output has no target for it, and refuses a target column setting that can't apply", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const { fineTuneModelAdapter } = await import("../../../lib/pipelines/adapters/fineTuneModelAdapter");
    const refused = await fineTuneModelAdapter.execute(ctxFor({ ...tuneConfig, targetColumn: "species" } as never, { model: trained.outputs.model, data: partitions }, { nodeId: "tune-target" }));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("2 outputs, each with its own target column");
    const tuned = await fineTuneModelAdapter.execute(ctxFor(tuneConfig as never, { model: trained.outputs.model, data: partitions }, { nodeId: "tune-plain", runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(tuneWorker).factory } }));
    expect(tuned.ok).toBe(true);
  });

  it("fails, rather than register a model nothing can score, when the tuned file doesn't say what its outputs are", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const { fineTuneModelAdapter } = await import("../../../lib/pipelines/adapters/fineTuneModelAdapter");
    const noHeads = fakeWorkerFactory((m) => tuneWorker(m).map((r) => (r.type === "model-artifact" ? { ...r, artifact: { ...multiArtifact(false), modelName: "x" } } : r)));
    const tuned = await fineTuneModelAdapter.execute(ctxFor(tuneConfig as never, { model: trained.outputs.model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: noHeads.factory } }));
    expect(tuned.ok).toBe(false);
    expect(tuned.reason).toContain("didn't record its outputs");
  });
});

describe("choosing an output of a model", () => {
  const artifact = (heads?: unknown, extra: Record<string, unknown> = {}): ModelArtifactFile =>
    ({ formatVersion: 1, kind: "model", modelName: "m", savedAt: "", framework: "tfjs", modality: { input: "tabular", output: "classification" }, inputShape: [2], topology: {}, weightSpecs: [], weightDataBase64: "", ...(heads ? { heads } : {}), ...extra }) as ModelArtifactFile;
  const heads = [
    { name: "a", targetColumn: "x", taskType: "classification", classNames: ["p", "q"] },
    { name: "b", targetColumn: "y", taskType: "regression" },
  ];

  it("takes the first output when none is named, and the named one otherwise", async () => {
    const { resolveModelHead } = await import("../../../lib/ml/modelHeads");
    expect(resolveModelHead({ artifact: artifact(heads), metadata: {}, modelName: "m" })).toMatchObject({ ok: true, head: { index: 0, name: "a", targetColumn: "x", multi: true, classNames: ["p", "q"] } });
    expect(resolveModelHead({ artifact: artifact(heads), metadata: {}, modelName: "m", headName: "b" })).toMatchObject({ ok: true, head: { index: 1, name: "b", taskType: "regression", multi: true } });
    expect(resolveModelHead({ artifact: artifact(heads), metadata: {}, modelName: "m", headName: "zzz" })).toMatchObject({ ok: false });
  });

  it("describes a single-output model from what its asset and file record, exactly as before", async () => {
    const { resolveModelHead } = await import("../../../lib/ml/modelHeads");
    const single = resolveModelHead({ artifact: artifact(undefined, { classNames: ["u", "v", "w"] }), metadata: { targetColumn: "t", taskType: "classification" }, modelName: "m" });
    expect(single).toMatchObject({ ok: true, head: { index: 0, name: null, targetColumn: "t", taskType: "classification", classNames: ["u", "v", "w"], multi: false } });
    expect(resolveModelHead({ artifact: artifact(undefined, { modality: { input: "tabular", output: "regression" } }), metadata: {}, modelName: "m" })).toMatchObject({ ok: true, head: { taskType: "regression" } });
    expect(resolveModelHead({ artifact: artifact(), metadata: {}, modelName: "m" })).toMatchObject({ ok: false }); // classes unknown
  });

  it("refuses to compare an evaluation of one output with an evaluation of another", async () => {
    const { baselineIncompatibility } = await import("../../../lib/ml/qualityGate");
    const metrics = { kind: "regression" as const, total: 3, mae: 0, mse: 0, rmse: 0, r2: null };
    const gate = (a?: string, b?: string) => baselineIncompatibility({ conditions: [], metrics, cohort: { head: a }, baseline: { metrics, cohort: { head: b } } });
    expect(gate("a", "b")).toContain("measure different outputs");
    expect(gate("a", "a")).toBeNull();
    expect(gate(undefined, undefined)).toBeNull();
    expect(gate("a", undefined)).toContain("different outputs");
  });
});

// ── Images ───────────────────────────────────────────────────────────────────────────────────

describe("image models: plan, train, evaluate and predict from a manifest of images", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const classes = ["blue", "green", "red"];
  /** A manifest: one row per image, `media_ref` naming its file; 10 images per class. */
  function manifestCsv(options: { blankRef?: boolean } = {}): string {
    const rows = ["sample_id,media_ref,file_name,folder,size_bytes,width,height,label"];
    classes.forEach((label, c) => {
      for (let j = 0; j < 10; j++) rows.push(`${label}-${j},${options.blankRef && c === 0 && j === 0 ? "" : `ref-${label}-${j}`},${label}-${j}.png,${label},120,16,16,${label}`);
    });
    return rows.join("\n");
  }

  const imageGraph: SavedModelGraph = {
    nodes: [
      { id: "in", type: "input", x: 0, y: 0, config: { shape: "16,16,3" } },
      { id: "flat", type: "flatten", x: 0, y: 0, config: {} },
      { id: "last", type: "dense", x: 0, y: 0, config: { units: 3, activation: "softmax" } },
      { id: "out", type: "output", x: 0, y: 0, config: { name: "label", targetColumn: "label", taskType: "classification" } },
    ],
    connections: [
      { id: "c1", fromNode: "in", fromPort: 0, toNode: "flat", toPort: 0 },
      { id: "c2", fromNode: "flat", fromPort: 0, toNode: "last", toPort: 0 },
      { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
    ],
    training: { modelName: "pixel-net", epochs: 2, batchSize: 8 },
  };

  const imageArtifact = (): ModelArtifactFile => ({
    formatVersion: 1, kind: "model", modelName: "pixel-net", savedAt: new Date(0).toISOString(), framework: "tfjs",
    modality: { input: "image", output: "classification" }, inputShape: [16, 16, 3], classNames: classes,
    topology: { marker: "image" }, weightSpecs: [], weightDataBase64: "",
  });

  const imageTrainingWorker = () => (m: Record<string, unknown>): Reply[] => [
    { type: "metrics", metrics: { kind: "epoch", epoch: 1, totalEpochs: 2, loss: 1, accuracy: 0.5 } },
    { type: "metrics", metrics: { kind: "epoch", epoch: 2, totalEpochs: 2, loss: 0.4, accuracy: 0.9 } },
    ...(m.captureModelArtifacts ? [{ type: "model-artifact", name: "pixel-net", artifact: imageArtifact() }] : []),
    { type: "done" },
  ];

  /** Says the class named in each image's reference, the way a model that had learned the colours would. */
  const imagePredictWorker = (confuseGreen = false) => (m: Record<string, unknown>): Reply[] => {
    const { refs } = m.payload as { refs: string[] };
    const predictions = refs.map((ref) => {
      const label = ref.replace("ref-", "").replace(/-\d+$/, "");
      const named = confuseGreen && label === "green" ? "red" : label;
      return classes.map((c) => (c === named ? 1 : 0));
    });
    return [{ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions } }, { type: "done" }];
  };

  async function setup(env: Env, csv = manifestCsv()) {
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "shapes", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id, csv);
    const split = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, stratifyColumn: "label" }, { data: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id } }));
    const partitions = split.outputs.partitions;
    const graph = env.projectStore.upsertAsset({ type: "modelGraph", name: "Pixel net", module: "modelBuilder", status: "ready", metadata: { graph: imageGraph } }, "proj-1")!;
    const training = fakeWorkerFactory(imageTrainingWorker());
    const trained = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graph.id }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: training.factory } }),
    );
    return { dataset, version, partitions, graph, trained, training };
  }

  it("trains on the images of a manifest: the worker is told which project holds the files, and no feature columns are needed", async () => {
    const env = await freshEnv();
    const { trained, training } = await setup(env);
    expect(trained.ok).toBe(true);
    const run = training.workers[0].runs[0] as { code: string; payload: { hubData: Record<string, unknown>[] } };
    expect(run.code.startsWith('globalThis.__dlwayProjectId = "proj-1";')).toBe(true); // how the worker finds an image's file from its media_ref
    expect(run.code).toContain("dlway.loadImageTensor(r.media_ref");
    expect(run.code).toContain("const IMG_HEIGHT = 16;");
    expect(run.payload.hubData).toHaveLength(30);
    const asset = env.projectStore.getAsset(trained.outputs.model.assetId!, "proj-1")!;
    expect(asset.metadata).toMatchObject({ storage: "browser", targetColumn: "label", taskType: "classification", classNames: classes });
    expect(asset.metadata.featureNames).toBeUndefined();
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(1);
  });

  it("evaluates on the test images: each row's file is named to the worker, and the metrics are the usual ones", async () => {
    const env = await freshEnv();
    const { partitions, trained } = await setup(env);
    const worker = fakeWorkerFactory(imagePredictWorker(true)); // green images are taken for red
    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model: trained.outputs.model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory } }));
    expect(result.ok).toBe(true);
    const payload = (worker.workers[0].runs[0] as { payload: { refs: string[]; projectId: string; artifact: ModelArtifactFile } }).payload;
    expect(payload.projectId).toBe("proj-1");
    expect(payload.refs).toHaveLength(3); // the 3 test images, one per class
    expect(payload.refs.every((r) => r.startsWith("ref-"))).toBe(true);
    expect(payload.artifact.modality.input).toBe("image");
    const evaluation = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    const metrics = evaluation.metadata.metrics as { accuracy: number; confusion: number[][] };
    expect(metrics.accuracy).toBeCloseTo(2 / 3);
    expect(metrics.confusion).toEqual([[1, 0, 0], [0, 0, 1], [0, 0, 1]]); // the green one went to red
    expect(evaluation.metadata.rows).toMatchObject({ scored: 3, excludedNoImage: 0 });
  });

  it("counts an image row with no file named instead of scoring it, and refuses data that isn't a manifest", async () => {
    const env = await freshEnv();
    const { trained, dataset } = await setup(env);
    const blank = await addCsvVersion(env, dataset.id, manifestCsv({ blankRef: true }));
    const split = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, stratifyColumn: "label", trainFraction: 0.2, valFraction: 0.2 }, { data: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: blank.id } }, { nodeId: "split-2" }));
    const worker = fakeWorkerFactory(imagePredictWorker());
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory };
    const scored = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model: trained.outputs.model, data: split.outputs.partitions }, { runtimeServices, nodeId: "eval-blank" }));
    expect(scored.ok).toBe(true);
    const rows = env.projectStore.getAsset(scored.outputs.metrics.assetId!, "proj-1")!.metadata.rows as { scored: number; excludedNoImage: number };
    // every test-partition row is either scored or counted as having no image — none quietly disappears
    const testRows = (await readCsv(env, split.outputs.partitions.versionId!)).slice(1).filter((line) => line.endsWith(",test")).length;
    expect(typeof rows.excludedNoImage).toBe("number");
    expect(rows.scored + rows.excludedNoImage).toBe(testRows);

    const plain = await env.useDatasetStore.getState().addDataset({ name: "plain", kind: "tabular", origin: "data_hub" });
    const plainVersion = await addCsvVersion(env, plain.id, "a,label,split\n1,red,test\n2,blue,test");
    const refused = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model: trained.outputs.model, data: { kind: "DatasetPartitions", projectId: "proj-1", assetId: plain.id, versionId: plainVersion.id } }, { runtimeServices, nodeId: "eval-plain" }));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain('no "media_ref" column');
  });

  it("adds a prediction for each image, and leaves a row that names no image unscored", async () => {
    const env = await freshEnv();
    const { trained, dataset } = await setup(env);
    const { batchPredictAdapter } = await import("../../../lib/pipelines/adapters/batchPredictAdapter");
    const blank = await addCsvVersion(env, dataset.id, manifestCsv({ blankRef: true }));
    const worker = fakeWorkerFactory(imagePredictWorker());
    const result = await batchPredictAdapter.execute(
      ctxFor({ projectId: "proj-1", includeProbabilities: false }, { model: trained.outputs.model, data: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: blank.id } }, { nodeId: "predict-images", runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory } }),
    );
    expect(result.ok).toBe(true);
    const payload = (worker.workers[0].runs[0] as { payload: { refs: string[]; batchSize: number } }).payload;
    expect(payload.refs).toHaveLength(29); // one row names no image
    expect(payload.batchSize).toBe(32); // images go through in small batches
    const [header, ...body] = (await readCsv(env, result.outputs.predictions.versionId!)).map((l) => l.split(","));
    const predictionAt = header.indexOf("prediction");
    const statusAt = header.indexOf("prediction_status");
    expect(body[0][predictionAt]).toBe(""); // the blank one
    expect(body[0][statusAt]).not.toBe("ok");
    expect(body[1][predictionAt]).toBe("blue");
    expect(result.diagnostics[0]).toContain("1 left unscored for having no image");
  });
});

describe("image models with a number, or several outputs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const classes = ["blue", "green", "red"];
  /** The number each image carries: 10 per class, so 0-9 for blue, 10-19 for green, 20-29 for red. */
  const ageOf = (ref: string) => {
    const [, label, j] = /^ref-(\w+)-(\d+)$/.exec(ref)!;
    return classes.indexOf(label) * 10 + Number(j);
  };
  function manifestCsv(): string {
    const rows = ["sample_id,media_ref,file_name,folder,size_bytes,width,height,label,age"];
    classes.forEach((label) => {
      for (let j = 0; j < 10; j++) rows.push(`${label}-${j},ref-${label}-${j},${label}-${j}.png,${label},120,16,16,${label},${ageOf(`ref-${label}-${j}`)}`);
    });
    return rows.join("\n");
  }
  const output = (id: string, name: string, targetColumn: string, taskType: string) => ({ id, type: "output", x: 0, y: 0, config: { name, targetColumn, taskType } }) as BuilderNodeData;
  const graphOf = (outputs: BuilderNodeData[], lastUnits: number): SavedModelGraph => ({
    nodes: [
      { id: "in", type: "input", x: 0, y: 0, config: { shape: "16,16,3" } },
      { id: "flat", type: "flatten", x: 0, y: 0, config: {} },
      { id: "last", type: "dense", x: 0, y: 0, config: { units: lastUnits, activation: lastUnits === 1 ? "linear" : "softmax" } },
      ...outputs,
    ],
    connections: [
      { id: "c1", fromNode: "in", fromPort: 0, toNode: "flat", toPort: 0 },
      { id: "c2", fromNode: "flat", fromPort: 0, toNode: "last", toPort: 0 },
      ...outputs.map((o, i) => ({ id: `co${i}`, fromNode: "last", fromPort: 0, toNode: o.id, toPort: 0 })),
    ],
    training: { modelName: "pets-net", epochs: 2, batchSize: 8 },
  });
  const heads = [
    { name: "label", targetColumn: "label", taskType: "classification" as const, classNames: classes },
    { name: "age", targetColumn: "age", taskType: "regression" as const },
  ];
  /** The trained file: the outputs it was built with, in the order the generated code lists them. */
  const artifactFor = (code: string, wanted: typeof heads): ModelArtifactFile => {
    const order = /outputs: \[([^\]]+)\]/.exec(code)?.[1].split(",").map((s) => s.trim().replace("__out_", ""));
    const ordered = order ? order.map((name) => wanted.find((h) => h.name === name)!) : wanted;
    return {
      formatVersion: 1, kind: "model", modelName: "pets-net", savedAt: new Date(0).toISOString(), framework: "tfjs",
      modality: { input: "image", output: ordered.length > 1 ? "unknown" : ordered[0].taskType }, inputShape: [16, 16, 3],
      ...(ordered.length > 1 ? { heads: ordered } : ordered[0].taskType === "regression" ? {} : { classNames: classes }),
      topology: { marker: "pets" }, weightSpecs: [], weightDataBase64: "",
    } as ModelArtifactFile;
  };
  const trainingWorker = (wanted: typeof heads) => (m: Record<string, unknown>): Reply[] => [
    { type: "metrics", metrics: { kind: "epoch", epoch: 2, totalEpochs: 2, loss: 0.4 } },
    ...(m.captureModelArtifacts ? [{ type: "model-artifact", name: "pets-net", artifact: artifactFor(String(m.code), wanted) }] : []),
    { type: "done" },
  ];
  /** Says each image's class from its reference, or its number plus one, for whichever output the step asked for. */
  const predictWorker = (order: string[]) => (m: Record<string, unknown>): Reply[] => {
    const { refs, headIndex } = m.payload as { refs: string[]; headIndex: number };
    const name = order[headIndex] ?? order[0];
    const predictions = refs.map((ref) => (name === "age" ? [ageOf(ref) + 1] : classes.map((c) => (ref.startsWith(`ref-${c}-`) ? 1 : 0))));
    return [{ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions } }, { type: "done" }];
  };

  async function setup(env: Env, outputs: BuilderNodeData[], lastUnits: number, wanted: typeof heads) {
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "pets", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id, manifestCsv());
    const split = await env.splitDatasetAdapter.execute(ctxFor({ ...splitConfig, stratifyColumn: "label" }, { data: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id } }));
    const partitions = split.outputs.partitions;
    const graph = env.projectStore.upsertAsset({ type: "modelGraph", name: "Pets", module: "modelBuilder", status: "ready", metadata: { graph: graphOf(outputs, lastUnits) } }, "proj-1")!;
    const training = fakeWorkerFactory(trainingWorker(wanted));
    const trained = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graph.id }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: training.factory } }),
    );
    return { partitions, trained, training };
  }

  it("trains on the images to predict a number: no classes are recorded, and the evaluation reports regression metrics", async () => {
    const env = await freshEnv();
    const { partitions, trained, training } = await setup(env, [output("out", "age", "age", "regression")], 1, [heads[1]]);
    expect(trained.ok).toBe(true);
    const run = training.workers[0].runs[0] as { code: string; payload: { hubData: Record<string, unknown>[] } };
    expect(run.code).toContain('Number(r["age"])');
    expect(run.code).toContain("dlway.loadImageTensor(r.media_ref");
    const asset = env.projectStore.getAsset(trained.outputs.model.assetId!, "proj-1")!;
    expect(asset.metadata).toMatchObject({ targetColumn: "age", taskType: "regression" });
    expect(asset.metadata.classNames).toBeUndefined();

    const worker = fakeWorkerFactory(predictWorker(["age"]));
    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model: trained.outputs.model, data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory } }));
    expect(result.ok).toBe(true);
    const payload = (worker.workers[0].runs[0] as { payload: { refs: string[]; projectId: string } }).payload;
    expect(payload.projectId).toBe("proj-1");
    expect(payload.refs.length).toBeGreaterThan(0); // the test images, named one by one
    const metrics = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!.metadata.metrics as { kind: string; mae: number; rmse: number };
    expect(metrics.kind).toBe("regression");
    expect(metrics.mae).toBeCloseTo(1);
    expect(metrics.rmse).toBeCloseTo(1);
  });

  it("adds a number for each image with Batch predict", async () => {
    const env = await freshEnv();
    const { trained } = await setup(env, [output("out", "age", "age", "regression")], 1, [heads[1]]);
    const { batchPredictAdapter } = await import("../../../lib/pipelines/adapters/batchPredictAdapter");
    const rows = await env.useDatasetStore.getState().addDataset({ name: "to-score", kind: "tabular", origin: "data_hub" });
    const scoreVersion = await addCsvVersion(env, rows.id, manifestCsv());
    const worker = fakeWorkerFactory(predictWorker(["age"]));
    const result = await batchPredictAdapter.execute(
      ctxFor({ projectId: "proj-1", includeProbabilities: false }, { model: trained.outputs.model, data: { kind: "Dataset", projectId: "proj-1", assetId: rows.id, versionId: scoreVersion.id } }, { nodeId: "predict-age", runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory } }),
    );
    expect(result.ok).toBe(true);
    const [header, ...body] = (await readCsv(env, result.outputs.predictions.versionId!)).map((l) => l.split(","));
    const at = header.indexOf("prediction");
    expect(at).toBeGreaterThan(-1);
    expect(Number(body[0][at])).toBeCloseTo(ageOf("ref-blue-0") + 1);
    expect(Number(body[body.length - 1][at])).toBeCloseTo(ageOf("ref-red-9") + 1);
  });

  it("trains one model on the images for a class and a number together, and scores either output", async () => {
    const env = await freshEnv();
    const outputs = [output("o1", "label", "label", "classification"), output("o2", "age", "age", "regression")];
    const { partitions, trained, training } = await setup(env, outputs, 3, heads);
    expect(trained.ok).toBe(true);
    const run = training.workers[0].runs[0] as { code: string };
    expect(run.code).toContain("tf.model({ inputs: __input, outputs: [");
    expect(run.code).toContain("dlway.loadImageTensor(r.media_ref");
    expect(run.code).toContain("const ys = {");
    const asset = env.projectStore.getAsset(trained.outputs.model.assetId!, "proj-1")!;
    const recorded = (asset.metadata.heads as { name: string }[]).map((h) => h.name);
    expect(recorded.slice().sort()).toEqual(["age", "label"]);

    const worker = fakeWorkerFactory(predictWorker(recorded));
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: worker.factory };
    const asClass = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, head: "label" }, { model: trained.outputs.model, data: partitions }, { runtimeServices, nodeId: "eval-label" }));
    expect(asClass.ok).toBe(true);
    expect((env.projectStore.getAsset(asClass.outputs.metrics.assetId!, "proj-1")!.metadata.metrics as { accuracy: number }).accuracy).toBe(1);
    const asNumber = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, head: "age" }, { model: trained.outputs.model, data: partitions }, { runtimeServices, nodeId: "eval-age" }));
    expect(asNumber.ok).toBe(true);
    const numberEval = env.projectStore.getAsset(asNumber.outputs.metrics.assetId!, "proj-1")!;
    expect(numberEval.name).toBe("pets-net [age]: test evaluation");
    expect((numberEval.metadata.metrics as { kind: string; rmse: number }).rmse).toBeCloseTo(1);
    // each request named the output it wanted, by position in the model
    const asked = worker.workers.map((w) => (w.runs[0] as { payload: { headIndex: number } }).payload.headIndex);
    expect(asked).toEqual([recorded.indexOf("label"), recorded.indexOf("age")]);
  });
});

describe("planning image training", () => {
  const headers = ["sample_id", "media_ref", "width", "height", "label", "split"];
  const record = (label: string, split: string, i: number) => ({ sample_id: `${label}-${i}`, media_ref: `ref-${label}-${i}`, width: 16, height: 16, label, split });
  const records = ["a", "b"].flatMap((label) => [record(label, "train", 1), record(label, "train", 2), record(label, "val", 3)]);
  const dataset = (): BoundDataset => ({ name: "shapes", headers, rows: [], records });
  const graph = (target = "label", taskType = "classification", shape = "16,16,3", extra: BuilderNodeData[] = []): SavedModelGraph => ({
    nodes: [
      { id: "in", type: "input", x: 0, y: 0, config: { shape } },
      { id: "flat", type: "flatten", x: 0, y: 0, config: {} },
      { id: "last", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
      { id: "out", type: "output", x: 0, y: 0, config: { name: "label", targetColumn: target, taskType } },
      ...extra,
    ],
    connections: [
      { id: "c1", fromNode: "in", fromPort: 0, toNode: "flat", toPort: 0 },
      { id: "c2", fromNode: "flat", fromPort: 0, toNode: "last", toPort: 0 },
      { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
    ],
    training: { modelName: "pixel-net", epochs: 2, batchSize: 4 },
  });

  it("plans a manifest: no feature columns, the image shape from the Input node, and the project for the worker", async () => {
    const { planTraining } = await import("../../../lib/pipelines/ml/trainingPlan");
    const planned = await planTraining({ graph: graph(), dataset: dataset(), projectId: "proj-9" });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.plan.featureNames).toEqual([]);
    expect(planned.plan.classNames).toEqual(["a", "b"]);
    expect(planned.plan.code.startsWith('globalThis.__dlwayProjectId = "proj-9";\nconst hubData')).toBe(true);
    expect(planned.plan.code).toContain("const IMG_HEIGHT = 16;");
    expect(planned.plan.warnings).toEqual([]);
  });

  it("resizes to the images' own size, and says so, when the Input node's shape isn't height, width and channels", async () => {
    const { planTraining } = await import("../../../lib/pipelines/ml/trainingPlan");
    const planned = await planTraining({ graph: graph("label", "classification", "784"), dataset: dataset(), projectId: "proj-9" });
    expect(planned.ok).toBe(true);
    if (planned.ok) {
      expect(planned.plan.warnings[0]).toContain("resized to 16×16×3");
      expect(planned.plan.code).toContain("const IMG_HEIGHT = 16;");
    }
  });

  it("refuses a target that names the image, a text column as a number, and a missing project; plans a second Output", async () => {
    const { planTraining } = await import("../../../lib/pipelines/ml/trainingPlan");
    const ref = await planTraining({ graph: graph("media_ref"), dataset: dataset(), projectId: "p" });
    expect(ref.ok).toBe(false);
    if (!ref.ok) expect(ref.message).toContain("names each image");
    const text = await planTraining({ graph: graph("label", "regression"), dataset: dataset(), projectId: "p" });
    expect(text.ok).toBe(false);
    if (!text.ok) expect(text.message).toContain("isn't numeric");
    const several = await planTraining({ graph: graph("label", "classification", "16,16,3", [{ id: "out2", type: "output", x: 0, y: 0, config: { name: "w", targetColumn: "width", taskType: "regression" } }]), dataset: dataset(), projectId: "p" });
    expect(several.ok).toBe(true);
    if (several.ok) expect(several.plan.heads.map((h) => h.name).sort()).toEqual(["label", "w"]);
    const noProject = await planTraining({ graph: graph(), dataset: dataset() });
    expect(noProject.ok).toBe(false);
    if (!noProject.ok) expect(noProject.message).toContain("which project");
  });
});
