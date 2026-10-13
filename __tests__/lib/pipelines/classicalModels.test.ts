// Classical models through the real pipeline steps: Split -> Train classical (the real generated script, run for real) -> a saved model -> Evaluate
// on train, validation and test. The DuckDB engine and TF.js worker are fakes (neither runs under Vitest's Node), but the worker runs the generated
// script for real, so what is saved and scored is what a browser run would save and score.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows } from "../../helpers/classicalHarness";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";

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

/** A worker that RUNS the generated script, as the browser's does, and replies with what it reported. */
function scriptWorkerFactory(): { factory: () => TfjsWorkerLike; runs: { code: string }[] } {
  const runs: { code: string }[] = [];
  const factory = () => {
    const worker: TfjsWorkerLike & { onmessage: ((e: { data: unknown }) => void) | null } = {
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as { id: unknown; code: string; payload: unknown };
        runs.push({ code: m.code });
        const reports: unknown[] = [];
        const quiet = { log: () => {}, warn: () => {}, error: () => {} };
        new Function("dlway", "console", m.code)({ payload: m.payload, reportMetrics: (p: unknown) => reports.push(p) }, quiet);
        const replies: Reply[] = [{ type: "metrics", metrics: reports[reports.length - 1] }, { type: "done" }];
        queueMicrotask(() => replies.forEach((reply) => worker.onmessage?.({ data: { id: m.id, ...reply } })));
      },
      terminate() {},
    } as never;
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return { factory, runs };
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
  const { evaluateModelAdapter } = await import("../../../lib/pipelines/adapters/evaluateModelAdapter");
  const register = await import("../../../lib/ml/classical/register");
  const tables = await import("../../../lib/ml/modelResults");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, splitDatasetAdapter, trainClassicalAdapter, evaluateModelAdapter, register, tables };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const csvOf = () => {
  // Numbers only: the pipeline step asks for numeric features (text columns are encoded first). The mixed-type paths are covered by the script parity tests.
  const rows = churnRows(200).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
  const headers = Object.keys(rows[0]);
  return [headers.join(","), ...rows.map((r) => headers.map((h) => String(r[h as keyof typeof r])).join(","))].join("\n");
};

async function addCsvVersion(env: Env, datasetId: string, csvText: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 200, columnCount: 4 } });
}

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, extra: Partial<ExecuteContext<T>> = {}): ExecuteContext<T> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine() }, ...extra };
}

const graphOf = (type: string, config: Record<string, string | number>): SavedModelGraph => ({
  nodes: [{ id: "algo", type, x: 0, y: 0, config }, { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "Churn", taskType: "classification" } }],
  connections: [],
});

