import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../lib/dataHub/formats"); // side-effect: populates the format registry
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const { ingestFolderAsDataset } = await import("../../lib/dataHub/ingestFolderDataset");
  return { projectStore, useDatasetStore, ingestFolderAsDataset };
}

describe("lib/dataHub/ingestFolderDataset.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("ingests a nested folder as one Dataset with a real multi-file tree", async () => {
    const { projectStore, useDatasetStore, ingestFolderAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const files = [
      { file: new File(["img1"], "0001.jpg", { type: "image/jpeg" }), relativePath: "street-scenes/images/train/0001.jpg" },
      { file: new File(["img2"], "0002.jpg", { type: "image/jpeg" }), relativePath: "street-scenes/images/train/0002.jpg" },
      { file: new File(['{"a":1}'], "annotations.json", { type: "application/json" }), relativePath: "street-scenes/annotations.json" },
    ];

    const result = await ingestFolderAsDataset("proj-1", "street-scenes", files);

    expect(result.fileCount).toBe(3);
    expect(result.totalBytes).toBe(4 + 4 + 7); // "img1"/"img2" are 4 bytes, {"a":1} is 7 bytes

    const dataset = useDatasetStore.getState().datasets[result.datasetId];
    expect(dataset).toBeDefined();
    expect(dataset.kind).toBe("manifest");
    expect(dataset.origin).toBe("data_hub");

    const version = useDatasetStore.getState().versions[dataset.currentVersionId];
    expect(dataset.versionCount).toBe(1);
    expect(version.versionNumber).toBe(1);
    expect(version.primaryAssetPath).toBeNull();
    expect(version.stats).toEqual({ fileCount: 3, totalBytes: 4 + 4 + 7, rowCount: 3, columnCount: null });

    // The tree is real and browsable one directory at a time via listChildren (by_parent) —
    // exactly the access pattern the Structure Manager's file-tree UI will use.
    const streetScenesDir = await useDatasetStore.getState().listChildren(version.treeId, "street-scenes");
    expect(streetScenesDir.map((a) => a.name).sort()).toEqual(["annotations.json"]); // only annotations.json is directly under this dir

    const imagesDir = await useDatasetStore.getState().listChildren(version.treeId, "street-scenes/images/train");
    expect(imagesDir.map((a) => a.name).sort()).toEqual(["0001.jpg", "0002.jpg"]);
    expect(imagesDir.every((a) => a.kind === "file" && a.role === "primary")).toBe(true);

    const oneFile = await useDatasetStore.getState().getAsset(version.treeId, "street-scenes/annotations.json");
    expect(oneFile?.parentPath).toBe("street-scenes");
    expect(oneFile?.formatId).toBe("json");
    expect(oneFile?.blob?.size).toBe(7);
  });

  it("dedupes identical file content across the tree to one blob hash", async () => {
    const { projectStore, useDatasetStore, ingestFolderAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const files = [
      { file: new File(["same-bytes"], "a.txt", { type: "text/plain" }), relativePath: "a.txt" },
      { file: new File(["same-bytes"], "b.txt", { type: "text/plain" }), relativePath: "sub/b.txt" },
    ];
    const result = await ingestFolderAsDataset("proj-1", "dupes", files);
    const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[result.datasetId].currentVersionId];
    const a = await useDatasetStore.getState().getAsset(version.treeId, "a.txt");
    const b = await useDatasetStore.getState().getAsset(version.treeId, "sub/b.txt");
    expect(a?.blob?.hash).toBe(b?.blob?.hash);
  });

  it("reports progress once per file, in order", async () => {
    const { projectStore, useDatasetStore, ingestFolderAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const files = [
      { file: new File(["1"], "1.txt"), relativePath: "1.txt" },
      { file: new File(["2"], "2.txt"), relativePath: "2.txt" },
    ];
    const progressCalls: { done: number; total: number; currentPath: string; bytesDone: number; bytesTotal: number }[] = [];
    await ingestFolderAsDataset("proj-1", "progress-check", files, (p) => progressCalls.push(p));

    expect(progressCalls).toEqual([
      { done: 1, total: 2, currentPath: "1.txt", bytesDone: 1, bytesTotal: 2 },
      { done: 2, total: 2, currentPath: "2.txt", bytesDone: 2, bytesTotal: 2 },
    ]);
  });

  it("root-level files (no directory prefix) get parentPath ''", async () => {
    const { projectStore, useDatasetStore, ingestFolderAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const result = await ingestFolderAsDataset("proj-1", "flat", [
      { file: new File(["x"], "only.csv"), relativePath: "only.csv" },
    ]);
    const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[result.datasetId].currentVersionId];
    const asset = await useDatasetStore.getState().getAsset(version.treeId, "only.csv");
    expect(asset?.parentPath).toBe("");
  });

  it("stops uploading (and never creates a Dataset) when the signal is already aborted", async () => {
    const { projectStore, useDatasetStore, ingestFolderAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const controller = new AbortController();
    controller.abort();
    const progressCalls: unknown[] = [];

    await expect(
      ingestFolderAsDataset(
        "proj-1",
        "cancelled",
        [{ file: new File(["x"], "a.txt"), relativePath: "a.txt" }],
        (p) => progressCalls.push(p),
        controller.signal,
      ),
    ).rejects.toThrow();

    expect(progressCalls).toEqual([]); // never even started the one file
    expect(useDatasetStore.getState().datasetOrder).toEqual([]); // no Dataset was created
  });

  it("aborting partway through stops before the next file, leaving earlier files' blobs as ordinary orphans (no Dataset created)", async () => {
    const { projectStore, useDatasetStore, ingestFolderAsDataset } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const controller = new AbortController();
    const files = [
      { file: new File(["1"], "1.txt"), relativePath: "1.txt" },
      { file: new File(["2"], "2.txt"), relativePath: "2.txt" },
      { file: new File(["3"], "3.txt"), relativePath: "3.txt" },
    ];

    await expect(
      ingestFolderAsDataset("proj-1", "cancelled-partway", files, (p) => {
        if (p.done === 1) controller.abort(); // abort right after the first file finishes
      }, controller.signal),
    ).rejects.toThrow();

    // Never reached addDataset/addVersion at all — a partial upload creates no Dataset, matching
    // the "nothing references these blobs" contract gcProject's own zero-ref sweep relies on.
    expect(useDatasetStore.getState().datasetOrder).toEqual([]);
  });
});
