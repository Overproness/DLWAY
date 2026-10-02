// P0 exit-evidence item 3: "an existing project fixture remains readable." Builds a populated
// project (dataset + two versions + a saved recipe) using the same real project-store/datasetStore/
// recipeStore helpers every other lib/pipelines test uses, then asserts the EXISTING read paths
// (loadDatasetSource, getProjectAssets) behave exactly as they did before any of this P0 work
// existed — proving nothing under lib/pipelines/ patches, wraps, or otherwise interferes with the
// modules it reads from. Also exercises the new asset catalogue against the same fixture, showing
// old and new code correctly coexist over the same underlying data.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: string[][] }>();
  function parse(text: string) {
    const lines = text.trim().split("\n");
    return { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",")) };
  }
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) {
        if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      }
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      tables.set(name, parse(await file.text()));
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

describe("P0 regression: existing project fixture remains readable alongside lib/pipelines/*", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("loadDatasetSource, getProjectAssets, and the new pipelines catalogue all agree on the same fixture", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    // __tests__/setup.ts registers formats once, before this reset — vi.resetModules() gives the
    // next import() a fresh, empty registry, so re-run the registration side-effect import here
    // too (loadDatasetSource's getFormat("csv") duckdbReader lookup needs it populated).
    await import("../../../lib/dataHub/formats/index");
    const projectStore = await import("../../../lib/project-store");
    const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
    const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
    const opfs = await import("../../../lib/dataHub/storage/opfs");
    const { loadDatasetSource } = await import("../../../lib/dataHub/transform/loadDatasetSource");
    const { classifyProjectAssets } = await import("../../../lib/pipelines/assets/catalogue");
    const { resolveDatasetVersion } = await import("../../../lib/pipelines/assets/resolveDatasetVersion");

    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");

    const dataset = await useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });

    async function addCsvVersion(csvText: string) {
      const stored = await opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
      const asset: DatasetAsset = {
        treeId: "",
        path: "data.csv",
        parentPath: "",
        name: "data.csv",
        nameLower: "data.csv",
        kind: "file",
        role: "primary",
        formatId: "csv",
        blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" },
        addedAt: Date.now(),
      };
      return useDatasetStore.getState().addVersion(dataset.id, {
        createdBy: "import",
        assets: [asset],
        primaryAssetPath: "data.csv",
        stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 },
      });
    }

    const vOld = await addCsvVersion("id,name\n1,old-value\n");
    const vCurrent = await addCsvVersion("id,name\n1,current-value\n");

    const pipeline: PreprocessingPipeline = { id: "r1", name: "r1", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
    const { assetId: recipeAssetId } = await recipeStore.saveTransformRecipe({
      projectId: "proj-1",
      datasetId: dataset.id,
      baseVersionId: vOld.id,
      pipeline,
    });

    // 1. Existing behavior, unchanged: loadDatasetSource still resolves the dataset's CURRENT
    //    version (its own documented, pre-existing contract — this is not the pinning behavior
    //    lib/pipelines/assets/resolveDatasetVersion.ts adds; that's a separate, additive resolver).
    const source = await loadDatasetSource("proj-1", dataset.id, makeFakeEngine(), 10);
    expect(source).not.toBeNull();
    expect(source!.sampleDf.columns.find((c) => c.name === "name")?.values).toEqual(["current-value"]);

    // 2. Existing behavior, unchanged: getProjectAssets still lists every real asset with correct
    //    types — dataSource, two datasetVersion rows, and the transformRecipe.
    const assets = projectStore.getProjectAssets("proj-1");
    const byType = new Map<string, number>();
    for (const a of assets) byType.set(a.type, (byType.get(a.type) ?? 0) + 1);
    expect(byType.get("dataSource")).toBe(1);
    // 3, not 2: addDataset() itself creates an initial empty v1 automatically, then the fixture
    // adds two more real versions (vOld, vCurrent) on top of it.
    expect(byType.get("datasetVersion")).toBe(3);
    expect(byType.get("transformRecipe")).toBe(1);

    // 3. New code, reading the same fixture, agrees with both of the above rather than diverging.
    const catalogue = classifyProjectAssets("proj-1");
    const catalogueByAssetId = new Map(catalogue.map((e) => [e.assetId, e]));
    expect(catalogueByAssetId.get(dataset.id)?.bucket).toBe("reusable-executable");
    expect(catalogueByAssetId.get(recipeAssetId)?.bucket).toBe("reusable-executable");
    expect(catalogue.length).toBe(assets.length);

    const pinned = await resolveDatasetVersion("proj-1", dataset.id, { policy: "pinned", versionId: vOld.id });
    expect(pinned.ok).toBe(true);
    if (pinned.ok) expect(pinned.version.id).toBe(vOld.id);
    expect(vCurrent.id).not.toBe(vOld.id);
  });
});
