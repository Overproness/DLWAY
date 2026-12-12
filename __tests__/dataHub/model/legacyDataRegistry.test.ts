import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { legacyDataRegistryFromProject } = await import("../../../lib/dataHub/model/legacyDataRegistry");
  const storage = await import("../../../lib/dataHub/storage");
  return { projectStore, legacyDataRegistryFromProject, storage };
}

describe("legacyDataRegistryFromProject, end-to-end, real ingest through to DataRegistry", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("returns an empty registry for a null project", async () => {
    const { legacyDataRegistryFromProject } = await freshStores();
    expect(await legacyDataRegistryFromProject(null)).toEqual({ sources: [], activeId: null });
  });

  it("reconstructs a DataRegistry from ProjectAssets exactly as DataHub.tsx's emitToRegistry would have written them", async () => {
    const { projectStore, legacyDataRegistryFromProject, storage } = await freshStores();
    await projectStore.initProjectStore();
    const project = projectStore.ensureProject("proj-1", "My Project");
    projectStore.setActiveProjectId("proj-1");

    // Mirrors exactly what DataHub.tsx's emitToRegistry() does: persist the raw dataset blob,
    // then upsertAsset with the legacy nested shape.
    await storage.storeBlob("dataset-abc", new Blob([JSON.stringify({ headers: ["id", "amount"], rows: [["1", "9.99"]] })]));
    projectStore.upsertAsset({
      id: "abc",
      type: "dataSource",
      name: "orders.csv",
      module: "dataHub",
      status: "ready",
      metadata: {
        format: "csv",
        folderPath: undefined,
        size: 42,
        rowCount: 1,
        columnCount: 2,
        dataset: {
          access: "inline",
          id: "abc",
          name: "orders.csv",
          formatId: "csv",
          headers: ["id", "amount"],
          rows: [["1", "9.99"]],
          records: [{ id: "1", amount: "9.99" }],
          parsed: { headers: ["id", "amount"], rows: [["1", "9.99"]] },
          format: "csv",
          size: 42,
          blobKey: "dataset-abc",
          addedAt: Date.now(),
        },
        blobKey: "dataset-abc",
        schema: { headers: ["id", "amount"] },
      },
    });

    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.sources).toHaveLength(1);
    expect(registry.sources[0]).toMatchObject({
      id: "abc",
      name: "orders.csv",
      access: "inline",
      headers: ["id", "amount"],
      rows: [["1", "9.99"]],
      records: [{ id: "1", amount: "9.99" }],
    });
    expect(registry.activeId).toBe("abc"); // falls back to the only source
    void project;
  });

  it("prefers project.active.datasetId when it points at a real source, falls back to the first otherwise", async () => {
    const { projectStore, legacyDataRegistryFromProject, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    for (const id of ["a", "b"]) {
      await storage.storeBlob(`dataset-${id}`, new Blob([JSON.stringify({ headers: ["x"], rows: [["1"]] })]));
      projectStore.upsertAsset({
        id, type: "dataSource", name: `${id}.csv`, module: "dataHub", status: "ready",
        metadata: { dataset: { access: "inline", headers: ["x"], rows: [["1"]], records: [{ x: "1" }], blobKey: `dataset-${id}` } },
      });
    }
    projectStore.setActiveAsset("datasetId", "b");

    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.activeId).toBe("b");

    // Now point active.datasetId at something that doesn't exist — must fall back, not crash.
    projectStore.setActiveAsset("datasetId", "does-not-exist");
    const registry2 = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry2.sources.map((s) => s.id)).toContain(registry2.activeId);
  });

  it("sorts sources by addedAt (createdAt) descending, matching the old dataRegistryFromProject exactly, not the newer updatedAt-based datasetOrder", async () => {
    const { projectStore, legacyDataRegistryFromProject, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    // "old" was added first (older createdAt) but re-imported later (bumping its updatedAt
    // past "new"'s) — the old sort (by addedAt) must still show "new" first, unaffected by
    // "old"'s more-recent update. This is exactly the scenario datasetOrder's updatedAt-based
    // ordering would get wrong if it leaked into the legacy-compatible output unsorted.
    await storage.storeBlob("dataset-old-v1", new Blob([JSON.stringify({ headers: ["x"], rows: [["1"]] })]));
    projectStore.upsertAsset({
      id: "old", type: "dataSource", name: "old.csv", module: "dataHub", status: "ready",
      metadata: { dataset: { access: "inline", headers: ["x"], rows: [["1"]], records: [{ x: "1" }], blobKey: "dataset-old-v1", addedAt: 1000 } },
    });
    await new Promise((r) => setTimeout(r, 5));
    await storage.storeBlob("dataset-new", new Blob([JSON.stringify({ headers: ["x"], rows: [["1"]] })]));
    projectStore.upsertAsset({
      id: "new", type: "dataSource", name: "new.csv", module: "dataHub", status: "ready",
      metadata: { dataset: { access: "inline", headers: ["x"], rows: [["1"]], records: [{ x: "1" }], blobKey: "dataset-new", addedAt: 2000 } },
    });

    // Re-import "old" — its ProjectAsset.version bumps, and datasetStore.load() will re-migrate
    // it, bumping Dataset.updatedAt past "new"'s.
    await new Promise((r) => setTimeout(r, 5));
    await storage.storeBlob("dataset-old-v2", new Blob([JSON.stringify({ headers: ["x", "y"], rows: [["1", "2"]] })]));
    projectStore.upsertAsset({
      id: "old", type: "dataSource", name: "old.csv", module: "dataHub", status: "ready",
      metadata: { dataset: { access: "inline", headers: ["x", "y"], rows: [["1", "2"]], records: [{ x: "1", y: "2" }], blobKey: "dataset-old-v2", addedAt: 1000 } },
    });

    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.sources.map((s) => s.id)).toEqual(["new", "old"]); // addedAt order, not updatedAt order
  });

  it("marks a legacy database preview as query-backed without guessing its table, and keeps the authenticated live binding", async () => {
    const { projectStore, legacyDataRegistryFromProject, storage } = await freshStores();
    const { mergeDataRegistry } = await import("../../../lib/dataHub/model/mergeDataRegistry");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    // Older imports saved the preview and display name without the table reference
    // needed to reconnect. Their preview must never become a full inline table.
    await storage.storeBlob("dataset-dbds_orders", new Blob([JSON.stringify({ headers: ["id"], rows: [["1"], ["2"]] })]));
    projectStore.upsertAsset({
      id: "dbds_orders",
      type: "dataSource",
      name: "public.orders",
      module: "dataHub",
      status: "ready",
      metadata: {
        format: "database",
        blobKey: "dataset-dbds_orders",
        rowCount: 2,
        columnCount: 1,
        connectionId: "conn-1",
        dbEngine: "postgres",
        dbTable: "public.orders",
        schema: { headers: ["id"] },
      },
    });

    const reconstructed = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(reconstructed.sources).toHaveLength(1);
    // No saved token or guessed table reference, but still explicitly query-backed.
    const rebuilt = reconstructed.sources[0] as typeof reconstructed.sources[number] & { queryBacked?: boolean; databaseToken?: string };
    expect(rebuilt.queryBacked).toBe(true);
    expect(rebuilt.databaseToken).toBeUndefined();

    // The live registry importDatabaseTable's own onDataRegistryChange pushed.
    const live = {
      access: "inline" as const,
      id: "dbds_orders",
      name: "public.orders",
      headers: ["id"],
      rows: [["1"], ["2"]],
      records: [{ id: "1" }, { id: "2" }],
      addedAt: Date.now(),
      sourceKind: "databaseQuery" as const,
      connectionId: "conn-1",
      serverDatasetId: "dbds_orders",
      queryBacked: true,
      databaseToken: "hmac-token-15min",
    };

    const merged = mergeDataRegistry({ sources: [live], activeId: "dbds_orders" }, reconstructed);
    expect(merged.sources).toHaveLength(1);
    expect((merged.sources[0] as typeof live).databaseToken).toBe("hmac-token-15min");
    expect((merged.sources[0] as typeof live).queryBacked).toBe(true);
  });

  it("archived assets are excluded from the registry", async () => {
    const { projectStore, legacyDataRegistryFromProject, storage } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await storage.storeBlob("dataset-live", new Blob([JSON.stringify({ headers: ["x"], rows: [["1"]] })]));
    await storage.storeBlob("dataset-gone", new Blob([JSON.stringify({ headers: ["x"], rows: [["1"]] })]));

    projectStore.upsertAsset({
      id: "live", type: "dataSource", name: "live.csv", module: "dataHub", status: "ready",
      metadata: { dataset: { access: "inline", headers: ["x"], rows: [["1"]], records: [{ x: "1" }], blobKey: "dataset-live" } },
    });
    projectStore.upsertAsset({
      id: "gone", type: "dataSource", name: "gone.csv", module: "dataHub", status: "ready",
      metadata: { dataset: { access: "inline", headers: ["x"], rows: [["1"]], records: [{ x: "1" }], blobKey: "dataset-gone" } },
    });
    projectStore.archiveAsset("gone");

    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.sources.map((s) => s.id)).toEqual(["live"]);
  });
});

