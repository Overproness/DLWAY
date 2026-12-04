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
  return { projectStore, useDatasetStore };
}

describe("lib/dataHub/store/datasetStore.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("load() on a project with no data assets yields an empty store", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    await useDatasetStore.getState().load("proj-1");
    const state = useDatasetStore.getState();
    expect(state.ready).toBe(true);
    expect(state.datasetOrder).toEqual([]);
    expect(Object.keys(state.datasets)).toEqual([]);
  });

  it("load() migrates a legacy dataSource ProjectAsset into a Dataset + current version", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    const legacyAsset = projectStore.upsertAsset({
      id: "dataSource-legacy1",
      type: "dataSource",
      name: "orders.csv",
      module: "dataHub",
      status: "ready",
      metadata: {
        dataset: {
          access: "inline",
          headers: ["id", "amount"],
          rows: [["1", "9.99"]],
          records: [{ id: "1", amount: "9.99" }],
          blobKey: "dataset-legacy1",
          format: "csv",
        },
      },
    })!;

    await useDatasetStore.getState().load("proj-1");
    const state = useDatasetStore.getState();

    expect(state.datasetOrder).toEqual(["dataSource-legacy1"]);
    const dataset = state.datasets["dataSource-legacy1"];
    expect(dataset.name).toBe("orders.csv");
    expect(dataset.origin).toBe("data_hub");

    const version = state.versions[dataset.currentVersionId];
    expect(version.versionNumber).toBe(1);
    expect(version.stats.rowCount).toBe(1);

    // A new, independent "datasetVersion" ProjectAsset was created, lineage-linked to the
    // original legacy asset — without mutating the original asset itself.
    const versionAsset = projectStore.getAsset(version.id, "proj-1");
    expect(versionAsset?.type).toBe("datasetVersion");
    expect(versionAsset?.inputs).toEqual([legacyAsset.id]);

    const reread = projectStore.getAsset("dataSource-legacy1", "proj-1");
    expect(reread?.metadata.dataset).toBeDefined(); // untouched — old read path still works
  });

  it("load() is idempotent, a second call does not re-migrate or duplicate", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    projectStore.upsertAsset({
      id: "dataSource-legacy1",
      type: "dataSource",
      name: "orders.csv",
      module: "dataHub",
      status: "ready",
      metadata: { dataset: { access: "inline", headers: ["a"], rows: [["1"]], records: [{ a: "1" }], blobKey: "k1" } },
    });

    await useDatasetStore.getState().load("proj-1");
    const firstVersionCount = Object.keys(useDatasetStore.getState().versions).length;

    await useDatasetStore.getState().load("proj-1");
    const state = useDatasetStore.getState();
    expect(state.datasetOrder).toEqual(["dataSource-legacy1"]);
    expect(Object.keys(state.versions)).toHaveLength(firstVersionCount);
  });

  it("addDataset creates a Dataset with an empty v1 version and matching ProjectAssets", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({
      name: "New Dataset",
      kind: "tabular",
      origin: "data_hub",
    });

    expect(dataset.versionCount).toBe(1);
    const state = useDatasetStore.getState();
    expect(state.datasets[dataset.id]).toEqual(dataset);
    expect(state.datasetOrder[0]).toBe(dataset.id);

    const version = state.versions[dataset.currentVersionId];
    expect(version.versionNumber).toBe(1);
    expect(version.parentVersionId).toBeNull();

    expect(projectStore.getAsset(dataset.id, "proj-1")?.type).toBe("dataSource");
    const versionAsset = projectStore.getAsset(version.id, "proj-1");
    expect(versionAsset?.type).toBe("datasetVersion");
    expect(versionAsset?.inputs).toEqual([dataset.id]);
  });

  it("addVersion bumps versionCount, updates currentVersionId, and chains lineage to the parent version", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v1Id = dataset.currentVersionId;

    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [
        {
          treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet",
          kind: "file", role: "primary", formatId: "parquet",
          blob: { hash: "sha256-abc", size: 100 }, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "data.parquet",
      stats: { fileCount: 1, totalBytes: 100, rowCount: 10, columnCount: 2 },
    });

    expect(v2.versionNumber).toBe(2);
    expect(v2.parentVersionId).toBe(v1Id);

    const state = useDatasetStore.getState();
    expect(state.datasets[dataset.id].currentVersionId).toBe(v2.id);
    expect(state.datasets[dataset.id].versionCount).toBe(2);
    expect(state.versionIdsByDataset[dataset.id]).toEqual([v2.id, v1Id]);

    const v2Asset = projectStore.getAsset(v2.id, "proj-1");
    expect(v2Asset?.inputs).toEqual([v1Id]); // lineage points at the parent VERSION, not the dataset
  });

  function csvVersionInput(rows: number) {
    return {
      createdBy: "transform" as const,
      assets: [
        {
          treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv",
          kind: "file" as const, role: "primary" as const, formatId: "csv",
          blob: { hash: `sha256-${rows}`, size: rows }, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: rows, rowCount: rows, columnCount: 2 },
    };
  }

  it("imports content as v1 and preserves it when a genuine edit creates v2", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const initial = { ...csvVersionInput(150), createdBy: "import" as const, label: "Original file" };
    const dataset = await useDatasetStore.getState().addDataset({ name: "iris.csv", kind: "tabular", origin: "data_hub", initialVersion: initial });
    await useDatasetStore.getState().load("proj-1");
    const v1 = useDatasetStore.getState().versions[dataset.currentVersionId];
    expect(v1.versionNumber).toBe(1);
    expect(v1.createdBy).toBe("import");
    expect(v1.label).toBe("Original file");
    expect(v1.parentVersionId).toBeNull();
    expect(v1.stats.rowCount).toBe(150);
    expect(await useDatasetStore.getState().getAsset(v1.treeId, "data.csv")).toMatchObject({ blob: { hash: "sha256-150" } });
    expect((await useDatasetStore.getState().loadVersionHistory(dataset.id))).toHaveLength(1);
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(100));
    expect(v2.versionNumber).toBe(2);
    expect(v2.parentVersionId).toBe(v1.id);
    expect(useDatasetStore.getState().versions[v1.id].stats.rowCount).toBe(150);
    expect(projectStore.getAsset(v1.id, "proj-1")?.inputs).toEqual([dataset.id]);
    expect(projectStore.getAsset(v2.id, "proj-1")?.inputs).toEqual([v1.id]);
  });

  it("keeps different parse results of the same raw file in separate immutable trees", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const initial = csvVersionInput(150);
    const datasets = [];
    for (const parsedHash of ["sheet-one", "sheet-two"]) {
      datasets.push(await useDatasetStore.getState().addDataset({ name: parsedHash, kind: "tabular", origin: "data_hub", initialVersion: { ...initial, assets: [{ ...initial.assets[0], parsedTable: { hash: parsedHash, size: 50 } }] } }));
    }
    const versions = datasets.map(dataset => useDatasetStore.getState().versions[dataset.currentVersionId]);
    expect(versions[0].treeId).not.toBe(versions[1].treeId);
    expect((await useDatasetStore.getState().getAsset(versions[0].treeId, "data.csv"))?.parsedTable?.hash).toBe("sheet-one");
  });

  it("rolls back a failed initial tree write without leaving a dataset or version", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const { openStudioDb } = await import("../../../lib/idb/schema");
    const db = await openStudioDb();
    const original = csvVersionInput(150);
    // Invalid IndexedDB key fails the tree request after dataset/version requests are queued.
    const invalid = { ...original, assets: [{ ...original.assets[0], path: undefined as unknown as string }] };
    await expect(useDatasetStore.getState().addDataset({ name: "broken", kind: "tabular", origin: "data_hub", initialVersion: invalid })).rejects.toThrow();
    const { getAll } = await import("../../../lib/idb/db");
    expect(await getAll(db, "datasets")).toHaveLength(0);
    expect(await getAll(db, "versions")).toHaveLength(0);
    expect(useDatasetStore.getState().datasetOrder).toEqual([]);
  });

  it("addVersion still works when the in-memory store has been emptied or replaced (overlapping reloads)", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    // What a project sync does mid-flight: the store momentarily holds nothing for this dataset.
    useDatasetStore.setState({ datasets: {}, datasetOrder: [], versions: {}, versionIdsByDataset: {} });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(10));

    expect(v2.versionNumber).toBe(2);
    expect(v2.parentVersionId).toBe(dataset.currentVersionId);
    expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(v2.id);
  });

  it("addVersion numbers versions from the authoritative row, not a stale in-memory copy", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const stale = { ...useDatasetStore.getState().datasets[dataset.id] };

    const v2 = await useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(10));
    // A load that read IndexedDB before v2 landed and committed afterwards would restore this.
    useDatasetStore.setState({ datasets: { [dataset.id]: stale } });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(11));

    expect(v3.versionNumber).toBe(3);
    expect(v3.parentVersionId).toBe(v2.id);
  });

  it("concurrent addVersion calls on one dataset get distinct, consecutive version numbers", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    const [a, b, c] = await Promise.all([
      useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(1)),
      useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(2)),
      useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(3)),
    ]);

    expect([a.versionNumber, b.versionNumber, c.versionNumber].sort()).toEqual([2, 3, 4]);
    await useDatasetStore.getState().load("proj-1");
    expect(useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(4);
  });

  it("addVersion refuses a dataset that belongs to a different project", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    projectStore.ensureProject("proj-2", "other");
    projectStore.setActiveProjectId("proj-2");
    await useDatasetStore.getState().load("proj-2");

    await expect(useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(1))).rejects.toThrow(/unknown dataset/);
    await expect(useDatasetStore.getState().addVersion("nope", csvVersionInput(1))).rejects.toThrow(/unknown dataset/);
  });

  it("writes the new version's project assets to the store's own project even if another project became active", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    projectStore.ensureProject("proj-2", "other");

    const pending = useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    projectStore.setActiveProjectId("proj-2"); // the user switches while the write is in flight
    const dataset = await pending;

    expect(projectStore.getAsset(dataset.id, "proj-1")?.type).toBe("dataSource");
    expect(projectStore.getAsset(dataset.id, "proj-2")).toBeNull();
  });

  it("a reload of the same project keeps serving the current data instead of emptying the store", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    const reloading = useDatasetStore.getState().load("proj-1");
    expect(useDatasetStore.getState().ready).toBe(false);
    expect(useDatasetStore.getState().datasets[dataset.id]).toBeDefined(); // not cleared mid-reload
    await reloading;
    expect(useDatasetStore.getState().ready).toBe(true);
    expect(useDatasetStore.getState().datasets[dataset.id]).toBeDefined();
  });

  it("only the newest of overlapping loads commits, and a load never commits a snapshot older than a write", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    // Start several reloads, then commit a version while they are in flight.
    const loads = [useDatasetStore.getState().load("proj-1"), useDatasetStore.getState().load("proj-1"), useDatasetStore.getState().load("proj-1")];
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, csvVersionInput(7));
    await Promise.all(loads);

    const state = useDatasetStore.getState();
    expect(state.ready).toBe(true);
    expect(state.datasets[dataset.id].currentVersionId).toBe(v2.id);
    expect(state.datasets[dataset.id].versionCount).toBe(2);
    expect(state.versions[v2.id]).toBeDefined();
  });

  it("an older overlapping load resolves only once the store is populated, so a caller reading right after it never sees an empty store", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    // A fresh page load: nothing in memory yet, and two project-change syncs each call load().
    useDatasetStore.setState({ projectId: null, ready: false, datasets: {}, datasetOrder: [], versions: {}, versionIdsByDataset: {} });
    const older = useDatasetStore.getState().load("proj-1");
    const newer = useDatasetStore.getState().load("proj-1");

    await older; // what legacyDataRegistryFromProject does before reading the store
    expect(useDatasetStore.getState().datasets[dataset.id]).toBeDefined();
    expect(useDatasetStore.getState().datasetOrder).toContain(dataset.id);
    await newer;
    expect(useDatasetStore.getState().ready).toBe(true);
  });

  it("addDataset stores the ML schema it is given on the dataset's own row", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const mlSchema = { roles: { species: "target" } } as unknown as import("../../../lib/dataHub/schema/mlSchema").DatasetMLSchema;

    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "transform", mlSchema });
    // Even a store that lost the dataset in memory finds the schema on the persisted row.
    useDatasetStore.setState({ datasets: {}, datasetOrder: [] });
    await useDatasetStore.getState().load("proj-1");

    expect(useDatasetStore.getState().datasets[dataset.id].mlSchema).toEqual(mlSchema);
  });

  it("addDataset honors an explicit id override instead of generating one", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub", id: "my-fixed-id" });

    expect(dataset.id).toBe("my-fixed-id");
    expect(useDatasetStore.getState().datasets["my-fixed-id"]).toBeDefined();
    expect(projectStore.getAsset("my-fixed-id", "proj-1")?.type).toBe("dataSource");
  });

  it("setDatasetKaggleOrigin sets Dataset.origin and attaches kaggleRef to the current version", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const kaggleRef = { ownerSlug: "someone", datasetSlug: "some-data", fileName: "D.csv", importedAt: Date.now() };

    await useDatasetStore.getState().setDatasetKaggleOrigin(dataset.id, kaggleRef);

    const state = useDatasetStore.getState();
    expect(state.datasets[dataset.id].origin).toBe("kaggle_import");
    expect(state.versions[dataset.currentVersionId].kaggleRef).toEqual(kaggleRef);
  });

  it("renameDataset updates both the store and the underlying ProjectAsset name, preserving metadata", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "Old Name", kind: "tabular", origin: "data_hub" });

    await useDatasetStore.getState().renameDataset(dataset.id, "New Name");

    expect(useDatasetStore.getState().datasets[dataset.id].name).toBe("New Name");
    const asset = projectStore.getAsset(dataset.id, "proj-1");
    expect(asset?.name).toBe("New Name");
    expect(projectStore.getAsset(dataset.currentVersionId, "proj-1")?.name).toBe("New Name, v1");
    expect(asset?.metadata.currentVersionId).toBe(dataset.currentVersionId); // untouched by the rename
  });

  it("trashDataset sets deletedAt and archives the underlying ProjectAsset, without touching versions", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    await useDatasetStore.getState().trashDataset(dataset.id);

    const state = useDatasetStore.getState();
    expect(state.datasets[dataset.id].deletedAt).toBeTypeOf("number");
    expect(state.versions[dataset.currentVersionId]).toBeDefined(); // untouched — soft delete only
    const asset = projectStore.getAsset(dataset.id, "proj-1");
    expect(asset?.status).toBe("archived");
  });

  it("restoreDataset clears deletedAt and un-archives the ProjectAsset", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    await useDatasetStore.getState().trashDataset(dataset.id);

    await useDatasetStore.getState().restoreDataset(dataset.id);

    expect(useDatasetStore.getState().datasets[dataset.id].deletedAt).toBeUndefined();
    const asset = projectStore.getAsset(dataset.id, "proj-1");
    expect(asset?.status).toBe("ready");
  });

  it("trashDataset on an already-trashed dataset, and restoreDataset on an already-active one, are no-ops", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    await useDatasetStore.getState().restoreDataset(dataset.id); // never trashed — no-op
    expect(useDatasetStore.getState().datasets[dataset.id].deletedAt).toBeUndefined();

    await useDatasetStore.getState().trashDataset(dataset.id);
    const firstDeletedAt = useDatasetStore.getState().datasets[dataset.id].deletedAt;
    await useDatasetStore.getState().trashDataset(dataset.id); // already trashed — no-op, timestamp unchanged
    expect(useDatasetStore.getState().datasets[dataset.id].deletedAt).toBe(firstDeletedAt);
  });

  it("addDatasetsToCollection adds the tag to every listed dataset, deduping repeats", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const a = await useDatasetStore.getState().addDataset({ name: "A", kind: "tabular", origin: "data_hub" });
    const b = await useDatasetStore.getState().addDataset({ name: "B", kind: "tabular", origin: "data_hub" });

    await useDatasetStore.getState().addDatasetsToCollection([a.id, b.id], "Q1 experiments");
    await useDatasetStore.getState().addDatasetsToCollection([a.id], "Q1 experiments"); // repeat — no duplicate tag

    const state = useDatasetStore.getState();
    expect(state.datasets[a.id].tags).toEqual(["Q1 experiments"]);
    expect(state.datasets[b.id].tags).toEqual(["Q1 experiments"]);
  });

  it("removeDatasetFromCollection removes only the named tag, leaving others intact", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const a = await useDatasetStore.getState().addDataset({ name: "A", kind: "tabular", origin: "data_hub" });
    await useDatasetStore.getState().addDatasetsToCollection([a.id], "keep-me");
    await useDatasetStore.getState().addDatasetsToCollection([a.id], "drop-me");

    await useDatasetStore.getState().removeDatasetFromCollection(a.id, "drop-me");

    expect(useDatasetStore.getState().datasets[a.id].tags).toEqual(["keep-me"]);
  });

  it("addDatasetsToCollection ignores a blank/whitespace-only name; removeDatasetFromCollection on a missing tag is a no-op", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const a = await useDatasetStore.getState().addDataset({ name: "A", kind: "tabular", origin: "data_hub" });

    await useDatasetStore.getState().addDatasetsToCollection([a.id], "   ");
    expect(useDatasetStore.getState().datasets[a.id].tags).toBeUndefined();

    await useDatasetStore.getState().removeDatasetFromCollection(a.id, "never-added");
    expect(useDatasetStore.getState().datasets[a.id].tags).toBeUndefined();
  });

  it("removeDataset removes the dataset, its versions, and their ProjectAssets", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const versionId = dataset.currentVersionId;

    await useDatasetStore.getState().removeDataset(dataset.id);

    const state = useDatasetStore.getState();
    expect(state.datasets[dataset.id]).toBeUndefined();
    expect(state.datasetOrder).not.toContain(dataset.id);
    expect(state.versions[versionId]).toBeUndefined();
    expect(projectStore.getAsset(dataset.id, "proj-1")).toBeNull();
    expect(projectStore.getAsset(versionId, "proj-1")).toBeNull();
  });

  it("removeDataset clears activeDatasetId only when the removed dataset was active", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const a = await useDatasetStore.getState().addDataset({ name: "A", kind: "tabular", origin: "data_hub" });
    const b = await useDatasetStore.getState().addDataset({ name: "B", kind: "tabular", origin: "data_hub" });
    useDatasetStore.getState().setActive(b.id);

    await useDatasetStore.getState().removeDataset(a.id);
    expect(useDatasetStore.getState().activeDatasetId).toBe(b.id); // unaffected — a different dataset was removed

    await useDatasetStore.getState().removeDataset(b.id);
    expect(useDatasetStore.getState().activeDatasetId).toBeNull();
  });

  it("loadVersionHistory returns every version, newest first", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "manual", assets: [], primaryAssetPath: null,
      stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
    });

    const history = await useDatasetStore.getState().loadVersionHistory(dataset.id);
    expect(history.map((v) => v.versionNumber)).toEqual([2, 1]);
  });

  it("listChildren returns only direct children of a parentPath", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        { treeId: "", path: "a.csv", parentPath: "", name: "a.csv", nameLower: "a.csv", kind: "file", role: "primary", formatId: "csv", blob: null, addedAt: 0 },
        { treeId: "", path: "images/1.png", parentPath: "images", name: "1.png", nameLower: "1.png", kind: "file", role: "media", formatId: "image", blob: null, addedAt: 0 },
        { treeId: "", path: "images", parentPath: "", name: "images", nameLower: "images", kind: "dir", role: "sidecar", formatId: "", blob: null, addedAt: 0 },
      ],
      primaryAssetPath: "a.csv",
      stats: { fileCount: 2, totalBytes: 0, rowCount: null, columnCount: null },
    });

    const rootChildren = await useDatasetStore.getState().listChildren(version.treeId, "");
    expect(rootChildren.map((c) => c.name).sort()).toEqual(["a.csv", "images"]);

    const imagesChildren = await useDatasetStore.getState().listChildren(version.treeId, "images");
    expect(imagesChildren.map((c) => c.name)).toEqual(["1.png"]);
  });

  it("load() re-migrates as a new version when the underlying legacy asset's content changes", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    projectStore.upsertAsset({
      id: "dataSource-x",
      type: "dataSource",
      name: "orders.csv",
      module: "dataHub",
      status: "ready",
      metadata: { dataset: { access: "inline", headers: ["a"], rows: [["1"]], records: [{ a: "1" }], blobKey: "blob-v1" } },
    });

    await useDatasetStore.getState().load("proj-1");
    const afterFirst = useDatasetStore.getState().datasets["dataSource-x"];
    expect(afterFirst.versionCount).toBe(1);
    expect(afterFirst.sourceAssetVersion).toBe(1);

    // Re-import: same ProjectAsset.id, new content — project-store.ts bumps `version` itself.
    const reimported = projectStore.upsertAsset({
      id: "dataSource-x",
      type: "dataSource",
      name: "orders.csv",
      module: "dataHub",
      status: "ready",
      metadata: { dataset: { access: "inline", headers: ["a", "b"], rows: [["1", "2"], ["3", "4"]], records: [{ a: "1", b: "2" }, { a: "3", b: "4" }], blobKey: "blob-v2" } },
    });
    expect(reimported!.version).toBe(2); // project-store's own monotonic counter advanced

    await useDatasetStore.getState().load("proj-1");
    const state = useDatasetStore.getState();
    const afterSecond = state.datasets["dataSource-x"];
    expect(afterSecond.versionCount).toBe(2);
    expect(afterSecond.sourceAssetVersion).toBe(2);
    expect(afterSecond.currentVersionId).not.toBe(afterFirst.currentVersionId);

    const v2 = state.versions[afterSecond.currentVersionId];
    expect(v2.versionNumber).toBe(2);
    expect(v2.parentVersionId).toBe(afterFirst.currentVersionId);
    expect(v2.stats.rowCount).toBe(2);

    // Both versions' ProjectAssets exist, lineage-chained.
    const v2Asset = projectStore.getAsset(v2.id, "proj-1");
    expect(v2Asset?.inputs).toEqual([afterFirst.currentVersionId]);
  });

  it("load() does not mistake a natively-created dataset (addDataset) for a stale migration", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "Native", kind: "tabular", origin: "data_hub" });
    expect(dataset.sourceAssetVersion).toBeUndefined();

    // A second load() must leave it exactly as addDataset created it — not attempt to
    // "re-migrate" it just because its underlying ProjectAsset is also type "dataSource".
    await useDatasetStore.getState().load("proj-1");
    const state = useDatasetStore.getState();
    expect(state.datasets[dataset.id]).toEqual(dataset);
    expect(state.datasets[dataset.id].versionCount).toBe(1);
  });

  it("getAsset fetches one specific asset by exact path", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        { treeId: "", path: "a.csv", parentPath: "", name: "a.csv", nameLower: "a.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: "sha256-x", size: 1 }, addedAt: 0 },
      ],
      primaryAssetPath: "a.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: null, columnCount: null },
    });

    const found = await useDatasetStore.getState().getAsset(version.treeId, "a.csv");
    expect(found?.name).toBe("a.csv");
    expect(await useDatasetStore.getState().getAsset(version.treeId, "missing.csv")).toBeNull();
  });

  it("setActive and setActiveVersion update the corresponding state", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    useDatasetStore.getState().setActive(dataset.id);
    expect(useDatasetStore.getState().activeDatasetId).toBe(dataset.id);

    useDatasetStore.getState().setActiveVersion(dataset.id, "some-other-version-id");
    expect(useDatasetStore.getState().activeVersionIdByDataset[dataset.id]).toBe("some-other-version-id");
  });

  it("listAllAssets returns every asset in a tree regardless of depth, in one call", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "Tree", kind: "manifest", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        { treeId: "", path: "root.json", parentPath: "", name: "root.json", nameLower: "root.json", kind: "file", role: "primary", formatId: "json", blob: { hash: "sha256-a", size: 1 }, addedAt: 0 },
        { treeId: "", path: "images/a.jpg", parentPath: "images", name: "a.jpg", nameLower: "a.jpg", kind: "file", role: "primary", formatId: "image", blob: { hash: "sha256-b", size: 1 }, addedAt: 0 },
        { treeId: "", path: "images/sub/b.jpg", parentPath: "images/sub", name: "b.jpg", nameLower: "b.jpg", kind: "file", role: "primary", formatId: "image", blob: { hash: "sha256-c", size: 1 }, addedAt: 0 },
      ],
      primaryAssetPath: null,
      stats: { fileCount: 3, totalBytes: 3, rowCount: 3, columnCount: null },
    });

    const all = await useDatasetStore.getState().listAllAssets(version.treeId);
    expect(all.map((a) => a.path).sort()).toEqual(["images/a.jpg", "images/sub/b.jpg", "root.json"]);
  });

  it("setStructureMapping persists a template + rules onto the dataset and is readable back", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "manifest", origin: "data_hub" });
    expect(dataset.structureMapping).toBeUndefined();

    const mapping = {
      templateId: "coco",
      rules: [{ id: "r1", role: "image", pattern: "**/*.jpg" }],
      updatedAt: 12345,
    };
    await useDatasetStore.getState().setStructureMapping(dataset.id, mapping);
    expect(useDatasetStore.getState().datasets[dataset.id].structureMapping).toEqual(mapping);
    // addDataset's own ProjectAsset write (project-store.ts) is debounced 250ms — load()'s
    // reconciliation loop below cross-references legacyAssets (project-store's cache) against the
    // native `datasets` IDB store, so without flushing first, a fresh module reload can race that
    // debounce and see no matching ProjectAsset yet, dropping the dataset entirely.
    await projectStore.flushPendingProjectWrites();

    // Reload from IDB in a fresh module graph (same underlying IDBFactory instance — deliberately
    // NOT replaced with a new one, unlike freshStores(), since the point is to confirm this
    // persisted to real "disk," not to start over) to confirm it's actually persisted, not just
    // held in the in-memory Zustand state.
    vi.resetModules();
    const reloadedProjectStore = await import("../../../lib/project-store");
    await reloadedProjectStore.initProjectStore();
    reloadedProjectStore.setActiveProjectId("proj-1");
    const { useDatasetStore: reloaded } = await import("../../../lib/dataHub/store/datasetStore");
    await reloaded.getState().load("proj-1");
    expect(reloaded.getState().datasets[dataset.id].structureMapping).toEqual(mapping);
  });

  describe("addDirectory", () => {
    async function seedFolderDataset(useDatasetStore: Awaited<ReturnType<typeof freshStores>>["useDatasetStore"]) {
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "manifest", origin: "data_hub" });
      await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "import",
        assets: [
          { treeId: "", path: "a.csv", parentPath: "", name: "a.csv", nameLower: "a.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: "h1", size: 10 }, addedAt: 0 },
        ],
        primaryAssetPath: null,
        stats: { fileCount: 1, totalBytes: 10, rowCount: 1, columnCount: null },
      });
      return dataset;
    }

    it("adds a real, empty dir-kind row at the root, creating a new version", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedFolderDataset(useDatasetStore);

      await useDatasetStore.getState().addDirectory(dataset.id, "", "images");

      const updated = useDatasetStore.getState().datasets[dataset.id];
      // addDataset auto-creates an empty v1; seedFolderDataset's own addVersion call is v2;
      // addDirectory's own new version is v3.
      expect(updated.versionCount).toBe(3);
      const version = useDatasetStore.getState().versions[updated.currentVersionId];
      const all = await useDatasetStore.getState().listAllAssets(version.treeId);
      const dir = all.find((a) => a.path === "images");
      expect(dir?.kind).toBe("dir");
      expect(dir?.blob).toBeNull();
      // The pre-existing file survived into the new version's tree unchanged.
      expect(all.find((a) => a.path === "a.csv")).toBeDefined();
      // fileCount/rowCount don't count the directory itself as a "row."
      expect(version.stats.fileCount).toBe(1);
    });

    it("adds a nested dir-kind row under a real parentPath", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedFolderDataset(useDatasetStore);

      await useDatasetStore.getState().addDirectory(dataset.id, "", "images");
      await useDatasetStore.getState().addDirectory(dataset.id, "images", "train");

      const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[dataset.id].currentVersionId];
      const nested = await useDatasetStore.getState().getAsset(version.treeId, "images/train");
      expect(nested?.kind).toBe("dir");
      expect(nested?.parentPath).toBe("images");
      const children = await useDatasetStore.getState().listChildren(version.treeId, "images");
      expect(children.map((c) => c.name)).toEqual(["train"]);
    });

    it("throws rather than silently overwriting when the path already exists", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedFolderDataset(useDatasetStore);

      await expect(useDatasetStore.getState().addDirectory(dataset.id, "", "a.csv")).rejects.toThrow(/already exists/);
    });
  });

  describe("moveAsset", () => {
    async function seedTreeDataset(useDatasetStore: Awaited<ReturnType<typeof freshStores>>["useDatasetStore"]) {
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "manifest", origin: "data_hub" });
      await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "import",
        assets: [
          { treeId: "", path: "0001.jpg", parentPath: "", name: "0001.jpg", nameLower: "0001.jpg", kind: "file", role: "primary", formatId: "image", blob: { hash: "h1", size: 5 }, addedAt: 0 },
          { treeId: "", path: "train", parentPath: "", name: "train", nameLower: "train", kind: "dir", role: "primary", formatId: "", blob: null, addedAt: 0 },
          { treeId: "", path: "train/0002.jpg", parentPath: "train", name: "0002.jpg", nameLower: "0002.jpg", kind: "file", role: "primary", formatId: "image", blob: { hash: "h2", size: 5 }, addedAt: 0 },
        ],
        primaryAssetPath: null,
        stats: { fileCount: 2, totalBytes: 10, rowCount: 2, columnCount: null },
      });
      return dataset;
    }

    it("moves a root-level file into a real directory, creating a new version", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedTreeDataset(useDatasetStore);

      await useDatasetStore.getState().moveAsset(dataset.id, "0001.jpg", "train");

      const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[dataset.id].currentVersionId];
      const moved = await useDatasetStore.getState().getAsset(version.treeId, "train/0001.jpg");
      expect(moved?.parentPath).toBe("train");
      expect(moved?.blob?.hash).toBe("h1"); // content untouched, only the path moved
      expect(await useDatasetStore.getState().getAsset(version.treeId, "0001.jpg")).toBeNull();
    });

    it("moves a nested file back up to the root", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedTreeDataset(useDatasetStore);

      await useDatasetStore.getState().moveAsset(dataset.id, "train/0002.jpg", "");

      const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[dataset.id].currentVersionId];
      const moved = await useDatasetStore.getState().getAsset(version.treeId, "0002.jpg");
      expect(moved?.parentPath).toBe("");
      expect(await useDatasetStore.getState().getAsset(version.treeId, "train/0002.jpg")).toBeNull();
    });

    it("is a no-op (no new version) when moving a file to its own current directory", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedTreeDataset(useDatasetStore);

      // addDataset auto-creates an empty v1; seedTreeDataset's own addVersion call is v2 — the
      // no-op move should leave it at 2, not create a v3.
      const before = useDatasetStore.getState().datasets[dataset.id].versionCount;
      await useDatasetStore.getState().moveAsset(dataset.id, "0001.jpg", "");
      expect(useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(before);
    });

    it("throws when the source path doesn't exist", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedTreeDataset(useDatasetStore);

      await expect(useDatasetStore.getState().moveAsset(dataset.id, "nope.jpg", "train")).rejects.toThrow(/not found/);
    });

    it("throws rather than moving a directory (single-file scope only, this pass)", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await seedTreeDataset(useDatasetStore);

      await expect(useDatasetStore.getState().moveAsset(dataset.id, "train", "")).rejects.toThrow(/Only files/);
    });

    it("throws rather than silently overwriting an existing file at the destination", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "manifest", origin: "data_hub" });
      await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "import",
        assets: [
          { treeId: "", path: "a.jpg", parentPath: "", name: "a.jpg", nameLower: "a.jpg", kind: "file", role: "primary", formatId: "image", blob: { hash: "h1", size: 5 }, addedAt: 0 },
          { treeId: "", path: "train", parentPath: "", name: "train", nameLower: "train", kind: "dir", role: "primary", formatId: "", blob: null, addedAt: 0 },
          { treeId: "", path: "train/a.jpg", parentPath: "train", name: "a.jpg", nameLower: "a.jpg", kind: "file", role: "primary", formatId: "image", blob: { hash: "h2", size: 5 }, addedAt: 0 },
        ],
        primaryAssetPath: null,
        stats: { fileCount: 2, totalBytes: 10, rowCount: 2, columnCount: null },
      });

      await expect(useDatasetStore.getState().moveAsset(dataset.id, "a.jpg", "train")).rejects.toThrow(/already exists/);
    });
  });

  describe("promoteVersion", () => {
    async function seedTwoVersions(useDatasetStore: Awaited<ReturnType<typeof freshStores>>["useDatasetStore"]) {
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
      const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "manual",
        assets: [],
        primaryAssetPath: null,
        stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
      });
      return { dataset, v2 };
    }

    it("points currentVersionId at an earlier, already-known version, a real rollback", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const { dataset, v2 } = await seedTwoVersions(useDatasetStore);
      const history = await useDatasetStore.getState().loadVersionHistory(dataset.id);
      const v1 = history.find((v) => v.versionNumber === 1)!;
      expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(v2.id);

      await useDatasetStore.getState().promoteVersion(dataset.id, v1);

      expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(v1.id);
      expect(useDatasetStore.getState().versions[v1.id]).toEqual(v1);
    });

    it("creates no new version, versionCount stays exactly the same", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const { dataset } = await seedTwoVersions(useDatasetStore);
      const before = useDatasetStore.getState().datasets[dataset.id].versionCount;
      const history = await useDatasetStore.getState().loadVersionHistory(dataset.id);
      const v1 = history.find((v) => v.versionNumber === 1)!;

      await useDatasetStore.getState().promoteVersion(dataset.id, v1);

      expect(useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(before);
    });

    it("is a real no-op when promoting the already-current version", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const { dataset, v2 } = await seedTwoVersions(useDatasetStore);
      const before = useDatasetStore.getState().datasets[dataset.id].updatedAt;
      await new Promise((r) => setTimeout(r, 5));

      await useDatasetStore.getState().promoteVersion(dataset.id, v2);

      expect(useDatasetStore.getState().datasets[dataset.id].updatedAt).toBe(before);
    });

    it("throws when the version belongs to a different dataset", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const a = await useDatasetStore.getState().addDataset({ name: "A", kind: "tabular", origin: "data_hub" });
      const b = await useDatasetStore.getState().addDataset({ name: "B", kind: "tabular", origin: "data_hub" });
      const bHistory = await useDatasetStore.getState().loadVersionHistory(b.id);

      await expect(useDatasetStore.getState().promoteVersion(a.id, bHistory[0])).rejects.toThrow(/different dataset/);
    });

    it("persists across a fresh module reload against the same underlying IDB", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const { dataset } = await seedTwoVersions(useDatasetStore);
      const history = await useDatasetStore.getState().loadVersionHistory(dataset.id);
      const v1 = history.find((v) => v.versionNumber === 1)!;
      await useDatasetStore.getState().promoteVersion(dataset.id, v1);
      await projectStore.flushPendingProjectWrites();

      vi.resetModules();
      const reloadedProjectStore = await import("../../../lib/project-store");
      await reloadedProjectStore.initProjectStore();
      reloadedProjectStore.setActiveProjectId("proj-1");
      const { useDatasetStore: reloaded } = await import("../../../lib/dataHub/store/datasetStore");
      await reloaded.getState().load("proj-1");
      expect(reloaded.getState().datasets[dataset.id].currentVersionId).toBe(v1.id);
    });
  });

  describe("promoteVersion tells the rest of the app", () => {
    it("sends a project-change notice, so dashboards, PrepFlow and Model Builder re-read the rows (before, they kept showing the old version)", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
      await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "manual", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null } });
      const history = await useDatasetStore.getState().loadVersionHistory(dataset.id);
      const v1 = history.find((v) => v.versionNumber === 1)!;

      let notices = 0;
      const unsubscribe = projectStore.subscribeProject(() => {
        notices++;
      });
      await useDatasetStore.getState().promoteVersion(dataset.id, v1);
      unsubscribe();
      expect(notices).toBeGreaterThan(0);
    });
  });

  it("addDataset keeps what its first version was prepared for (PrepFlow's chosen target)", async () => {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({
      name: "prepared",
      kind: "tabular",
      origin: "preprocessing_output",
      initialVersion: { createdBy: "prepflow", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: 1, columnCount: 2 }, carryOver: { modelMeta: { targetColumns: ["income"] } } },
    });

    expect(useDatasetStore.getState().versions[dataset.currentVersionId].modelMeta).toEqual({ targetColumns: ["income"] });
    await useDatasetStore.getState().load("proj-1");
    expect(useDatasetStore.getState().versions[dataset.currentVersionId].modelMeta).toEqual({ targetColumns: ["income"] });
  });

  describe("restoreVersionAsNew", () => {
    const file = (name: string, hash: string) => ({ treeId: "", path: name, parentPath: "", name, nameLower: name, kind: "file" as const, role: "primary" as const, formatId: "csv", blob: { hash, size: 10 }, addedAt: 0 });
    const stats = (rows: number) => ({ fileCount: 1, totalBytes: 10, rowCount: rows, columnCount: 2 });

    async function seed() {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
      const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "import",
        assets: [file("data.csv", "hash-a")],
        primaryAssetPath: "data.csv",
        stats: stats(100),
        columnFormats: { rate: { kind: "percentage", percentageAlreadyScaled: true } },
        carryOver: { kaggleRef: { ownerSlug: "o", datasetSlug: "d", importedAt: 1 } },
      });
      const v3 = await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "transform", assets: [file("data.csv", "hash-b")], primaryAssetPath: "data.csv", stats: stats(80) });
      return { projectStore, useDatasetStore, dataset, v2, v3 };
    }

    it("makes a NEW current version with the old version's files, instead of moving the pointer back", async () => {
      const { useDatasetStore, dataset, v2, v3 } = await seed();
      const before = useDatasetStore.getState().datasets[dataset.id].versionCount;

      const restored = await useDatasetStore.getState().restoreVersionAsNew(dataset.id, v2);

      expect(restored.versionNumber).toBe(before + 1);
      expect(restored.id).not.toBe(v2.id);
      expect(restored.treeId).toBe(v2.treeId); // the same file tree: nothing copied
      expect(restored.stats).toEqual(v2.stats);
      expect(restored.primaryAssetPath).toBe("data.csv");
      expect(restored.label).toBe("restored from v2");
      expect(restored.restoredFromVersionId).toBe(v2.id);
      expect(restored.parentVersionId).toBe(v3.id); // what it replaced
      expect(restored.createdBy).toBe("manual");
      const state = useDatasetStore.getState();
      expect(state.datasets[dataset.id].currentVersionId).toBe(restored.id);
      expect(state.datasets[dataset.id].versionCount).toBe(before + 1);
    });

    it("keeps every earlier version, and the newest one is the current one", async () => {
      const { useDatasetStore, dataset, v2, v3 } = await seed();
      await useDatasetStore.getState().restoreVersionAsNew(dataset.id, v2);
      const history = await useDatasetStore.getState().loadVersionHistory(dataset.id);
      expect(history.map((v) => v.versionNumber)).toEqual([4, 3, 2, 1]);
      expect(history.find((v) => v.id === v3.id)).toBeDefined();
      expect(useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(history[0].id);
    });

    it("carries the display formats and where the content came from", async () => {
      const { useDatasetStore, dataset, v2 } = await seed();
      const restored = await useDatasetStore.getState().restoreVersionAsNew(dataset.id, v2);
      expect(restored.columnFormats).toEqual(v2.columnFormats);
      expect(restored.kaggleRef).toEqual(v2.kaggleRef);
    });

    it("sends a project-change notice and records that the old version is where the content came from", async () => {
      const { projectStore, useDatasetStore, dataset, v2 } = await seed();
      let notices = 0;
      const unsubscribe = projectStore.subscribeProject(() => {
        notices++;
      });
      const restored = await useDatasetStore.getState().restoreVersionAsNew(dataset.id, v2);
      unsubscribe();
      expect(notices).toBeGreaterThan(0);
      expect(projectStore.getAsset(restored.id, "proj-1")?.inputs).toContain(v2.id);
    });

    it("throws for a version of another dataset", async () => {
      const { useDatasetStore, dataset } = await seed();
      const other = await useDatasetStore.getState().addDataset({ name: "Other", kind: "tabular", origin: "data_hub" });
      const otherHistory = await useDatasetStore.getState().loadVersionHistory(other.id);
      await expect(useDatasetStore.getState().restoreVersionAsNew(dataset.id, otherHistory[0])).rejects.toThrow(/different dataset/);
    });

    it("survives a reload", async () => {
      const { projectStore, useDatasetStore, dataset, v2 } = await seed();
      const restored = await useDatasetStore.getState().restoreVersionAsNew(dataset.id, v2);
      await projectStore.flushPendingProjectWrites();
      vi.resetModules();
      const reloadedProjectStore = await import("../../../lib/project-store");
      await reloadedProjectStore.initProjectStore();
      reloadedProjectStore.setActiveProjectId("proj-1");
      const { useDatasetStore: reloaded } = await import("../../../lib/dataHub/store/datasetStore");
      await reloaded.getState().load("proj-1");
      expect(reloaded.getState().datasets[dataset.id].currentVersionId).toBe(restored.id);
      expect(reloaded.getState().versions[restored.id].restoredFromVersionId).toBe(v2.id);
    });
  });

  describe("setPinnedVersion", () => {
    it("stores a real pin, absent by default", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
      expect(useDatasetStore.getState().datasets[dataset.id].pinnedVersionId).toBeUndefined();

      await useDatasetStore.getState().setPinnedVersion(dataset.id, dataset.currentVersionId);
      expect(useDatasetStore.getState().datasets[dataset.id].pinnedVersionId).toBe(dataset.currentVersionId);
    });

    it("clears an existing pin when given null", async () => {
      const { projectStore, useDatasetStore } = await freshStores();
      await projectStore.initProjectStore();
      projectStore.setActiveProjectId("proj-1");
      await useDatasetStore.getState().load("proj-1");
      const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
      await useDatasetStore.getState().setPinnedVersion(dataset.id, dataset.currentVersionId);

      await useDatasetStore.getState().setPinnedVersion(dataset.id, null);
      expect(useDatasetStore.getState().datasets[dataset.id].pinnedVersionId).toBeNull();
    });
  });
});

