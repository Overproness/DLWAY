// Compaction: removing old versions of a table. The store's removal first — what it takes away (the rows, the file lists and bytes
// nothing else uses, the graph entries) and what it leaves — then the plan that decides what may go, and that everything something
// still points at stays.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { NodeRun, PipelineNode, PipelineRun } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  await useDatasetStore.getState().load("proj-1");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const idb = await import("../../../lib/idb/schema");
  const idbDb = await import("../../../lib/idb/db");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const compaction = await import("../../../lib/pipelines/catalogue/compaction");
  const dashboard = await import("../../../lib/dashboard-store");
  return { projectStore, useDatasetStore, opfs, idb, idbDb, revisionStore, runsStore, compaction, dashboard };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

let counter = 0;
/** Adds a version whose file is `content` (two versions given the same content share their file list and bytes). */
async function addVersion(env: Env, datasetId: string, content?: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([content ?? `a,b\n${++counter},${"x".repeat(50)}`], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
  const version = await env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "transform", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 } });
  return { version, hash: stored.hash, size: stored.size };
}

async function tableWith(env: Env, versions: number) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "transform" });
  const added = [];
  for (let i = 0; i < versions; i++) added.push(await addVersion(env, dataset.id));
  return { dataset, added };
}

const treeRows = async (env: Env, treeId: string) => (await env.useDatasetStore.getState().listAllAssets(treeId)).length;
const blobRow = async (env: Env, hash: string) => {
  const db = await env.idb.openStudioDb();
  return env.idbDb.get<{ refCount: number }>(db, "blobs", ["proj-1", hash]);
};

