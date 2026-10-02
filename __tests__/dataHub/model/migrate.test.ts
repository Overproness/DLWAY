import { describe, it, expect } from "vitest";
import {
  migrateLegacyAsset,
  isLegacyBlobHash,
  legacyBlobKeyFromHash,
} from "../../../lib/dataHub/model/migrate";
import type { ProjectAsset } from "../../../lib/project-store";

function baseAsset(overrides: Partial<ProjectAsset> = {}): ProjectAsset {
  return {
    id: "dataSource-abc123",
    type: "dataSource",
    name: "orders.csv",
    createdAt: 1000,
    updatedAt: 2000,
    version: 1,
    status: "ready",
    module: "dataHub",
    inputs: [],
    outputs: [],
    metadata: {},
    ...overrides,
  };
}

describe("isLegacyBlobHash / legacyBlobKeyFromHash", () => {
  it("recognizes a legacy-prefixed hash and recovers the opfs key", () => {
    expect(isLegacyBlobHash("legacy-dataset-abc123")).toBe(true);
    expect(legacyBlobKeyFromHash("legacy-dataset-abc123")).toBe("dataset-abc123");
  });

  it("rejects a real content hash", () => {
    expect(isLegacyBlobHash("sha256-deadbeef")).toBe(false);
    expect(legacyBlobKeyFromHash("sha256-deadbeef")).toBeNull();
  });
});

