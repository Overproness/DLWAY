import { describe, it, expect } from "vitest";
import { assetBlobRefs, remapDatasetEntry, sanitizeDatasetEntry, type BundleDatasetEntry } from "../../../lib/dataHub/bundle/format";
import type { Dataset, DatasetAsset, DatasetVersion } from "../../../lib/dataHub/model/types";
import { computeTreeId } from "../../../lib/dataHub/model/types";

function version(id: string, n: number, parent: string | null, extra: Partial<DatasetVersion> = {}): DatasetVersion {
  return {
    id,
    datasetId: "ds1",
    projectId: "p-old",
    versionNumber: n,
    createdAt: n,
    createdBy: "import",
    parentVersionId: parent,
    treeId: "tree-old",
    stats: { fileCount: 1, totalBytes: 1, rowCount: 1, columnCount: 1 },
    primaryAssetPath: "a.csv",
    status: "ready",
    ...extra,
  };
}

function entry(): BundleDatasetEntry {
  const dataset = { id: "ds1", projectId: "p-old", name: "d", kind: "tabular", createdAt: 0, updatedAt: 0, currentVersionId: "v3", versionCount: 3, origin: "data_hub", pinnedVersionId: "v1", deletedAt: 5 } as Dataset;
  const asset: DatasetAsset = { treeId: "tree-old", path: "a.csv", parentPath: "", name: "a.csv", nameLower: "a.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: "legacy-abc", size: 1 }, addedAt: 0 };
  return {
    dataset,
    versions: [
      version("v2", 2, "v1", { databaseRef: { connectionId: "conn-secret", engine: "postgres", table: "t" }, diskPath: ".dlway/x" }),
      version("v3", 3, "v2", { recipeRef: { assetId: "r1", recipeHash: "h" } }),
    ],
    assets: [asset],
    recipes: [{ id: "r1", projectId: "p-old", datasetId: "ds1", baseVersionId: "v2", hash: "h", createdAt: 0, pipeline: { id: "x", name: "clean", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 } }],
    profiles: [{ versionId: "v3", assetPath: "a.csv", profiles: [], computedAt: 0 }],
  };
}

describe("sanitizeDatasetEntry", () => {
  it("drops browser-specific state and references to versions left out", () => {
    const clean = sanitizeDatasetEntry(entry());
    expect(clean.dataset.deletedAt).toBeUndefined();
    expect(clean.dataset.pinnedVersionId).toBeUndefined(); // v1 isn't in the bundle
    expect(clean.versions[0].parentVersionId).toBeNull();
    expect(clean.versions[0].databaseRef).toEqual({ connectionId: "", engine: "postgres", table: "t" });
    expect(clean.versions[0].diskPath).toBeUndefined();
    expect(JSON.stringify(clean)).not.toContain("conn-secret");
  });
});

describe("remapDatasetEntry", () => {
  it("includes and remaps the exact imported table alongside its raw file", () => {
    const original = entry();
    original.assets[0].parsedTable = { hash: "parsed", size: 40 };
    expect(assetBlobRefs(original.assets[0]).map(ref => ref.hash)).toEqual(["legacy-abc", "parsed"]);
    const out = remapDatasetEntry(original, { projectId: "new", hashMap: new Map([["parsed", "new-parsed"]]), newId: (_, id) => id });
    expect(out.assets[0].parsedTable?.hash).toBe("new-parsed");
    expect(out.assets[0].treeId).not.toBe(computeTreeId([{ path: "a.csv", blobHash: "legacy-abc" }]));
  });
  it("rewrites ids, cross-references, blob hashes and tree ids consistently", () => {
    let n = 0;
    const out = remapDatasetEntry(sanitizeDatasetEntry(entry()), {
      projectId: "p-new",
      hashMap: new Map([["legacy-abc", "sha256-new"]]),
      newId: (kind) => `${kind}-${++n}`,
    });
    const [v2, v3] = out.versions;
    expect(out.dataset.id).toMatch(/^dataset-/);
    expect(out.dataset.currentVersionId).toBe(v3.id);
    expect(v3.parentVersionId).toBe(v2.id);
    expect(v3.recipeRef?.assetId).toBe(out.recipes[0].id);
    expect(out.recipes[0]).toMatchObject({ datasetId: out.dataset.id, baseVersionId: v2.id, projectId: "p-new" });
    expect(out.profiles[0].versionId).toBe(v3.id);
    expect(out.assets[0].blob?.hash).toBe("sha256-new");
    const tree = computeTreeId([{ path: "a.csv", blobHash: "sha256-new" }]);
    expect(out.assets[0].treeId).toBe(tree);
    expect(v2.treeId).toBe(tree);
  });
});
