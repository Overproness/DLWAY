// A head tuned on a pretrained encoder, scored by the Evaluate and Batch-predict steps. These steps feed a model the columns of a table; a head on
// an encoder reads what the encoder makes of one text (or one picture, named by `media_ref`), so the steps run the encoder over that column
// and hand the vectors to the same worker path. The encoder here is a stand-in whose vector depends only on the words, and the worker is a
// stand-in that answers from the vector; the dataset store, the model store and the steps themselves are real.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import { clearEncoderCaches, setEncoderRuntimeFactory, type EncoderRuntime, type RuntimeFactory } from "../../../lib/ml/encoders";
import type { ModelArtifactFile, ModelEncoderRef } from "../../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";

const CLASSES = ["bad", "good"];
const TEXT_ENCODER: ModelEncoderRef = { kind: "text", modelId: "test/fake-text-encoder", dtype: "q8", pooling: "mean", normalize: true, dimension: 3 };
const IMAGE_ENCODER: ModelEncoderRef = { kind: "image", modelId: "test/fake-image-encoder", dtype: "q8", normalize: false, dimension: 3 };

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number)[][] }>();
  const cell = (s: string): string | number => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);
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

type Reply = Record<string, unknown>;
interface FakeWorker extends TfjsWorkerLike {
  runs: Record<string, unknown>[];
}
function fakeWorkerFactory(onRun: (message: Record<string, unknown>) => Reply[]): { factory: () => TfjsWorkerLike; workers: FakeWorker[] } {
  const workers: FakeWorker[] = [];
  const factory = () => {
    const worker: FakeWorker = {
      runs: [],
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as Record<string, unknown>;
        worker.runs.push(m);
        queueMicrotask(() => onRun(m).forEach((reply) => worker.onmessage?.({ data: { id: m.id, ...reply } })));
      },
      terminate() {},
    };
    workers.push(worker);
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return { factory, workers };
}

/** A head that says "good" for a vector leaning to its first number (a text that says "love") and "bad" for its second ("hate"). */
const headWorker = () => (m: Record<string, unknown>): Reply[] => {
  const { features } = m.payload as { features: number[][] };
  const predictions = features.map((v) => (v[0] >= v[1] ? [0, 1] : [1, 0]));
  return [{ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions } }, { type: "done" }];
};

/** Embeds a text as [1, 0, 0] for "love" and [0, 1, 0] for "hate"; a picture by what its file says. Records what it was asked. */
function fakeRuntime(log: unknown[][] = []): RuntimeFactory {
  return async () => {
    const runtime: EncoderRuntime = {
      async run(inputs) {
        log.push(inputs);
        const data: number[] = [];
        for (const input of inputs) {
          const text = typeof input === "string" ? input : await (input as Blob).text();
          data.push(/love|warm/.test(text) ? 1 : 0, /hate|cool/.test(text) ? 1 : 0, 0);
        }
        return { data, dims: [inputs.length, 3] };
      },
      probe: async () => "probe",
    };
    return runtime;
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../../lib/ml/browserModels");
  const encoders = await import("../../../lib/ml/encoders"); // the same module instance the steps will use after the reset
  const { evaluateModelAdapter } = await import("../../../lib/pipelines/adapters/evaluateModelAdapter");
  const { batchPredictAdapter, STATUS_BAD_FEATURES, STATUS_OK } = await import("../../../lib/pipelines/adapters/batchPredictAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, browserModels, encoders, evaluateModelAdapter, batchPredictAdapter, STATUS_BAD_FEATURES, STATUS_OK };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addCsv(env: Env, name: string, csv: string) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csv], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: csv.trim().split("\n").length - 1, columnCount: csv.split("\n")[0].split(",").length } });
  return { dataset, version };
}

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, tfjsWorkerFactory: () => TfjsWorkerLike, nodeId = "node-1"): ExecuteContext<T> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId, attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory } };
}

const headArtifact = (encoder: ModelEncoderRef): ModelArtifactFile => ({
  formatVersion: 1, kind: "model", modelName: "review-head", savedAt: new Date(0).toISOString(), framework: "tfjs",
  modality: { input: encoder.kind, output: "classification" }, inputShape: [encoder.dimension], classNames: CLASSES, encoder,
  topology: { marker: "head" }, weightSpecs: [], weightDataBase64: "",
});

async function registerHead(env: Env, encoder: ModelEncoderRef, metadata: Record<string, unknown>) {
  const registered = (await env.browserModels.registerBrowserModel("proj-1", headArtifact(encoder), { module: "fineTune", metadata: { taskType: "classification", targetColumn: "sentiment", classNames: CLASSES, ...metadata } }))!;
  const model: ArtifactReference = { kind: "ModelArtifact", projectId: "proj-1", assetId: registered.asset.id };
  return { registered, model };
}

