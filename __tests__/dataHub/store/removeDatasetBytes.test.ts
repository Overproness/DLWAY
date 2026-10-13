// Deleting a dataset for good must give its bytes back, and must leave alone whatever another dataset still uses.
// Before this, removeDataset removed the rows and left every file in the project's blob store (storage never went down),
// and it removed each version's file list even when a duplicate dataset shared that list.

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
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  await useDatasetStore.getState().load("proj-1");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const idb = await import("../../../lib/idb/schema");
  const idbDb = await import("../../../lib/idb/db");
  return { projectStore, useDatasetStore, opfs, idb, idbDb };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** Adds a version whose one file is `content` (two versions given the same content share their file list and bytes). */
async function addVersion(env: Env, datasetId: string, content: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([content], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
  const version = await env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "transform", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 } });
  return { version, hash: stored.hash, size: stored.size };
}

const newDataset = (env: Env, name: string) => env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "transform" });
const treeRows = async (env: Env, treeId: string) => (await env.useDatasetStore.getState().listAllAssets(treeId)).length;
const blobRow = async (env: Env, hash: string) => env.idbDb.get<{ refCount: number }>(await env.idb.openStudioDb(), "blobs", ["proj-1", hash]);

describe("datasetStore.removeDataset frees the dataset's bytes", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("removes the files of every version, reports how much it freed, and leaves another dataset's files alone", async () => {
    const env = await freshEnv();
    const doomed = await newDataset(env, "doomed");
    const kept = await newDataset(env, "kept");
    const a = await addVersion(env, doomed.id, "id,x\n1,aaaaaaaaaaaaaaaaaaaa");
    const b = await addVersion(env, doomed.id, "id,x\n2,bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    const other = await addVersion(env, kept.id, "id,x\n3,cccccccccccccccccccc");

    const result = await env.useDatasetStore.getState().removeDataset(doomed.id);

    expect(result.freedBytes).toBe(a.size + b.size);
    expect(await env.opfs.getBlobByHash("proj-1", a.hash)).toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", b.hash)).toBeNull();
    expect(await blobRow(env, a.hash)).toBeUndefined();
    expect(await treeRows(env, a.version.treeId)).toBe(0);
    expect(await treeRows(env, b.version.treeId)).toBe(0);
    expect(await env.opfs.getBlobByHash("proj-1", other.hash)).not.toBeNull();
    expect(await treeRows(env, other.version.treeId)).toBe(1);
  });

  it("counts a file shared by two versions of the dataset once", async () => {
    const env = await freshEnv();
    const dataset = await newDataset(env, "orders");
    const first = await addVersion(env, dataset.id, "same,content\n1,1");
    const twin = await addVersion(env, dataset.id, "same,content\n1,1");
    expect(twin.version.treeId).toBe(first.version.treeId);

    const result = await env.useDatasetStore.getState().removeDataset(dataset.id);

    expect(result.freedBytes).toBe(first.size);
    expect(await env.opfs.getBlobByHash("proj-1", first.hash)).toBeNull();
  });

  it("keeps the file list and the bytes a duplicate dataset still uses, and frees them with the last one", async () => {
    const env = await freshEnv();
    const original = await newDataset(env, "original");
    const copy = await newDataset(env, "copy");
    const inOriginal = await addVersion(env, original.id, "shared,file\n9,9");
    const inCopy = await addVersion(env, copy.id, "shared,file\n9,9");
    expect(inCopy.version.treeId).toBe(inOriginal.version.treeId);

    const first = await env.useDatasetStore.getState().removeDataset(original.id);
    expect(first.freedBytes).toBe(0); // the copy holds the same bytes
    expect(await treeRows(env, inCopy.version.treeId)).toBe(1);
    expect(await env.opfs.getBlobByHash("proj-1", inCopy.hash)).not.toBeNull();
    expect((await blobRow(env, inCopy.hash))?.refCount).toBeGreaterThan(0);

    const second = await env.useDatasetStore.getState().removeDataset(copy.id);
    expect(second.freedBytes).toBe(inCopy.size);
    expect(await treeRows(env, inCopy.version.treeId)).toBe(0);
    expect(await env.opfs.getBlobByHash("proj-1", inCopy.hash)).toBeNull();
  });

  it("is a no-op, freeing nothing, for a dataset that is not there", async () => {
    const env = await freshEnv();
    expect(await env.useDatasetStore.getState().removeDataset("dataset_nope")).toEqual({ freedBytes: 0 });
  });
});
