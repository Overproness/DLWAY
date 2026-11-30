// ml.trainClassical: Split -> classical model -> metrics, through the real adapters, the real classical code generator
// and a fake DuckDB engine and TF.js worker (neither can run under Vitest's Node). The promises: only train rows fit
// the model and only the chosen partition scores it; the target is never guessed; the metrics a script reports become
// the same metrics an Evaluate step makes (so a gate can read them); and a graph that can't be scored is refused.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";
import { metricsFromClassicalPayload } from "../../../lib/pipelines/adapters/trainClassicalAdapter";

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number)[][] }>();
  const cell = (s: string): string | number => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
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
  const { splitDatasetAdapter } = await import("../../../lib/pipelines/adapters/splitDatasetAdapter");
  const { trainClassicalAdapter } = await import("../../../lib/pipelines/adapters/trainClassicalAdapter");
  const { qualityGateAdapter } = await import("../../../lib/pipelines/adapters/qualityGateAdapter");
  const { nodeFromAsset } = await import("../../../lib/pipelines/operations/nodeFromAsset");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, splitDatasetAdapter, trainClassicalAdapter, qualityGateAdapter, nodeFromAsset };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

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
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 30, columnCount: 3 } });
}

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, extra: Partial<ExecuteContext<T>> = {}): ExecuteContext<T> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine() }, ...extra };
}

const splitConfig = { projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "stratified" as const, randomSeed: 42, stratifyColumn: "species" };

const treeGraph = (output: Record<string, string | number> | null = { targetColumn: "species", taskType: "classification" }): SavedModelGraph => ({
  nodes: [{ id: "tree", type: "decision_tree", x: 0, y: 0, config: { algorithm: "id3", maxDepth: 4 } }, ...(output ? [{ id: "out", type: "output", x: 0, y: 0, config: output }] : [])],
  connections: [],
});

const classes = ["setosa", "versicolor", "virginica"];
/** A script that got 2 of the 3 test rows right: one setosa and one virginica correct, a versicolor called virginica. */
const classificationPayload = {
  kind: "classification",
  algorithm: "decision_tree_id3",
  classes,
  confusionMatrix: [[1, 0, 0], [0, 0, 1], [0, 0, 1]],
  featureHeaders: ["sepal_length", "sepal_width"],
  featureImportance: [{ feature: "sepal_length", importance: 1 }, { feature: "sepal_width", importance: 0 }],
  tree: { huge: "structure that is not stored" },
};
const reporting = (payload: unknown = classificationPayload) => (): Reply[] => [{ type: "metrics", metrics: payload }, { type: "done" }];

