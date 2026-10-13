import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

async function freshModule() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../../../lib/dataHub/store/smartCollections");
}

function makeDataset(overrides: Partial<{ kind: string; origin: string; name: string }> = {}) {
  return {
    id: "d1",
    name: overrides.name ?? "orders.csv",
    kind: (overrides.kind ?? "tabular") as never,
    origin: (overrides.origin ?? "data_hub") as never,
    createdAt: 0,
    updatedAt: 0,
    currentVersionId: "v1",
    versionCount: 1,
  } as never;
}

describe("lib/dataHub/store/smartCollections.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  describe("listSmartCollections/saveSmartCollection/deleteSmartCollection", () => {
    it("returns an empty array for a project with none saved yet", async () => {
      const mod = await freshModule();
      expect(await mod.listSmartCollections("proj-1")).toEqual([]);
    });

    it("saves and lists a real definition, round-tripping every field", async () => {
      const mod = await freshModule();
      const def = { id: "sc1", name: "Kaggle imports", filter: { origin: "kaggle_import" as const }, createdAt: 123 };
      await mod.saveSmartCollection("proj-1", def);
      expect(await mod.listSmartCollections("proj-1")).toEqual([def]);
    });

    it("scopes definitions per project, a second project's list is unaffected", async () => {
      const mod = await freshModule();
      await mod.saveSmartCollection("proj-1", { id: "sc1", name: "A", filter: { kind: "tabular" }, createdAt: 1 });
      await mod.saveSmartCollection("proj-2", { id: "sc2", name: "B", filter: { kind: "document" }, createdAt: 2 });
      expect((await mod.listSmartCollections("proj-1")).map((d) => d.name)).toEqual(["A"]);
      expect((await mod.listSmartCollections("proj-2")).map((d) => d.name)).toEqual(["B"]);
    });

    it("upserts by id, saving with the same id again replaces, not duplicates", async () => {
      const mod = await freshModule();
      await mod.saveSmartCollection("proj-1", { id: "sc1", name: "A", filter: { kind: "tabular" }, createdAt: 1 });
      await mod.saveSmartCollection("proj-1", { id: "sc1", name: "A renamed", filter: { kind: "tabular" }, createdAt: 1 });
      const list = await mod.listSmartCollections("proj-1");
      expect(list.length).toBe(1);
      expect(list[0].name).toBe("A renamed");
    });

    it("deleteSmartCollection removes only the targeted definition", async () => {
      const mod = await freshModule();
      await mod.saveSmartCollection("proj-1", { id: "sc1", name: "A", filter: { kind: "tabular" }, createdAt: 1 });
      await mod.saveSmartCollection("proj-1", { id: "sc2", name: "B", filter: { kind: "document" }, createdAt: 2 });
      await mod.deleteSmartCollection("proj-1", "sc1");
      const list = await mod.listSmartCollections("proj-1");
      expect(list.map((d) => d.id)).toEqual(["sc2"]);
    });

    it("persists across a fresh module reload against the same underlying IDB", async () => {
      const mod = await freshModule();
      await mod.saveSmartCollection("proj-1", { id: "sc1", name: "A", filter: { kind: "tabular" }, createdAt: 1 });
      vi.resetModules();
      const reloaded = await import("../../../lib/dataHub/store/smartCollections");
      expect((await reloaded.listSmartCollections("proj-1")).map((d) => d.id)).toEqual(["sc1"]);
    });
  });

  describe("matchesSmartCollectionFilter", () => {
    it("matches on kind", async () => {
      const { matchesSmartCollectionFilter } = await freshModule();
      expect(matchesSmartCollectionFilter(makeDataset({ kind: "tabular" }), { kind: "tabular" })).toBe(true);
      expect(matchesSmartCollectionFilter(makeDataset({ kind: "document" }), { kind: "tabular" })).toBe(false);
    });

    it("matches on origin", async () => {
      const { matchesSmartCollectionFilter } = await freshModule();
      expect(matchesSmartCollectionFilter(makeDataset({ origin: "kaggle_import" }), { origin: "kaggle_import" })).toBe(true);
      expect(matchesSmartCollectionFilter(makeDataset({ origin: "data_hub" }), { origin: "kaggle_import" })).toBe(false);
    });

    it("matches on a case-insensitive name substring", async () => {
      const { matchesSmartCollectionFilter } = await freshModule();
      expect(matchesSmartCollectionFilter(makeDataset({ name: "Street-Scenes-2024.csv" }), { nameContains: "street-scenes" })).toBe(true);
      expect(matchesSmartCollectionFilter(makeDataset({ name: "orders.csv" }), { nameContains: "street-scenes" })).toBe(false);
    });

    it("requires every configured field to match (AND, not OR)", async () => {
      const { matchesSmartCollectionFilter } = await freshModule();
      const ds = makeDataset({ kind: "tabular", origin: "kaggle_import", name: "orders.csv" });
      expect(matchesSmartCollectionFilter(ds, { kind: "tabular", origin: "kaggle_import" })).toBe(true);
      expect(matchesSmartCollectionFilter(ds, { kind: "tabular", origin: "data_hub" })).toBe(false);
    });

    it("a fully empty filter matches nothing, rather than everything", async () => {
      const { matchesSmartCollectionFilter } = await freshModule();
      expect(matchesSmartCollectionFilter(makeDataset(), {})).toBe(false);
    });
  });
});
