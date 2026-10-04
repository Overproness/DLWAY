import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const { putBlob } = await import("../../lib/dataHub/storage/opfs");
  const { linkExistingBlobAsDataset } = await import("../../lib/dataHub/linkExistingContent");
  const { openStudioDb } = await import("../../lib/idb/schema");
  const { get: idbGet } = await import("../../lib/idb/db");
  return { projectStore, useDatasetStore, putBlob, linkExistingBlobAsDataset, openStudioDb, idbGet };
}

describe("lib/dataHub/linkExistingContent.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("creates a new dataset referencing an existing blob hash without writing new bytes", async () => {
    const { projectStore, useDatasetStore, putBlob, linkExistingBlobAsDataset, openStudioDb, idbGet } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const file = new File(["a,b\n1,2\n"], "dup.csv", { type: "text/csv" });
    const stored = await putBlob("proj-1", file); // simulates the content already existing

    const result = await linkExistingBlobAsDataset("proj-1", file, stored.hash, "dup (linked copy)");
    expect(result.datasetId).toBeTruthy();

    const dataset = useDatasetStore.getState().datasets[result.datasetId];
    expect(dataset.name).toBe("dup (linked copy)");
    expect(dataset.kind).toBe("tabular");

    const version = useDatasetStore.getState().versions[dataset.currentVersionId];
    expect(dataset.versionCount).toBe(1);
    expect(version.versionNumber).toBe(1);
    expect(version.primaryAssetPath).toBe("dup.csv");
    expect(version.stats).toEqual({ fileCount: 1, totalBytes: file.size, rowCount: null, columnCount: null });

    const asset = await useDatasetStore.getState().getAsset(version.treeId, "dup.csv");
    expect(asset?.blob).toEqual({ hash: stored.hash, size: file.size, contentType: "text/csv" });
  });

  it("bumps the existing blob's refCount instead of writing a duplicate OPFS entry", async () => {
    const { projectStore, useDatasetStore, putBlob, linkExistingBlobAsDataset, openStudioDb, idbGet } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const file = new File(["a,b\n1,2\n"], "dup.csv", { type: "text/csv" });
    const stored = await putBlob("proj-1", file);

    const db = await openStudioDb();
    const before = await idbGet<{ refCount: number }>(db, "blobs", ["proj-1", stored.hash]);
    expect(before?.refCount).toBe(1);

    await linkExistingBlobAsDataset("proj-1", file, stored.hash, "dup (linked copy)");

    const after = await idbGet<{ refCount: number }>(db, "blobs", ["proj-1", stored.hash]);
    expect(after?.refCount).toBe(2);
  });

  it("two separate links to the same hash each produce their own dataset", async () => {
    const { projectStore, useDatasetStore, putBlob, linkExistingBlobAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const file = new File(["a,b\n1,2\n"], "dup.csv", { type: "text/csv" });
    const stored = await putBlob("proj-1", file);

    const first = await linkExistingBlobAsDataset("proj-1", file, stored.hash, "copy one");
    const second = await linkExistingBlobAsDataset("proj-1", file, stored.hash, "copy two");
    expect(first.datasetId).not.toBe(second.datasetId);
    expect(Object.keys(useDatasetStore.getState().datasets)).toContain(first.datasetId);
    expect(Object.keys(useDatasetStore.getState().datasets)).toContain(second.datasetId);
  });

  it.each([false, true])("links the original parsed table and string types, including a historical match after reload (%s)", async (historical) => {
    const { projectStore, useDatasetStore, putBlob, linkExistingBlobAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const file = new File(["id\n001\n002\n"], "ids.csv");
    const blob = await putBlob("proj-1", file);
    const parsedTable = await putBlob("proj-1", new Blob([JSON.stringify({ headers: ["id"], rows: [["001"], ["002"]] })]));
    const original = await useDatasetStore.getState().addDataset({ name: "IDs", kind: "tabular", origin: "data_hub", initialVersion: {
      createdBy: "import", primaryAssetPath: file.name,
      assets: [{ treeId: "", path: file.name, parentPath: "", name: file.name, nameLower: file.name, kind: "file", role: "primary", formatId: "csv", blob, parsedTable, headers: ["id"], rowCount: 2, addedAt: Date.now() }],
      stats: { fileCount: 1, totalBytes: file.size, rowCount: 2, columnCount: 1 },
    } });
    if (historical) {
      await useDatasetStore.getState().addVersion(original.id, {
        createdBy: "transform", primaryAssetPath: null, assets: [],
        stats: { fileCount: 0, totalBytes: 0, rowCount: 0, columnCount: 1 },
      });
      await useDatasetStore.getState().load("proj-1");
      expect(useDatasetStore.getState().versions[original.currentVersionId]).toBeUndefined();
    }
    const { datasetId } = await linkExistingBlobAsDataset("proj-1", file, blob.hash, "IDs linked");
    const ds = useDatasetStore.getState().datasets[datasetId];
    const v = useDatasetStore.getState().versions[ds.currentVersionId];
    expect(v.stats).toMatchObject({ rowCount: 2, columnCount: 1 });
    expect((await useDatasetStore.getState().getAsset(v.treeId, file.name))?.parsedTable).toEqual(parsedTable);
  });
});
