// The Dataset -> DatasetVersion -> DatasetAsset (+file tree) model, replacing today's flat,
// single-file, unversioned DataSource (lib/dataHub/types.ts) as the source of truth. See
// lib/dataHub/model/migrate.ts for the one-time conversion from the old shape, and
// lib/dataHub/store/datasetStore.ts for the store built on these types.
//
// These are pure types (plus small pure helpers) — no IndexedDB, no React, no side effects —
// so they're safe to import from anywhere without pulling in a runtime dependency.

import type { DatasetSchema } from "@/lib/ml/preprocessing/columnSchema";
import type { DatasetKind } from "@/lib/dataHub/types";
import type { StructureRule } from "@/lib/dataHub/structure/rules";
import type { SplitConfig } from "@/lib/dataHub/structure/splits";
import type { ExtractedColumn } from "@/lib/dataHub/structure/manifest";
import type { DatasetMLSchema } from "@/lib/dataHub/schema/mlSchema";
import type { DatasetConstraints } from "@/lib/dataHub/schema/constraints";
import type { TableRef } from "@/lib/database/types";

/** "sha256-<64 hex>" for small blobs (single-shot digest), "mrkl-<64 hex>" for large blobs
 *  (chunk-merkle-hashed while streaming — see lib/dataHub/storage/hash.ts, chunk 3). */
export type ContentHash = string;

export interface BlobRef {
  hash: ContentHash;
  size: number;
  contentType?: string;
}

/** Parquet read over HTTP instead of from OPFS — a Hugging Face dataset queried in place. The
 *  URLs are the Hub's stable resolve/parquet URLs, never short-lived signed links: those are
 *  re-derived each session (lib/huggingface/remoteSource.ts). */
