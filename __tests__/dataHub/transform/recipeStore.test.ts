import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  return { projectStore, recipeStore };
}

function pipeline(overrides: Partial<PreprocessingPipeline> = {}): PreprocessingPipeline {
  return {
    id: "p1",
    name: "My Recipe",
    steps: [{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }],
    fittedStates: {},
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe("lib/dataHub/transform/recipeStore.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("saveTransformRecipe stores the pipeline, creates a transformRecipe asset, and records lineage", async () => {
    const { projectStore, recipeStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const baseVersion = projectStore.upsertAsset({
      id: "dsv_1",
      type: "datasetVersion",
      name: "orders, v1",
      module: "dataHub",
      status: "ready",
      metadata: {},
    })!;

    const p = pipeline();
    const { assetId, recipeHash } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: "ds1",
      baseVersionId: baseVersion.id,
      pipeline: p,
    });

    expect(assetId).toBeTruthy();
    expect(recipeHash).toMatch(/^sha256-/);

    const stored = await recipeStore.getRecipe(assetId);
    expect(stored).not.toBeNull();
    expect(stored!.projectId).toBe("proj-1");
    expect(stored!.datasetId).toBe("ds1");
    expect(stored!.baseVersionId).toBe(baseVersion.id);
    expect(stored!.pipeline).toEqual(p);
    expect(stored!.hash).toBe(recipeHash);

    const project = projectStore.getActiveProject()!;
    const asset = project.assets[assetId];
    expect(asset).toBeDefined();
    expect(asset.type).toBe("transformRecipe");
    expect(asset.inputs).toEqual([baseVersion.id]);
  });

  it("getRecipe returns null for an id that was never saved", async () => {
    const { recipeStore } = await freshStores();
    expect(await recipeStore.getRecipe("nope")).toBeNull();
  });

  it("listRecipesForProject only returns recipes for that project", async () => {
    const { projectStore, recipeStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "v1", module: "dataHub", status: "ready", metadata: {} })!;
    await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v1.id, pipeline: pipeline() });

    const otherProjectId = "proj-2";
    projectStore.ensureProject(otherProjectId, "other");
    const v2 = projectStore.upsertAsset({ id: "dsv_2", type: "datasetVersion", name: "v1", module: "dataHub", status: "ready", metadata: {} }, otherProjectId)!;
    await recipeStore.saveTransformRecipe({ projectId: otherProjectId, datasetId: "ds2", baseVersionId: v2.id, pipeline: pipeline({ name: "Other Recipe" }) });

    const recipesForProj1 = await recipeStore.listRecipesForProject("proj-1");
    expect(recipesForProj1).toHaveLength(1);
    expect(recipesForProj1[0].datasetId).toBe("ds1");

    const recipesForOther = await recipeStore.listRecipesForProject(otherProjectId);
    expect(recipesForOther).toHaveLength(1);
    expect(recipesForOther[0].datasetId).toBe("ds2");
  });

  it("applying the same steps to the same dataset again reuses the saved recipe instead of adding a duplicate", async () => {
    const { projectStore, recipeStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "v1", module: "dataHub", status: "ready", metadata: {} })!;
    const v2 = projectStore.upsertAsset({ id: "dsv_2", type: "datasetVersion", name: "v2", module: "dataHub", status: "ready", metadata: {} })!;

    const a = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v1.id, pipeline: pipeline() });
    // Regenerated per Transform session: step id, pipeline name/id and timestamps differ.
    const rerun = pipeline({ id: "p2", name: "Another name", createdAt: 5, updatedAt: 9 });
    rerun.steps = [{ id: "s99", transformId: "column-select", enabled: true, params: { columns: ["id"], action: "keep" } }];
    const b = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v2.id, pipeline: rerun });

    expect(b.assetId).toBe(a.assetId);
    expect(b.recipeHash).toBe(a.recipeHash);
    expect(await recipeStore.listRecipesForProject("proj-1")).toHaveLength(1);
    // The shared recipe is linked to both base versions.
    expect(projectStore.getAsset(a.assetId, "proj-1")!.inputs.sort()).toEqual([v1.id, v2.id]);
  });

  it("different steps, or a different dataset, still get their own recipe asset", async () => {
    const { projectStore, recipeStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "v1", module: "dataHub", status: "ready", metadata: {} })!;

    const a = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v1.id, pipeline: pipeline() });
    const otherSteps = pipeline();
    otherSteps.steps = [{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["name"] } }];
    const b = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v1.id, pipeline: otherSteps });
    const c = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds2", baseVersionId: v1.id, pipeline: pipeline() });

    expect(new Set([a.assetId, b.assetId, c.assetId]).size).toBe(3);
  });

  it("saves a fresh recipe when the earlier identical one's asset is gone", async () => {
    const { projectStore, recipeStore } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const v1 = projectStore.upsertAsset({ id: "dsv_1", type: "datasetVersion", name: "v1", module: "dataHub", status: "ready", metadata: {} })!;

    const a = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v1.id, pipeline: pipeline() });
    projectStore.removeAsset(a.assetId, "proj-1");
    const b = await recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: "ds1", baseVersionId: v1.id, pipeline: pipeline() });

    expect(b.assetId).not.toBe(a.assetId);
  });
});