describe("datasetStore.removeVersions", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("removes the versions asked for, their rows, file lists, graph entries and bytes, and nothing else", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 4); // v2..v5 (v1 is the empty first version)
    const [v2, v3, v4, v5] = added;
    const result = await env.useDatasetStore.getState().removeVersions(dataset.id, [v2.version.id, v3.version.id]);
    expect(result.removed.sort()).toEqual([v2.version.id, v3.version.id].sort());
    expect(result.skipped).toEqual([]);
    expect(result.freedBytes).toBe(v2.size + v3.size);

    const remaining = await env.useDatasetStore.getState().loadVersionHistory(dataset.id);
    expect(remaining.map((v) => v.versionNumber)).toEqual([5, 4, 1]); // the numbers are not reused
    expect(await treeRows(env, v2.version.treeId)).toBe(0);
    expect(await treeRows(env, v3.version.treeId)).toBe(0);
    expect(await treeRows(env, v4.version.treeId)).toBe(1);
    expect(env.projectStore.getAsset(v2.version.id, "proj-1")).toBeNull();
    expect(env.projectStore.getAsset(v4.version.id, "proj-1")).not.toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", v2.hash)).toBeNull(); // the bytes are gone
    expect(await env.opfs.getBlobByHash("proj-1", v5.hash)).not.toBeNull();
    // a version added afterwards continues the count
    const next = await addVersion(env, dataset.id);
    expect(next.version.versionNumber).toBe(6);
  });

  it("never removes the current or the pinned version, or one that belongs to another table, and says so", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 3);
    const other = await env.useDatasetStore.getState().addDataset({ name: "other", kind: "tabular", origin: "transform" });
    const foreign = await addVersion(env, other.id);
    await env.useDatasetStore.getState().setPinnedVersion(dataset.id, added[0].version.id);
    const result = await env.useDatasetStore.getState().removeVersions(dataset.id, [added[0].version.id, added[2].version.id, foreign.version.id, added[1].version.id, "dsv_nope"]);
    expect(result.removed).toEqual([added[1].version.id]);
    expect(result.skipped.sort()).toEqual([added[0].version.id, added[2].version.id, foreign.version.id, "dsv_nope"].sort()); // pinned, current, foreign, unknown
    expect(await env.opfs.getBlobByHash("proj-1", foreign.hash)).not.toBeNull();
    expect((await env.useDatasetStore.getState().loadVersionHistory(other.id)).map((v) => v.versionNumber)).toContain(2);
  });

  it("keeps the file list and bytes another version still uses, and drops them when the last user goes", async () => {
    const env = await freshEnv();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "transform" });
    const first = await addVersion(env, dataset.id, "same,content\n1,1");
    const twin = await addVersion(env, dataset.id, "same,content\n1,1"); // the same files: one file list, one blob
    expect(twin.version.treeId).toBe(first.version.treeId);
    const last = await addVersion(env, dataset.id);

    const one = await env.useDatasetStore.getState().removeVersions(dataset.id, [first.version.id]);
    expect(one.removed).toEqual([first.version.id]);
    expect(one.freedBytes).toBe(0); // the twin still holds the same bytes
    expect(await treeRows(env, twin.version.treeId)).toBe(1);
    expect(await env.opfs.getBlobByHash("proj-1", first.hash)).not.toBeNull();

    // promote the last so the twin is no longer current, then remove the twin: now nothing holds those bytes
    const two = await env.useDatasetStore.getState().removeVersions(dataset.id, [twin.version.id]);
    expect(two.removed).toEqual([twin.version.id]);
    expect(two.freedBytes).toBe(first.size);
    expect(await treeRows(env, twin.version.treeId)).toBe(0);
    expect(await env.opfs.getBlobByHash("proj-1", first.hash)).toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", last.hash)).not.toBeNull();
  });

  it("keeps a file list that a version of another table shares", async () => {
    const env = await freshEnv();
    const a = await env.useDatasetStore.getState().addDataset({ name: "a", kind: "tabular", origin: "transform" });
    const b = await env.useDatasetStore.getState().addDataset({ name: "b", kind: "tabular", origin: "transform" });
    const inA = await addVersion(env, a.id, "shared,file\n9,9");
    const inB = await addVersion(env, b.id, "shared,file\n9,9");
    await addVersion(env, a.id); // makes a's shared version old
    const removed = await env.useDatasetStore.getState().removeVersions(a.id, [inA.version.id]);
    expect(removed.freedBytes).toBe(0);
    expect(await treeRows(env, inB.version.treeId)).toBe(1);
    expect(await env.opfs.getBlobByHash("proj-1", inB.hash)).not.toBeNull();
  });

  it("points the versions that followed a removed one at the nearest version that is left", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 4);
    await env.useDatasetStore.getState().removeVersions(dataset.id, [added[1].version.id, added[2].version.id]); // v3 and v4
    const history = await env.useDatasetStore.getState().loadVersionHistory(dataset.id);
    const v5 = history.find((v) => v.versionNumber === 5)!;
    expect(v5.parentVersionId).toBe(added[0].version.id); // v2, the nearest that survived
    const v2 = history.find((v) => v.versionNumber === 2)!;
    expect(v2.parentVersionId).toBe(history.find((v) => v.versionNumber === 1)!.id);
  });

  it("refuses a dataset that isn't in this project, and does nothing for an empty list", async () => {
    const env = await freshEnv();
    const { dataset } = await tableWith(env, 2);
    await expect(env.useDatasetStore.getState().removeVersions("dataset_nope", ["dsv_x"])).rejects.toThrow("unknown dataset");
    expect(await env.useDatasetStore.getState().removeVersions(dataset.id, [])).toEqual({ removed: [], skipped: [], freedBytes: 0 });
  });
});

const node = (id: string, config: Record<string, unknown>): PipelineNode => ({ id, operationId: "dataHub.readDataset", operationVersion: 1, config, inputs: [], outputs: [] });

