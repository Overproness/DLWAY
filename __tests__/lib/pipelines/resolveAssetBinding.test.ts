import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import type { AssetBinding } from "../../../lib/pipelines/types";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const { resolveAssetBinding } = await import("../../../lib/pipelines/assets/resolveAssetBinding");
  return { projectStore, useDatasetStore, recipeStore, resolveAssetBinding };
}

const pipeline: PreprocessingPipeline = { id: "p1", name: "p1", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };

function binding(overrides: Partial<AssetBinding> = {}): AssetBinding {
  return { projectId: "proj-1", assetId: "asset-1", policy: "pinned", expectedType: "dataSource", ...overrides };
}

describe("lib/pipelines/assets/resolveAssetBinding.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("dataSource: pinned delegates to resolveDatasetVersion and returns the exact pinned version", async () => {
    const { projectStore, useDatasetStore, resolveAssetBinding } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "d", kind: "tabular", origin: "data_hub" });
    const vA = dataset.currentVersionId;
    await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: 0, columnCount: 0 } });

    const result = await resolveAssetBinding(binding({ assetId: dataset.id, policy: "pinned", versionId: vA }));
    expect(result.ok).toBe(true);
    if (result.ok && result.kind === "dataset") expect(result.version.id).toBe(vA);
  });

  it("dataSource: latestAtAdmission translates to resolveDatasetVersion's latestReady policy", async () => {
    const { projectStore, useDatasetStore, resolveAssetBinding } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "d", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [], primaryAssetPath: null, stats: { fileCount: 0, totalBytes: 0, rowCount: 0, columnCount: 0 } });

    const result = await resolveAssetBinding(binding({ assetId: dataset.id, policy: "latestAtAdmission" }));
    expect(result.ok).toBe(true);
    if (result.ok && result.kind === "dataset") expect(result.version.id).toBe(v2.id);
  });

  it("dataSource: pinned with no versionId fails closed rather than silently falling back to latest", async () => {
    const { resolveAssetBinding } = await freshStores();
    const result = await resolveAssetBinding(binding({ policy: "pinned", versionId: undefined }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("missing-version-id");
  });

  it("transformRecipe: latestAtAdmission delegates to resolveRecipeSnapshot", async () => {
    const { projectStore, recipeStore, resolveAssetBinding } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const { assetId } = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds-1", baseVersionId: "v1", pipeline });

    const result = await resolveAssetBinding(binding({ assetId, expectedType: "transformRecipe", policy: "latestAtAdmission" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.kind).toBe("recipeSnapshot");
  });

  it("transformRecipe: pinned with no configSnapshotHash fails closed", async () => {
    const { resolveAssetBinding } = await freshStores();
    const result = await resolveAssetBinding(binding({ expectedType: "transformRecipe", policy: "pinned", configSnapshotHash: undefined }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("missing-snapshot-hash");
  });

  it("an unsupported expectedType fails closed rather than guessing", async () => {
    const { resolveAssetBinding } = await freshStores();
    const result = await resolveAssetBinding(binding({ expectedType: "modelGraph" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("unsupported-asset-type");
  });
});
