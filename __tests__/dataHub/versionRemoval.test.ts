import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";

const file = (hash: string) => ({ treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file" as const, role: "primary" as const, formatId: "csv", blob: { hash, size: 10 }, addedAt: 0 });
const input = (hash: string) => ({ createdBy: "transform" as const, assets: [file(hash)], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: 10, rowCount: 1, columnCount: 1 } });

/** A dataset on v3 of v1 → v2 → v3. */
async function seed() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const removal = await import("../../lib/dataHub/versionRemoval");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
  await useDatasetStore.getState().addVersion(dataset.id, input("a"));
  await useDatasetStore.getState().addVersion(dataset.id, input("b"));
  const numbers = async () => (await useDatasetStore.getState().loadVersionHistory(dataset.id)).map((v) => v.versionNumber).sort();
  const at = async (n: number) => (await useDatasetStore.getState().loadVersionHistory(dataset.id)).find((v) => v.versionNumber === n)!;
  const current = () => {
    const state = useDatasetStore.getState();
    return state.datasets[dataset.id].currentVersionId;
  };
  return { useDatasetStore, removal, dataset, numbers, at, current };
}

describe("going back to a version and deleting versions", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("goes back without copying, and builds the next change from there", async () => {
    const { useDatasetStore, dataset, numbers, at, current } = await seed();
    const v1 = await at(1);
    await useDatasetStore.getState().promoteVersion(dataset.id, v1);
    expect(current()).toBe(v1.id);
    expect(await numbers()).toEqual([1, 2, 3]);
    const next = await useDatasetStore.getState().addVersion(dataset.id, input("c"));
    expect(next.versionNumber).toBe(4);
    expect(next.parentVersionId).toBe(v1.id);
  });

  it("deletes the versions after the one gone back to", async () => {
    const { useDatasetStore, removal, dataset, numbers, at, current } = await seed();
    const [v1, v2, v3] = [await at(1), await at(2), await at(3)];
    await useDatasetStore.getState().promoteVersion(dataset.id, v1);
    const plan = await removal.planVersionRemoval("proj-1", dataset.id, [v2.id, v3.id]);
    expect(plan.moveTo).toBeNull();
    expect((await removal.applyVersionRemoval(plan)).removed).toBe(2);
    expect(await numbers()).toEqual([1]);
    expect(current()).toBe(v1.id);
  });

  it("moves back to the version it was built from when the current one is deleted", async () => {
    const { removal, dataset, numbers, at, current } = await seed();
    const [v2, v3] = [await at(2), await at(3)];
    const plan = await removal.planVersionRemoval("proj-1", dataset.id, [v3.id]);
    expect(plan.moveTo?.id).toBe(v2.id);
    await removal.applyVersionRemoval(plan);
    expect(current()).toBe(v2.id);
    expect(await numbers()).toEqual([1, 2]);
  });

  it("keeps the pinned version, and never deletes the last one", async () => {
    const { useDatasetStore, removal, dataset, at } = await seed();
    const all = [await at(1), await at(2), await at(3)].map((v) => v.id);
    await expect(removal.planVersionRemoval("proj-1", dataset.id, all)).rejects.toThrow(/at least one version/);
    await useDatasetStore.getState().setPinnedVersion(dataset.id, all[0]);
    const plan = await removal.planVersionRemoval("proj-1", dataset.id, all);
    expect(plan.pinned?.id).toBe(all[0]);
    expect(plan.remove.map((v) => v.versionNumber)).toEqual([2, 3]);
    expect(plan.moveTo?.id).toBe(all[0]);
  });
});
