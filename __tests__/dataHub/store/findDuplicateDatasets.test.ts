import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
  const { findDatasetsByContentHash } = await import("../../../lib/dataHub/store/findDuplicateDatasets");
  return { projectStore, useDatasetStore, putBlob, findDatasetsByContentHash };
}

async function seedDataset(useDatasetStore: Awaited<ReturnType<typeof freshStores>>["useDatasetStore"], projectId: string, hash: string, size: number, name = "orders.csv") {
  const dataset = await useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  await useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "manual",
    assets: [
      {
        treeId: "",
        path: name,
        parentPath: "",
        name,
        nameLower: name.toLowerCase(),
        kind: "file",
        role: "primary",
        formatId: "csv",
        blob: { hash: hash as never, size, contentType: "text/csv" },
        addedAt: Date.now(),
      },
    ],
    primaryAssetPath: name,
    stats: { fileCount: 1, totalBytes: size, rowCount: 1, columnCount: 2 },
  });
  return dataset;
}

describe("lib/dataHub/store/findDuplicateDatasets.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("returns [] for a hash nothing in this project has ever stored", async () => {
    const { projectStore, findDatasetsByContentHash } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const result = await findDatasetsByContentHash("proj-1", "sha256-doesnotexist");
    expect(result).toEqual([]);
  });

  it("finds the dataset referencing a real, stored, content-hashed blob", async () => {
    const { projectStore, useDatasetStore, putBlob, findDatasetsByContentHash } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const file = new File(["a,b\n1,2\n"], "orders.csv", { type: "text/csv" });
    const stored = await putBlob("proj-1", file);
    const dataset = await seedDataset(useDatasetStore, "proj-1", stored.hash, stored.size);

    const result = await findDatasetsByContentHash("proj-1", stored.hash);
    // addDataset() auto-creates an empty v1; seedDataset()'s own addVersion call is v2.
    expect(result).toEqual([{ datasetId: dataset.id, datasetName: "orders.csv", versionNumber: 2 }]);
  });

  it("does not surface a match from a trashed dataset", async () => {
    const { projectStore, useDatasetStore, putBlob, findDatasetsByContentHash } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const file = new File(["a,b\n1,2\n"], "orders.csv", { type: "text/csv" });
    const stored = await putBlob("proj-1", file);
    const dataset = await seedDataset(useDatasetStore, "proj-1", stored.hash, stored.size);
    await useDatasetStore.getState().trashDataset(dataset.id);

    const result = await findDatasetsByContentHash("proj-1", stored.hash);
    expect(result).toEqual([]);
  });

  it("scopes matches to the given project, a matching hash in another project doesn't leak across", async () => {
    const { projectStore, useDatasetStore, putBlob, findDatasetsByContentHash } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-a");
    await useDatasetStore.getState().load("proj-a");

    const file = new File(["a,b\n1,2\n"], "orders.csv", { type: "text/csv" });
    // Identical content hashed under both projects (content-addressed hashing is
    // project-independent) — but only proj-a's blobs row backs a real Dataset.
    const storedA = await putBlob("proj-a", file);
    await putBlob("proj-b", file);
    await seedDataset(useDatasetStore, "proj-a", storedA.hash, storedA.size);

    const resultB = await findDatasetsByContentHash("proj-b", storedA.hash);
    expect(resultB).toEqual([]);
  });
});
