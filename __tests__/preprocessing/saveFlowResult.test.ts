// Saving a PrepFlow result: as the next version of the dataset it was made from, or as a new dataset; always typed Parquet when an engine is at hand (it used to be a new dataset of
// uncompressed JSON every time).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import { modelMetaFor, planFlowSave } from "../../lib/ml/preprocessing/saveFlowResult";
import { sourceDatasetIdsFeeding, stepNamesLeadingTo } from "../../lib/ml/preprocessing/graph/graphUtils";
import type { PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";

const frame: DataFrame = {
  rowCount: 3,
  columns: [
    { name: "tenure", type: "int64", values: [1, 2, 3] },
    { name: "Churn", type: "string", values: ["Yes", "No", "No"] },
  ],
};

describe("planFlowSave", () => {
  const datasets = {
    a: { kind: "tabular" as const, currentVersionId: "a2" },
    b: { kind: "tabular" as const, currentVersionId: "b1" },
    gone: { kind: "tabular" as const, currentVersionId: "g1", deletedAt: 1 },
  };
  const versions = { a2: { versionNumber: 2 }, b1: { versionNumber: 1 }, g1: { versionNumber: 1 } };
  const sources = [
    { id: "a", name: "orders.csv", versionId: "a2" },
    { id: "b", name: "customers.csv", versionId: "b1" },
    { id: "gone", name: "old", versionId: "g1" },
    { id: "db", name: "warehouse", queryBacked: true },
  ];

  it("offers a new version of the one dataset a workflow reads, and makes it the default", () => {
    const plan = planFlowSave({ feeding: ["a"], sources, datasets, versions });
    expect(plan.defaultKind).toBe("version");
    expect(plan.defaultDatasetId).toBe("a");
    expect(plan.sources).toEqual([{ datasetId: "a", name: "orders.csv", versionId: "a2", versionNumber: 2, currentVersionNumber: 2, canTakeVersion: true }]);
  });

  it("defaults to a new dataset when the workflow joins several, but still lets one of them take the version", () => {
    const plan = planFlowSave({ feeding: ["a", "b"], sources, datasets, versions });
    expect(plan.defaultKind).toBe("dataset");
    expect(plan.defaultDatasetId).toBe("a");
    expect(plan.sources.every((s) => s.canTakeVersion)).toBe(true);
  });

  it("cannot add a version to a trashed dataset or a live database query", () => {
    const plan = planFlowSave({ feeding: ["gone", "db"], sources, datasets, versions });
    expect(plan.sources.map((s) => s.canTakeVersion)).toEqual([false, false]);
    expect(plan.defaultKind).toBe("dataset");
    expect(plan.defaultDatasetId).toBeUndefined();
  });

  it("says which version the workflow read when the dataset has moved on since", () => {
    const plan = planFlowSave({ feeding: ["a"], sources, datasets, versions, readVersionIds: { a: "a1" }, readVersionNumbers: { a: 1 } });
    expect(plan.sources[0]).toMatchObject({ versionId: "a1", versionNumber: 1, currentVersionNumber: 2 });
  });
});

describe("modelMetaFor", () => {
  it("carries the targets the table still has, and the image shape", () => {
    expect(modelMetaFor(frame, ["Churn", "gone"])).toEqual({ targetColumns: ["Churn"] });
    expect(modelMetaFor({ ...frame, metadata: { imageShape: [8, 8, 3] } }, undefined)).toEqual({ imageShape: [8, 8, 3] });
  });

  it("keeps the earlier version's target when none is chosen now, unless the column is gone", () => {
    expect(modelMetaFor(frame, [], { targetColumns: ["Churn"] })).toEqual({ targetColumns: ["Churn"] });
    expect(modelMetaFor(frame, [], { targetColumns: ["dropped"] })).toBeUndefined();
    expect(modelMetaFor(frame, undefined)).toBeUndefined();
  });
});

describe("the graph helpers the save dialog reads", () => {
  const node = (id: string, data: PrepFlowNode["data"]): PrepFlowNode => ({ id, position: { x: 0, y: 0 }, data });
  const nodes: PrepFlowNode[] = [
    node("source-a", { kind: "source", datasetId: "a", datasetName: "orders" }),
    node("source-b", { kind: "source", datasetId: "b", datasetName: "customers" }),
    node("cast", { kind: "step", transformId: "cast-type", params: {}, enabled: true, status: "executed", label: "Data type" }),
    node("join", { kind: "step", transformId: "join", params: {}, enabled: true, status: "executed" }),
    node("impute", { kind: "step", transformId: "impute-statistic", params: {}, enabled: true, status: "executed", label: "Fill" }),
  ];
  const edges = [
    { id: "1", source: "source-a", target: "cast", targetHandle: "in" },
    { id: "2", source: "cast", target: "join", targetHandle: "left" },
    { id: "3", source: "source-b", target: "join", targetHandle: "right" },
    { id: "4", source: "join", target: "impute", targetHandle: "in" },
  ];

  it("finds every dataset that feeds a node, in port order", () => {
    expect(sourceDatasetIdsFeeding(nodes, edges, "impute")).toEqual(["a", "b"]);
    expect(sourceDatasetIdsFeeding(nodes, edges, "cast")).toEqual(["a"]);
    expect(sourceDatasetIdsFeeding(nodes, edges, "source-b")).toEqual(["b"]);
  });

  it("lists the steps that lead to a node, upstream first, along its first input", () => {
    const nameOf = (n: PrepFlowNode) => (n.data.kind === "step" ? (n.data.label ?? n.data.transformId) : "");
    expect(stepNamesLeadingTo(nodes, edges, "impute", nameOf)).toEqual(["Data type", "join", "Fill"]);
  });
});

describe("saveFlowResult", () => {
  const PARQUET_LOOKING = new Uint8Array([0x50, 0x41, 0x52, 0x31, 0, 0, 0, 0, 0x50, 0x41, 0x52, 0x31]);
  const fakeEngine = (): EngineHandle => ({
    query: vi.fn(async (): Promise<EngineQueryResult> => ({ columns: [], rowCount: 0, rows: [] })),
    queryArrow: vi.fn(),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => PARQUET_LOOKING),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  });

  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function env() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    await import("../../lib/dataHub/formats/index");
    const projectStore = await import("../../lib/project-store");
    const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
    const save = await import("../../lib/ml/preprocessing/saveFlowResult");
    await projectStore.initProjectStore();
    projectStore.ensureProject("proj-1", "proj-1");
    await useDatasetStore.getState().load("proj-1");
    const source = await useDatasetStore.getState().addDataset({
      name: "telco.csv",
      kind: "tabular",
      origin: "data_hub",
      mlSchema: { columns: [], updatedAt: 1 } as never,
      initialVersion: { createdBy: "import", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: 3, columnCount: 2 } },
    });
    return { useDatasetStore, save, source, projectStore };
  }

  it("adds the result as the next version of the dataset it came from, as typed Parquet, with the note and the target", async () => {
    const e = await env();
    const saved = await e.save.saveFlowResult(
      { projectId: "proj-1", df: frame, target: { kind: "version", datasetId: e.source.id }, inputs: [{ datasetId: e.source.id, versionId: e.source.currentVersionId }], targetColumns: ["Churn"], label: "PrepFlow: Fill" },
      fakeEngine(),
    );
    expect(saved).toMatchObject({ datasetId: e.source.id, datasetName: "telco.csv", versionNumber: 2, created: false, rowCount: 3, columnCount: 2 });
    const state = e.useDatasetStore.getState();
    expect(Object.keys(state.datasets)).toHaveLength(1); // no second dataset
    const version = state.versions[state.datasets[e.source.id].currentVersionId];
    expect(version).toMatchObject({ versionNumber: 2, createdBy: "prepflow", label: "PrepFlow: Fill", parentVersionId: e.source.currentVersionId, modelMeta: { targetColumns: ["Churn"] } });
    const asset = await state.getAsset(version.treeId, version.primaryAssetPath!);
    expect(asset?.formatId).toBe("parquet");
  });

  it("makes a new dataset when asked, which starts at v1 and inherits the first input's column roles", async () => {
    const e = await env();
    const saved = await e.save.saveFlowResult({ projectId: "proj-1", df: frame, target: { kind: "dataset", name: "telco (prepared)" }, inputs: [{ datasetId: e.source.id, versionId: e.source.currentVersionId }] }, fakeEngine());
    expect(saved).toMatchObject({ datasetName: "telco (prepared)", versionNumber: 1, created: true });
    const state = e.useDatasetStore.getState();
    const made = state.datasets[saved.datasetId];
    expect(made).toMatchObject({ origin: "preprocessing_output", kind: "tabular", versionCount: 1 });
    expect(made.mlSchema).toEqual(state.datasets[e.source.id].mlSchema);
    expect(state.versions[made.currentVersionId]).toMatchObject({ createdBy: "prepflow" });
    // The made dataset descends from the one it was made from.
    const assets = e.projectStore.getProjectAssets("proj-1");
    expect(assets.find((a) => a.id === saved.datasetId)?.inputs).toContain(e.source.id);
  });

  it("refuses a version for a dataset that is gone, and a new dataset with no name", async () => {
    const e = await env();
    await expect(e.save.saveFlowResult({ projectId: "proj-1", df: frame, target: { kind: "version", datasetId: "missing" }, inputs: [] }, fakeEngine())).rejects.toThrow(/isn't in the library/);
    await expect(e.save.saveFlowResult({ projectId: "proj-1", df: frame, target: { kind: "dataset", name: "  " }, inputs: [] }, fakeEngine())).rejects.toThrow(/name/);
    expect(Object.keys(e.useDatasetStore.getState().datasets)).toHaveLength(1);
  });
});
