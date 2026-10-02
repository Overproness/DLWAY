// Proves the "add new stores, don't touch existing ones" v1 -> v2 migration this plan depends on:
// a database populated under the ORIGINAL 10-store v1 schema opens cleanly at the current version,
// with old data intact and the 7 new Pipelines stores present and usable. No test anywhere
// previously exercised a real version upgrade against a populated database (confirmed via grep
// before writing this).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach } from "vitest";
import { get as idbGet, openDatabase, put as idbPut, type IdbStoreDef } from "../../../lib/idb/db";
import { DB_NAME, DB_VERSION, STORES, openStudioDb, resetStudioDbHandle } from "../../../lib/idb/schema";

// A frozen snapshot of the original v1 STORES list (lib/idb/schema.ts before this P1 change) —
// deliberately hardcoded here rather than derived, since the whole point is to open a database
// that predates the current schema module.
const V1_STORES: IdbStoreDef[] = [
  { name: "projects", keyPath: "id", indexes: [{ name: "by_updated", keyPath: "updatedAt" }] },
  {
    name: "assets",
    keyPath: "id",
    indexes: [
      { name: "by_project", keyPath: "projectId" },
      { name: "by_project_type", keyPath: ["projectId", "type"] },
      { name: "by_project_updated", keyPath: ["projectId", "updatedAt"] },
    ],
  },
  {
    name: "datasets",
    keyPath: "id",
    indexes: [
      { name: "by_project", keyPath: "projectId" },
      { name: "by_project_updated", keyPath: ["projectId", "updatedAt"] },
    ],
  },
  {
    name: "versions",
    keyPath: "id",
    indexes: [
      { name: "by_dataset", keyPath: ["datasetId", "versionNumber"] },
      { name: "by_project", keyPath: "projectId" },
    ],
  },
  {
    name: "trees",
    keyPath: ["treeId", "path"],
    indexes: [
      { name: "by_parent", keyPath: ["treeId", "parentPath"] },
      { name: "by_name", keyPath: ["treeId", "nameLower"] },
      { name: "by_hash", keyPath: "blob.hash" },
    ],
  },
  {
    name: "blobs",
    keyPath: ["projectId", "hash"],
    indexes: [
      { name: "by_opfsKey", keyPath: "opfsKey" },
      { name: "by_refcount", keyPath: ["projectId", "refCount"] },
    ],
  },
  { name: "profiles", keyPath: ["versionId", "assetPath"] },
  { name: "recipes", keyPath: "id", indexes: [{ name: "by_project", keyPath: "projectId" }] },
  { name: "jobs", keyPath: "id", indexes: [{ name: "by_project_state", keyPath: ["projectId", "state"] }] },
  { name: "kv", keyPath: "key" },
];

describe("lib/idb/schema.ts v1 -> v2 migration", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("preserves existing v1 data and adds the new v2 stores when opened via openStudioDb()", async () => {
    expect(DB_VERSION).toBeGreaterThanOrEqual(2);

    const v1db = await openDatabase(DB_NAME, 1, V1_STORES);
    await idbPut(v1db, "projects", { id: "proj-1", name: "Test", updatedAt: Date.now() });
    await idbPut(v1db, "datasets", { id: "ds-1", projectId: "proj-1", currentVersionId: "vA" });
    v1db.close();

    const db = await openStudioDb();
    expect(db.version).toBe(DB_VERSION);
    expect([...db.objectStoreNames]).toEqual(expect.arrayContaining(STORES.map((s) => s.name)));

    const project = await idbGet<{ id: string; name: string }>(db, "projects", "proj-1");
    expect(project?.name).toBe("Test");
    const dataset = await idbGet<{ id: string }>(db, "datasets", "ds-1");
    expect(dataset?.id).toBe("ds-1");

    // The new v2 stores exist and round-trip data.
    await idbPut(db, "pipelineRuns", { id: "run-1", projectId: "proj-1", status: "queued" });
    const run = await idbGet<{ id: string }>(db, "pipelineRuns", "run-1");
    expect(run?.id).toBe("run-1");
  });

  it("a fresh database (no prior v1) opens directly at the current version with every store present", async () => {
    const db = await openStudioDb();
    expect([...db.objectStoreNames].sort()).toEqual(STORES.map((s) => s.name).sort());
  });
});