describe("changing many datasets at once", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function withDatasets(count: number) {
    const { projectStore, useDatasetStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const made = [];
    for (let i = 0; i < count; i++) made.push(await useDatasetStore.getState().addDataset({ name: `D${i}`, kind: "tabular", origin: "data_hub" }));
    return { projectStore, useDatasetStore, made };
  }
  /** How many times the store told its listeners something changed while `work` ran: each is a redraw of every screen that reads it. */
  async function updatesDuring(useDatasetStore: Awaited<ReturnType<typeof freshStores>>["useDatasetStore"], work: () => Promise<unknown>): Promise<number> {
    let updates = 0;
    const stop = useDatasetStore.subscribe(() => void updates++);
    await work();
    stop();
    return updates;
  }

  it("trashes them all with one update of the store, and archives their assets", async () => {
    const { projectStore, useDatasetStore, made } = await withDatasets(6);
    const ids = made.map((d) => d.id);
    const updates = await updatesDuring(useDatasetStore, () => useDatasetStore.getState().trashDatasets(ids));
    expect(updates).toBe(1);
    for (const id of ids) {
      expect(useDatasetStore.getState().datasets[id].deletedAt).toBeTypeOf("number");
      expect(projectStore.getAsset(id, "proj-1")?.status).toBe("archived");
    }
  });

  it("leaves a dataset that is already in the trash alone, and does nothing at all when every one is", async () => {
    const { useDatasetStore, made } = await withDatasets(2);
    await useDatasetStore.getState().trashDataset(made[0].id);
    const first = useDatasetStore.getState().datasets[made[0].id].deletedAt;
    const updates = await updatesDuring(useDatasetStore, () => useDatasetStore.getState().trashDatasets([made[0].id]));
    expect(updates).toBe(0);
    await useDatasetStore.getState().trashDatasets([made[0].id, made[1].id]);
    expect(useDatasetStore.getState().datasets[made[0].id].deletedAt).toBe(first);
    expect(useDatasetStore.getState().datasets[made[1].id].deletedAt).toBeTypeOf("number");
  });

  it("restores them all with one update of the store", async () => {
    const { projectStore, useDatasetStore, made } = await withDatasets(4);
    const ids = made.map((d) => d.id);
    await useDatasetStore.getState().trashDatasets(ids);
    const updates = await updatesDuring(useDatasetStore, () => useDatasetStore.getState().restoreDatasets(ids));
    expect(updates).toBe(1);
    for (const id of ids) {
      expect(useDatasetStore.getState().datasets[id].deletedAt).toBeUndefined();
      expect(projectStore.getAsset(id, "proj-1")?.status).toBe("ready");
    }
  });

  it("deletes them all for good with one update of the store, taking their versions and assets with them", async () => {
    const { projectStore, useDatasetStore, made } = await withDatasets(8);
    const ids = made.map((d) => d.id);
    const versionIds = made.map((d) => d.currentVersionId);
    const kept = made[7];
    const updates = await updatesDuring(useDatasetStore, () => useDatasetStore.getState().removeDatasets(ids.slice(0, 7)));
    expect(updates).toBe(1);
    const state = useDatasetStore.getState();
    for (const id of ids.slice(0, 7)) {
      expect(state.datasets[id]).toBeUndefined();
      expect(state.datasetOrder).not.toContain(id);
      expect(projectStore.getAsset(id, "proj-1")).toBeNull();
    }
    for (const versionId of versionIds.slice(0, 7)) {
      expect(state.versions[versionId]).toBeUndefined();
      expect(projectStore.getAsset(versionId, "proj-1")).toBeNull();
    }
    expect(state.datasets[kept.id]).toBeDefined();
    expect(projectStore.getAsset(kept.id, "proj-1")).not.toBeNull();
  });

  it("writes the project once for the lot, and logs one line for it", async () => {
    const { projectStore, useDatasetStore, made } = await withDatasets(5);
    const before = projectStore.getActiveProject()!.activity.length;
    const lines = (projectStore.getActiveProject()!.activity.slice(0, 1))[0]?.message;
    expect(lines).toBeTypeOf("string");
    await useDatasetStore.getState().removeDatasets(made.map((d) => d.id));
    const after = projectStore.getActiveProject()!.activity;
    expect(after.length).toBeLessThanOrEqual(before + 1);
    expect(after[0].message).toMatch(/Removed 10 assets/); // five datasets and their five versions
  });

  it("reports progress after each dataset, and stops between datasets when asked", async () => {
    const { useDatasetStore, made } = await withDatasets(5);
    const controller = new AbortController();
    const seen: number[] = [];
    const result = await useDatasetStore.getState().removeDatasets(
      made.map((d) => d.id),
      {
        signal: controller.signal,
        onProgress: (done) => {
          seen.push(done);
          if (done === 2) controller.abort();
        },
      },
    );
    expect(seen).toEqual([1, 2]);
    expect(result.removed).toBe(2);
    // The two that went are gone from the screen as well as from storage; the three that did not are still listed.
    expect(useDatasetStore.getState().datasetOrder).toHaveLength(3);
  });

  it("removeDataset still removes one", async () => {
    const { useDatasetStore, made } = await withDatasets(2);
    await useDatasetStore.getState().removeDataset(made[0].id);
    expect(useDatasetStore.getState().datasets[made[0].id]).toBeUndefined();
    expect(useDatasetStore.getState().datasets[made[1].id]).toBeDefined();
  });
});
