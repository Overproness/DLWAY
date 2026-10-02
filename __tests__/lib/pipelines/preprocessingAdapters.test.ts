// PIPE-010: fit-on-train / apply-fitted preprocessing. The sentinel test at the centre proves that
// what the held-out rows contain cannot change the fitted state.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { Edge } from "@xyflow/react";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { PrepFlowNode } from "../../../lib/ml/preprocessing/graph/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";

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

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { serializeGraph } = await import("../../../lib/ml/preprocessing/graph/graphSerialization");
  const fittedStore = await import("../../../lib/ml/fittedPreprocessing");
  const { fitPreprocessingAdapter } = await import("../../../lib/pipelines/adapters/fitPreprocessingAdapter");
  const { applyPreprocessingAdapter } = await import("../../../lib/pipelines/adapters/applyPreprocessingAdapter");
  const { readFittedAdapter } = await import("../../../lib/pipelines/adapters/readFittedAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, serializeGraph, fittedStore, fitPreprocessingAdapter, applyPreprocessingAdapter, readFittedAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string, csvText: string, kind: ArtifactReference["kind"] = "Dataset"): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 0, columnCount: 0 },
  });
  return { kind, projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

async function readCsv(env: Env, versionId: string): Promise<string[][]> {
  const version = env.useDatasetStore.getState().versions[versionId];
  const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  const text = await (await env.opfs.getBlobByHash("proj-1", asset!.blob!.hash))!.text();
  return text.trim().split("\n").map((l) => l.split(","));
}

function stepNode(id: string, transformId: string, params: Record<string, unknown>): PrepFlowNode {
  return { id, type: "default", position: { x: 200, y: 0 }, data: { kind: "step", transformId, enabled: true, status: "configured", params } };
}

/** A saved single-chain PrepFlow workflow: source -> step(s) -> the last step is the output. */
function saveWorkflow(env: Env, steps: PrepFlowNode[], opts: { targetColumns?: string[]; name?: string; extraSource?: boolean } = {}) {
  const nodes: PrepFlowNode[] = [{ id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "ds-any", datasetName: "data" } }, ...steps];
  const edges: Edge[] = steps.map((s, i) => ({ id: `e${i}`, source: i === 0 ? "src" : steps[i - 1].id, target: s.id }));
  return env.projectStore.upsertAsset(
    {
      type: "prepFlow", name: opts.name ?? "scale x", module: "prepFlow", status: "ready",
      metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: steps[steps.length - 1].id, targetColumns: opts.targetColumns } },
    },
    "proj-1",
  )!;
}

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, nodeId = "node-1"): ExecuteContext<T> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId, attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine() } };
}

const zScore = (id = "z1") => stepNode(id, "z-score-standardization", { columns: ["x"] });

/** 10 train rows x = 1..10, then held-out rows whose x is `heldOutX`. */
function splitCsv(heldOutX: number): string {
  const rows = ["x,label,split"];
  for (let i = 1; i <= 10; i++) rows.push(`${i},${i % 2 ? "a" : "b"},train`);
  rows.push(`${heldOutX},a,val`, `${heldOutX},b,val`, `${heldOutX},a,test`, `${heldOutX},b,test`);
  return rows.join("\n");
}

const TRAIN_MEAN = 5.5;
const TRAIN_STD = Math.sqrt(82.5 / 9); // sample std of 1..10