/** 24 reviews, half that love and half that hate, spread over the three partitions. */
function reviewsCsv(options: { blankAt?: number } = {}): string {
  const parts = ["train", "val", "test"];
  const rows = ["review,sentiment,split"];
  for (let i = 0; i < 24; i++) {
    const good = i % 2 === 0;
    rows.push(`${options.blankAt === i ? "" : `${good ? "I love" : "I hate"} item ${i}`},${good ? "good" : "bad"},${parts[i % 3]}`);
  }
  return rows.join("\n");
}

const dataRef = (datasetId: string, versionId: string, kind: "Dataset" | "DatasetPartitions"): ArtifactReference => ({ kind, projectId: "proj-1", assetId: datasetId, versionId });

describe("Evaluate and Batch predict, a head on a text encoder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    setEncoderRuntimeFactory(null);
    clearEncoderCaches();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("evaluates on the test rows: the encoder reads each text on its own, and the head scores the vectors", async () => {
    const env = await freshEnv();
    const calls: unknown[][] = [];
    env.encoders.setEncoderRuntimeFactory(fakeRuntime(calls));
    const { model } = await registerHead(env, TEXT_ENCODER, { inputColumn: "review" });
    const { dataset, version } = await addCsv(env, "reviews", reviewsCsv());
    const worker = fakeWorkerFactory(headWorker());

    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: dataRef(dataset.id, version.id, "DatasetPartitions") }, worker.factory));
    expect(result.ok, result.reason).toBe(true);

    const texts = calls.slice(1).flat(); // call 0 is the probe
    expect(texts).toHaveLength(8); // the 8 test rows
    expect(calls.slice(1).every((batch) => batch.length === 1)).toBe(true); // a quantized encoder's vector depends on its batch: one at a time
    expect(texts.every((t) => /^I (love|hate) item \d+$/.test(String(t)))).toBe(true);
    const payload = (worker.workers[0].runs[0] as { payload: { features: number[][] } }).payload;
    expect(payload.features).toHaveLength(8);
    expect(payload.features.every((v) => v.length === 3)).toBe(true);

    const evaluation = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    const metrics = evaluation.metadata.metrics as { accuracy: number; confusion: number[][] };
    expect(metrics.accuracy).toBe(1);
    expect(metrics.confusion).toEqual([[4, 0], [0, 4]]);
    expect(evaluation.metadata.rows).toMatchObject({ scored: 8, excludedNoInput: 0, excludedUnreadable: 0 });
  });

  it("counts a row with no text instead of scoring it", async () => {
    const env = await freshEnv();
    env.encoders.setEncoderRuntimeFactory(fakeRuntime());
    const { model } = await registerHead(env, TEXT_ENCODER, { inputColumn: "review" });
    const { dataset, version } = await addCsv(env, "reviews", reviewsCsv({ blankAt: 2 })); // row 2 is in the test partition (2 % 3 = 2)
    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: dataRef(dataset.id, version.id, "DatasetPartitions") }, fakeWorkerFactory(headWorker()).factory));
    expect(result.ok, result.reason).toBe(true);
    expect(env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!.metadata.rows).toMatchObject({ scored: 7, excludedNoInput: 1 });
  });

  it("asks for the column when the model recorded none, and reads the one the step names", async () => {
    const env = await freshEnv();
    env.encoders.setEncoderRuntimeFactory(fakeRuntime());
    const { model } = await registerHead(env, TEXT_ENCODER, {}); // a model imported from elsewhere: no inputColumn
    const { dataset, version } = await addCsv(env, "reviews", reviewsCsv());
    const run = (config: Record<string, unknown>) => env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, ...config }, { model, data: dataRef(dataset.id, version.id, "DatasetPartitions") }, fakeWorkerFactory(headWorker()).factory));

    const refused = await run({});
    expect(refused.ok).toBe(false);
    expect(refused.reason).toContain("does not record which column");
    expect(refused.reason).toContain("Input column");

    expect((await run({ inputColumn: "nope" })).reason).toContain('no "nope" column');
    expect((await run({ inputColumn: "review" })).ok).toBe(true);
  });

  it("adds a prediction to every row, and leaves a row with no text unscored and marked", async () => {
    const env = await freshEnv();
    env.encoders.setEncoderRuntimeFactory(fakeRuntime());
    const { model } = await registerHead(env, TEXT_ENCODER, { inputColumn: "review" });
    const { dataset, version } = await addCsv(env, "reviews", reviewsCsv({ blankAt: 5 }));
    const worker = fakeWorkerFactory(headWorker());

    const result = await env.batchPredictAdapter.execute(ctxFor({ projectId: "proj-1", includeProbabilities: true }, { model, data: dataRef(dataset.id, version.id, "Dataset") }, worker.factory, "predict"));
    expect(result.ok, result.reason).toBe(true);
    const payload = (worker.workers[0].runs[0] as { payload: { features: number[][] } }).payload;
    expect(payload.features).toHaveLength(23); // one row has no text

    const output = env.useDatasetStore.getState().versions[result.outputs.predictions.versionId!];
    const asset = await env.useDatasetStore.getState().getAsset(output.treeId, output.primaryAssetPath!);
    const lines = (await (await env.opfs.getBlobByHash("proj-1", asset!.blob!.hash))!.text()).trim().split("\n");
    const header = lines[0].split(",");
    const row = (i: number) => Object.fromEntries(lines[i + 1].split(",").map((value, k) => [header[k], value]));
    expect(row(0)).toMatchObject({ prediction: "good", prediction_status: env.STATUS_OK });
    expect(row(1)).toMatchObject({ prediction: "bad", prediction_status: env.STATUS_OK });
    expect(row(5).prediction_status).toBe(env.STATUS_BAD_FEATURES);
    expect(row(5).prediction).toBe("");
    expect(header).toContain("prob_good");
  });
});

