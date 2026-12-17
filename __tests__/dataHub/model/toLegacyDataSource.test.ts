import { arrowPageFromRows } from "../../helpers/arrowPageFromRows";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { LegacyRows } from "../../../lib/dataHub/model/toLegacyDataSource";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats"); // side-effect: populates the format registry
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { datasetToDataSource, LEGACY_INLINE_MAX_ROWS } = await import("../../../lib/dataHub/model/toLegacyDataSource");
  const storage = await import("../../../lib/dataHub/storage");
  return { projectStore, useDatasetStore, datasetToDataSource, LEGACY_INLINE_MAX_ROWS, storage };
}

/** A stand-in for DuckDB: every query gets `result`, and what was asked is recorded. */
function fakeEngine(result: { columns: { name: string; type: string }[]; rows: unknown[][] }) {
  const query = vi.fn(async (sql: string) => {
    void sql; // recorded by the mock itself (query.mock.calls)
    return { columns: result.columns, rowCount: result.rows.length, rows: result.rows };
  });
  const engine: EngineHandle = {
    query: query as unknown as EngineHandle["query"],
    queryArrow: vi.fn(async (sql: string) => arrowPageFromRows(await query(sql))),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => new Uint8Array()),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  return { engine, query };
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

  it("hands back the rows it parsed before, without reading the blob again, for a table kept as parsed JSON (a sync runs at every change to the project)", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource } = await freshStores();
    const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
    const storage = await import("../../../lib/dataHub/storage/opfs");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const raw = await putBlob("proj-1", new File(["a,b\n1,2\n3,4\n"], "x.csv"));
    const parsed = await putBlob("proj-1", new File([JSON.stringify({ headers: ["a", "b"], rows: [[1, 2], [3, 4]] })], "parsed.json", { type: "application/json" }));
    const dataset = await useDatasetStore.getState().addDataset({ name: "Parsed", kind: "tabular", origin: "data_hub" });
    const version = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        {
          treeId: "", path: "x.csv", parentPath: "", name: "x.csv", nameLower: "x.csv", kind: "file", role: "primary", formatId: "csv",
          blob: { hash: raw.hash, size: raw.size }, parsedTable: { hash: parsed.hash, size: parsed.size, contentType: "application/json" }, headers: ["a", "b"], rowCount: 2, addedAt: Date.now(),
        },
      ],
      primaryAssetPath: "x.csv",
      stats: { fileCount: 1, totalBytes: raw.size, rowCount: 2, columnCount: 2 },
    });
    const updated = { ...dataset, currentVersionId: version.id, versionCount: 2 };
    const cache = new Map<string, LegacyRows>();
    const read = vi.spyOn(storage, "getBlobByHash");

    const first = await datasetToDataSource(updated, version, undefined, cache);
    expect(first).toMatchObject({ access: "inline", headers: ["a", "b"], rows: [[1, 2], [3, 4]] });
    expect(cache.size).toBe(1);
    const readsForFirst = read.mock.calls.filter((c) => c[1] === parsed.hash).length;
    expect(readsForFirst).toBe(1);

    const second = await datasetToDataSource({ ...updated, name: "Renamed" }, version, undefined, cache);
    expect(read.mock.calls.filter((c) => c[1] === parsed.hash).length).toBe(readsForFirst); // the blob was not read again
    expect(second?.name).toBe("Renamed");
    // the very same arrays, so the registry's earlier generations do not each hold a copy of a big table
    if (first?.access === "inline" && second?.access === "inline") {
      expect(second.rows).toBe(first.rows);
      expect(second.records).toBe(first.records);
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

    const result = {
      columns: [{ name: "id", type: "Int64" }, { name: "active", type: "Boolean" }, { name: "note", type: "Utf8" }],
      rowCount: 1,
      rows: [[1, true, null]],
    };
    const engine: EngineHandle = {
      query: vi.fn(async () => result),
      queryArrow: vi.fn(async () => arrowPageFromRows(result)),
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

  it("hands a table the page saved parsed back as a cursor the engine reads when it has more rows than the ceiling, and as rows at the ceiling", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource, LEGACY_INLINE_MAX_ROWS } = await freshStores();
    const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const raw = await putBlob("proj-1", new File(["a,b\n1,2\n3,4\n"], "x.csv"));
    const parsed = await putBlob("proj-1", new File([JSON.stringify({ headers: ["a", "b"], rows: [[1, 2], [3, 4]] })], "parsed.json", { type: "application/json" }));
    const made = async (name: string, rowCount: number) => {
      const dataset = await useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
      const version = await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "import",
        assets: [{ treeId: "", path: "x.csv", parentPath: "", name: "x.csv", nameLower: "x.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: raw.hash, size: raw.size }, parsedTable: { hash: parsed.hash, size: parsed.size, contentType: "application/json" }, headers: ["a", "b"], rowCount, addedAt: Date.now() }],
        primaryAssetPath: "x.csv",
        stats: { fileCount: 1, totalBytes: raw.size, rowCount, columnCount: 2 },
      });
      return { dataset: { ...dataset, currentVersionId: version.id, versionCount: 2 }, version };
    };
    const over = await made("Parsed over", LEGACY_INLINE_MAX_ROWS + 1);
    expect(await datasetToDataSource(over.dataset, over.version)).toMatchObject({ access: "cursor", engineRead: true, headers: ["a", "b"], totalRows: LEGACY_INLINE_MAX_ROWS + 1 });
    const at = await made("Parsed at", LEGACY_INLINE_MAX_ROWS);
    expect(await datasetToDataSource(at.dataset, at.version)).toMatchObject({ access: "inline", rows: [[1, 2], [3, 4]] });
  });

  describe("tables the flat registry can't hold", () => {
    /** A dataset whose primary file is a real (content-hashed) blob, as a SQL step or Apply & save writes it. */
    async function engineReadDataset(name: string, stats: { rowCount: number | null }) {
      const stores = await freshStores();
      const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
      await stores.projectStore.initProjectStore();
      stores.projectStore.setActiveProjectId("proj-1");
      await stores.useDatasetStore.getState().load("proj-1");
      const stored = await putBlob("proj-1", new File([`${name}-bytes`], "data.parquet"));
      const dataset = await stores.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "transform" });
      const version = await stores.useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "transform",
        assets: [
          {
            treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet",
            kind: "file", role: "primary", formatId: "parquet", headers: ["n"],
            blob: { hash: stored.hash, size: stored.size }, addedAt: Date.now(),
          },
        ],
        primaryAssetPath: "data.parquet",
        stats: { fileCount: 1, totalBytes: stored.size, rowCount: stats.rowCount, columnCount: 1 },
      });
      return { ...stores, dataset: { ...dataset, currentVersionId: version.id, versionCount: 2 }, version };
    }

    it("hands a table over the row ceiling back as a cursor the data engine reads, without registering or reading it", async () => {
      const { datasetToDataSource, LEGACY_INLINE_MAX_ROWS, dataset, version } = await engineReadDataset("Huge", { rowCount: 5_000_000 });
      expect(5_000_000).toBeGreaterThan(LEGACY_INLINE_MAX_ROWS);
      const { engine, query } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[1]] });
      const getEngine = vi.fn(async () => engine);

      const source = await datasetToDataSource(dataset, version, getEngine);
      expect(source).toMatchObject({ access: "cursor", engineRead: true, headers: ["n"], totalRows: 5_000_000 });
      expect(source).not.toHaveProperty("rows");
      expect(getEngine).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    });

    it("hands a table of 50,001 rows, one over the ceiling, back as a cursor the engine reads", async () => {
      const { datasetToDataSource, dataset, version } = await engineReadDataset("One over", { rowCount: 50_001 });
      const { engine, query } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[1]] });
      const source = await datasetToDataSource(dataset, version, async () => engine);
      expect(source).toMatchObject({ access: "cursor", engineRead: true, totalRows: 50_001 });
      expect(query).not.toHaveBeenCalled();
    });

    it("still reads a table exactly at the ceiling", async () => {
      const { datasetToDataSource, LEGACY_INLINE_MAX_ROWS, dataset, version } = await engineReadDataset("Edge", { rowCount: 50_000 });
      expect(LEGACY_INLINE_MAX_ROWS).toBe(50_000);
      const { engine } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[1], [2]] });
      const source = await datasetToDataSource(dataset, version, async () => engine);
      expect(source?.access).toBe("inline");
    });

    it("counts a version that doesn't record its row count before reading it, and hands it back as an engine-read cursor when it is over the ceiling", async () => {
      const { datasetToDataSource, dataset, version } = await engineReadDataset("Unknown size", { rowCount: null });
      const { engine, query } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[3_000_000]] });

      const source = await datasetToDataSource(dataset, version, async () => engine);
      expect(source).toMatchObject({ access: "cursor", engineRead: true, totalRows: 3_000_000 });
      expect(query).toHaveBeenCalledTimes(2); // the count and the columns (LIMIT 0) — no SELECT * of three million rows
      expect(query.mock.calls[0][0]).toMatch(/count\(\*\)/i);
      expect(query.mock.calls[1][0]).toMatch(/LIMIT 0$/);
      expect(engine.dropFile).toHaveBeenCalled();
    });

    it("gives each read of a version a file name of its own, so two at once do not drop each other's file", async () => {
      const { datasetToDataSource, dataset, version } = await engineReadDataset("Twice", { rowCount: 2 });
      const { engine } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[1], [2]] });
      const [a, b] = await Promise.all([datasetToDataSource(dataset, version, async () => engine), datasetToDataSource(dataset, version, async () => engine)]);
      expect([a?.access, b?.access]).toEqual(["inline", "inline"]);
      const names = (engine.registerFile as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0]);
      expect(names).toHaveLength(2);
      expect(new Set(names).size).toBe(2);
    });

    it("reads a version with no recorded row count when the count is within the ceiling", async () => {
      const { datasetToDataSource, dataset, version } = await engineReadDataset("Small unknown", { rowCount: null });
      const { engine, query } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[2]] });
      const source = await datasetToDataSource(dataset, version, async () => engine);
      expect(source?.access).toBe("inline");
      expect(query).toHaveBeenCalledTimes(2); // the count, then the rows
    });

    it("hands back the rows it read before, without an engine, when the blob hasn't changed", async () => {
      const { datasetToDataSource, dataset, version } = await engineReadDataset("Cached", { rowCount: 2 });
      const { engine, query } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[1], [2]] });
      const cache = new Map<string, LegacyRows>();
      const getEngine = vi.fn(async () => engine);

      const first = await datasetToDataSource(dataset, version, getEngine, cache);
      expect(getEngine).toHaveBeenCalledTimes(1);
      expect(cache.size).toBe(1);

      const second = await datasetToDataSource(dataset, version, getEngine, cache);
      expect(getEngine).toHaveBeenCalledTimes(1); // not asked for again
      expect(query).toHaveBeenCalledTimes(1);
      expect(second).toMatchObject({ access: "inline", headers: ["n"], rows: [[1], [2]] });
      // the very same arrays, so the registry doesn't hold a second copy of a big table
      if (first?.access === "inline" && second?.access === "inline") {
        expect(second.rows).toBe(first.rows);
        expect(second.records).toBe(first.records);
      }
    });

    it("takes the name and roles from the dataset as it is now, even when the rows come from the cache", async () => {
      const { datasetToDataSource, dataset, version } = await engineReadDataset("Before", { rowCount: 1 });
      const { engine } = fakeEngine({ columns: [{ name: "n", type: "Int64" }], rows: [[1]] });
      const cache = new Map<string, LegacyRows>();
      await datasetToDataSource(dataset, version, async () => engine, cache);
      const renamed = await datasetToDataSource({ ...dataset, name: "After" }, version, undefined, cache);
      expect(renamed?.name).toBe("After");
    });
  });

  it("resolves a cursor-backed dataset by reading its rowIndex blob", async () => {
    const { projectStore, useDatasetStore, datasetToDataSource, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    await storage.storeBlob("blob-huge", new File(["x,y\n1,2\n"], "huge.csv"));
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
      expect(source!.rowIndex).toEqual({ offsets: [0, 10, 20], totalRows: 1, headerRows: 1, delimiter: "," });
      expect(source!.totalRows).toBe(1);
    }
    await storage.deleteBlob("blob-huge");
    expect(await datasetToDataSource(updated, version)).toBeNull();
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