describe("legacyDataRegistryFromProject, a project change fires it again and again", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
    vi.doUnmock("@/lib/dataHub/engine");
  });

  /** The registry with DuckDB replaced by a counting stand-in: every `SELECT *` is a dataset read in full. */
  async function withCountingEngine() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const calls = { engines: 0, reads: [] as string[], counts: 0 };
    vi.doMock("@/lib/dataHub/engine", () => ({
      createEngine: async () => {
        calls.engines++;
        return {
          query: async (sql: string) => {
            if (/count\(\*\)/i.test(sql)) { calls.counts++; return { columns: [{ name: "n", type: "Int64" }], rowCount: 1, rows: [[10]] }; }
            calls.reads.push(sql);
            return { columns: [{ name: "n", type: "Int64" }], rowCount: 2, rows: [[1], [2]] };
          },
          queryArrow: async () => { throw new Error("not used"); },
          registerFile: async () => {},
          registerFileURL: async () => {},
          readFile: async () => new Uint8Array(),
          dropFile: async () => {},
          close: async () => {},
        };
      },
    }));
    await import("../../../lib/dataHub/formats");
    const projectStore = await import("../../../lib/project-store");
    const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
    const { legacyDataRegistryFromProject } = await import("../../../lib/dataHub/model/legacyDataRegistry");
    const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    /** A dataset whose newest version is a real blob that has to be read with the engine, like a SQL step's output. */
    const addEngineDataset = async (name: string, rowCount: number | null, content = name) => {
      const stored = await putBlob("proj-1", new File([content], "data.parquet"));
      const dataset = await useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "transform" });
      await useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "transform",
        assets: [{
          treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet", kind: "file", role: "primary",
          formatId: "parquet", headers: ["n"], blob: { hash: stored.hash, size: stored.size }, addedAt: Date.now(),
        }],
        primaryAssetPath: "data.parquet",
        stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 1 },
      });
      return dataset.id;
    };
    return { projectStore, useDatasetStore, legacyDataRegistryFromProject, addEngineDataset, calls };
  }

  it("reads a table once, not again at every later project change while it is unchanged", async () => {
    const { projectStore, legacyDataRegistryFromProject, addEngineDataset, calls } = await withCountingEngine();
    await addEngineDataset("Orders (query)", 2);

    const first = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(first.sources).toHaveLength(1);
    expect(calls.reads).toHaveLength(1);

    const second = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    const third = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(calls.reads).toHaveLength(1); // still the one read
    expect(calls.engines).toBe(1); // and no engine was even started for the later syncs
    expect(third.sources[0]).toMatchObject({ name: "Orders (query)", rows: [[1], [2]] });
    // the same arrays in every registry the page ever held — not a copy of a big table per change
    if (first.sources[0].access === "inline" && second.sources[0].access === "inline") expect(second.sources[0].rows).toBe(first.sources[0].rows);
  });

  it("reads a table again when its content changes, and only that one", async () => {
    const { projectStore, useDatasetStore, legacyDataRegistryFromProject, addEngineDataset, calls } = await withCountingEngine();
    const changing = await addEngineDataset("Changing", 2, "v1-bytes");
    await addEngineDataset("Steady", 2, "steady-bytes");
    await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(calls.reads).toHaveLength(2);

    const { putBlob } = await import("../../../lib/dataHub/storage/opfs");
    const next = await putBlob("proj-1", new File(["v2-bytes"], "data.parquet"));
    await useDatasetStore.getState().addVersion(changing, {
      createdBy: "transform",
      assets: [{
        treeId: "", path: "data.parquet", parentPath: "", name: "data.parquet", nameLower: "data.parquet", kind: "file", role: "primary",
        formatId: "parquet", headers: ["n"], blob: { hash: next.hash, size: next.size }, addedAt: Date.now(),
      }],
      primaryAssetPath: "data.parquet",
      stats: { fileCount: 1, totalBytes: next.size, rowCount: 2, columnCount: 1 },
    });

    await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(calls.reads).toHaveLength(3); // the new version of "Changing" only
  });

  it("drops what it kept for a dataset that is gone, so the cache never outgrows the registry", async () => {
    const { projectStore, useDatasetStore, legacyDataRegistryFromProject, addEngineDataset, calls } = await withCountingEngine();
    const gone = await addEngineDataset("Short-lived", 2);
    await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(calls.reads).toHaveLength(1);

    await useDatasetStore.getState().removeDataset(gone);
    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.sources).toHaveLength(0);

    // the same content comes back as a new dataset: it has to be read again, because nothing was kept for it
    await addEngineDataset("Short-lived", 2);
    await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(calls.reads).toHaveLength(2);
  });

  it("registers a table over the ceiling as a cursor the data engine reads, and never reads its rows", async () => {
    const { projectStore, legacyDataRegistryFromProject, addEngineDataset, calls } = await withCountingEngine();
    await addEngineDataset("Big", 5_000_000);
    await addEngineDataset("Small", 2);

    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.sources.map((s) => [s.name, s.access]).sort()).toEqual([["Big", "cursor"], ["Small", "inline"]]);
    expect(calls.reads).toHaveLength(1);
    expect(calls.counts).toBe(0); // its row count was on the version, so it wasn't even counted
  });

  it("runs one sync at a time: calls that arrive during it share ONE more run, not one each", async () => {
    const { projectStore, useDatasetStore, legacyDataRegistryFromProject, addEngineDataset } = await withCountingEngine();
    await addEngineDataset("Orders (query)", 2);
    const load = vi.spyOn(useDatasetStore.getState(), "load");
    load.mockClear();

    const calls = Array.from({ length: 8 }, () => legacyDataRegistryFromProject(projectStore.getActiveProject()));
    const registries = await Promise.all(calls);

    expect(load).toHaveBeenCalledTimes(2); // the one that started, and the one the other seven share
    expect(registries.every((r) => r.sources.length === 1)).toBe(true);
    expect(new Set(registries.slice(1)).size).toBe(1); // all seven got the very same result
  });

  it("a call that arrives mid-sync sees a change made after that sync began", async () => {
    const { projectStore, legacyDataRegistryFromProject, addEngineDataset } = await withCountingEngine();
    await addEngineDataset("First", 2, "first-bytes");

    const running = legacyDataRegistryFromProject(projectStore.getActiveProject());
    await addEngineDataset("Second", 2, "second-bytes"); // the change that prompts the next call
    const later = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    await running;

    expect(later.sources.map((s) => s.name).sort()).toEqual(["First", "Second"]);
  });

  it("the shared run is built from the NEWEST project handed in, not the first one that queued it", async () => {
    const { projectStore, legacyDataRegistryFromProject, addEngineDataset } = await withCountingEngine();
    await addEngineDataset("Keep", 2, "keep-bytes");
    const drop = await addEngineDataset("Drop", 2, "drop-bytes");

    // Snapshots handed in as plain objects, so one can't change under the other the way the project store's live object does.
    const before = projectStore.getActiveProject()!;
    const after = { ...before, assets: { ...before.assets, [drop]: { ...before.assets[drop], status: "archived" as const } } };
    const running = legacyDataRegistryFromProject(before);
    const queued = legacyDataRegistryFromProject(before); // a snapshot in which "Drop" is still there
    const newest = legacyDataRegistryFromProject(after); // the newest: it is archived
    const [, queuedResult, newestResult] = await Promise.all([running, queued, newest]);

    expect(queuedResult).toBe(newestResult);
    expect(newestResult.sources.map((s) => s.name)).toEqual(["Keep"]);
  });

  it("keeps working after a sync that failed", async () => {
    const { projectStore, useDatasetStore, legacyDataRegistryFromProject, addEngineDataset } = await withCountingEngine();
    await addEngineDataset("Orders (query)", 2);
    const load = vi.spyOn(useDatasetStore.getState(), "load").mockRejectedValueOnce(new Error("store unavailable"));

    await expect(legacyDataRegistryFromProject(projectStore.getActiveProject())).rejects.toThrow("store unavailable");
    load.mockRestore();
    const registry = await legacyDataRegistryFromProject(projectStore.getActiveProject());
    expect(registry.sources).toHaveLength(1);
  });
});
