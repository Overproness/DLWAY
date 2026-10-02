import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const snapshotStore = await import("../../../lib/pipelines/assets/snapshotStore");
  return { projectStore, recipeStore, snapshotStore };
}

const pipeline: PreprocessingPipeline = { id: "p1", name: "p1", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };

describe("lib/pipelines/assets/snapshotStore.ts", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("snapshotConfig computes a deterministic contentHash for the same serialized input", async () => {
    const { snapshotStore } = await freshStores();
    const a = await snapshotStore.snapshotConfig({ projectId: "proj-1", originalAssetId: "x", originalAssetVersion: 1, serialized: { a: 1 }, schemaVersion: 1, adapterVersion: 1 });
    const b = await snapshotStore.snapshotConfig({ projectId: "proj-1", originalAssetId: "x", originalAssetVersion: 1, serialized: { a: 1 }, schemaVersion: 1, adapterVersion: 1 });
    expect(a.contentHash).toBe(b.contentHash);
  });

  it("putAssetSnapshot/getAssetSnapshot round-trip, scoped by project", async () => {
    const { snapshotStore } = await freshStores();
    const snap = await snapshotStore.snapshotConfig({ projectId: "proj-1", originalAssetId: "x", originalAssetVersion: 1, serialized: { a: 1 }, schemaVersion: 1, adapterVersion: 1 });
    await snapshotStore.putAssetSnapshot(snap);

    const loaded = await snapshotStore.getAssetSnapshot("proj-1", snap.contentHash);
    expect(loaded).toEqual(snap);
    const wrongProject = await snapshotStore.getAssetSnapshot("proj-2", snap.contentHash);
    expect(wrongProject).toBeUndefined();
  });

  it("resolveRecipeSnapshot: latestAtAdmission builds+persists a fresh snapshot from the live recipe", async () => {
    const { projectStore, recipeStore, snapshotStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const { assetId } = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds-1", baseVersionId: "v1", pipeline });

    const result = await snapshotStore.resolveRecipeSnapshot("proj-1", assetId, { policy: "latestAtAdmission" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.originalAssetId).toBe(assetId);
      const stored = await snapshotStore.getAssetSnapshot("proj-1", result.snapshot.contentHash);
      expect(stored).toEqual(result.snapshot);
    }
  });

  it("resolveRecipeSnapshot: pinned resolves from the stored snapshot by hash", async () => {
    const { projectStore, recipeStore, snapshotStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const { assetId } = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds-1", baseVersionId: "v1", pipeline });

    const admitted = await snapshotStore.resolveRecipeSnapshot("proj-1", assetId, { policy: "latestAtAdmission" });
    expect(admitted.ok).toBe(true);
    if (!admitted.ok) return;

    const result = await snapshotStore.resolveRecipeSnapshot("proj-1", assetId, { policy: "pinned", configSnapshotHash: admitted.snapshot.contentHash });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.snapshot.contentHash).toBe(admitted.snapshot.contentHash);
  });

  it("resolveRecipeSnapshot: pinned fails closed when the hash matches neither a stored snapshot nor the live recipe", async () => {
    const { projectStore, recipeStore, snapshotStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const { assetId } = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds-1", baseVersionId: "v1", pipeline });

    const result = await snapshotStore.resolveRecipeSnapshot("proj-1", assetId, { policy: "pinned", configSnapshotHash: "sha256-does-not-match" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("snapshot-hash-mismatch");
  });

  it("resolveRecipeSnapshot fails closed for an unknown recipe asset", async () => {
    const { projectStore, snapshotStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    const result = await snapshotStore.resolveRecipeSnapshot("proj-1", "nope", { policy: "latestAtAdmission" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("recipe-not-found");
  });
});
