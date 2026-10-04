import { describe, expect, it } from "vitest";
import { databaseTableKey, importedDatabaseTables } from "@/lib/dataHub/model/importedDatabaseTables";
import type { Dataset, DatasetVersion } from "@/lib/dataHub/model/types";
import type { ProjectAsset } from "@/lib/project-store";

const tableRef = { engine: "postgres" as const, kind: "table" as const, schema: "public", name: "iris" };
const dataset: Dataset = { id: "iris", projectId: "qa", name: "renamed", kind: "tabular", origin: "database", createdAt: 1, updatedAt: 1, currentVersionId: "v1", versionCount: 1 };
const version: DatasetVersion = { id: "v1", datasetId: "iris", projectId: "qa", versionNumber: 1, createdAt: 1, createdBy: "import", parentVersionId: null, treeId: "tree", primaryAssetPath: null, stats: { fileCount: 1, totalBytes: 1, rowCount: 150, columnCount: 6 }, status: "ready", databaseRef: { connectionId: "pg", engine: "postgres", table: "public.iris", tableRef, mode: "live" } };
const legacy: ProjectAsset = { id: "iris", name: "renamed", type: "dataSource", module: "dataHub", status: "ready", version: 1, createdAt: 1, updatedAt: 1, inputs: [], outputs: [], metadata: { connectionId: "pg", dbTableRef: tableRef, dbImportMode: "live" } };
const key = databaseTableKey("pg", tableRef, "live");

describe("saved database table imports", () => {
  it("restores imported flags from current records after reload, independent of names", () => {
    expect([...importedDatabaseTables("qa", { iris: dataset }, { v1: version }, [])]).toEqual([key]);
    expect(databaseTableKey("pg", { ...tableRef, displayName: "another label" }, "live")).toBe(key);
  });
  it("keeps live and snapshot copies distinct while deduplicating the same binding", () => {
    const snapshot = { ...dataset, id: "copy", currentVersionId: "v2" };
    const v2: DatasetVersion = { ...version, id: "v2", datasetId: "copy", databaseRef: { ...version.databaseRef!, mode: "snapshot" } };
    expect([...importedDatabaseTables("qa", { iris: dataset, copy: snapshot }, { v1: version, v2 }, [legacy])]).toEqual([key, databaseTableKey("pg", tableRef, "snapshot")]);
  });
  it("does not restore trashed imports or another project's imports from legacy metadata", () => {
    expect(importedDatabaseTables("qa", { iris: { ...dataset, deletedAt: 2 } }, { v1: version }, [legacy]).size).toBe(0);
    expect(importedDatabaseTables("other", { iris: dataset }, { v1: version }, []).size).toBe(0);
    expect(importedDatabaseTables(null, {}, {}, [legacy]).size).toBe(0);
  });
  it("ignores historical versions and does not guess incomplete legacy bindings", () => {
    const current = { ...version, id: "v2", databaseRef: undefined };
    expect(importedDatabaseTables("qa", { iris: { ...dataset, currentVersionId: "v2" } }, { v1: version, v2: current }, [legacy]).size).toBe(0);
    const incomplete = { ...version, databaseRef: { connectionId: "pg", engine: "postgres", table: "public.iris" } };
    expect(importedDatabaseTables("qa", { iris: dataset }, { v1: incomplete }, []).size).toBe(0);
  });
  it("marks a just-imported asset before migration and clears it when it is removed", () => {
    expect([...importedDatabaseTables("qa", {}, {}, [legacy])]).toEqual([key]);
    expect(importedDatabaseTables("qa", {}, {}, []).size).toBe(0);
  });
  it("avoids identities colliding through dotted names, schemas or object kinds", () => {
    const keys = new Set([
      databaseTableKey("pg", { ...tableRef, schema: "a", name: "b.c" }, "live"),
      databaseTableKey("pg", { ...tableRef, schema: "a.b", name: "c" }, "live"),
      databaseTableKey("pg", { ...tableRef, schema: "a", name: "b.c", kind: "view" }, "live"),
    ]);
    expect(keys.size).toBe(3);
  });
});
