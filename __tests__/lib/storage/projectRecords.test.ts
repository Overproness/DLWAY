// Deleting a project removes its rows from the dataset, file, recipe, job and pipeline stores, and nothing of another project's,
// including a file list the two projects share.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  const idb = await import("../../../lib/idb/schema");
  const idbDb = await import("../../../lib/idb/db");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  return { projectStore, idb, idbDb, opfs, useDatasetStore };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** Opens a project and gives it a dataset with one file `content`, a recipe, a job, a pipeline with a run, a snapshot and a setting. */
async function populate(env: Env, projectId: string, content: string) {
  env.projectStore.ensureProject(projectId, projectId);
  env.projectStore.setActiveProjectId(projectId);
  env.useDatasetStore.setState({ projectId: null });
  await env.useDatasetStore.getState().load(projectId);
  const dataset = await env.useDatasetStore.getState().addDataset({ name: `data-${projectId}`, kind: "tabular", origin: "transform" });
  const stored = await env.opfs.putBlob(projectId, new File([content], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size }, addedAt: 1 };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 1 } });
  const db = await env.idb.openStudioDb();
  const put = (store: string, value: unknown) => env.idbDb.put(db, store, value);
  await put("recipes", { id: `recipe-${projectId}`, projectId });
  await put("jobs", { id: `job-${projectId}`, projectId, state: "done" });
  await put("assetSnapshots", { projectId, contentHash: `snap-${projectId}` });
  await put("profiles", { versionId: version.id, assetPath: "data.csv", profile: {} });
  await put("pipelineDefinitions", { id: `def-${projectId}`, projectId, name: "p", schemaVersion: 1, draft: null, createdAt: 1, updatedAt: 1, archived: false });
  await put("pipelineRevisions", { id: `rev-${projectId}`, projectId, definitionId: `def-${projectId}`, revisionNumber: 1, nodes: [], edges: [], createdAt: 1 });
  await put("pipelineRuns", { id: `run-${projectId}`, projectId, definitionId: `def-${projectId}`, status: "succeeded", createdAt: 1 });
  await put("nodeRuns", { runId: `run-${projectId}`, nodeId: "n", status: "succeeded" });
  await put("runEvents", { runId: `run-${projectId}`, sequence: 1 });
  await put("kv", { key: `pipelineCache:${projectId}:def:n`, value: {} });
  await put("kv", { key: `semanticModel:${projectId}`, value: {} });
  return { dataset, version, hash: stored.hash };
}

const STORES = ["datasets", "versions", "trees", "blobs", "profiles", "recipes", "jobs", "assetSnapshots", "pipelineDefinitions", "pipelineRevisions", "pipelineRuns", "nodeRuns", "runEvents", "kv"];
async function counts(env: Env, match: (row: Record<string, unknown>) => boolean) {
  const db = await env.idb.openStudioDb();
  const out: Record<string, number> = {};
  for (const store of STORES) out[store] = (await env.idbDb.getAll<Record<string, unknown>>(db, store)).filter(match).length;
  return out;
}
const mentions = (id: string) => (row: Record<string, unknown>) => JSON.stringify(row).includes(id);

describe("deleteProject's records", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    (await import("../../../lib/project-store")).setActiveProjectId(null);
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("removes every row of the deleted project, and leaves the other project's alone", async () => {
    const env = await freshEnv();
    const a = await populate(env, "proj-a", "id\n1,aaaaaaaa");
    await populate(env, "proj-b", "id\n2,bbbbbbbb");
    const beforeA = await counts(env, mentions("proj-a"));
    expect(beforeA.datasets + beforeA.versions + beforeA.trees + beforeA.blobs + beforeA.recipes + beforeA.jobs + beforeA.pipelineRuns).toBeGreaterThan(6);
    const beforeB = await counts(env, mentions("proj-b"));

    await env.projectStore.deleteProject("proj-a");

    const rowsOfA = (row: Record<string, unknown>) => mentions("proj-a")(row) || JSON.stringify(row).includes(a.version.id) || JSON.stringify(row).includes(a.dataset.id) || JSON.stringify(row).includes(a.hash);
    expect(await counts(env, rowsOfA)).toEqual(Object.fromEntries(STORES.map((store) => [store, 0])));
    expect(await counts(env, mentions("proj-b"))).toEqual(beforeB);
  });

  it("keeps a file list another project's version still uses", async () => {
    const env = await freshEnv();
    const shared = "id\n7,sssssssssssssssss";
    const a = await populate(env, "proj-a", shared);
    const b = await populate(env, "proj-b", shared);
    expect(a.version.treeId).toBe(b.version.treeId);

    await env.projectStore.deleteProject("proj-a");

    const rows = await env.useDatasetStore.getState().listAllAssets(b.version.treeId);
    expect(rows).toHaveLength(1);
    const db = await env.idb.openStudioDb();
    expect(await env.idbDb.get(db, "blobs", ["proj-b", b.hash])).toBeDefined();
    expect(await env.idbDb.get(db, "blobs", ["proj-a", a.hash])).toBeUndefined();
  });
});