describe("Evaluate and Batch predict, a head on a picture encoder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    setEncoderRuntimeFactory(null);
    clearEncoderCaches();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  /** A manifest of 12 pictures whose files say "warm" or "cool"; `gone` names one whose file was never stored. */
  async function manifest(env: Env, options: { gone?: number } = {}) {
    const refs: string[] = [];
    for (let i = 0; i < 12; i++) {
      const warm = i % 2 === 0;
      const stored = await env.opfs.putBlob("proj-1", new File([`${warm ? "warm" : "cool"} picture ${i}`], `p${i}.png`, { type: "image/png" }));
      refs.push(options.gone === i ? "a".repeat(64) : stored.hash);
    }
    const parts = ["train", "val", "test"];
    const rows = ["sample_id,media_ref,label,split", ...refs.map((ref, i) => `${i},${ref},${i % 2 === 0 ? "good" : "bad"},${parts[i % 3]}`)];
    return addCsv(env, "pictures", rows.join("\n"));
  }

  it("reads each picture from the project's files, with no column named: its pictures are in media_ref", async () => {
    const env = await freshEnv();
    env.encoders.setEncoderRuntimeFactory(fakeRuntime());
    const { model } = await registerHead(env, IMAGE_ENCODER, { targetColumn: "label" }); // no inputColumn recorded, and none needed
    const { dataset, version } = await manifest(env);
    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: dataRef(dataset.id, version.id, "DatasetPartitions") }, fakeWorkerFactory(headWorker()).factory));
    expect(result.ok, result.reason).toBe(true);
    const evaluation = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    expect((evaluation.metadata.metrics as { accuracy: number }).accuracy).toBe(1);
    expect(evaluation.metadata.rows).toMatchObject({ scored: 4, excludedNoInput: 0, excludedUnreadable: 0 });
  });

  it("counts a picture whose file is gone, and a Batch predict set to fail refuses it", async () => {
    const env = await freshEnv();
    env.encoders.setEncoderRuntimeFactory(fakeRuntime());
    const { model } = await registerHead(env, IMAGE_ENCODER, { targetColumn: "label" });
    const { dataset, version } = await manifest(env, { gone: 2 }); // row 2 is in the test partition

    const evaluated = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: dataRef(dataset.id, version.id, "DatasetPartitions") }, fakeWorkerFactory(headWorker()).factory));
    expect(evaluated.ok, evaluated.reason).toBe(true);
    expect(env.projectStore.getAsset(evaluated.outputs.metrics.assetId!, "proj-1")!.metadata.rows).toMatchObject({ scored: 3, excludedUnreadable: 1 });

    const marked = await env.batchPredictAdapter.execute(ctxFor({ projectId: "proj-1" }, { model, data: dataRef(dataset.id, version.id, "Dataset") }, fakeWorkerFactory(headWorker()).factory, "marked"));
    expect(marked.ok, marked.reason).toBe(true);
    expect(marked.diagnostics.join(" ")).toContain("Predicted 11 of 12");

    const strict = await env.batchPredictAdapter.execute(ctxFor({ projectId: "proj-1", onBadRows: "fail" as const }, { model, data: dataRef(dataset.id, version.id, "Dataset") }, fakeWorkerFactory(headWorker()).factory, "strict"));
    expect(strict.ok).toBe(false);
    expect(strict.reason).toContain("not in this browser's storage");
  });

  it("says the data is not a manifest when it has no media_ref column", async () => {
    const env = await freshEnv();
    env.encoders.setEncoderRuntimeFactory(fakeRuntime());
    const { model } = await registerHead(env, IMAGE_ENCODER, { targetColumn: "label" });
    const { dataset, version } = await addCsv(env, "plain", "a,label,split\n1,good,test\n2,bad,test");
    const result = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model, data: dataRef(dataset.id, version.id, "DatasetPartitions") }, fakeWorkerFactory(headWorker()).factory));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('no "media_ref" column');
  });
});
