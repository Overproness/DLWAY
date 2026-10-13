// The "Tune classical model" step end to end: Split -> Tune (the real search, with the real generated scripts in in-process workers). The DuckDB engine is a
// fake; everything else is what a browser run does.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows } from "../../helpers/classicalHarness";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";
import { inProcessWorkerFactory } from "../../../lib/ml/tune/classicalWorker";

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

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { splitDatasetAdapter } = await import("../../../lib/pipelines/adapters/splitDatasetAdapter");
  const { tuneClassicalAdapter } = await import("../../../lib/pipelines/adapters/tuneClassicalAdapter");
  const { STEP_PALETTE } = await import("../../../lib/pipelines/operations/stepPalette");
  const { operationLabel } = await import("../../../lib/pipelines/operations/operationInfo");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, splitDatasetAdapter, tuneClassicalAdapter, STEP_PALETTE, operationLabel };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const rows = churnRows(240).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
const csvText = (() => {
  const headers = Object.keys(rows[0]);
  return [headers.join(","), ...rows.map((r) => headers.map((h) => String(r[h as keyof typeof r])).join(","))].join("\n");
})();

async function addCsvVersion(env: Env, datasetId: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: rows.length, columnCount: 4 } });
}

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, extra: Partial<ExecuteContext<T>> = {}): ExecuteContext<T> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine(), classicalWorkerFactory: inProcessWorkerFactory }, ...extra };
}

const graphOf = (type: string, config: Record<string, string | number>): SavedModelGraph => ({
  nodes: [{ id: "algo", type, x: 0, y: 0, config }, { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "Churn", taskType: "classification" } }],
  connections: [],
});

describe("the Tune classical model step", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(env: Env, graph: SavedModelGraph) {
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "churn", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id);
    const input: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
    const split = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.6, valFraction: 0.2, splitMode: "stratified" as const, randomSeed: 3, stratifyColumn: "Churn" }, { data: input }));
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Churn model", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!;
    return { partitions: split.outputs.partitions as ArtifactReference, graphAsset };
  }

  const config = (graphAsset: { id: string }, extra: Record<string, unknown> = {}) => ({ projectId: "proj-1", modelGraphAssetId: graphAsset.id, method: "random" as const, trials: 6, validation: "validation" as const, seed: 2, ...extra });

  it("is offered in the step palette with sensible defaults, and has a name", async () => {
    const env = await freshEnv();
    const step = env.STEP_PALETTE.find((s) => s.operationId === "ml.tuneClassical")!;
    expect(step.label).toBe("Tune classical model");
    expect(step.defaultConfig("proj-1")).toMatchObject({ projectId: "proj-1", modelGraphAssetId: "", method: "tpe", trials: 30, validation: "validation", seed: 1 });
    expect(env.operationLabel("ml.tuneClassical")).toBe("Tune Classical Model");
  });

  it("runs a search, writes the study as an asset of the run, and says what it found", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("knn", { k: 5 }));
    const progress: string[] = [];
    const result = await env.tuneClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { onProgress: (_f, m) => progress.push(m ?? "") }));
    expect(result.ok).toBe(true);
    expect(result.outputs.study).toMatchObject({ kind: "MetricSet", producedByOperationId: "ml.tuneClassical" });
    const study = env.projectStore.getAsset((result.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    expect(study.type).toBe("tuningStudy");
    expect(study.metadata).toMatchObject({ engine: "classical", algorithm: "knn", method: "random", metric: "roc_auc", direction: "maximize", seed: 2, source: "pipeline", pipelineRunId: "run-1", nodeId: "node-1" });
    expect((study.metadata.trials as unknown[]).length).toBe(6);
    expect((study.metadata.best as { value: number }).value).toBeGreaterThan(0.5);
    expect(study.inputs).toContain(graphAsset.id);
    expect(result.diagnostics.join(" ")).toMatch(/Tried 6 settings of knn.*random.*validation rows/);
    expect(result.diagnostics.join(" ")).toMatch(/Best ROC-AUC .*graph's own settings score/);
    expect(result.diagnostics.join(" ")).toMatch(/Best settings: .*k /);
    expect(progress.some((m) => /Trial 6 of 6/.test(m))).toBe(true);
  }, 60_000);

  it("is deterministic for a seed: the same settings are tried and score the same", async () => {
    const env = await freshEnv();
    const first = await setup(env, graphOf("knn", { k: 5 }));
    const a = await env.tuneClassicalAdapter.execute(ctxFor(config(first.graphAsset), { data: first.partitions }));
    expect(a.ok).toBe(true);
    const studyA = env.projectStore.getAsset((a.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    const b = await env.tuneClassicalAdapter.execute(ctxFor(config(first.graphAsset), { data: first.partitions }, { runId: "run-2", nodeId: "node-2" }));
    const studyB = env.projectStore.getAsset((b.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    expect((studyB.metadata.trials as { params: unknown; value: number }[]).map((t) => [t.params, t.value])).toEqual((studyA.metadata.trials as { params: unknown; value: number }[]).map((t) => [t.params, t.value]));
  }, 120_000);

  it("can cross-validate, and uses the metric it is told to", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("decision_tree", { algorithm: "c45" }));
    const result = await env.tuneClassicalAdapter.execute(ctxFor(config(graphAsset, { validation: "3", metric: "accuracy", trials: 4, method: "tpe" }), { data: partitions }));
    expect(result.ok).toBe(true);
    const study = env.projectStore.getAsset((result.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    expect(study.metadata.validation).toMatch(/3-fold/);
    expect(study.metadata.metric).toBe("accuracy");
    expect(result.diagnostics.join(" ")).toMatch(/Bayesian, 3-fold/);
  }, 120_000);

  it("refuses what it cannot tune, with the reason", async () => {
    const env = await freshEnv();
    const kmeans = await setup(env, graphOf("kmeans", {}));
    expect((await env.tuneClassicalAdapter.validate(config(kmeans.graphAsset))).issues[0].message).toMatch(/no target/);
    const neural = env.projectStore.upsertAsset({ type: "modelGraph", name: "net", module: "modelBuilder", status: "ready", metadata: { graph: { nodes: [{ id: "d", type: "dense", x: 0, y: 0, config: {} }], connections: [] } } }, "proj-1")!;
    expect((await env.tuneClassicalAdapter.validate(config(neural))).issues[0].message).toMatch(/no classical/);
    expect((await env.tuneClassicalAdapter.validate({ ...config(neural), trials: 0 })).ok).toBe(false);
    expect((await env.tuneClassicalAdapter.validate({ ...config(neural), modelGraphAssetId: "gone" })).issues[0].message).toMatch(/no saved graph/);
  });

  it("stops when cancelled", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, graphOf("knn", { k: 5 }));
    const controller = new AbortController();
    controller.abort();
    const result = await env.tuneClassicalAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, { cancellationSignal: controller.signal }));
    expect(result.ok).toBe(false);
  });
});
