import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { ColumnProfile } from "../../lib/dataHub/eda";
import type { DatasetAsset } from "../../lib/dataHub/model/types";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const { computeVersionDiff } = await import("../../lib/dataHub/versionDiff");
  const { putCachedProfile } = await import("../../lib/dataHub/profile/profileStore");
  const { saveTransformRecipe } = await import("../../lib/dataHub/transform/recipeStore");
  return { projectStore, useDatasetStore, computeVersionDiff, putCachedProfile, saveTransformRecipe };
}

function fileAsset(overrides: Partial<DatasetAsset> & { path: string }): DatasetAsset {
  return {
    treeId: "",
    parentPath: "",
    name: overrides.path,
    nameLower: overrides.path.toLowerCase(),
    kind: "file",
    role: "primary",
    formatId: "csv",
    blob: null,
    addedAt: 0,
    ...overrides,
  };
}

function numericProfile(header: string, count: number, missing: number, mean: number): ColumnProfile {
  return { header, kind: "numeric", count, missing, distinct: count - missing, numeric: { min: 0, max: 100, mean, median: mean, std: 1, histogram: [] } };
}

describe("computeVersionDiff", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("computes a real file diff: added, removed, and content-changed (by hash) files", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });

    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [
        fileAsset({ path: "data.csv", blob: { hash: "h1", size: 100 }, headers: ["a", "b"] }),
        fileAsset({ path: "notes.txt", blob: { hash: "h2", size: 10 } }),
      ],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 2, totalBytes: 110, rowCount: 5, columnCount: 2 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [
        fileAsset({ path: "data.csv", blob: { hash: "h1-changed", size: 90 }, headers: ["a", "b"] }), // changed
        fileAsset({ path: "extra.parquet", blob: { hash: "h3", size: 200 } }), // added
        // notes.txt removed
      ],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 2, totalBytes: 290, rowCount: 4, columnCount: 2 },
    });

    const diff = await computeVersionDiff(v2, v3);
    const byPath = Object.fromEntries(diff.files.map((f) => [f.path, f.kind]));
    expect(byPath["data.csv"]).toBe("changed");
    expect(byPath["extra.parquet"]).toBe("added");
    expect(byPath["notes.txt"]).toBe("removed");
    expect(diff.files.length).toBe(3);
  });

  it("an unchanged file (same hash) doesn't appear in the diff at all", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const shared = fileAsset({ path: "data.csv", blob: { hash: "same-hash", size: 100 }, headers: ["a"] });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [shared],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 100, rowCount: 5, columnCount: 1 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "manual",
      assets: [shared],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 100, rowCount: 5, columnCount: 1 },
    });

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.files).toEqual([]);
  });

  it("computes a real column-name schema diff (added/removed) from primary-asset headers", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h1", size: 1 }, headers: ["id", "age"] })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 5, columnCount: 2 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h2", size: 1 }, headers: ["id", "bmi"] })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 5, columnCount: 2 },
    });

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.schema).toEqual(
      expect.arrayContaining([
        { column: "bmi", kind: "added" },
        { column: "age", kind: "removed" },
      ]),
    );
    expect(diff.schema.length).toBe(2);
  });

  it("statsDriftAvailable is false, and statsDrift is empty, when either version lacks a cached profile", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h1", size: 1 } })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 5, columnCount: 1 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "manual",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h2", size: 1 } })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 5, columnCount: 1 },
    });

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.statsDriftAvailable).toBe(false);
    expect(diff.statsDrift).toEqual([]);
    expect(diff.qualityBefore).toBeNull();
    expect(diff.qualityAfter).toBeNull();
  });

  it("computes real mean/missing drift when both versions have a cached profile", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff, putCachedProfile } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h1", size: 1 } })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 100, columnCount: 1 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h2", size: 1 } })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 98, columnCount: 1 },
    });
    await putCachedProfile(v2.id, "data.csv", [numericProfile("dosage_mg", 100, 3, 41.2)]);
    await putCachedProfile(v3.id, "data.csv", [numericProfile("dosage_mg", 98, 0, 38.9)]);

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.statsDriftAvailable).toBe(true);
    expect(diff.statsDrift).toEqual([{ column: "dosage_mg", meanBefore: 41.2, meanAfter: 38.9, missingPctBefore: 3, missingPctAfter: 0 }]);
    expect(diff.qualityBefore).toBe(97); // 1 - 3/100
    expect(diff.qualityAfter).toBe(100); // 1 - 0/98
  });

  it("a column with no real change (same mean, same missing%) is correctly excluded from statsDrift", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff, putCachedProfile } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h1", size: 1 } })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 10, columnCount: 1 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "manual",
      assets: [fileAsset({ path: "data.csv", blob: { hash: "h1", size: 1 } })],
      primaryAssetPath: "data.csv",
      stats: { fileCount: 1, totalBytes: 1, rowCount: 10, columnCount: 1 },
    });
    await putCachedProfile(v2.id, "data.csv", [numericProfile("age", 10, 0, 30)]);
    await putCachedProfile(v3.id, "data.csv", [numericProfile("age", 10, 0, 30)]);

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.statsDriftAvailable).toBe(true);
    expect(diff.statsDrift).toEqual([]);
  });

  it("recipeSteps is null when the 'to' version has no recipeRef (e.g. a plain import)", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
    });

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.recipeSteps).toBeNull();
  });

  it("recipeSteps carries the real steps of the recipe that produced the 'to' version", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff, saveTransformRecipe } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
    });
    const pipeline = {
      id: "p1",
      name: "clean-v2",
      steps: [
        { id: "s1", transformId: "drop-missing-rows", params: {}, enabled: true },
        { id: "s2", transformId: "deduplicate-rows", params: {}, enabled: true },
      ],
    };
    const recipeRef = await saveTransformRecipe({ projectId: "proj-1", datasetId: dataset.id, baseVersionId: v2.id, pipeline: pipeline as never });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
      recipeRef,
    });

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.recipeSteps).not.toBeNull();
    expect(diff.recipeSteps!.map((r) => r.step.transformId)).toEqual(["drop-missing-rows", "deduplicate-rows"]);
  });

  it("carries the real rows/size stats from each version's own DatasetVersionStats", async () => {
    const { projectStore, useDatasetStore, computeVersionDiff } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    await useDatasetStore.getState().load("proj-1");
    const dataset = await useDatasetStore.getState().addDataset({ name: "D", kind: "tabular", origin: "data_hub" });
    const v2 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "import",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 3, totalBytes: 1_200_000, rowCount: 1_200_000, columnCount: 48 },
    });
    const v3 = await useDatasetStore.getState().addVersion(dataset.id, {
      createdBy: "transform",
      assets: [],
      primaryAssetPath: null,
      stats: { fileCount: 2, totalBytes: 1_180_000, rowCount: 1_180_000, columnCount: 49 },
    });

    const diff = await computeVersionDiff(v2, v3);
    expect(diff.rowsBefore).toBe(1_200_000);
    expect(diff.rowsAfter).toBe(1_180_000);
    expect(diff.sizeBeforeBytes).toBe(1_200_000);
    expect(diff.sizeAfterBytes).toBe(1_180_000);
  });
});

