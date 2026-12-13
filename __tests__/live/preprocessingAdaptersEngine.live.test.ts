// Opt-in: Fit preprocessing and Apply preprocessing over a table the page cannot hold (more rows than ML_MAX_ROWS) run in the data engine, on a REAL DuckDB (DLWAY_LIVE_DUCKDB=wasm):
// what the steps learn from the train rows reaches the fitted file (as the step in memory keeps it), the rows come out train, validation, test with their split word, and Apply writes
// the same state onto other rows. A step that does not run in SQL is refused with its name. (lib/pipelines/ml/preprocessingOnEngine.ts)
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import type { Edge } from "@xyflow/react";
import type { DatasetAsset } from "../../lib/dataHub/model/types";
import type { PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import type { ArtifactReference, ExecuteContext } from "../../lib/pipelines/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../lib/dataHub/formats/index");
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../lib/dataHub/storage/opfs");
  const { serializeGraph } = await import("../../lib/ml/preprocessing/graph/graphSerialization");
  const fittedStore = await import("../../lib/ml/fittedPreprocessing");
  const { fitPreprocessingAdapter } = await import("../../lib/pipelines/adapters/fitPreprocessingAdapter");
  const { applyPreprocessingAdapter } = await import("../../lib/pipelines/adapters/applyPreprocessingAdapter");
  const { registerDatasetVersionTable } = await import("../../lib/pipelines/assets/registerDatasetVersionTable");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, serializeGraph, fittedStore, fitPreprocessingAdapter, applyPreprocessingAdapter, registerDatasetVersionTable };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string, csvText: string, rowCount: number, kind: ArtifactReference["kind"] = "Dataset"): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 0 },
  });
  return { kind, projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const stepNode = (id: string, transformId: string, params: Record<string, unknown>): PrepFlowNode => ({ id, type: "default", position: { x: 200, y: 0 }, data: { kind: "step", transformId, enabled: true, status: "configured", params } });

function saveWorkflow(env: Env, steps: PrepFlowNode[]) {
  const nodes: PrepFlowNode[] = [{ id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "ds-any", datasetName: "data" } }, ...steps];
  const edges: Edge[] = steps.map((s, i) => ({ id: `e${i}`, source: i === 0 ? "src" : steps[i - 1].id, target: s.id }));
  return env.projectStore.upsertAsset(
    { type: "prepFlow", name: "big flow", module: "prepFlow", status: "ready", metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: steps[steps.length - 1].id } } },
    "proj-1",
  )!;
}

const ctxFor = <T>(config: T, inputs: Record<string, ArtifactReference>, engine: EngineHandle, nodeId = "node-1"): ExecuteContext<T> => ({ projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId, attemptId: "a1", config, inputs, runtimeServices: { engine } });

/** More rows than the page holds (200,000): x = row number, a text column cycling through five words, and a split of 80/10/10 by row. */
const ROWS = 200_500;
function bigCsv(): string {
  const lines = ["x,tag,split"];
  for (let i = 1; i <= ROWS; i++) lines.push(`${i},${"abcde"[i % 5]},${i % 10 === 0 ? "val" : i % 10 === 5 ? "test" : "train"}`);
  return lines.join("\n");
}