describe("ml.fitPreprocessing", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("fits on the training rows only, applies the same fitted state to held-out rows, and keeps the split column", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "rows", splitCsv(100), "DatasetPartitions");
    const workflow = saveWorkflow(env, [zScore()]);
    const config = { projectId: "proj-1", prepFlowAssetId: workflow.id };

    expect((await env.fitPreprocessingAdapter.validate(config)).ok).toBe(true);
    const result = await env.fitPreprocessingAdapter.execute(ctxFor(config, { data }));
    expect(result.ok).toBe(true);

    const out = result.outputs.output;
    expect(out.kind).toBe("DatasetPartitions");
    expect(env.useDatasetStore.getState().datasets[out.assetId!].name).toBe("rows (preprocessed)");
    const [header, ...rows] = await readCsv(env, out.versionId!);
    expect(header).toEqual(["x", "label", "split"]);
    const bySplit = (s: string) => rows.filter((r) => r[2] === s);
    expect([bySplit("train").length, bySplit("val").length, bySplit("test").length]).toEqual([10, 2, 2]);

    // Train rows are standardized with the train mean/std; held-out rows with THOSE SAME numbers.
    expect(Number(bySplit("train")[0][0])).toBeCloseTo((1 - TRAIN_MEAN) / TRAIN_STD, 5);
    expect(Number(bySplit("val")[0][0])).toBeCloseTo((100 - TRAIN_MEAN) / TRAIN_STD, 5);
    expect(Number(bySplit("test")[1][0])).toBeCloseTo((100 - TRAIN_MEAN) / TRAIN_STD, 5);

    const fitted = await env.fittedStore.loadFittedPreprocessing("proj-1", result.outputs.fitted.contentHash!);
    const state = fitted!.pipeline.fittedStates["z1"].state as { params: { x: { mean: number; std: number } } };
    expect(state.params.x.mean).toBeCloseTo(TRAIN_MEAN);
    expect(state.params.x.std).toBeCloseTo(TRAIN_STD);
    expect(fitted!.fit).toMatchObject({ partition: "train", rowsFitted: 10, prepFlowAssetId: workflow.id });
    expect(fitted!.inputColumns.map((c) => c.name)).toEqual(["x", "label"]); // split is not a feature of the fit
    expect(result.outputs.fitted.label).toBe("1 step · fitted on 10 train rows");
    expect(env.projectStore.getAsset(result.outputs.fitted.assetId!, "proj-1")?.type).toBe("fittedPreprocessing");
    expect(env.projectStore.getAsset(out.versionId!, "proj-1")?.inputs).toEqual(expect.arrayContaining([result.outputs.fitted.assetId!])); // lineage
  });

  it("SENTINEL: what the validation and test rows contain cannot change the fitted state", async () => {
    const env = await freshEnv();
    const workflow = saveWorkflow(env, [zScore()]);
    const config = { projectId: "proj-1", prepFlowAssetId: workflow.id };

    const calm = await addDataset(env, "calm", splitCsv(7), "DatasetPartitions");
    const wild = await addDataset(env, "wild", splitCsv(1e9), "DatasetPartitions");
    const a = await env.fitPreprocessingAdapter.execute(ctxFor(config, { data: calm }, "node-a"));
    const b = await env.fitPreprocessingAdapter.execute(ctxFor(config, { data: wild }, "node-b"));

    const fittedA = (await env.fittedStore.loadFittedPreprocessing("proj-1", a.outputs.fitted.contentHash!))!;
    const fittedB = (await env.fittedStore.loadFittedPreprocessing("proj-1", b.outputs.fitted.contentHash!))!;
    expect(fittedB.pipeline.fittedStates["z1"].state).toEqual(fittedA.pipeline.fittedStates["z1"].state);

    // The train rows come out identical whatever the held-out rows were.
    const trainRows = async (versionId: string) => (await readCsv(env, versionId)).slice(1).filter((r) => r[2] === "train");
    expect(await trainRows(b.outputs.output.versionId!)).toEqual(await trainRows(a.outputs.output.versionId!));
    // ...and the held-out rows carry the extreme value through the SAME transformation, not into the statistics.
    const wildVal = (await readCsv(env, b.outputs.output.versionId!)).slice(1).find((r) => r[2] === "val")!;
    expect(Number(wildVal[0])).toBeCloseTo((1e9 - TRAIN_MEAN) / TRAIN_STD, 3);
  });

  it("runs training-only steps on the training rows alone", async () => {
    const env = await freshEnv();
    // 6 'a' and 2 'b' in train; undersampling the majority class leaves 2 + 2. Held-out rows must be untouched.
    const csv = ["x,label,split", ...[1, 2, 3, 4, 5, 6].map((i) => `${i},a,train`), "7,b,train", "8,b,train", "9,a,val", "10,a,val", "11,a,val", "12,a,test", "13,a,test"].join("\n");
    const data = await addDataset(env, "imbalanced", csv, "DatasetPartitions");
    const workflow = saveWorkflow(env, [stepNode("u1", "random-undersample", { targetRatio: 1, randomSeed: 1 })], { targetColumns: ["label"] });

    const result = await env.fitPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1", prepFlowAssetId: workflow.id }, { data }));
    expect(result.ok).toBe(true);
    const rows = (await readCsv(env, result.outputs.output.versionId!)).slice(1);
    const count = (s: string) => rows.filter((r) => r[2] === s).length;
    expect([count("train"), count("val"), count("test")]).toEqual([4, 3, 2]);
  });

  it("refuses data with no split column or no training rows, and one whose split values are unknown", async () => {
    const env = await freshEnv();
    const workflow = saveWorkflow(env, [zScore()]);
    const config = { projectId: "proj-1", prepFlowAssetId: workflow.id };

    const noSplit = await addDataset(env, "nosplit", "x,label\n1,a\n2,b", "DatasetPartitions");
    expect((await env.fitPreprocessingAdapter.execute(ctxFor(config, { data: noSplit }))).reason).toMatch(/no "split" column/);

    const noTrain = await addDataset(env, "notrain", "x,label,split\n1,a,val\n2,b,test", "DatasetPartitions");
    expect((await env.fitPreprocessingAdapter.execute(ctxFor(config, { data: noTrain }))).reason).toMatch(/no "train" rows/);

    const odd = await addDataset(env, "odd", "x,label,split\n1,a,train\n2,b,holdout", "DatasetPartitions");
    expect((await env.fitPreprocessingAdapter.execute(ctxFor(config, { data: odd }))).reason).toMatch(/1 row\(s\) have a "split" value other than/);
  });

  it("validate() explains a workflow that can't be fitted: missing, not a single chain, or without steps", async () => {
    const env = await freshEnv();
    const missing = await env.fitPreprocessingAdapter.validate({ projectId: "proj-1", prepFlowAssetId: "nope" });
    expect(missing.issues[0].message).toMatch(/no longer exists/);

    // A join needs a second dataset every time, so it can't be replayed from fitted state.
    const join = stepNode("j1", "union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: {} });
    const workflow = saveWorkflow(env, [join], { name: "combine" });
    const multi = await env.fitPreprocessingAdapter.validate({ projectId: "proj-1", prepFlowAssetId: workflow.id });
    expect(multi.ok).toBe(false);
    expect(multi.issues[0].message).toMatch(/combines two datasets/);

    const disabled = saveWorkflow(env, [{ ...zScore("z9"), data: { ...zScore("z9").data, enabled: false } as never }], { name: "off" });
    expect((await env.fitPreprocessingAdapter.validate({ projectId: "proj-1", prepFlowAssetId: disabled.id })).issues[0].message).toMatch(/no enabled steps/);
  });
});

