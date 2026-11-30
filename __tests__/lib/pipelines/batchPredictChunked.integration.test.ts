// ml.batchPredict on a table past the in-memory limit (200,000 rows): scored a chunk at a time through the real DuckDB-WASM engine and the real prediction script run with real
// TensorFlow.js (CPU), with the table never held as rows — the result is a table kept as partitions, one per chunk, each chunk's own columns exactly as the engine held them plus the
// predictions. Checked: every row once and in order, the numbers, a row with no features left unscored (or the run failing, by choice), a cancel publishing nothing, and the
// refusal for a model that reads text or pictures.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { denseNetwork, tfNodeWorkerFactory } from "../../helpers/tfNodeWorker";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { BatchPredictAdapterConfig } from "../../../lib/pipelines/adapters/batchPredictAdapter";

const ROWS = 250_000;
let engine: EngineHandle;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../../lib/ml/browserModels");
  const { batchPredictAdapter } = await import("../../../lib/pipelines/adapters/batchPredictAdapter");
  const { registerDatasetVersionTable } = await import("../../../lib/pipelines/assets/registerDatasetVersionTable");
  const read = await import("../../../lib/dataHub/partitions/read");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, browserModels, batchPredictAdapter, registerDatasetVersionTable, read };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** A 250,000-row table written by the engine itself as Parquet: x is empty on five rows. */
