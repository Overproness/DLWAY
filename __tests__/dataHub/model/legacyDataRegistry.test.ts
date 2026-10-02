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

describe("legacyDataRegistryFromProject — end-to-end, real ingest through to DataRegistry", () => {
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

  it("sorts sources by addedAt (createdAt) descending — matching the old dataRegistryFromProject exactly, not the newer updatedAt-based datasetOrder", async () => {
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

  it("reconstructs a database-format import as a non-query-backed inline source — and mergeDataRegistry keeps the live one", async () => {
    const { projectStore, legacyDataRegistryFromProject, storage } = await freshStores();
    const { mergeDataRegistry } = await import("../../../lib/dataHub/model/mergeDataRegistry");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    // Exactly what importDatabaseTable in DataHub.tsx persists: the 200-row preview as a JSON
    // blob + a flat-metadata dataSource asset (format: "database"), NO ephemeral token anywhere.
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
    // The bug premise: the model catch-up can only ever rebuild this as a plain preview — the
    // live token / queryBacked flag are gone.
    const rebuilt = reconstructed.sources[0] as typeof reconstructed.sources[number] & { queryBacked?: boolean; databaseToken?: string };
    expect(rebuilt.queryBacked).toBeUndefined();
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
