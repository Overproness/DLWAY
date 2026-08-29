import { openDatabase, type IdbStoreDef } from "./db";

export const DB_NAME = "dlway-studio";
export const DB_VERSION = 1;

// Full v1 schema up front, even though only `projects`, `assets`, and `kv` have
// a writer yet (project-store.ts, chunk 1). `datasets`/`versions`/`trees` land
// in chunk 2, `blobs` in chunk 3, `profiles` in chunk 6, `recipes`/`jobs` in
// chunks 7/9 — defining their stores now avoids a version-bump migration per
// future chunk. An empty, unused object store costs nothing.
export const STORES: IdbStoreDef[] = [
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

let dbPromise: Promise<IDBDatabase> | null = null;

/** Opens (or returns the already-open) shared Studio database. Cached per module instance. */
export function openStudioDb(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = openDatabase(DB_NAME, DB_VERSION, STORES);
  return dbPromise;
}

/** Test-only: forces the next openStudioDb() call to re-open. fake-indexeddb resets its
 *  backing store between test files but this module's cached promise would otherwise survive. */
export function resetStudioDbHandle(): void {
  dbPromise = null;
}
