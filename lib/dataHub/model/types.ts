// The Dataset -> DatasetVersion -> DatasetAsset (+file tree) model, replacing today's flat,
// single-file, unversioned DataSource (lib/dataHub/types.ts) as the source of truth. See
// lib/dataHub/model/migrate.ts for the one-time conversion from the old shape, and
// lib/dataHub/store/datasetStore.ts for the store built on these types.
//
// These are pure types (plus small pure helpers) — no IndexedDB, no React, no side effects —
// so they're safe to import from anywhere without pulling in a runtime dependency.

import type { DatasetSchema } from "@/lib/ml/preprocessing/columnSchema";
import type { DatasetKind } from "@/lib/dataHub/types";

/** "sha256-<64 hex>" for small blobs (single-shot digest), "mrkl-<64 hex>" for large blobs
 *  (chunk-merkle-hashed while streaming — see lib/dataHub/storage/hash.ts, chunk 3). */
export type ContentHash = string;

export interface BlobRef {
  hash: ContentHash;
  size: number;
  contentType?: string;
}

export type AssetRole =
  | "primary"   // the tabular asset the grid/profile default to
  | "sidecar"   // annotations, labels, schema files
  | "media"     // image/audio/video referenced by a mediaRef column
  | "index"     // RowIndex blob for a non-Parquet cursor asset
  | "profile"   // cached column stats
  | "thumbnail";

/** One file inside one version's virtual tree. Stored in IDB `trees`, never inline on the
 *  version — see lib/idb/schema.ts's `trees` store and its `by_parent` index, which is what
 *  makes browsing a 100k+ file tree one directory at a time instead of loading it all. */
export interface DatasetAsset {
  treeId: string;
  /** POSIX path inside the tree, e.g. "images/train/0001.png". No leading slash. */
  path: string;
  /** Parent directory path, "" for root. Denormalized so a directory listing is one index
   *  lookup (by_parent on [treeId, parentPath]) instead of a scan + client-side filter. */
  parentPath: string;
  name: string;
  /** Lowercased `name`, for the by_name case-insensitive search index. */
  nameLower: string;
  kind: "file" | "dir";
  role: AssetRole;
  /** lib/dataHub/formats/registry.ts format id. Empty string for directories. */
  formatId: string;
  blob: BlobRef | null;
  /** Set once the asset has been converted to Parquet (chunk 5). Reads prefer this. */
  parquet?: BlobRef;
  /** Only for line-cursor assets that were NOT Parquet-converted. */
  rowIndex?: BlobRef;
  /** Column names, always available for a tabular asset even when `schema` (the richer,
   *  profiled version) isn't — e.g. a cursor-backed legacy DataSource always had `headers`
   *  but profiling (`inferredSchema`) was optional. `schema.columns[].name` is authoritative
   *  when present; this is the fallback that's cheap to always populate. */
  headers?: string[];
  schema?: DatasetSchema;
  rowCount?: number;
  addedAt: number;
}

export interface DatasetVersionStats {
  fileCount: number;
  totalBytes: number;
  rowCount: number | null;
  columnCount: number | null;
}

export interface DatasetVersion {
  id: string;               // "dsv_<uuid>"
  datasetId: string;
  projectId: string;
  versionNumber: number;    // 1-based, monotonic per dataset
  label?: string;           // e.g. "v3 — dropped nulls"
  createdAt: number;
  createdBy: "import" | "transform" | "prepflow" | "sync" | "manual";
  parentVersionId: string | null;
  /** Points at the asset set. Two versions whose file set is identical share one treeId —
   *  see computeTreeId below. */
  treeId: string;
  /** Denormalized so the version list renders without touching the `trees` store. */
  stats: DatasetVersionStats;
  primaryAssetPath: string | null;
  schema?: DatasetSchema;
  /** Model-relevant metadata carried through from PrepFlow (via materialize.ts) — target
   *  column(s) picked in PrepFlow's toolbar, and a deterministic image input shape from an
   *  Image Resize step, if either was set. Model Builder reads this to pre-populate Output
   *  node(s) and infer input shape instead of guessing from raw row data. Per-version (not
   *  per-dataset) since it describes how *this* version was produced. */
  modelMeta?: { targetColumns?: string[]; imageShape?: [number, number, number] };
  /** Provenance for a UI badge — not used for behavior. */
  kaggleRef?: { ownerSlug: string; datasetSlug: string; fileName?: string; importedAt: number };
  /** Relative-to-project-root path this version was also mirrored to on real disk, if any
   *  (see DATASET_DISK_PERSIST_THRESHOLD_BYTES in lib/dataHub/materialize.ts). */
  diskPath?: string;
  /** Set when this version was produced by a Transform-window recipe (chunk 9). */
  recipeRef?: { assetId: string; recipeHash: ContentHash };
  status: "building" | "ready" | "failed";
  error?: string;
}

export interface Dataset {
  id: string;                // === ProjectAsset.id, deliberate — see migrate.ts
  projectId: string;
  name: string;
  kind: DatasetKind;
  createdAt: number;
  updatedAt: number;
  currentVersionId: string;
  versionCount: number;
  /** Dataset-browser folder label (today's flat DataSource.folderPath). NOT the file tree. */
  folderPath?: string;
  origin: "data_hub" | "preprocessing_output" | "kaggle_import" | "transform" | "database";
  tags?: string[];
  /**
   * Set only on datasets migrated from a legacy ProjectAsset (lib/dataHub/model/migrate.ts) —
   * records that source asset's ProjectAsset.version (a monotonic change counter) at the point
   * it was last migrated. datasetStore.load() compares this against the asset's *current*
   * version on every call to detect a content change (e.g. the same file re-imported) and
   * re-migrate as a new DatasetVersion, instead of silently treating "already has a Dataset
   * row" as "nothing to do." Absent on natively-created (non-migrated) datasets.
   */
  sourceAssetVersion?: number;
}

/** Every "row" persisted into IDB's `assets` store for a DatasetAsset — projectId is stored
 *  alongside for the by_project/by_project_type indexes but is not part of the DatasetAsset
 *  type itself (it's identified by [treeId, path], not by project). */
export type StoredDatasetAsset = DatasetAsset;

/**
 * Deterministic id for a set of (path, blobHash) pairs — two versions whose files are
 * byte-identical and identically arranged get the same treeId and therefore share the `trees`
 * rows in IDB (no duplicate tree data for, say, a pure metadata-only version bump). Not a
 * cryptographic hash; collisions are only a concern if paths+hashes are literally identical,
 * which is exactly the case where sharing is correct.
 */
export function computeTreeId(entries: { path: string; blobHash: ContentHash | null }[]): string {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const serialized = sorted.map((e) => `${e.path}:${e.blobHash ?? ""}`).join("\n");
  return `tree-${fnv1a(serialized)}`;
}

/** Small, fast, non-cryptographic string hash (FNV-1a, 32-bit) — sufficient for a tree-sharing
 *  key where the only failure mode of a collision is "two different trees share one row set,"
 *  and paths are already part of the input, making an accidental collision astronomically
 *  unlikely for real datasets. Deliberately not SHA-256 (async, and overkill for this). */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Splits a POSIX asset path into its parent directory path ("" for root) and file/dir name. */
export function splitAssetPath(path: string): { parentPath: string; name: string } {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? { parentPath: "", name: path } : { parentPath: path.slice(0, idx), name: path.slice(idx + 1) };
}
