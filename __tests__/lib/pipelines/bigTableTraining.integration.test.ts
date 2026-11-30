// A table past the in-memory limit (200,000 rows) through the whole training chain — Split dataset, Train model, Evaluate model — on the real DuckDB-WASM engine and real TensorFlow.js
// (CPU): the table is split inside the engine and written shuffled, the generated training script asks for each page of rows (dlway.pull) and the engine answers it, and the
// evaluation is read a page at a time. Nothing holds the table as rows. Checked: the split's counts and shuffle, that training really learns (the classes are separable), that the
// numbers it records are the table's, and the refusals.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { tfNodeWorkerFactory, tfScriptWorkerFactory } from "../../helpers/tfNodeWorker";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";

const ROWS = 250_000;
let engine: EngineHandle;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { splitDatasetAdapter } = await import("../../../lib/pipelines/adapters/splitDatasetAdapter");
  const { trainModelGraphAdapter } = await import("../../../lib/pipelines/adapters/trainModelGraphAdapter");
  const { evaluateModelAdapter } = await import("../../../lib/pipelines/adapters/evaluateModelAdapter");
  const { registerDatasetVersionTable } = await import("../../../lib/pipelines/assets/registerDatasetVersionTable");
  const { loadModelArtifact } = await import("../../../lib/ml/modelArtifactStore");
  const { deserializeModelArtifact } = await import("../../../lib/ml/modelArtifact");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, splitDatasetAdapter, trainModelGraphAdapter, evaluateModelAdapter, registerDatasetVersionTable, loadModelArtifact, deserializeModelArtifact };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** 250,000 rows, SORTED by their class: two numbers in [0, 1), and the class says whether they add up to more than 1. */
async function sortedTable(env: Env): Promise<ArtifactReference> {
  const out = `big-${Math.random().toString(36).slice(2)}.parquet`;
  await engine.query(
    `COPY (SELECT x1, x2, band FROM (SELECT range AS n, (range * 37 % 1000) / 1000.0 AS x1, (range * 91 % 1000) / 1000.0 AS x2, ` +
      `CASE WHEN (range * 37 % 1000) / 1000.0 + (range * 91 % 1000) / 1000.0 > 1 THEN 'high' ELSE 'low' END AS band FROM range(${ROWS})) ORDER BY band, n) TO '${out}' (FORMAT PARQUET, COMPRESSION ZSTD)`,
  );
  const bytes = await engine.readFile(out);
  await engine.dropFile(out);
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "bands", kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([new Uint8Array(bytes)], "data.parquet", { type: "application/vnd.apache.parquet" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet", kind: "file", role: "primary", formatId: "parquet",
    blob: { hash: stored.hash, size: stored.size, contentType: "application/vnd.apache.parquet" }, headers: ["x1", "x2", "band"], rowCount: ROWS, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.parquet", stats: { fileCount: 1, totalBytes: stored.size, rowCount: ROWS, columnCount: 3 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const graph: SavedModelGraph = {
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "2" } },
    { id: "h", type: "dense", x: 0, y: 0, config: { units: 16, activation: "relu" } },
    { id: "last", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "band", taskType: "classification" } },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
    { id: "c2", fromNode: "h", fromPort: 0, toNode: "last", toPort: 0 },
    { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
  ],
  training: { modelName: "band-net", epochs: 6, batchSize: 500 },
};

function ctxFor<C>(config: C, inputs: Record<string, ArtifactReference>, services: Record<string, unknown> = {}, nodeId = "node-1"): ExecuteContext<C> {
  return { projectId: "proj-1", definitionId: "def-1", runId: `run-${nodeId}`, nodeId, attemptId: "a1", config, inputs, runtimeServices: { engine, ...services } };
}

async function rowsOf(env: Env, ref: ArtifactReference, sql: (table: string) => string) {
  const history = await env.useDatasetStore.getState().loadVersionHistory(ref.assetId!);
  const table = await env.registerDatasetVersionTable("proj-1", history.find((v) => v.id === ref.versionId)!, engine, `read-${Math.random().toString(36).slice(2)}`);
  return (await engine.query(sql(table))).rows;
}