describe("planning a compaction", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const reasonsOf = (plan: Awaited<ReturnType<Env["compaction"]["planCompaction"]>>, versionId: string) => plan.kept.find((k) => k.version.id === versionId)?.reasons;

  it("keeps the newest few and the current version, and puts the rest on the list to remove, newest first", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 8);
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 3 });
    expect(plan.kept.map((k) => k.version.versionNumber)).toEqual([9, 8, 7]);
    expect(reasonsOf(plan, added[7].version.id)).toEqual(["the table's current version", "one of the newest 3"]);
    expect(plan.removable.map((v) => v.versionNumber)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(plan.reclaimableBytes).toBe(added.slice(0, 5).reduce((n, a) => n + a.size, 0)); // the empty v1 adds none
  });

  it("does not count files a kept version shares as ones that would be given back", async () => {
    const env = await freshEnv();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "transform" });
    const old = await addVersion(env, dataset.id, "same,file\n1,1");
    await addVersion(env, dataset.id);
    await addVersion(env, dataset.id);
    await addVersion(env, dataset.id, "same,file\n1,1"); // the newest has the old version's file list
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 1 });
    expect(plan.removable.map((v) => v.id)).toContain(old.version.id);
    const others = plan.removable.filter((v) => v.id !== old.version.id && v.treeId !== old.version.treeId).reduce((n, v) => n + v.stats.totalBytes, 0);
    expect(plan.reclaimableBytes).toBe(others);
  });

  it("keeps a version a pipeline names (draft or a published revision), and says which pipeline", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 6);
    const draftPin = added[0].version.id;
    const publishedPin = added[1].version.id;
    const definition = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Report", nodes: [node("read", { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "pinned", versionId: publishedPin } })], edges: [], layout: {} });
    await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: definition.id, name: "Report", nodes: [node("read", { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "pinned", versionId: publishedPin } })], edges: [], requiredCapabilities: ["manualExecution"] });
    await env.revisionStore.saveDraft({ projectId: "proj-1", definitionId: definition.id, name: "Report", nodes: [node("read", { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "pinned", versionId: draftPin } })], edges: [], layout: {} });
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 2 });
    expect(reasonsOf(plan, draftPin)).toEqual(["named by the pipeline “Report”"]);
    expect(reasonsOf(plan, publishedPin)).toEqual(["named by the pipeline “Report”"]);
    expect(plan.removable.map((v) => v.id)).not.toContain(draftPin);
    expect(plan.removable.map((v) => v.id)).not.toContain(publishedPin);
  });

  it("keeps a version a run still in the history wrote, or where an incremental step got to", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 6);
    const written = added[0].version.id;
    const readPosition = added[1].version.id;
    const run: PipelineRun = { id: "run-1", projectId: "proj-1", definitionId: "def-1", revisionId: "rev", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "h", status: "succeeded", createdAt: Date.UTC(2026, 0, 5), updatedAt: 1, outputRefs: [] };
    const nodeRuns: NodeRun[] = [
      { runId: "run-1", nodeId: "a", resolvedInputHashes: {}, status: "succeeded", attempt: 1, outputCommitRefs: [], outputsByPort: { output: { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: written, producedByOperationId: "x", completeness: "full" } } },
      { runId: "run-1", nodeId: "b", resolvedInputHashes: {}, status: "succeeded", attempt: 1, outputCommitRefs: [], watermark: { signature: "s", datasetId: dataset.id, versionId: readPosition } },
    ];
    await env.runsStore.createRun(run, nodeRuns);
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 2 });
    expect(reasonsOf(plan, written)?.[0]).toMatch(/^used by a run of “a deleted pipeline” on /);
    expect(reasonsOf(plan, readPosition)?.[0]).toMatch(/^used by a run of/);
    // once that run is gone from the history, the versions can go
    await env.runsStore.deleteRuns(["run-1"]);
    const after = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 2 });
    expect(after.removable.map((v) => v.id)).toEqual(expect.arrayContaining([written, readPosition]));
  });

  it("keeps a version a model, an evaluation, the dashboard or a version of another table depends on", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 8);
    const [trainedOn, scoredOn, dashboardPin, derivedFrom] = [added[0].version.id, added[1].version.id, added[2].version.id, added[3].version.id];
    env.projectStore.upsertAsset({ type: "modelArtifact", name: "churn-net", module: "modelBuilder", status: "ready", inputs: [trainedOn], metadata: {} }, "proj-1");
    env.projectStore.upsertAsset({ type: "evaluationRun", name: "churn eval", module: "modelBuilder", status: "ready", inputs: [], metadata: { dataVersionId: scoredOn } }, "proj-1");
    env.dashboard.saveDatasetPin(dataset.id, dashboardPin, "proj-1");
    const summary = await env.useDatasetStore.getState().addDataset({ name: "summary", kind: "tabular", origin: "transform" });
    const summaryVersion = await addVersion(env, summary.id);
    env.projectStore.recordLineage([derivedFrom], summaryVersion.version.id, "proj-1");

    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 2 });
    expect(reasonsOf(plan, trainedOn)).toEqual(["used by the model artifact “churn-net”"]);
    expect(reasonsOf(plan, scoredOn)).toEqual(["used by the evaluation run “churn eval”"]);
    expect(reasonsOf(plan, dashboardPin)).toEqual(["pinned by the dashboard"]);
    expect(reasonsOf(plan, derivedFrom)).toEqual(["used by the dataset version “summary, v2”"]);
    expect(plan.removable.map((v) => v.versionNumber).sort()).toEqual([1, 6, 7].sort()); // v1 (empty), and v6/v7 that nothing needs
  });

  it("does not treat the version chain of the table itself as a reason to keep anything", async () => {
    const env = await freshEnv();
    const { dataset } = await tableWith(env, 5);
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 1 });
    expect(plan.kept.map((k) => k.version.versionNumber)).toEqual([6]);
    expect(plan.removable).toHaveLength(5);
  });

  it("bounds how many are kept, and refuses a table that isn't in the project", async () => {
    const env = await freshEnv();
    const { dataset } = await tableWith(env, 3);
    expect((await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 0 })).keepNewest).toBe(1);
    expect((await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 10_000 })).keepNewest).toBe(env.compaction.MAX_KEEP_NEWEST);
    await expect(env.compaction.planCompaction("proj-1", "dataset_nope")).rejects.toThrow("isn't in this project");
  });
});