describe("migrateLegacyAsset", () => {
  it("returns null for a non-migratable asset type", () => {
    const asset = baseAsset({ type: "prepFlow" });
    expect(migrateLegacyAsset("proj-1", asset)).toBeNull();
  });

  it("returns null when there is no resolvable blobKey anywhere", () => {
    const asset = baseAsset({ metadata: {} });
    expect(migrateLegacyAsset("proj-1", asset)).toBeNull();
  });

  it("migrates a legacy inline DataSource nested at metadata.dataset", () => {
    const asset = baseAsset({
      metadata: {
        dataset: {
          access: "inline",
          id: "dataSource-abc123",
          name: "orders.csv",
          folderPath: "imports",
          format: "csv",
          size: 4096,
          headers: ["id", "amount"],
          rows: [["1", "9.99"], ["2", "19.99"]],
          records: [{ id: "1", amount: "9.99" }, { id: "2", amount: "19.99" }],
          blobKey: "dataset-abc123",
          addedAt: 1000,
          origin: "data_hub",
        },
      },
    });

    const result = migrateLegacyAsset("proj-1", asset);
    expect(result).not.toBeNull();
    const { dataset, version, assets } = result!;

    expect(dataset).toMatchObject({
      id: "dataSource-abc123",
      projectId: "proj-1",
      name: "orders.csv",
      kind: "tabular",
      currentVersionId: version.id,
      versionCount: 1,
      folderPath: "imports",
      origin: "data_hub",
    });

    expect(version).toMatchObject({
      datasetId: "dataSource-abc123",
      projectId: "proj-1",
      versionNumber: 1,
      createdBy: "import",
      parentVersionId: null,
      primaryAssetPath: "orders.csv",
      status: "ready",
      stats: { fileCount: 1, totalBytes: 4096, rowCount: 2, columnCount: 2 },
    });

    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      path: "orders.csv",
      parentPath: "",
      name: "orders.csv",
      nameLower: "orders.csv",
      kind: "file",
      role: "primary",
      formatId: "csv",
      rowCount: 2,
    });
    expect(assets[0].blob).toEqual({ hash: "legacy-dataset-abc123", size: 4096 });
    expect(assets[0].treeId).toBe(version.treeId);
  });

  it("migrates a legacy cursor-backed DataSource, using totalRows for rowCount", () => {
    const asset = baseAsset({
      id: "dataSource-big1",
      name: "huge.csv",
      metadata: {
        dataset: {
          access: "cursor",
          id: "dataSource-big1",
          name: "huge.csv",
          headers: ["a", "b", "c"],
          blobKey: "dataset-big1",
          rowIndex: { offsets: [0, 10, 20], totalRows: 500000 },
          totalRows: 500000,
          addedAt: 1000,
          size: 999999999,
        },
      },
    });

    const result = migrateLegacyAsset("proj-1", asset);
    expect(result).not.toBeNull();
    expect(result!.version.stats.rowCount).toBe(500000);
    expect(result!.version.stats.columnCount).toBe(3);
    expect(result!.assets[0].blob).toEqual({ hash: "legacy-dataset-big1", size: 999999999 });
  });

  it("migrates a flat (non-nested) metadata shape", () => {
    const asset = baseAsset({
      id: "dataSource-flat1",
      name: "flat.csv",
      metadata: {
        format: "csv",
        folderPath: "queries",
        size: 2048,
        rowCount: 42,
        columnCount: 5,
        blobKey: "dataset-flat1",
        schema: { headers: ["a", "b", "c", "d", "e"] },
      },
    });

    const result = migrateLegacyAsset("proj-1", asset);
    expect(result).not.toBeNull();
    expect(result!.dataset.folderPath).toBe("queries");
    expect(result!.version.stats).toEqual({
      fileCount: 1,
      totalBytes: 2048,
      rowCount: 42,
      columnCount: 5,
    });
    expect(result!.assets[0].formatId).toBe("csv");
  });

  it("resolves a nested subfolder path into parentPath/name correctly", () => {
    const asset = baseAsset({
      name: "raw/imports/orders.csv",
      metadata: {
        dataset: {
          access: "inline",
          id: "dataSource-abc123",
          name: "orders.csv",
          headers: ["id"],
          rows: [["1"]],
          records: [{ id: "1" }],
          blobKey: "dataset-abc123",
          addedAt: 1000,
        },
      },
    });

    const result = migrateLegacyAsset("proj-1", asset);
    expect(result!.assets[0].parentPath).toBe("raw/imports");
    expect(result!.assets[0].name).toBe("orders.csv");
  });

  it("maps origin: kaggle_import through", () => {
    const asset = baseAsset({
      metadata: { dataset: { access: "inline", headers: [], rows: [], records: [], blobKey: "k", origin: "kaggle_import" } },
    });
    expect(migrateLegacyAsset("proj-1", asset)!.dataset.origin).toBe("kaggle_import");
  });

  it("maps origin: preprocessing_output to the new model's transform origin", () => {
    const asset = baseAsset({
      metadata: { dataset: { access: "inline", headers: [], rows: [], records: [], blobKey: "k", origin: "preprocessing_output" } },
    });
    expect(migrateLegacyAsset("proj-1", asset)!.dataset.origin).toBe("transform");
  });

  it("maps a predictionDataset asset type to the transform origin even without an explicit origin field", () => {
    const asset = baseAsset({
      type: "predictionDataset",
      metadata: { dataset: { access: "inline", headers: [], rows: [], records: [], blobKey: "k" } },
    });
    expect(migrateLegacyAsset("proj-1", asset)!.dataset.origin).toBe("transform");
  });

  it("defaults origin to data_hub when nothing else indicates otherwise", () => {
    const asset = baseAsset({
      metadata: { dataset: { access: "inline", headers: [], rows: [], records: [], blobKey: "k" } },
    });
    expect(migrateLegacyAsset("proj-1", asset)!.dataset.origin).toBe("data_hub");
  });

  it("sets origin: database for a database-format asset (flat metadata, no nested dataset)", () => {
    const asset = baseAsset({
      name: "public.orders",
      metadata: { format: "database", blobKey: "dataset-xyz", rowCount: 200, columnCount: 4, schema: { headers: ["id"] } },
    });
    const result = migrateLegacyAsset("proj-1", asset)!;
    expect(result.dataset.origin).toBe("database");
    // No connectionId in the metadata → no databaseRef (a pre-this-change import).
    expect(result.version.databaseRef).toBeUndefined();
  });

  it("populates databaseRef from the connection/engine/table provenance on a database asset", () => {
    const asset = baseAsset({
      name: "public.orders",
      metadata: {
        format: "database",
        blobKey: "dataset-xyz",
        connectionId: "conn-42",
        dbEngine: "postgres",
        dbTable: "sales_dw.public.orders",
        schema: { headers: ["id"] },
      },
    });
    const result = migrateLegacyAsset("proj-1", asset)!;
    expect(result.dataset.origin).toBe("database");
    expect(result.version.databaseRef).toEqual({ connectionId: "conn-42", engine: "postgres", table: "sales_dw.public.orders" });
  });

  it("carries a rowIndexKey through as a second legacy blob reference", () => {
    const asset = baseAsset({
      metadata: {
        dataset: {
          access: "cursor",
          headers: ["a"],
          blobKey: "dataset-x",
          rowIndexKey: "dataset-x.rowIndex",
          rowIndex: { offsets: [0], totalRows: 0 },
          totalRows: 0,
        },
      },
    });
    const result = migrateLegacyAsset("proj-1", asset);
    expect(result!.assets[0].rowIndex).toEqual({ hash: "legacy-dataset-x.rowIndex", size: 0 });
  });

  it("carries modelMeta, kaggleRef, and diskPath through from the legacy nested shape", () => {
    const asset = baseAsset({
      metadata: {
        dataset: {
          access: "inline",
          headers: ["a"],
          rows: [["1"]],
          records: [{ a: "1" }],
          blobKey: "k",
          modelMeta: { targetColumns: ["label"], imageShape: [224, 224, 3] },
          kaggleRef: { ownerSlug: "owner", datasetSlug: "slug", importedAt: 123 },
          diskPath: ".dlway/datasets/proj-1/foo.json",
        },
      },
    });
    const result = migrateLegacyAsset("proj-1", asset)!;
    expect(result.version.modelMeta).toEqual({ targetColumns: ["label"], imageShape: [224, 224, 3] });
    expect(result.version.kaggleRef).toEqual({ ownerSlug: "owner", datasetSlug: "slug", importedAt: 123 });
    expect(result.version.diskPath).toBe(".dlway/datasets/proj-1/foo.json");
  });

  it("carries modelMeta through from the flat (non-nested) metadata shape", () => {
    const asset = baseAsset({
      metadata: {
        blobKey: "k",
        modelMeta: { targetColumns: ["y"] },
      },
    });
    const result = migrateLegacyAsset("proj-1", asset)!;
    expect(result.version.modelMeta).toEqual({ targetColumns: ["y"] });
  });

  it("preserves headers for a cursor-backed asset even with no inferredSchema (schema is optional, headers is not)", () => {
    const asset = baseAsset({
      metadata: {
        dataset: {
          access: "cursor",
          headers: ["a", "b", "c"],
          blobKey: "dataset-x",
          rowIndex: { offsets: [0], totalRows: 0 },
          totalRows: 0,
          // deliberately no inferredSchema
        },
      },
    });
    const result = migrateLegacyAsset("proj-1", asset)!;
    expect(result.assets[0].headers).toEqual(["a", "b", "c"]);
    expect(result.assets[0].schema).toBeUndefined();
  });

  it("preserves headers from the flat metadata.schema.headers shape", () => {
    const asset = baseAsset({
      metadata: { blobKey: "k", schema: { headers: ["x", "y"] } },
    });
    const result = migrateLegacyAsset("proj-1", asset)!;
    expect(result.assets[0].headers).toEqual(["x", "y"]);
  });

  it("two assets with the same path and blob hash produce the same treeId (tree sharing)", () => {
    const metadata = {
      dataset: { access: "inline", headers: ["a"], rows: [["1"]], records: [{ a: "1" }], blobKey: "dataset-same" },
    };
    const assetA = baseAsset({ id: "a1", name: "same.csv", metadata });
    const assetB = baseAsset({ id: "a2", name: "same.csv", metadata });
    const resultA = migrateLegacyAsset("proj-1", assetA)!;
    const resultB = migrateLegacyAsset("proj-1", assetB)!;
    expect(resultA.version.treeId).toBe(resultB.version.treeId);
  });
});