describe("isSameContentSmaller", () => {
  it("is true for a Parquet copy of the same rows and columns (a 954 KB CSV that is 122 KB)", async () => {
    const { isSameContentSmaller } = await import("../../lib/dataHub/versionDiff");
    expect(isSameContentSmaller({ rowsBefore: 7043, rowsAfter: 7043, sizeBeforeBytes: 977_501, sizeAfterBytes: 125_000, schema: [{ column: "split", kind: "added" }] })).toBe(true);
  });

  it("is false when rows were removed, a column was dropped, or the size barely changed", async () => {
    const { isSameContentSmaller } = await import("../../lib/dataHub/versionDiff");
    const base = { rowsBefore: 100, rowsAfter: 100, sizeBeforeBytes: 1000, sizeAfterBytes: 100, schema: [] as { column: string; kind: "added" | "removed" }[] };
    expect(isSameContentSmaller(base)).toBe(true);
    expect(isSameContentSmaller({ ...base, rowsAfter: 90 })).toBe(false);
    expect(isSameContentSmaller({ ...base, schema: [{ column: "x", kind: "removed" }] })).toBe(false);
    expect(isSameContentSmaller({ ...base, sizeAfterBytes: 900 })).toBe(false);
    expect(isSameContentSmaller({ ...base, rowsBefore: null, rowsAfter: null })).toBe(false);
  });
});