describe("Split, Train and Evaluate past the in-memory limit", () => {
  beforeEach(async () => {
    installLocalStorageShim();
    installOpfsShim();
    engine = await wasmEngine();
  });
  afterEach(async () => {
    await engine.close();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("splits in the engine, trains a page at a time, and evaluates a page at a time", async () => {
    const env = await freshEnv();
    const data = await sortedTable(env);

    // ── Split ──
    const split = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "random" as const, randomSeed: 7 }, { data }, {}, "split"));
    expect(split.reason ?? "").toBe("");
    expect(split.ok).toBe(true);
    expect(split.diagnostics[0]).toBe("Split: train=175000, val=37500, test=37500");
    const partitions = split.outputs.partitions;
    const [counts] = await rowsOf(env, partitions, (t) => `SELECT count(*) FILTER (WHERE split = 'train'), count(*) FILTER (WHERE split = 'val'), count(*) FILTER (WHERE split = 'test'), count(*) FROM ${t}`);
    expect(counts).toEqual([175_000, 37_500, 37_500, ROWS]);
    // The table came in sorted by class; it was written shuffled, so the first rows hold both
    const [early] = await rowsOf(env, partitions, (t) => `SELECT count(DISTINCT band) FROM (SELECT band FROM ${t} LIMIT 2000)`);
    expect(early[0]).toBe(2);
    // and the same seed gives the same split
    const again = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "random" as const, randomSeed: 7, output: { mode: "dedicated" as const, name: "second" } }, { data }, {}, "split2"));
    const same = await rowsOf(env, again.outputs.partitions, (t) => `SELECT x1, x2, split FROM ${t} LIMIT 500`);
    const first = await rowsOf(env, partitions, (t) => `SELECT x1, x2, split FROM ${t} LIMIT 500`);
    expect(same).toEqual(first);

    // ── Train, a page at a time ──
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Band net", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!;
    const saved: Parameters<typeof tfScriptWorkerFactory>[0] = [];
    const pulls: unknown[] = [];
    const worker = tfScriptWorkerFactory(saved);
    const trained = await env.trainModelGraphAdapter.execute(ctxFor({ projectId: "proj-1", modelGraphAssetId: graphAsset.id }, { data: partitions }, { tfjsWorkerFactory: worker }, "train"));
    expect(trained.reason ?? "").toBe("");
    expect(trained.ok).toBe(true);
    void pulls;
    expect(trained.diagnostics.join(" ")).toContain("Trained \"band-net\" for 6 epoch(s) on 175000 train row(s)");
    expect(trained.diagnostics.join(" ")).toContain("a page of 20,000 rows at a time");
    expect(saved[0].meta.featureNames).toEqual(["x1", "x2"]);
    expect(saved[0].meta.classNames).toEqual(["high", "low"]);

    const run = env.projectStore.getAssetsByType("trainingRun", "proj-1")[0];
    expect(run.metadata.rows).toMatchObject({ train: 175_000, val: 37_500, test: 37_500, usedForTraining: 175_000, droppedMissingTarget: 0 });
    // the table is separable by a line: a few epochs of pages should have found most of it
    const lastEpoch = run.metadata.metrics as { accuracy?: number; valAccuracy?: number; epoch: number };
    expect(lastEpoch.epoch).toBe(6);
    expect(lastEpoch.valAccuracy ?? 0).toBeGreaterThan(0.9);

    // ── Evaluate, a page at a time ──
    const model = trained.outputs.model;
    const modelAsset = env.projectStore.getAsset(model.assetId!, "proj-1")!;
    const artifact = (await env.loadModelArtifact("proj-1", modelAsset.metadata.hash as string))!;
    const evaluated = await env.evaluateModelAdapter.execute(
      ctxFor({ projectId: "proj-1", partition: "test" as const, partitions: ["test" as const, "val" as const] }, { model, data: partitions }, { tfjsWorkerFactory: tfNodeWorkerFactory(() => env.deserializeModelArtifact(artifact)) }, "evaluate"),
    );
    expect(evaluated.reason ?? "").toBe("");
    expect(evaluated.ok).toBe(true);
    expect(evaluated.diagnostics[0]).toContain('on 37500 test row(s): accuracy');
    const records = env.projectStore.getAssetsByType("evaluationRun", "proj-1");
    expect(records.map((r) => r.metadata.partition).sort()).toEqual(["test", "val"]);
    const testRecord = records.find((r) => r.metadata.partition === "test")!;
    expect(testRecord.metadata.rows).toEqual({ scored: 37_500, excludedMissingTarget: 0, excludedUnknownLabel: 0 });
    const metrics = testRecord.metadata.metrics as { accuracy: number };
    expect(metrics.accuracy).toBeGreaterThan(0.9);
    expect(testRecord.metadata.scores).toBeTruthy(); // under a million rows, the ROC is kept
  }, 280_000);

  it("splits sequentially without shuffling: the earliest rows train", async () => {
    const env = await freshEnv();
    const data = await sortedTable(env);
    const split = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.6, valFraction: 0.2, splitMode: "sequential" as const, randomSeed: 1 }, { data }, {}, "seq"));
    expect(split.ok).toBe(true);
    const [row] = await rowsOf(env, split.outputs.partitions, (t) => `SELECT max(CASE WHEN split = 'train' THEN i END), min(CASE WHEN split = 'val' THEN i END), max(CASE WHEN split = 'val' THEN i END), min(CASE WHEN split = 'test' THEN i END) FROM (SELECT row_number() OVER () AS i, split FROM ${t})`);
    expect(row).toEqual([150_000, 150_001, 200_000, 200_001]);
  }, 120_000);

  it("keeps each class's proportions when stratified", async () => {
    const env = await freshEnv();
    const data = await sortedTable(env);
    const split = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "stratified" as const, randomSeed: 3, stratifyColumn: "band" }, { data }, {}, "strat"));
    expect(split.ok).toBe(true);
    const rows = await rowsOf(env, split.outputs.partitions, (t) => `SELECT band, count(*) FILTER (WHERE split = 'train') AS tr, count(*) AS n FROM ${t} GROUP BY band ORDER BY band`);
    for (const [, train, total] of rows) expect(Number(train)).toBe(Math.round(Number(total) * 0.7));
    expect(split.diagnostics[0]).toMatch(/^Split: train=\d+, val=\d+, test=\d+$/);
  }, 120_000);

  it("refuses what it cannot train or score on a table this big, naming the reason", async () => {
    const env = await freshEnv();
    const data = await sortedTable(env);
    const noSplit = await env.trainModelGraphAdapter.execute(
      ctxFor({ projectId: "proj-1", modelGraphAssetId: env.projectStore.upsertAsset({ type: "modelGraph", name: "g", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!.id }, { data }, { tfjsWorkerFactory: tfScriptWorkerFactory() }, "nosplit"),
    );
    expect(noSplit.ok).toBe(false);
    expect(noSplit.reason).toContain('has no "split" column');

    const split = await env.splitDatasetAdapter.execute(ctxFor({ projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "random" as const, randomSeed: 1 }, { data }, {}, "s"));
    const textFeature = env.projectStore.upsertAsset(
      { type: "modelGraph", name: "text target", module: "modelBuilder", status: "ready", metadata: { graph: { ...graph, nodes: graph.nodes.map((n) => (n.id === "out" ? { ...n, config: { targetColumn: "x1", taskType: "classification" } } : n)) } } },
      "proj-1",
    )!;
    const tooManyClasses = await env.trainModelGraphAdapter.execute(ctxFor({ projectId: "proj-1", modelGraphAssetId: textFeature.id }, { data: split.outputs.partitions }, { tfjsWorkerFactory: tfScriptWorkerFactory() }, "many"));
    expect(tooManyClasses.ok).toBe(false);
    expect(tooManyClasses.reason).toMatch(/more than 1000 distinct values|isn't numeric|last Dense layer/);
  }, 120_000);
});
