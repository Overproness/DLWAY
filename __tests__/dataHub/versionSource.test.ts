// Reading a dataset at a version other than its current one — what lets a model be trained on v1 while v2 exists.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

const asset = (blobKey: string) => ({
  treeId: "", path: "iris.csv", parentPath: "", name: "iris.csv", nameLower: "iris.csv",
  kind: "file" as const, role: "primary" as const, formatId: "csv",
  blob: { hash: `legacy-${blobKey}`, size: 10 }, addedAt: Date.now(),
});
const version = (blobKey: string, rows: number, label?: string) => ({
  createdBy: "import" as const,
  assets: [asset(blobKey)],
  primaryAssetPath: "iris.csv",
  stats: { fileCount: 1, totalBytes: 10, rowCount: rows, columnCount: 2 },
  label,
});

async function datasetWithTwoVersions() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../lib/dataHub/formats");
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const storage = await import("../../lib/dataHub/storage");
  const source = await import("../../lib/dataHub/versionSource");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");

  const blob = (rows: string[][]) => new File([JSON.stringify({ headers: ["a", "b"], rows })], "x", { type: "application/json" });
  await storage.storeBlob("blob-1", blob([["1", "2"]]));
  await storage.storeBlob("blob-2", blob([["3", "4"], ["5", "6"]]));

  const store = useDatasetStore.getState();
  const dataset = await store.addDataset({ name: "Iris", kind: "tabular", origin: "data_hub", initialVersion: version("blob-1", 1, "first import") });
  const v1 = useDatasetStore.getState().versions[dataset.currentVersionId];
  const v2 = await useDatasetStore.getState().addVersion(dataset.id, version("blob-2", 2));
  return { source, store: useDatasetStore, dataset, v1, v2 };
}

describe("lib/dataHub/versionSource.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("lists every version, newest first, and says which is current", async () => {
    const { source, dataset, v1, v2 } = await datasetWithTwoVersions();
    const choices = await source.listDatasetVersions("proj-1", dataset.id);
    expect(choices.map((choice) => [choice.id, choice.versionNumber, choice.current])).toEqual([
      [v2.id, 2, true],
      [v1.id, 1, false],
    ]);
    expect(choices[1]).toMatchObject({ label: "first import", rows: 1, columns: 2, createdBy: "import", pinned: false });
  });

  it("reads an older version's rows while the dataset stays on its current one", async () => {
    const { source, store, dataset, v1, v2 } = await datasetWithTwoVersions();
    const older = await source.readDatasetVersionSource("proj-1", dataset.id, v1.id);
    const newer = await source.readDatasetVersionSource("proj-1", dataset.id, v2.id);

    expect(older).toMatchObject({ id: dataset.id, versionId: v1.id, access: "inline" });
    expect(older!.access === "inline" && older!.records).toEqual([{ a: "1", b: "2" }]);
    expect(newer!.versionId).toBe(v2.id);
    expect(newer!.access === "inline" && newer!.records).toEqual([{ a: "3", b: "4" }, { a: "5", b: "6" }]);
    // Reading is not promoting.
    expect(store.getState().datasets[dataset.id].currentVersionId).toBe(v2.id);
  });

  it("says nothing for a version that is not there, or for another project", async () => {
    const { source, store, dataset, v1 } = await datasetWithTwoVersions();
    expect(await source.readDatasetVersionSource("proj-1", dataset.id, "dsv_missing")).toBeNull();
    expect(await source.readDatasetVersionSource("proj-1", "no-such-dataset", v1.id)).toBeNull();
    // The dataset store is bound to one project at a time; asking for another's data gets nothing.
    expect(await source.readDatasetVersionSource("proj-2", dataset.id, v1.id)).toBeNull();
    expect(await source.listDatasetVersions("proj-2", dataset.id)).toEqual([]);
    expect(store.getState().projectId).toBe("proj-1");
  });

  it("reflects a pin set in Data Hub without letting the pin decide what is read", async () => {
    const { source, store, dataset, v1, v2 } = await datasetWithTwoVersions();
    await store.getState().setPinnedVersion(dataset.id, v1.id);
    const choices = await source.listDatasetVersions("proj-1", dataset.id);
    expect(choices.find((choice) => choice.id === v1.id)!.pinned).toBe(true);
    const read = await source.readDatasetVersionSource("proj-1", dataset.id, v2.id);
    expect(read!.versionId).toBe(v2.id);
  });
});
