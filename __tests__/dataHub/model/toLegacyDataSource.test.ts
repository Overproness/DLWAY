import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats"); // side-effect: populates the format registry
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { datasetToDataSource } = await import("../../../lib/dataHub/model/toLegacyDataSource");
  const storage = await import("../../../lib/dataHub/storage");
  return { projectStore, useDatasetStore, datasetToDataSource, storage };
}

describe("datasetToDataSource", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("resolves an inline dataset by reading its blob and rebuilding headers/rows/records", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    await storage.storeBlob(
      "blob-1",
      new File([JSON.stringify({ headers: ["a", "b"], rows: [["1", "2"], ["3", "4"]] })], "x", { type: "application/json" }),
    );

    const dataset = await useDatasetStore.getState().addDataset({ name: "Orders", kind: "tabular", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        {
          treeId: "", path: "orders.csv", parentPath: "", name: "orders.csv", nameLower: "orders.csv",
          kind: "file", role: "primary", formatId: "csv",
          blob: { hash: "legacy-blob-1", size: 42 }, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "orders.csv",
      stats: { fileCount: 1, totalBytes: 42, rowCount: 2, columnCount: 2 },
    });

    const updated = { ...dataset, currentVersionId: version.id, versionCount: 2 };
    const source = await datasetToDataSource(updated, version);

    expect(source).not.toBeNull();
    expect(source!.access).toBe("inline");
    expect(source!.id).toBe(dataset.id);
    // The Dashboard compares this with the version it loaded, to notice a newer one.
    expect(source!.versionId).toBe(version.id);
    expect(source!.name).toBe("Orders");
    expect(source!.headers).toEqual(["a", "b"]);
    if (source!.access === "inline") {
      expect(source!.rows).toEqual([["1", "2"], ["3", "4"]]);
      expect(source!.records).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
      expect(source!.blobKey).toBe("blob-1");
    }
  });

  it("preserves real null and boolean values from a non-legacy (DuckDB-read) blob instead of coercing them to \"\"", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource } = await freshStores();
    const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    // A real (non-"legacy-") hash needs an actual chunk-3 putBlob call, not the old flat
    // storeBlob — getBlobByHash only resolves a real hash via the IDB `blobs` tracking row
    // putBlob itself creates; content doesn't matter here since the mocked engine below stands
    // in for what DuckDB would actually read back from it.
    const stored = await putBlob("proj-1", new File(["id,active,note\n1,true,\n"], "x.csv"));

    const dataset = await useDatasetStore.getState().addDataset({ name: "Flags", kind: "tabular", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        {
          treeId: "", path: "x.csv", parentPath: "", name: "x.csv", nameLower: "x.csv",
          kind: "file", role: "primary", formatId: "csv",
          blob: { hash: stored.hash, size: stored.size }, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "x.csv",
      stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 3 },
    });
    const updated = { ...dataset, currentVersionId: version.id, versionCount: 2 };

    const engine: EngineHandle = {
      query: vi.fn(async () => ({
        columns: [{ name: "id", type: "Int64" }, { name: "active", type: "Boolean" }, { name: "note", type: "Utf8" }],
        rowCount: 1,
        rows: [[1, true, null]],
      })),
      queryArrow: vi.fn(),
      registerFile: vi.fn(async () => {}),
      registerFileURL: vi.fn(async () => {}),
      readFile: vi.fn(async () => new Uint8Array()),
      dropFile: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };

    const source = await datasetToDataSource(updated, version, async () => engine);

    expect(source).not.toBeNull();
    expect(source!.access).toBe("inline");
    if (source!.access === "inline") {
      expect(source!.rows).toEqual([[1, true, null]]);
      expect(source!.records).toEqual([{ id: 1, active: true, note: null }]);
    }
  });

  it("resolves a cursor-backed dataset by reading its rowIndex blob", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    await storage.storeBlob(
      "rowindex-1",
      new File([JSON.stringify({ offsets: [0, 10, 20], totalRows: 2 })], "x", { type: "application/json" }),
    );

    const dataset = await useDatasetStore.getState().addDataset({ name: "Huge", kind: "tabular", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        {
          treeId: "", path: "huge.csv", parentPath: "", name: "huge.csv", nameLower: "huge.csv",
          kind: "file", role: "primary", formatId: "csv", headers: ["x", "y"],
          blob: { hash: "legacy-blob-huge", size: 999 },
          rowIndex: { hash: "legacy-rowindex-1", size: 0 },
          addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "huge.csv",
      stats: { fileCount: 1, totalBytes: 999, rowCount: 2, columnCount: 2 },
    });

    const updated = { ...dataset, currentVersionId: version.id, versionCount: 2 };
    const source = await datasetToDataSource(updated, version);

    expect(source).not.toBeNull();
    expect(source!.access).toBe("cursor");
    if (source!.access === "cursor") {
      expect(source!.headers).toEqual(["x", "y"]);
      expect(source!.blobKey).toBe("blob-huge");
      expect(source!.rowIndexKey).toBe("rowindex-1");
      expect(source!.rowIndex).toEqual({ offsets: [0, 10, 20], totalRows: 2 });
      expect(source!.totalRows).toBe(2);
    }
  });

  it("carries modelMeta, kaggleRef, and diskPath through to the reconstructed DataSource", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    await storage.storeBlob("blob-meta", new File([JSON.stringify({ headers: ["a"], rows: [["1"]] })], "x"));

    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "kaggle_import" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        {
          treeId: "", path: "d.csv", parentPath: "", name: "d.csv", nameLower: "d.csv",
          kind: "file", role: "primary", formatId: "csv",
          blob: { hash: "legacy-blob-meta", size: 1 }, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "d.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 1, columnCount: 1 },
      recipeRef: undefined,
    });
    // addVersion doesn't take modelMeta/kaggleRef/diskPath directly (those are set on the
    // version by whoever builds NewVersionInput) — verify the plumbing via a version object
    // built the way migrate.ts would produce one instead.
    const versionWithMeta = {
      ...version,
      modelMeta: { targetColumns: ["label"] },
      kaggleRef: { ownerSlug: "o", datasetSlug: "s", importedAt: 1 },
      diskPath: ".dlway/datasets/proj-1/d.json",
    };
    const updatedDataset = { ...dataset, currentVersionId: version.id, versionCount: 2, origin: "kaggle_import" as const };

    const source = await datasetToDataSource(updatedDataset, versionWithMeta);
    expect(source?.modelMeta).toEqual({ targetColumns: ["label"] });
    expect(source?.kaggleRef).toEqual({ ownerSlug: "o", datasetSlug: "s", importedAt: 1 });
    expect(source?.diskPath).toBe(".dlway/datasets/proj-1/d.json");
    expect(source?.origin).toBe("kaggle_import");
  });

  it("returns null when the version has no primary asset yet", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "Empty", kind: "tabular", origin: "data_hub" });
    const version = useDatasetStore.getState().versions[dataset.currentVersionId];

    expect(await datasetToDataSource(dataset, version)).toBeNull();
  });

  it("returns null when the primary asset's blob can't be found in OPFS", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        {
          treeId: "", path: "d.csv", parentPath: "", name: "d.csv", nameLower: "d.csv",
          kind: "file", role: "primary", formatId: "csv",
          blob: { hash: "legacy-never-stored", size: 1 }, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "d.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: null, columnCount: null },
    });
    const updated = { ...dataset, currentVersionId: version.id, versionCount: 2 };
    expect(await datasetToDataSource(updated, version)).toBeNull();
  });
});