describe.skipIf(!DUCKDB_ENABLED)("preprocessing past what the page holds runs in the data engine", { timeout: 600_000 }, () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("fits on the train rows, writes train, validation and test with their split word, and applies the same state to other rows", async () => {
    const env = await freshEnv();
    const engine = await realEngine();
    const data = await addDataset(env, "big", bigCsv(), ROWS, "DatasetPartitions");
    const workflow = saveWorkflow(env, [stepNode("z1", "z-score-standardization", { columns: ["x"] }), stepNode("o1", "one-hot-encode", { columns: ["tag"] })]);
    const config = { projectId: "proj-1", prepFlowAssetId: workflow.id };
    const fit = await env.fitPreprocessingAdapter.execute(ctxFor(config, { data }, engine));
    expect(fit.ok, String((fit as { reason?: string }).reason)).toBe(true);
    expect(fit.diagnostics.join(" ")).toMatch(/data engine/);

    // what it learned: the mean and the spread of x over the train rows
    const train = Array.from({ length: ROWS }, (_, k) => k + 1).filter((i) => i % 10 !== 0 && i % 10 !== 5);
    const mean = train.reduce((a, b) => a + b, 0) / train.length;
    const std = Math.sqrt(train.reduce((a, b) => a + (b - mean) ** 2, 0) / (train.length - 1));
    const file = await env.fittedStore.loadFittedPreprocessing("proj-1", fit.outputs.fitted.contentHash!);
    const z = file!.pipeline.fittedStates["z1"].state as { params: { x: { mean: number; std: number } } };
    expect(z.params.x.mean).toBeCloseTo(mean, 6);
    expect(z.params.x.std).toBeCloseTo(std, 6);
    expect((file!.pipeline.fittedStates["o1"].state as { categories: Record<string, string[]> }).categories.tag).toEqual(["b", "c", "d", "e"]); // no train row has an "a"
    expect(file!.fit).toMatchObject({ partition: "train", rowsFitted: train.length, prepFlowAssetId: workflow.id });
    expect(file!.inputColumns.map((c) => c.name)).toEqual(["x", "tag"]);
    expect(file!.outputColumns).toEqual(["x", "tag_b", "tag_c", "tag_d", "tag_e"]);

    // the rows: train, then validation, then test, the split word last
    const version = env.useDatasetStore.getState().versions[fit.outputs.output.versionId!];
    const table = await env.registerDatasetVersionTable("proj-1", version, engine, "big-out");
    const out = await engine.query(`SELECT * FROM ${table}`);
    expect(out.columns.map((c) => c.name)).toEqual(["x", "tag_b", "tag_c", "tag_d", "tag_e", "split"]);
    expect(out.rowCount).toBe(ROWS);
    const words = out.rows.map((r) => r[5]);
    const first = (w: string) => words.indexOf(w);
    expect([first("train"), first("val"), first("test")]).toEqual([0, train.length, train.length + 20_050]);
    expect(Number(out.rows[0][0])).toBeCloseTo((1 - mean) / std, 6);
    // a validation row is scaled with the TRAIN numbers
    expect(Number(out.rows[first("val")][0])).toBeCloseTo((10 - mean) / std, 6);
    expect(out.rows[0].slice(1, 5).map(Number)).toEqual([1, 0, 0, 0]); // x = 1 is a "b"
    expect(out.rows[first("val")].slice(1, 5).map(Number)).toEqual([0, 0, 0, 0]); // x = 10 is an "a": not among the train categories

    // Apply writes the same state onto other rows (past the limit too)
    const fresh = await addDataset(env, "fresh big", bigCsv().replace("x,tag,split", "x,tag").replace(/,(train|val|test)$/gm, ""), ROWS);
    const applied = await env.applyPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1" }, { data: fresh, fitted: fit.outputs.fitted }, engine, "node-apply"));
    expect(applied.ok, String((applied as { reason?: string }).reason)).toBe(true);
    const appliedTable = await env.registerDatasetVersionTable("proj-1", env.useDatasetStore.getState().versions[applied.outputs.output.versionId!], engine, "big-applied");
    const rows = (await engine.query(`SELECT * FROM ${appliedTable} LIMIT 3`)).rows;
    expect(Number(rows[0][0])).toBeCloseTo((1 - mean) / std, 6);
    expect(Number(rows[2][0])).toBeCloseTo((3 - mean) / std, 6);
  });

  it("a step that does not run in SQL is refused, with its name and why", async () => {
    const env = await freshEnv();
    const engine = await realEngine();
    // a column of texts the step reads as numbers and the engine does not (a hexadecimal, among words so that the column is text): Automated Schema Discovery folds a cast held to its own values, so this one runs in the page, which is refused (PCA used to be the
    // example here: its components of 150,000 rows were over what a query held, and are a table of the engine since D-64)
    const withHex = bigCsv().replace("x,tag,split", "x,tag,h,split").replace(/^(\d+),(\w),(train|val|test)$/gm, (_m, i: string, tag: string, split: string) => `${i},${tag},${Number(i) % 2 === 0 ? "0x10" : "word"},${split}`);
    const data = await addDataset(env, "big", withHex, ROWS, "DatasetPartitions");
    const workflow = saveWorkflow(env, [stepNode("p1", "schema-discovery", { overrideTypes: { h: "float64" } })]);
    const fit = await env.fitPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1", prepFlowAssetId: workflow.id }, { data }, engine));
    expect(fit.ok).toBe(false);
    expect((fit as { reason: string }).reason).toMatch(/200,500 rows, more than the 200,000/);
    expect((fit as { reason: string }).reason).toMatch(/Schema Discovery/i);
  });
});