describe("applying a compaction", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("removes what the plan listed and reports what it freed", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 6);
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 2 });
    const result = await env.compaction.applyCompaction("proj-1", dataset.id, plan.removable.map((v) => v.id), { keepNewest: 2 });
    expect(result).toEqual({ removed: plan.removable.length, freedBytes: plan.reclaimableBytes, spared: 0 });
    const left = (await env.useDatasetStore.getState().loadVersionHistory(dataset.id)).map((v) => v.versionNumber);
    expect(left).toEqual([7, 6]);
    expect(await env.opfs.getBlobByHash("proj-1", added[0].hash)).toBeNull();
    expect((await blobRow(env, added[5].hash))?.refCount).toBeGreaterThan(0);
  });

  it("spares a version that something began to point at after the plan was shown, and never removes one that wasn't confirmed", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 6);
    const plan = await env.compaction.planCompaction("proj-1", dataset.id, { keepNewest: 2 });
    const now = added[1].version.id;
    env.projectStore.upsertAsset({ type: "modelArtifact", name: "late model", module: "modelBuilder", status: "ready", inputs: [now], metadata: {} }, "proj-1");
    const confirmed = plan.removable.map((v) => v.id).filter((id) => id !== added[2].version.id); // the person left one out
    const result = await env.compaction.applyCompaction("proj-1", dataset.id, confirmed, { keepNewest: 2 });
    expect(result.spared).toBe(1);
    const left = new Set((await env.useDatasetStore.getState().loadVersionHistory(dataset.id)).map((v) => v.id));
    expect(left.has(now)).toBe(true); // now used by the model
    expect(left.has(added[2].version.id)).toBe(true); // not confirmed
    expect(left.has(added[0].version.id)).toBe(false);
  });

  it("removes nothing when nothing confirmed is still removable", async () => {
    const env = await freshEnv();
    const { dataset, added } = await tableWith(env, 3);
    expect(await env.compaction.applyCompaction("proj-1", dataset.id, [added[2].version.id], { keepNewest: 1 })).toEqual({ removed: 0, freedBytes: 0, spared: 1 });
    expect(await env.compaction.applyCompaction("proj-1", dataset.id, [], { keepNewest: 1 })).toEqual({ removed: 0, freedBytes: 0, spared: 0 });
  });
});