describe("ml.trainClassical", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(env: Env, graph: SavedModelGraph = treeGraph(), mlSchema?: unknown) {
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "iris", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id, irisCsv());
    const input: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
    const split = await env.splitDatasetAdapter.execute(ctxFor(splitConfig, { data: input }));
    const partitions = split.outputs.partitions;
    if (mlSchema) await env.useDatasetStore.getState().setMLSchema(partitions.assetId!, mlSchema as never);
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Iris tree", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!;
    return { partitions, graphAsset };
  }

  const config = (graphAsset: { id: string }, evaluateOn: "test" | "val" = "test") => ({ projectId: "proj-1", modelGraphAssetId: graphAsset.id, evaluateOn });

  it("fits on the train rows, scores the test rows, and hands on standard metrics as a metric set", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env);
    const { factory, workers } = fakeWorkerFactory(reporting());
    const result = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const ref = result.outputs.metrics;
    expect(ref).toMatchObject({ kind: "MetricSet", producedByOperationId: "ml.trainClassical" });

    // What the worker received: train + test rows only (21 + 3), the validation rows are set aside.
    const run = workers[0].runs[0] as { code: string; payload: { hubData: Record<string, string | number>[]; dataHeaders: string[] } };
    expect(run.payload.hubData).toHaveLength(24);
    expect(new Set(run.payload.hubData.map((r) => r.split))).toEqual(new Set(["train", "test"]));
    expect(run.payload.dataHeaders).toEqual(["sepal_length", "sepal_width", "species", "split"]);
    expect(run.code).toContain("dlway.payload.hubData");
    expect(run.code).toContain('const targetHeader = "species"');
    expect(workers[0].terminated).toBe(true);

    const asset = env.projectStore.getAsset(ref.assetId!, "proj-1")!;
    expect(asset.type).toBe("evaluationRun");
    expect(asset.name).toBe("Iris tree: test evaluation");
    expect(asset.metadata).toMatchObject({ classical: true, partition: "test", taskType: "classification", targetColumn: "species", algorithm: "decision_tree_id3", rows: { trainedOn: 21, scored: 3 } });
    const metrics = asset.metadata.metrics as { kind: string; accuracy: number; total: number; confusion: number[][] };
    expect(metrics).toMatchObject({ kind: "classification", total: 3, confusion: [[1, 0, 0], [0, 0, 1], [0, 0, 1]] });
    expect(metrics.accuracy).toBeCloseTo(2 / 3);
    // Only the small summary is kept, not the tree itself.
    expect(asset.metadata.details).toEqual({ algorithm: "decision_tree_id3", featureHeaders: ["sepal_length", "sepal_width"], featureImportance: classificationPayload.featureImportance, classes });
    // The step also leaves a run, so Experiments lists it with the figures of the rows it was scored on.
    const [run1] = env.projectStore.getAssetsByType("trainingRun", "proj-1");
    expect(run1).toMatchObject({ module: "modelBuilder", metadata: { source: "pipeline", engine: "classical", kind: "train", algorithm: "decision_tree_id3", epochsCompleted: 0 } });
    expect((run1.metadata.metrics as Record<string, number>).testAccuracy).toBeCloseTo(2 / 3);
  });

  it("scores the validation rows instead when asked", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env);
    const { factory, workers } = fakeWorkerFactory(reporting());
    const result = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset, "val"), { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const run = workers[0].runs[0] as { payload: { hubData: Record<string, string | number>[] } };
    expect(run.payload.hubData).toHaveLength(27); // 21 train + 6 validation
    expect(new Set(run.payload.hubData.map((r) => r.split))).toEqual(new Set(["train", "val"]));
    expect(env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!.metadata.partition).toBe("val");
  });

  it("makes metrics a quality gate can judge, like any evaluation", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env);
    const { factory } = fakeWorkerFactory(reporting());
    const trained = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    const gate = (value: number) => env.qualityGateAdapter.execute(ctxFor({ projectId: "proj-1", conditions: [{ metric: "accuracy", op: ">=" as const, value, against: "threshold" as const }] }, { metrics: trained.outputs.metrics }));
    expect((await gate(0.6)).gate?.approved).toBe(true);
    expect((await gate(0.9)).gate?.approved).toBe(false);
  });

  it("scores a regression from the values it predicted", async () => {
    const env = await freshEnv();
    const graph: SavedModelGraph = { nodes: [{ id: "lin", type: "linear_regression", x: 0, y: 0, config: {} }, { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "sepal_width", taskType: "regression" } }], connections: [] };
    // The text column is set aside in the Schema Editor, as a person would before regressing on the numbers.
    const { partitions, graphAsset } = await setup(env, graph, { roles: [{ name: "species", role: "ignore" }], version: 1 });
    const payload = { kind: "regression", algorithm: "linear_regression", intercept: 1.5, coefficients: [0.5], featureHeaders: ["sepal_length"], actual: [3, 3, 3], predicted: [3.5, 2.5, 3] };
    const { factory } = fakeWorkerFactory(reporting(payload));
    const result = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const asset = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    expect(asset.metadata.taskType).toBe("regression");
    expect(asset.metadata.metrics).toMatchObject({ kind: "regression", total: 3, mae: 1 / 3 });
    expect(asset.metadata.details).toMatchObject({ intercept: 1.5, coefficients: [0.5] });
  });

  it("takes the target from the Schema Editor when the graph has no Output node, and never guesses the last column", async () => {
    const env = await freshEnv();
    const fromSchema = await setup(env, treeGraph(null), { roles: [{ name: "species", role: "target" }], version: 1 });
    const { factory, workers } = fakeWorkerFactory(reporting());
    const ok = await env.trainClassicalAdapter.execute(ctxFor(config(fromSchema.graphAsset), { data: fromSchema.partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(ok.ok).toBe(true);
    expect((workers[0].runs[0] as { code: string }).code).toContain('const targetHeader = "species"');

    const env2 = await freshEnv();
    const unset = await setup(env2, treeGraph(null));
    const refused = await env2.trainClassicalAdapter.execute(ctxFor(config(unset.graphAsset), { data: unset.partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(reporting()).factory } }));
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("Say what to predict");
    expect(refused.reason).toContain("split column");
  });

  it("refuses a neural-network graph, clustering, several algorithms, and an empty graph", async () => {
    const env = await freshEnv();
    const nn: SavedModelGraph = { nodes: [{ id: "d", type: "dense", x: 0, y: 0, config: { units: 3 } }], connections: [] };
    const kmeans: SavedModelGraph = { nodes: [{ id: "k", type: "kmeans", x: 0, y: 0, config: { k: 3 } }], connections: [] };
    const two: SavedModelGraph = { nodes: [{ id: "a", type: "decision_tree", x: 0, y: 0, config: {} }, { id: "b", type: "knn", x: 0, y: 0, config: {} }], connections: [] };
    const empty: SavedModelGraph = { nodes: [], connections: [] };
    const validateWith = async (graph: SavedModelGraph) => {
      const asset = env.projectStore.upsertAsset({ type: "modelGraph", name: "g", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!;
      return env.trainClassicalAdapter.validate(config(asset));
    };
    expect((await validateWith(nn)).issues[0].message).toContain("no classical-ML node");
    expect((await validateWith(kmeans)).issues[0].message).toContain("has no target column to score");
    expect((await validateWith(two)).issues[0].message).toContain("only one can be trained");
    expect((await validateWith(empty)).issues[0].message).toContain("empty");
    expect((await validateWith(treeGraph())).ok).toBe(true);
    expect((await env.trainClassicalAdapter.validate({ projectId: "proj-1", modelGraphAssetId: "", evaluateOn: "test" })).ok).toBe(false);
    expect((await env.trainClassicalAdapter.validate({ projectId: "proj-1", modelGraphAssetId: "x", evaluateOn: "holdout" as never })).ok).toBe(false);
  });

  it("says what is wrong with the data instead of training on it", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env);
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(reporting()).factory };

    // Not a split dataset.
    const plain = await env.useDatasetStore.getState().addDataset({ name: "plain", kind: "tabular", origin: "data_hub" });
    const plainVersion = await addCsvVersion(env, plain.id, irisCsv());
    const notSplit = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: { kind: "Dataset", projectId: "proj-1", assetId: plain.id, versionId: plainVersion.id } }, { runtimeServices }));
    expect(notSplit.reason).toContain('no "split" column');

    // A target that isn't in the data.
    const wrongTarget = env.projectStore.upsertAsset({ type: "modelGraph", name: "wrong", module: "modelBuilder", status: "ready", metadata: { graph: treeGraph({ targetColumn: "nope", taskType: "classification" }) } }, "proj-1")!;
    const missing = await env.trainClassicalAdapter.execute(ctxFor(config(wrongTarget), { data: partitions }, { runtimeServices }));
    expect(missing.reason).toContain('target column "nope" isn\'t in the data');

    // A text feature would silently become zeros.
    const withText = await env.useDatasetStore.getState().addDataset({ name: "texty", kind: "tabular", origin: "data_hub" });
    const textVersion = await addCsvVersion(env, withText.id, ["sepal_length,note,species,split", ...Array.from({ length: 10 }, (_, i) => `${i},words,${i % 2 ? "a" : "b"},${i < 6 ? "train" : "test"}`)].join("\n"));
    const text = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: { kind: "DatasetPartitions", projectId: "proj-1", assetId: withText.id, versionId: textVersion.id } }, { runtimeServices }));
    expect(text.reason).toContain('Feature column "note" isn\'t numeric');

    // No validation rows to score on.
    const noVal = await env.useDatasetStore.getState().addDataset({ name: "noval", kind: "tabular", origin: "data_hub" });
    const noValVersion = await addCsvVersion(env, noVal.id, ["sepal_length,species,split", ...Array.from({ length: 10 }, (_, i) => `${i},${i % 2 ? "a" : "b"},${i < 7 ? "train" : "test"}`)].join("\n"));
    const none = await env.trainClassicalAdapter.execute(ctxFor(config(graphAsset, "val"), { data: { kind: "DatasetPartitions", projectId: "proj-1", assetId: noVal.id, versionId: noValVersion.id } }, { runtimeServices }));
    expect(none.reason).toContain('no "val" rows to score on');
  });

  it("fails clearly when the script errors, reports nothing, or reports something it can't score", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env);
    const run = (replies: () => Reply[]) => env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorkerFactory(replies).factory } }));
    const crashed = await run(() => [{ type: "run-error", text: "ReferenceError: x is not defined" }, { type: "done" }]);
    expect(crashed.reason).toContain("Training failed");
    expect(crashed.reason).toContain("ReferenceError");
    expect((await run(() => [{ type: "done" }])).reason).toContain("without reporting any results");
    expect((await run(() => [{ type: "metrics", metrics: { kind: "classification", algorithm: "x", classes } }, { type: "done" }])).reason).toContain("confusion matrix");
  });

  it("can be cancelled while it trains, and stops its worker", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env);
    const { factory, workers } = fakeWorkerFactory(() => "hang");
    const controller = new AbortController();
    const pending = env.trainClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory }, cancellationSignal: controller.signal }));
    await vi.waitFor(() => expect(workers[0]?.runs.length).toBe(1));
    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({ ok: false, reason: "Cancelled." });
    expect(workers[0].terminated).toBe(true);
  });

  it("is what dropping a classical graph on the canvas makes, and a neural-network graph still makes Train Model", async () => {
    const env = await freshEnv();
    const classical = env.projectStore.upsertAsset({ type: "modelGraph", name: "tree", module: "modelBuilder", status: "ready", metadata: { graph: treeGraph() } }, "proj-1")!;
    const nn = env.projectStore.upsertAsset({ type: "modelGraph", name: "net", module: "modelBuilder", status: "ready", metadata: { graph: { nodes: [{ id: "d", type: "dense", x: 0, y: 0, config: {} }], connections: [] } } }, "proj-1")!;
    expect(await env.nodeFromAsset("proj-1", "modelGraph", classical.id)).toEqual({ operationId: "ml.trainClassical", config: { projectId: "proj-1", modelGraphAssetId: classical.id, evaluateOn: "test" } });
    expect(await env.nodeFromAsset("proj-1", "modelGraph", nn.id)).toEqual({ operationId: "ml.trainModelGraph", config: { projectId: "proj-1", modelGraphAssetId: nn.id } });
  });
});