export interface RemoteParquetRef {
  provider: "huggingface";
  /** Stable identity for tree hashing, e.g. "hf:stanfordnlp/imdb@<sha>/plain_text/train". */
  key: string;
  files: { url: string; size: number; split: string }[];
  /** Private or gated: each session needs a token to resolve the URLs. */
  requiresToken: boolean;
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
  /** Set instead of `blob` for an asset read over HTTP (query-in-place). */
  remote?: RemoteParquetRef;
  /** Set once the asset has been converted to Parquet (chunk 5). Reads prefer this. */
  parquet?: BlobRef;
  /** Exact imported table, including parse settings and selected sheet/table.
   * Raw bytes remain available for download and deduplication. */
  parsedTable?: BlobRef;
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
  /** Provenance for a UI badge, plus the two upstream markers a later "check for updates"
   *  compares against (lib/dataHub/kaggleSync.ts). `versionNumber`/`upstreamLastUpdated` are
   *  absent for datasets imported before those were captured — checkKaggleUpdate reports
   *  "unknown" rather than guessing in that case. Not used for behavior. */
  kaggleRef?: {
    ownerSlug: string;
    datasetSlug: string;
    fileName?: string;
    importedAt: number;
    /** Kaggle's own version number of the dataset at import time. */
    versionNumber?: number | null;
    /** Kaggle's `lastUpdated` string at import time — a fallback comparison when neither side
     *  has a version number. */
    upstreamLastUpdated?: string | null;
    /** Kaggle's licence name at import time; null when Kaggle listed none. */
    licenseName?: string | null;
  };
  /** Database provenance and the complete table binding. Live imports reconnect after
   * a reload using the saved connection; short-lived tokens are never persisted. */
  databaseRef?: {
    connectionId: string;
    engine: string;
    table: string;
    tableRef?: TableRef;
    mode?: "live" | "snapshot";
    rowCountEstimate?: number | null;
    snapshotTruncated?: boolean;
    snapshotConsistency?: "key" | "offset";
  };
  /** Provenance for a Hugging Face dataset (origin === "huggingface"). `revision` is the repo
   *  commit at import time; "Check for updates" compares the Hub's current sha against it. */
  hfRef?: {
    repo: string;
    revision: string;
    config: string;
    splits: string[];
    /** "import" copied the Parquet files into this browser; "live" reads them over HTTP. */
    mode: "import" | "live";
    files: { path: string; split: string; size: number; hash?: ContentHash }[];
    licenseName?: string | null;
    gated?: boolean;
    private?: boolean;
    importedAt: number;
  };
  /** Relative-to-project-root path this version was also mirrored to on real disk, if any
   *  (see DATASET_DISK_PERSIST_THRESHOLD_BYTES in lib/dataHub/materialize.ts). */
  diskPath?: string;
  /** Set when this version was produced by a Transform-window recipe (chunk 9). */
  recipeRef?: {
    assetId: string;
    recipeHash: ContentHash;
    /** Values the recipe's parameters had for this run (after defaults and type coercion). The
     *  stored recipe keeps its {{name}} references, so replaying needs these. */
    parameterValues?: Record<string, unknown>;
  };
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
  origin: "data_hub" | "preprocessing_output" | "kaggle_import" | "transform" | "database" | "huggingface";
  tags?: string[];
  /** Soft-delete timestamp — set by datasetStore.trashDataset(), cleared by restoreDataset().
   *  Absent (the default) means active/not trashed. Nothing else in the dataset (versions,
   *  blobs, tree, ProjectAsset) is touched by trashing — only removeDataset() actually deletes
   *  data, and only when called on an already-trashed dataset (see DatasetLibrary.tsx). */
  deletedAt?: number;
  /** Why the dataset is in Trash when Studio put it there rather than the person: the file it was
   *  imported from, or its archive bundle on disk, was deleted from their computer
   *  (lib/dataHub/sourceWatch.ts). Absent for a dataset the person trashed themselves. */
  deletedReason?: "source-missing" | "archive-missing";
  /** Archived: kept, but out of the library's main views. Unlike Trash, never purged. */
  archivedAt?: number;
  /** Set when an archived dataset's bytes were moved out of browser storage into a bundle in the
   *  project folder (lib/dataHub/bundle/archive.ts). Metadata stays in IndexedDB so the dataset is
   *  still listed and searchable; opening it offers Restore. */
  archive?: {
    location: "disk";
    /** Path inside the project folder, e.g. ".dlway/archive/<datasetId>.dlway". */
    bundlePath: string;
    /** Size of the bundle written. */
    bytes: number;
    /** Browser storage freed — excludes blobs other datasets still use. */
    freedBytes: number;
    verifiedAt: number;
  };
  /**
   * Set only on datasets migrated from a legacy ProjectAsset (lib/dataHub/model/migrate.ts) —
   * records that source asset's ProjectAsset.version (a monotonic change counter) at the point
   * it was last migrated. datasetStore.load() compares this against the asset's *current*
   * version on every call to detect a content change (e.g. the same file re-imported) and
   * re-migrate as a new DatasetVersion, instead of silently treating "already has a Dataset
   * row" as "nothing to do." Absent on natively-created (non-migrated) datasets.
   */
  sourceAssetVersion?: number;
  /** The Structure Manager's Roles-tab mapping (design artboard 4a) — which layout template (if
   *  any) was applied, and the current glob-pattern -> role rule list. Per-dataset, not
   *  per-version: rules describe how to interpret *paths*, which are stable across a dataset's
   *  versions even as file content changes (the same reasoning Dataset.tags/deletedAt already
   *  live on Dataset rather than DatasetVersion). Absent means "never opened the Structure
   *  Manager for this dataset" — not the same as an empty rules array (opened it, saved zero
   *  rules deliberately). */
  structureMapping?: StructureMapping;
  /** "Training runs and dashboards pin a version — never silently affected by new ones" (design
   *  artboard 12b). A real, stored, displayed fact — but a deliberately disclosed, narrower slice
   *  than the mockup's own framing implies: nothing downstream (Dashboard/ModelBuilder/FineTune,
   *  all still reading through legacyDataRegistryFromProject's own currentVersionId-only bridge)
   *  actually resolves against this yet. Absent/null means "no pin," the default. */
  pinnedVersionId?: string | null;
  /** The schema editor's per-column ML roles (design artboard 9a, M4 slice 1 —
   *  lib/dataHub/schema/mlSchema.ts). Per-dataset, not per-version: a role describes intent,
   *  stable as content changes. Absent means "never opened the schema editor" — not the same as
   *  every column being "feature". Types and semantic types are NOT stored here; they come from
   *  inferSchema live. Like pinnedVersionId, this is stored/displayed but nothing downstream
   *  (ModelBuilder's own per-graph targetColumn config) resolves against it yet — that wiring is
   *  a disclosed follow-on. */
  mlSchema?: DatasetMLSchema;
  /** The schema editor's constraints (design artboard 9a, M4 schema editor slice 2 —
   *  lib/dataHub/schema/constraints.ts). Per-dataset, same reasoning as mlSchema: a constraint is
   *  an expectation about the data worth re-checking on every new version, not a one-time fact
   *  about a specific version. Absent means "none added" — distinct from an empty list only in
   *  intent, not behavior. */
  constraints?: DatasetConstraints;
}

/** See Dataset.structureMapping's own doc comment. */
export interface StructureMapping {
  templateId: string | null;
  rules: StructureRule[];
  updatedAt: number;
  /** The Splits tab's own config (lib/dataHub/structure/splits.ts) — absent means "never opened
   *  the Splits tab for this dataset," same absent-vs-empty convention as the field above. */
  splitConfig?: SplitConfig;
  /** The Manifest tab's regex-extracted path columns (lib/dataHub/structure/manifest.ts) — same
   *  absent-vs-empty convention as the other two fields. */
  extractedColumns?: ExtractedColumn[];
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

export function assetTreeEntries(assets: DatasetAsset[]): { path: string; blobHash: ContentHash | null }[] {
  return assets.flatMap(asset => [
    { path: asset.path, blobHash: asset.blob?.hash ?? asset.remote?.key ?? null },
    ...(asset.parsedTable ? [{ path: `${asset.path}\u0000parsed`, blobHash: asset.parsedTable.hash }] : []),
  ]);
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