async function bigTable(env: Env): Promise<ArtifactReference> {
  const out = `big-${Math.random().toString(36).slice(2)}.parquet`;
  await engine.query(
    `COPY (SELECT CAST(range AS BIGINT) AS id, CASE WHEN range % 50000 = 7 THEN NULL ELSE (range % 100) / 100.0 END AS x, ((range * 7) % 100) / 100.0 AS y, 'row ' || range AS note FROM range(${ROWS})) TO '${out}' (FORMAT PARQUET, COMPRESSION ZSTD)`,
  );
  const bytes = await engine.readFile(out);
  await engine.dropFile(out);
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "big", kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([new Uint8Array(bytes)], "data.parquet", { type: "application/vnd.apache.parquet" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet", kind: "file", role: "primary", formatId: "parquet",
    blob: { hash: stored.hash, size: stored.size, contentType: "application/vnd.apache.parquet" }, headers: ["id", "x", "y", "note"], rowCount: ROWS, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.parquet", stats: { fileCount: 1, totalBytes: stored.size, rowCount: ROWS, columnCount: 4 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const regressor: ModelArtifactFile = {
  formatVersion: 1, kind: "model", modelName: "line", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "regression" }, inputShape: [2], featureNames: ["x", "y"], topology: { m: 1 }, weightSpecs: [], weightDataBase64: "",
};
const classifier: ModelArtifactFile = { ...regressor, modelName: "split", modality: { input: "tabular", output: "classification" }, classNames: ["low", "high"] };

async function register(env: Env, artifact: ModelArtifactFile, metadata: Record<string, unknown>): Promise<ArtifactReference> {
  const registered = await env.browserModels.registerBrowserModel("proj-1", artifact, { metadata });
  return { kind: "ModelArtifact", projectId: "proj-1", assetId: registered!.asset.id };
}

const line = () => denseNetwork(2, [{ kernel: [[2], [3]], bias: [1], activation: "linear" }]);
const twoClass = () => denseNetwork(2, [{ kernel: [[-1, 1], [-1, 1]], bias: [1, -1], activation: "softmax" }]); // "high" when x + y > 1

function ctxFor(config: Partial<BatchPredictAdapterConfig>, inputs: Record<string, ArtifactReference>, build: () => ReturnType<typeof line>, extra: Partial<ExecuteContext<BatchPredictAdapterConfig>> = {}): ExecuteContext<BatchPredictAdapterConfig> {
  return {
    projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config: { projectId: "proj-1", ...config }, inputs,
    runtimeServices: { engine, tfjsWorkerFactory: tfNodeWorkerFactory(build) }, ...extra,
  };
}

async function readTable(env: Env, ref: ArtifactReference): Promise<string> {
  const history = await env.useDatasetStore.getState().loadVersionHistory(ref.assetId!);
  return env.registerDatasetVersionTable("proj-1", history.find((v) => v.id === ref.versionId)!, engine, `read-${Math.random().toString(36).slice(2)}`);
}

describe("ml.batchPredict past the in-memory limit", () => {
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

  it("scores every row once, in order, a chunk at a time, and keeps the result as partitions", async () => {
    const env = await freshEnv();
    const data = await bigTable(env);
    const model = await register(env, regressor, { targetColumn: "z", taskType: "regression" });

    const result = await env.batchPredictAdapter.execute(ctxFor({}, { model, data }, line));
    expect(result.ok).toBe(true);
    expect(result.diagnostics.join(" ")).toContain("Predicted 249,995 of 250,000 row(s)");
    expect(result.diagnostics.join(" ")).toContain("13 partitions");

    const out = result.outputs.predictions;
    const history = await env.useDatasetStore.getState().loadVersionHistory(out.assetId!);
    const version = history.find((v) => v.id === out.versionId)!;
    expect(version.stats).toMatchObject({ rowCount: ROWS, fileCount: 14 });
    const primary = (await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!))!;
    const manifest = await env.read.readManifest("proj-1", primary);
    expect(manifest.partitionColumn).toBeNull();
    expect(manifest.partitions.map((p) => p.rowCount)).toEqual([...Array(12).fill(20_000), 10_000]);
    expect(manifest.columns.map((c) => c.name)).toEqual(["row_id", "id", "x", "y", "note", "prediction", "prediction_status"]);

    const table = await readTable(env, out);
    const stats = (await engine.query(
      `SELECT count(*), count(DISTINCT row_id), min(row_id), max(row_id), sum(id = row_id), sum(CASE WHEN prediction_status = 'ok' THEN 1 ELSE 0 END), sum(CASE WHEN prediction IS NULL THEN 1 ELSE 0 END), ` +
        `max(abs(prediction - (2 * x + 3 * y + 1))), min(note = 'row ' || id) FROM ${table}`,
    )).rows[0];
    expect(stats.slice(0, 4)).toEqual([ROWS, ROWS, 0, ROWS - 1]);
    expect(stats[4]).toBe(ROWS); // the rows are in their original order: row_id is the id
    expect(stats[5]).toBe(ROWS - 5);
    expect(stats[6]).toBe(5); // the five rows with no x are left without a prediction
    expect(Number(stats[7])).toBeLessThan(1e-4); // float32 arithmetic
    expect(stats[8]).toBe(true); // the engine's own columns came through untouched
    expect((await engine.query(`SELECT prediction_status FROM ${table} WHERE id = 7`)).rows[0][0]).toBe("missing_or_invalid_features");

    const asset = env.projectStore.getAssetsByType("predictionDataset", "proj-1")[0];
    expect(asset.metadata.rows).toEqual({ total: ROWS, predicted: ROWS - 5, unscored: 5 });
  }, 120_000);

  it("adds the class, its confidence and one probability per class for a classifier", async () => {
    const env = await freshEnv();
    const data = await bigTable(env);
    const model = await register(env, classifier, { targetColumn: "band", taskType: "classification" });
    const result = await env.batchPredictAdapter.execute(ctxFor({}, { model, data }, twoClass));
    expect(result.ok).toBe(true);
    const table = await readTable(env, result.outputs.predictions);
    const columns = (await engine.query(`SELECT * FROM ${table} LIMIT 0`)).columns.map((c) => c.name);
    expect(columns.slice(5)).toEqual(["prediction", "prediction_confidence", "prob_low", "prob_high", "prediction_status"]);
    const wrong = (await engine.query(`SELECT count(*) FROM ${table} WHERE prediction_status = 'ok' AND prediction <> CASE WHEN x + y > 1 THEN 'high' ELSE 'low' END`)).rows[0][0];
    expect(wrong).toBe(0);
    expect(Number((await engine.query(`SELECT max(abs(prob_low + prob_high - 1)) FROM ${table} WHERE prediction_status = 'ok'`)).rows[0][0])).toBeLessThan(1e-5);
  }, 120_000);

  it("fails, naming the rows, when the step is set to fail on a missing feature", async () => {
    const env = await freshEnv();
    const data = await bigTable(env);
    const model = await register(env, regressor, { targetColumn: "z", taskType: "regression" });
    const before = Object.keys(env.useDatasetStore.getState().datasets).length;
    const result = await env.batchPredictAdapter.execute(ctxFor({ onBadRows: "fail" }, { model, data }, line));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("1 row(s) in rows 1–20,000 have a missing or non-numeric feature value");
    expect(Object.keys(env.useDatasetStore.getState().datasets).length).toBe(before); // nothing was published
  }, 120_000);

  it("publishes nothing when it is cancelled part-way", async () => {
    const env = await freshEnv();
    const data = await bigTable(env);
    const model = await register(env, regressor, { targetColumn: "z", taskType: "regression" });
    const controller = new AbortController();
    const result = await env.batchPredictAdapter.execute(
      ctxFor({}, { model, data }, line, {
        cancellationSignal: controller.signal,
        onProgress: (fraction) => {
          if (typeof fraction === "number" && fraction > 0) controller.abort();
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Cancelled.");
    expect(env.projectStore.getAssetsByType("predictionDataset", "proj-1")).toHaveLength(0);
  }, 120_000);

  it("refuses a model that reads text or pictures, because those go through an encoder one at a time", async () => {
    const env = await freshEnv();
    const data = await bigTable(env);
    const encoded: ModelArtifactFile = { ...classifier, modelName: "words", featureNames: undefined, encoder: { kind: "text", modelId: "Xenova/some-encoder", dimension: 2 } as never };
    const model = await register(env, encoded, { targetColumn: "band", taskType: "classification", classNames: ["a", "b"], inputColumn: "note" });
    const result = await env.batchPredictAdapter.execute(ctxFor({}, { model, data }, twoClass));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Only a model that reads table columns is scored a chunk at a time");
  }, 120_000);
});
