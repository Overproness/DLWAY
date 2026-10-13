// The heads-up before a run: what the sources read, what is heavy, and what could hit a row limit.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { buildEstimate, ROW_CAPPED_OPERATIONS, type SourceRead } from "../../../lib/pipelines/runtime/estimate";
import type { PipelineEdge, PipelineNode } from "../../../lib/pipelines/types";

const node = (id: string, operationId: string, config: Record<string, unknown> = {}): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });
const wire = (a: string, b: string): PipelineEdge => ({ sourceNodeId: a, sourcePort: "output", targetNodeId: b, targetPort: "data", kind: "data" });
const read = (nodeId: string, rows: number, name = "big.csv"): SourceRead => ({ nodeId, datasetId: `ds-${nodeId}`, datasetName: name, versionNumber: 3, rows, bytes: rows * 10 });

describe("buildEstimate", () => {
  it("warns when a source holds more rows than a step after it accepts, naming both, and says could", () => {
    const nodes = [node("r", "dataHub.readDataset"), node("s", "ml.splitDataset"), node("t", "ml.trainModelGraph")];
    const estimate = buildEstimate(nodes, [wire("r", "s"), wire("s", "t")], [read("r", 450_000)]);
    expect(estimate.warnings).toHaveLength(1);
    expect(estimate.warnings[0]).toContain("“big.csv” has 450,000 rows");
    expect(estimate.warnings[0]).toContain("Split Dataset");
    expect(estimate.warnings[0]).toContain("Train Model");
    expect(estimate.warnings[0]).toContain("200,000");
    expect(estimate.warnings[0]).toContain("could stop");
  });

  it("says nothing for a source within the limit, at exactly the limit, or one no capped step follows", () => {
    const train = [node("r", "dataHub.readDataset"), node("t", "ml.trainModelGraph")];
    expect(buildEstimate(train, [wire("r", "t")], [read("r", 199_999)]).warnings).toEqual([]);
    expect(buildEstimate(train, [wire("r", "t")], [read("r", 200_000)]).warnings).toEqual([]);
    const save = [node("r", "dataHub.readDataset"), node("f", "files.saveToFolder")];
    expect(buildEstimate(save, [wire("r", "f")], [read("r", 5_000_000)]).warnings).toEqual([]);
  });

  it("only blames steps downstream of the big source", () => {
    const nodes = [node("big", "dataHub.readDataset"), node("small", "dataHub.readDataset"), node("t", "ml.trainModelGraph"), node("p", "ml.batchPredict")];
    const estimate = buildEstimate(nodes, [wire("big", "t"), wire("small", "p")], [read("big", 300_000, "orders"), read("small", 100, "tiny")]);
    expect(estimate.warnings).toHaveLength(1);
    expect(estimate.warnings[0]).toContain("Train Model");
    expect(estimate.warnings[0]).not.toContain("Batch Predict");
  });

  it("lists the steps that use TensorFlow.js or run your own code, and not the ones that don't", () => {
    const nodes = [node("r", "dataHub.readDataset"), node("c", "code.runScript"), node("t", "ml.trainModelGraph"), node("e", "ml.evaluateModel"), node("save", "files.saveToFolder")];
    const heavy = buildEstimate(nodes, [], []).heavy;
    expect(heavy.map((h) => h.nodeId)).toEqual(["c", "t", "e"]);
    expect(heavy.find((h) => h.nodeId === "t")!.why).toContain("TensorFlow.js");
    expect(heavy.find((h) => h.nodeId === "c")!.why).toBe("runs your own code");
  });

  it("carries a source it could not look up as a warning", () => {
    const estimate = buildEstimate([node("r", "dataHub.readDataset")], [], [{ nodeId: "r", datasetId: "gone", datasetName: "old.csv", problem: 'No dataset "gone".' }]);
    expect(estimate.warnings).toEqual(['old.csv: No dataset "gone".']);
  });

  it("covers every step the loaders apply the row limit to", () => {
    expect([...ROW_CAPPED_OPERATIONS]).toEqual(expect.arrayContaining(["ml.splitDataset", "ml.trainModelGraph", "ml.evaluateModel", "ml.batchPredict", "report.refreshDashboard"]));
  });
});

describe("estimateRun", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function setup() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    projectStore.ensureProject("proj-1", "proj-1");
    const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
    await useDatasetStore.getState().load("proj-1");
    const estimate = await import("../../../lib/pipelines/runtime/estimate");
    return { useDatasetStore, estimate };
  }

  it("reads the version, rows and size of what a source step reads. The pinned version when it is pinned", async () => {
    const { useDatasetStore, estimate } = await setup();
    const dataset = await useDatasetStore.getState().addDataset({ name: "sales.csv", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [], primaryAssetPath: "", stats: { fileCount: 1, totalBytes: 2048, rowCount: 120, columnCount: 3 } });
    await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [], primaryAssetPath: "", stats: { fileCount: 1, totalBytes: 4096, rowCount: 250, columnCount: 3 } });

    const latest = await estimate.estimateRun("proj-1", [node("r", "dataHub.readDataset", { datasetId: dataset.id, policy: { policy: "latestReady" } })], []);
    expect(latest.reads[0]).toMatchObject({ datasetName: "sales.csv", rows: 250, bytes: 4096 });
    const pinned = await estimate.estimateRun("proj-1", [node("r", "dataHub.readDataset", { datasetId: dataset.id, policy: { policy: "pinned", versionId: v2.id } })], []);
    expect(pinned.reads[0]).toMatchObject({ rows: 120, bytes: 2048, versionNumber: v2.versionNumber });
  });

  it("reads every dataset of a multi-source PrepFlow step, and reports a dataset that is gone instead of failing", async () => {
    const { useDatasetStore, estimate } = await setup();
    const a = await useDatasetStore.getState().addDataset({ name: "a.csv", kind: "tabular", origin: "data_hub" });
    await useDatasetStore.getState().addVersion(a.id, { createdBy: "import", assets: [], primaryAssetPath: "", stats: { fileCount: 1, totalBytes: 10, rowCount: 5, columnCount: 1 } });
    const flow = node("f", "prepFlow.runGraph", { sources: { s1: { datasetId: a.id, policy: { policy: "latestReady" } }, s2: { datasetId: "vanished", policy: { policy: "latestReady" } } } });
    const result = await estimate.estimateRun("proj-1", [flow], []);
    expect(result.reads.map((r) => [r.datasetName, r.rows ?? null])).toEqual([["a.csv", 5], ["vanished", null]]);
    expect(result.warnings.join(" ")).toContain("vanished");
  });

  it("has no reads for a pipeline whose steps read nothing by their own settings", async () => {
    const { estimate } = await setup();
    expect((await estimate.estimateRun("proj-1", [node("f", "files.saveToFolder")], [])).reads).toEqual([]);
  });
});