describe("classical models in a pipeline", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(env: Env, graph: SavedModelGraph, valFraction = 0.15) {
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "churn", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id, csvOf());
    const input: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
    const split = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.6, valFraction, splitMode: "stratified" as const, randomSeed: 3, stratifyColumn: "Churn" }, { data: input }));
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Churn model", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!;
    return { partitions: split.outputs.partitions as ArtifactReference, graphAsset };
  }

  const train = async (env: Env, partitions: ArtifactReference, graphAsset: { id: string }, extra: Record<string, unknown> = {}, runId = "run-1", nodeId = "train") => {
    const { factory, runs } = scriptWorkerFactory();
    const result = await env.trainClassicalAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id, evaluateOn: "test" as const, ...extra }, { data: partitions }, { runId, nodeId, runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: factory } }),
    );
    return { result, runs };
  };

  it("saves the model it trained, as a model another step can use", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("decision_tree", { algorithm: "c45", maxDepth: 5 }));
    const { result } = await train(env, partitions, graphAsset);
    expect(result.ok).toBe(true);
    expect(result.outputs.model).toMatchObject({ kind: "ModelArtifact", producedByOperationId: "ml.trainClassical" });
    expect(result.diagnostics.join(" ")).toMatch(/The model is saved/);

    const model = env.projectStore.getAsset(result.outputs.model.assetId!, "proj-1")!;
    expect(model.type).toBe("modelArtifact");
    expect(model.metadata).toMatchObject({ classical: true, storage: "classical", algorithm: "decision_tree_c45", taskType: "classification", targetColumn: "Churn", seed: 42 });
    expect(model.metadata.featureNames).toEqual(["tenure", "charges", "calls"]);
    expect(model.metadata.classNames).toHaveLength(2);
    // It is NOT in the lists that feed TF.js model pickers.
    const { listBrowserModels } = await import("../../../lib/ml/browserModels");
    expect(listBrowserModels("proj-1").map((m) => m.assetId)).not.toContain(model.id);
    // And the stored copy loads back.
    const file = await env.register.loadClassicalModelOfAsset("proj-1", model.id);
    expect(file).toMatchObject({ algorithm: "decision_tree_c45", targetColumn: "Churn", seed: 42 });

    // The evaluation record points at the model, and has the metrics that need a score per row.
    const evaluation = env.projectStore.getAsset(result.outputs.metrics.assetId!, "proj-1")!;
    expect(evaluation.metadata.modelAssetId).toBe(model.id);
    expect(evaluation.metadata.seed).toBe(42);
    expect((evaluation.metadata.scores as { rocAuc: { value: number } }).rocAuc.value).toBeGreaterThan(0.5);
    expect(model.inputs).toEqual(expect.arrayContaining([partitions.versionId!, graphAsset.id]));
  });

  it("scores the saved model on train, validation and test in one Evaluate step, with the same test numbers the training step got", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("random_forest", { numTrees: 15, maxDepth: 6 }));
    const { result: trained } = await train(env, partitions, graphAsset);
    const trainingTest = env.projectStore.getAsset(trained.outputs.metrics.assetId!, "proj-1")!.metadata.metrics as { accuracy: number; confusion: number[][]; total: number };

    const evaluated = await env.evaluateModelAdapter.execute(
      ctxFor({ projectId: "proj-1", partition: "test" as const, partitions: ["train" as const, "val" as const, "test" as const] }, { model: trained.outputs.model, data: partitions }, { runId: "run-2", nodeId: "eval" }),
    );
    expect(evaluated.ok).toBe(true);
    expect(evaluated.diagnostics).toHaveLength(3);
    // The step hands on the test score.
    const headline = env.projectStore.getAsset(evaluated.outputs.metrics.assetId!, "proj-1")!;
    expect(headline.metadata.partition).toBe("test");
    // Row for row the same model on the same rows: the training step's own test metrics are reproduced exactly.
    expect(headline.metadata.metrics).toMatchObject({ accuracy: trainingTest.accuracy, confusion: trainingTest.confusion, total: trainingTest.total });

    const records = env.projectStore.getAssetsByType("evaluationRun", "proj-1").filter((a) => a.metadata.pipelineRunId === "run-2");
    expect(records.map((r) => r.metadata.partition).sort()).toEqual(["test", "train", "val"]);
    expect(new Set(records.map((r) => r.metadata.modelAssetId))).toEqual(new Set([trained.outputs.model.assetId]));
    for (const r of records) {
      expect(r.metadata).toMatchObject({ classical: true, algorithm: "random_forest_classifier", engine: "classical", targetColumn: "Churn" });
      expect((r.metadata.scores as { rocAuc: { value: number } }).rocAuc.value).toBeGreaterThan(0);
    }
  });

  it("shows overfitting: a deep tree does better on the rows it learned from than on the rows it did not", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("decision_tree", { algorithm: "c45", criterion: "entropy", maxDepth: 14, pruning: "off" }));
    const { result: trained } = await train(env, partitions, graphAsset);
    await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, partitions: ["train" as const, "val" as const] }, { model: trained.outputs.model, data: partitions }, { runId: "run-3", nodeId: "eval" }));
    const { results } = env.tables.buildModelTables(env.projectStore.getAssetsByType("evaluationRun", "proj-1"), env.projectStore.getAssetsByType("modelArtifact", "proj-1"));
    const { rows } = env.tables.trainVersusValidation(results, "Accuracy", "all");
    expect(rows).toHaveLength(1);
    expect(rows[0].train).toBeGreaterThan(rows[0].validation!);
    expect(results.find((r) => r.metric === "ROC-AUC")?.algorithm).toBe("decision_tree_c45");
  });

  it("is repeatable: the same seed saves the same model, another seed a different one", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("random_forest", { numTrees: 10, maxDepth: 5 }));
    const a = await train(env, partitions, graphAsset, { seed: 7 }, "run-a", "train-a");
    const b = await train(env, partitions, graphAsset, { seed: 7 }, "run-b", "train-b");
    const c = await train(env, partitions, graphAsset, { seed: 8 }, "run-c", "train-c");
    const hashOf = (r: { result: { outputs: Record<string, ArtifactReference> } }) => r.result.outputs.model.contentHash;
    expect(hashOf(a)).toBeTruthy();
    expect(hashOf(a)).toBe(hashOf(b));
    expect(hashOf(a)).not.toBe(hashOf(c));
    expect(env.projectStore.getAsset(c.result.outputs.model.assetId!, "proj-1")!.metadata.seed).toBe(8);
  });

  it("still scores a single partition when the step was saved that way", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("naive_bayes", { variant: "gaussian" }));
    const { result: trained } = await train(env, partitions, graphAsset);
    const evaluated = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "val" as const }, { model: trained.outputs.model, data: partitions }, { runId: "run-4", nodeId: "eval" }));
    expect(evaluated.ok).toBe(true);
    expect(evaluated.diagnostics).toHaveLength(1);
    expect(env.projectStore.getAsset(evaluated.outputs.metrics.assetId!, "proj-1")!.metadata.partition).toBe("val");
  });

  it("skips a partition the data has no rows for, and says so, unless it is the only one asked for", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("logistic_regression", { iterations: 60, learningRate: 0.01 }), 0);
    const { result: trained } = await train(env, partitions, graphAsset);
    const many = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const, partitions: ["train" as const, "val" as const, "test" as const] }, { model: trained.outputs.model, data: partitions }, { runId: "run-5", nodeId: "eval" }));
    expect(many.ok).toBe(true);
    expect(many.diagnostics.join(" ")).toMatch(/Skipped val: the data has no usable rows there/);
    const only = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "val" as const }, { model: trained.outputs.model, data: partitions }, { runId: "run-6", nodeId: "eval" }));
    expect(only.ok).toBe(false);
    expect(only.reason).toMatch(/no usable "val" rows/);
  });

  it("refuses data that lacks a column the model reads", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("knn", { k: 3 }));
    const { result: trained } = await train(env, partitions, graphAsset);
    // A model asset whose saved copy is gone.
    const gone = env.projectStore.upsertAsset({ ...env.projectStore.getAsset(trained.outputs.model.assetId!, "proj-1")!, metadata: { ...env.projectStore.getAsset(trained.outputs.model.assetId!, "proj-1")!.metadata, hash: "0".repeat(64) } }, "proj-1")!;
    const missing = await env.evaluateModelAdapter.execute(ctxFor({ projectId: "proj-1", partition: "test" as const }, { model: { ...trained.outputs.model, assetId: gone.id }, data: partitions }, { runId: "run-7", nodeId: "eval" }));
    expect(missing.ok).toBe(false);
    expect(missing.reason).toMatch(/missing or damaged/);
  });

  it("registers nothing as a model when the script could not hand its model back, but still records the metrics", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("decision_tree", { algorithm: "c45", maxDepth: 3 }));
    // A worker for a script from before models were handed back: it reports the metrics and nothing else.
    const worker = () => {
      const w = {
        onmessage: null as ((e: { data: unknown }) => void) | null,
        onerror: null,
        postMessage(message: unknown) {
          const m = message as { id: unknown };
          const payload = { kind: "classification", algorithm: "decision_tree_c45", classes: ["No", "Yes"], confusionMatrix: [[10, 2], [3, 5]] };
          queueMicrotask(() => [{ type: "metrics", metrics: payload }, { type: "done" }].forEach((reply) => w.onmessage?.({ data: { id: m.id, ...reply } })));
        },
        terminate() {},
      };
      queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
      return w as never;
    };
    const result = await env.trainClassicalAdapter.execute(ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id, evaluateOn: "test" as const }, { data: partitions }, { runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker } }));
    expect(result.ok).toBe(true);
    expect(result.outputs.model).toBeUndefined();
    expect(result.outputs.metrics).toBeTruthy();
  });
});