describe("ml.applyPreprocessing and ml.readFitted", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function fitted(env: Env) {
    const data = await addDataset(env, "train-side", splitCsv(3), "DatasetPartitions");
    const workflow = saveWorkflow(env, [zScore(), stepNode("u1", "random-undersample", { targetRatio: 1, randomSeed: 1 })], { targetColumns: ["label"] });
    const result = await env.fitPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1", prepFlowAssetId: workflow.id }, { data }));
    return result.outputs.fitted;
  }

  it("applies the fitted state to new data with its own statistics ignored, and skips training-only steps", async () => {
    const env = await freshEnv();
    const fittedRef = await fitted(env);
    const fresh = await addDataset(env, "fresh", "x,label\n5.5,a\n100,b\n7,a\n8,a\n9,a");

    const result = await env.applyPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1" }, { data: fresh, fitted: fittedRef }, "node-apply"));
    expect(result.ok).toBe(true);
    const rows = (await readCsv(env, result.outputs.output.versionId!)).slice(1);
    expect(rows).toHaveLength(5); // the undersampling step is training-only: no rows are removed when applying
    expect(Number(rows[0][0])).toBeCloseTo(0, 6); // 5.5 is the TRAIN mean, not the fresh data's
    expect(Number(rows[1][0])).toBeCloseTo((100 - TRAIN_MEAN) / TRAIN_STD, 5);
    expect(env.useDatasetStore.getState().datasets[result.outputs.output.assetId!].name).toBe("fresh (preprocessed)");
  });

  it("gives the same numbers as the fit step did for the same rows (fit → apply is repeatable)", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "rows", splitCsv(50), "DatasetPartitions");
    const workflow = saveWorkflow(env, [zScore()]);
    const fit = await env.fitPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1", prepFlowAssetId: workflow.id }, { data }));
    const plain = await addDataset(env, "plain", "x,label\n1,a\n10,b\n50,a");

    const applied = await env.applyPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1" }, { data: plain, fitted: fit.outputs.fitted }, "node-2"));
    const fromApply = (await readCsv(env, applied.outputs.output.versionId!)).slice(1).map((r) => Number(r[0]));
    const fromFit = (await readCsv(env, fit.outputs.output.versionId!)).slice(1);
    const trainFirst = Number(fromFit.find((r) => r[2] === "train" && r[0] !== undefined)![0]);
    expect(fromApply[0]).toBeCloseTo(trainFirst, 6); // x = 1
    expect(fromApply[2]).toBeCloseTo(Number(fromFit.find((r) => r[2] === "val")![0]), 6); // x = 50
  });

  it("explains a missing fitted input, missing columns, and a damaged stored copy", async () => {
    const env = await freshEnv();
    const fittedRef = await fitted(env);
    const noX = await addDataset(env, "nox", "z,label\n1,a");

    expect((await env.applyPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1" }, { data: noX }))).reason).toMatch(/"fitted" input isn't connected/);
    const missing = await env.applyPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1" }, { data: noX, fitted: fittedRef }));
    expect(missing.reason).toMatch(/missing column\(s\) the preprocessing was fitted on: x/);
    const damaged = await env.applyPreprocessingAdapter.execute(ctxFor({ projectId: "proj-1" }, { data: noX, fitted: { ...fittedRef, contentHash: "sha256-" + "0".repeat(64) } }));
    expect(damaged.reason).toMatch(/missing or damaged/);
  });

  it("readFitted hands a registered fitted preprocessing to downstream steps, and refuses a missing one", async () => {
    const env = await freshEnv();
    const fittedRef = await fitted(env);
    const config = { projectId: "proj-1", fittedAssetId: fittedRef.assetId! };

    expect((await env.readFittedAdapter.validate(config)).ok).toBe(true);
    const result = await env.readFittedAdapter.execute(ctxFor(config, {}));
    expect(result.outputs.fitted).toMatchObject({ kind: "FittedPreprocessing", assetId: fittedRef.assetId, contentHash: fittedRef.contentHash });
    expect(result.outputs.fitted.label).toMatch(/2 steps · fitted on 10 train rows/);

    const gone = await env.readFittedAdapter.validate({ projectId: "proj-1", fittedAssetId: "nope" });
    expect(gone.ok).toBe(false);
  });
});
