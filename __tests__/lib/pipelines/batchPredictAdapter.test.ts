// ml.batchPredict through the real adapter with a fake DuckDB engine and a fake TF.js worker that
// answers the way the real prediction script does (one message per batch, tagged with its offset).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { BatchPredictAdapterConfig } from "../../../lib/pipelines/adapters/batchPredictAdapter";
import { portKindsCompatible } from "../../../lib/pipelines/graph/portKinds";

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number | null)[][] }>();
  const cell = (s: string): string | number | null => (s === "" ? null : !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) {
        if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      }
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

interface FakeWorker extends TfjsWorkerLike {
  runs: { payload: { features: number[][]; batchSize: number } }[];
  terminated: boolean;
}

/** Mimics the real prediction script: predicts batch by batch, one message per batch with its offset. */
function predictingWorker(predict: (features: number[]) => number[] | "hang") {
  const workers: FakeWorker[] = [];
  const factory = (): TfjsWorkerLike => {
    const worker: FakeWorker = {
      runs: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as { id: string; payload: { features: number[][]; batchSize: number } };
        worker.runs.push({ payload: m.payload });
        queueMicrotask(() => {
          const { features, batchSize } = m.payload;
          for (let i = 0; i < features.length; i += batchSize) {
            const outputs = features.slice(i, i + batchSize).map(predict);
            if (outputs.some((o) => o === "hang")) return;
            worker.onmessage?.({ data: { type: "metrics", id: m.id, metrics: { kind: "predictions", offset: i, predictions: outputs } } });
          }
          worker.onmessage?.({ data: { type: "done", id: m.id } });
        });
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

const classify = (f: number[]): number[] => (f[0] < 5 ? [0.9, 0.05, 0.05] : f[0] < 7 ? [0.1, 0.8, 0.1] : [0.05, 0.05, 0.9]);

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../../lib/ml/browserModels");
  const { batchPredictAdapter } = await import("../../../lib/pipelines/adapters/batchPredictAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, browserModels, batchPredictAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const classifier: ModelArtifactFile = {
  formatVersion: 1, kind: "model", modelName: "flower-net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [2],
  featureNames: ["sepal_length", "sepal_width"], classNames: ["setosa", "versicolor", "virginica"], topology: { m: 1 }, weightSpecs: [], weightDataBase64: "",
};

async function addDataset(env: Env, name: string, csvText: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 0, columnCount: 0 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

async function register(env: Env, artifact: ModelArtifactFile, metadata: Record<string, unknown>): Promise<ArtifactReference> {
  const registered = await env.browserModels.registerBrowserModel("proj-1", artifact, { metadata });
  return { kind: "ModelArtifact", projectId: "proj-1", assetId: registered!.asset.id };
}

async function readCsv(env: Env, versionId: string): Promise<string[][]> {
  const version = env.useDatasetStore.getState().versions[versionId];
  const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  const text = await (await env.opfs.getBlobByHash("proj-1", asset!.blob!.hash))!.text();
  return text.trim().split("\n").map((l) => l.split(","));
}

function ctxFor(config: BatchPredictAdapterConfig, inputs: Record<string, ArtifactReference>, extra: Partial<ExecuteContext<BatchPredictAdapterConfig>> = {}): ExecuteContext<BatchPredictAdapterConfig> {
  return {
    projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config: config, inputs,
    runtimeServices: { engine: makeFakeEngine() }, ...extra,
  };
}

const flowers = "sepal_length,sepal_width,name\n4.5,3,a\n5.9,2.8,b\n7.1,3.1,c\n4.8,3.2,d\n6.5,3,e";
const base: BatchPredictAdapterConfig = { projectId: "proj-1" };

describe("ml.batchPredict", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("keeps every input row in order and adds row_id, the predicted class, its confidence, probabilities and a status", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "flowers", flowers);
    const model = await register(env, classifier, { targetColumn: "species", taskType: "classification" });
    const { factory } = predictingWorker(classify);

    const result = await env.batchPredictAdapter.execute(ctxFor(base, { model, data }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const out = result.outputs.predictions;
    expect(out.kind).toBe("PredictionDataset");
    expect(env.useDatasetStore.getState().datasets[out.assetId!].name).toBe("flowers (predictions)");

    const [header, ...rows] = await readCsv(env, out.versionId!);
    expect(header).toEqual([
      "row_id", "sepal_length", "sepal_width", "name", "prediction", "prediction_confidence",
      "prob_setosa", "prob_versicolor", "prob_virginica", "prediction_status",
    ]);
    expect(rows.map((r) => [r[0], r[3], r[4], r[9]])).toEqual([
      ["0", "a", "setosa", "ok"], ["1", "b", "versicolor", "ok"], ["2", "c", "virginica", "ok"], ["3", "d", "setosa", "ok"], ["4", "e", "versicolor", "ok"],
    ]);
    expect(rows[1].slice(5, 9)).toEqual(["0.8", "0.1", "0.8", "0.1"]);

    const predictionAsset = env.projectStore.getAssetsByType("predictionDataset", "proj-1")[0];
    expect(predictionAsset.inputs).toEqual(expect.arrayContaining([model.assetId!]));
    expect(predictionAsset.metadata.rows).toEqual({ total: 5, predicted: 5, unscored: 0 });
    expect(env.projectStore.getAsset(out.versionId!, "proj-1")?.inputs).toEqual(expect.arrayContaining([model.assetId!])); // lineage: model + data version
  });

  it("never scores a missing feature as zero: the row stays, without a prediction, and is marked", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "gappy", "sepal_length,sepal_width\n4.5,3\n,2.8\n7.1,abc\n6.5,3");
    const model = await register(env, classifier, { taskType: "classification" });
    const { factory, workers } = predictingWorker(classify);
    const logs: string[] = [];

    const result = await env.batchPredictAdapter.execute(
      ctxFor(base, { model, data }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory }, onLog: (_l, m) => logs.push(m) }),
    );
    expect(result.ok).toBe(true);
    expect(workers[0].runs[0].payload.features).toEqual([[4.5, 3], [6.5, 3]]); // only the two complete rows reached the model
    const rows = (await readCsv(env, result.outputs.predictions.versionId!)).slice(1);
    expect(rows.map((r) => [r[0], r[3], r[8]])).toEqual([
      ["0", "setosa", "ok"], ["1", "", "missing_or_invalid_features"], ["2", "", "missing_or_invalid_features"], ["3", "versicolor", "ok"],
    ]);
    expect(logs.join(" ")).toMatch(/2 row\(s\) have a missing or non-numeric feature value/);
    expect(result.diagnostics[0]).toMatch(/Predicted 2 of 4 row\(s\).*2 left unscored/);
  });

  it("can be set to fail on such rows, and fails when no row is usable", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "gappy", "sepal_length,sepal_width\n4.5,3\n,2.8");
    const model = await register(env, classifier, {});
    const { factory } = predictingWorker(classify);
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: factory };

    const strict = await env.batchPredictAdapter.execute(ctxFor({ ...base, onBadRows: "fail" }, { model, data }, { runtimeServices }));
    expect(strict.ok).toBe(false);
    expect(strict.reason).toMatch(/1 row\(s\) have a missing or non-numeric feature value/);

    const empty = await addDataset(env, "empty", "sepal_length,sepal_width\n,\n,");
    const none = await env.batchPredictAdapter.execute(ctxFor(base, { model, data: empty }, { runtimeServices }));
    expect(none.ok).toBe(false);
    expect(none.reason).toMatch(/No row has a numeric value for every feature/);
  });

  it("predicts in bounded batches and still lines the results up with their rows", async () => {
    const env = await freshEnv();
    const csv = ["sepal_length,sepal_width", ...Array.from({ length: 10 }, (_, i) => `${i < 4 ? 4.5 : i < 8 ? 6 : 7.5},3`)].join("\n");
    const data = await addDataset(env, "ten", csv);
    const model = await register(env, classifier, {});
    const { factory, workers } = predictingWorker(classify);
    const progress: number[] = [];

    const result = await env.batchPredictAdapter.execute(
      ctxFor({ ...base, batchSize: 3 }, { model, data }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory }, onProgress: (f) => f !== null && progress.push(f) }),
    );
    expect(result.ok).toBe(true);
    expect(workers[0].runs[0].payload.batchSize).toBe(3);
    const rows = (await readCsv(env, result.outputs.predictions.versionId!)).slice(1);
    expect(rows.map((r) => r[3])).toEqual(["setosa", "setosa", "setosa", "setosa", "versicolor", "versicolor", "versicolor", "versicolor", "virginica", "virginica"]);
    expect(progress.at(-1)).toBe(1);
  });

  it("predicts a regression model as a number, with no class columns", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "houses", "size,rooms\n50,2\n100,4");
    const regressor: ModelArtifactFile = { ...classifier, modelName: "price", modality: { input: "tabular", output: "regression" }, featureNames: ["size", "rooms"], classNames: undefined };
    const model = await register(env, regressor, { taskType: "regression" });
    const { factory } = predictingWorker((f) => [f[0] * 1000]);

    const result = await env.batchPredictAdapter.execute(ctxFor(base, { model, data }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    expect(result.ok).toBe(true);
    const [header, ...rows] = await readCsv(env, result.outputs.predictions.versionId!);
    expect(header).toEqual(["row_id", "size", "rooms", "prediction", "prediction_status"]);
    expect(rows.map((r) => r[3])).toEqual(["50000", "100000"]);
  });

  it("does not overwrite columns the input already has, and keeps an existing row_id", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "again", "row_id,sepal_length,sepal_width,prediction\n7,4.5,3,old");
    const model = await register(env, classifier, {});
    const { factory } = predictingWorker(classify);

    const result = await env.batchPredictAdapter.execute(ctxFor({ ...base, includeProbabilities: false }, { model, data }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }));
    const [header, row] = await readCsv(env, result.outputs.predictions.versionId!);
    expect(header).toEqual(["row_id", "sepal_length", "sepal_width", "prediction", "prediction_2", "prediction_confidence", "prediction_status"]);
    expect(row.slice(0, 5)).toEqual(["7", "4.5", "3", "old", "setosa"]);
  });

  it("stops on cancel and publishes nothing", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "flowers", flowers);
    const model = await register(env, classifier, {});
    const { factory, workers } = predictingWorker(() => "hang");
    const controller = new AbortController();
    const datasetsBefore = env.useDatasetStore.getState().datasetOrder.length;

    const pending = env.batchPredictAdapter.execute(ctxFor(base, { model, data }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory }, cancellationSignal: controller.signal }));
    await vi.waitFor(() => expect(workers[0]?.runs.length).toBe(1));
    controller.abort();

    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Cancelled.");
    expect(workers[0].terminated).toBe(true);
    expect(env.useDatasetStore.getState().datasetOrder.length).toBe(datasetsBefore);
  });

  it("explains a missing feature column, a disk-only model, and an unconnected model", async () => {
    const env = await freshEnv();
    const { factory } = predictingWorker(classify);
    const runtimeServices = { engine: makeFakeEngine(), tfjsWorkerFactory: factory };
    const model = await register(env, classifier, {});
    const noColumns = await addDataset(env, "other", "x,y\n1,2");
    const missing = await env.batchPredictAdapter.execute(ctxFor(base, { model, data: noColumns }, { runtimeServices }));
    expect(missing.reason).toMatch(/missing the model's feature column\(s\): sepal_length, sepal_width/);

    const diskOnly = env.projectStore.upsertAsset({ type: "modelArtifact", name: "on-disk", status: "ready", module: "fineTune", metadata: { path: "models/x.json" } }, "proj-1")!;
    const disk = await env.batchPredictAdapter.execute(ctxFor(base, { model: { kind: "ModelArtifact", projectId: "proj-1", assetId: diskOnly.id }, data: noColumns }, { runtimeServices }));
    expect(disk.reason).toMatch(/saved on disk.*import it/);

    const none = await env.batchPredictAdapter.execute(ctxFor(base, { data: noColumns }, { runtimeServices }));
    expect(none.reason).toMatch(/"model" input isn't connected/);
  });

  it("validate() rejects an out-of-range batch size", async () => {
    const env = await freshEnv();
    expect((await env.batchPredictAdapter.validate({ ...base, batchSize: 0 })).ok).toBe(false);
    expect((await env.batchPredictAdapter.validate(base)).ok).toBe(true);
  });
});

describe("lib/pipelines/graph/portKinds.ts", () => {
  it("lets a partitions or predictions output feed a dataset input, but not the reverse", () => {
    expect(portKindsCompatible("Dataset", "Dataset")).toBe(true);
    expect(portKindsCompatible("DatasetPartitions", "Dataset")).toBe(true);
    expect(portKindsCompatible("PredictionDataset", "Dataset")).toBe(true);
    expect(portKindsCompatible("Dataset", "DatasetPartitions")).toBe(false);
    expect(portKindsCompatible("ModelArtifact", "Dataset")).toBe(false);
    expect(portKindsCompatible("MetricSet", "ModelArtifact")).toBe(false);
  });
});