describe("what a classical script reports, as metrics", () => {
  it("reads a multi-class matrix and a binary one given as counts", () => {
    const multi = metricsFromClassicalPayload(classificationPayload);
    expect(multi.ok && multi.metrics.kind === "classification" && multi.metrics.total).toBe(3);

    // tn = 3, fp = 1, fn = 2, tp = 4 for classes [neg, pos].
    const binary = metricsFromClassicalPayload({ kind: "classification", algorithm: "logistic_regression", classes: ["neg", "pos"], confusionMatrix: { tp: 4, tn: 3, fp: 1, fn: 2 } });
    expect(binary.ok && binary.metrics.kind === "classification" && binary.metrics.confusion).toEqual([[3, 1], [2, 4]]);
    expect(binary.ok && binary.metrics.kind === "classification" && binary.metrics.accuracy).toBeCloseTo(0.7);
  });

  it("scores a regression from its rows, and refuses when they are missing or don't line up", () => {
    const ok = metricsFromClassicalPayload({ kind: "regression", algorithm: "random_forest_regressor", actual: [1, 2, 3], predicted: [1, 2, 4] });
    expect(ok.ok && ok.metrics).toMatchObject({ kind: "regression", total: 3, mae: 1 / 3 });
    expect(metricsFromClassicalPayload({ kind: "regression", actual: [1, 2], predicted: [1] }).ok).toBe(false);
    expect(metricsFromClassicalPayload({ kind: "regression", metrics: { mae: 1 } }).ok).toBe(false);
    expect(metricsFromClassicalPayload({ kind: "regression", actual: [], predicted: [] }).ok).toBe(false);
  });

  it("refuses what it can't score, and never trusts a shape it wasn't given", () => {
    expect(metricsFromClassicalPayload(null).ok).toBe(false);
    expect(metricsFromClassicalPayload("nope").ok).toBe(false);
    expect(metricsFromClassicalPayload({ kind: "clustering" })).toMatchObject({ ok: false, message: expect.stringContaining('"clustering"') });
    expect(metricsFromClassicalPayload({ kind: "classification", classes: ["only"], confusionMatrix: [[1]] }).ok).toBe(false);
    expect(metricsFromClassicalPayload({ kind: "classification", classes: ["a", "b"], confusionMatrix: [[1, 2]] }).ok).toBe(false); // not square
    expect(metricsFromClassicalPayload({ kind: "classification", classes: ["a", "b", "c"], confusionMatrix: { tp: 1, tn: 1, fp: 1, fn: 1 } }).ok).toBe(false); // counts are only for two classes
    expect(metricsFromClassicalPayload({ kind: "classification", classes: ["a", "b"], confusionMatrix: [[1, -2], [0, 1]] }).ok).toBe(false);
  });
});
