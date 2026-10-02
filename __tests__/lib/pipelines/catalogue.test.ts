import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";

async function freshProjectStore() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const catalogue = await import("../../../lib/pipelines/assets/catalogue");
  return { projectStore, catalogue };
}

describe("lib/pipelines/assets/catalogue.ts", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("classifies representative examples of every ProjectAssetType", async () => {
    const { catalogue } = await freshProjectStore();

    expect(catalogue.classifyAssetType("dataSource")).toBe("reusable-executable");
    expect(catalogue.classifyAssetType("datasetVersion")).toBe("reusable-executable");
    expect(catalogue.classifyAssetType("transformRecipe")).toBe("reusable-executable");
    expect(catalogue.classifyAssetType("prepFlow")).toBe("reusable-executable");

    expect(catalogue.classifyAssetType("trainingRun")).toBe("historical-evidence-only");
    expect(catalogue.classifyAssetType("evaluationRun")).toBe("historical-evidence-only");

    expect(catalogue.classifyAssetType("dataset")).toBe("unavailable");

    expect(catalogue.classifyAssetType("modelArtifact")).toBe("reusable-executable"); // ml.readModel
    expect(catalogue.classifyAssetType("predictionDataset")).toBe("historical-evidence-only"); // ml.batchPredict output
    expect(catalogue.classifyAssetType("deploymentConfig")).toBe("historical-evidence-only"); // deploy.buildPackage output
    expect(catalogue.classifyAssetType("gateDecision")).toBe("historical-evidence-only"); // ml.qualityGate output
    expect(catalogue.classifyAssetType("semanticModel")).toBe("unsupported-no-adapter-yet");
    expect(catalogue.classifyAssetType("visualReport")).toBe("unsupported-no-adapter-yet");
    expect(catalogue.classifyAssetType("visualPage")).toBe("unsupported-no-adapter-yet");
    expect(catalogue.classifyAssetType("visualTile")).toBe("unsupported-no-adapter-yet");
    expect(catalogue.classifyAssetType("modelGraph")).toBe("reusable-executable"); // ml.trainModelGraph trains it
    expect(catalogue.classifyAssetType("generatedCode")).toBe("unsupported-no-adapter-yet");
    expect(catalogue.classifyAssetType("sourceFile")).toBe("unsupported-no-adapter-yet");
  });

  it("overrides the type default to unavailable for an archived or failed asset instance", async () => {
    const { projectStore, catalogue } = await freshProjectStore();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");

    const ready = projectStore.upsertAsset({
      type: "dataSource",
      name: "orders.csv",
      module: "dataHub",
      status: "ready",
      metadata: {},
    })!;
    const archived = projectStore.upsertAsset({
      type: "dataSource",
      name: "old.csv",
      module: "dataHub",
      status: "archived",
      metadata: {},
    })!;
    const failed = projectStore.upsertAsset({
      type: "transformRecipe",
      name: "broken recipe",
      module: "dataHub",
      status: "failed",
      metadata: {},
    })!;

    const entries = catalogue.classifyProjectAssets("proj-1");
    const byId = new Map(entries.map((e) => [e.assetId, e]));

    expect(byId.get(ready.id)?.bucket).toBe("reusable-executable");
    expect(byId.get(archived.id)?.bucket).toBe("unavailable");
    expect(byId.get(failed.id)?.bucket).toBe("unavailable");
  });
});
