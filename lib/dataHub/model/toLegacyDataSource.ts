// The read-side counterpart to migrate.ts — reconstructs the old flat DataSource shape (still
// what app/studio/page.tsx's DataRegistry and every downstream consumer — DataHub, PrepFlow,
// Dashboard, ModelBuilder, FineTune — expects) from a Dataset + its current DatasetVersion +
// primary DatasetAsset.
//
// This replaces app/studio/page.tsx's old dataSourceFromAsset for the async-catch-up path.
// The key improvement over that function isn't performance — it's correctness: every field here
// is read off a properly-typed struct field that migrate.ts populated, not a hand-maintained
// allowlist that could silently drift out of sync with DataSource's own fields as they evolved
// (which is exactly what happened to dataSourceFromAsset's legacy branch — see the plan's
// chunk 2 notes).
//
// Blob resolution goes through chunk 3's getBlobByHash (lib/dataHub/storage/opfs.ts), which
// transparently resolves both a legacy-adopted "legacy-<opfsKey>" hash (pointing at the old flat
// dlway-datasets/ root) and a real, chunk-3-native per-project hash — the two differ in what the
// *content* actually is, not in how it's addressed:
//  - A legacy hash's bytes are the old ingest's own JSON-serialized {headers, rows} payload —
//    read back with a plain JSON.parse, exactly as before.
//  - A real hash's bytes are the actual tabular file — parquet/csv from applyRecipe's
//    executeRecipe(), or (since DataHub.tsx's own ingest was wired to chunk 3/5, see the plan's
//    "ingest path" follow-ons) whatever raw format bytes a user actually uploaded — and need a
//    live DuckDB engine to read back for the inline (non-cursor) case. Until the first of those
//    fixes, a dataset version created via Transform Window's "Apply & save" was correctly stored
//    and versioned but invisible to every one of this function's callers — see
//    legacyDataRegistry.ts for how the engine is created lazily (only if a real hash is actually
//    encountered) and shared across one batch of datasets. The cursor (rowIndex) branch below
//    never needs DuckDB at all — cursor.ts's own openCursor() reads the raw bytes directly.

import { getBlobByHash } from "@/lib/dataHub/storage/opfs";
import type { DataHubCell, DataSource } from "@/lib/dataHub/types";
import type { Dataset, DatasetVersion } from "./types";
import { isLegacyBlobHash, legacyBlobKeyFromHash } from "./migrate";
import { useDatasetStore } from "../store/datasetStore";
import { getFormat } from "../formats/registry";
import type { EngineHandle } from "../engine/types";

async function readJsonBlob<T>(file: File | null): Promise<T | null> {
  if (!file) return null;
  try {
    return JSON.parse(await file.text()) as T;
  } catch {
    return null;
  }
}

function toLegacyOrigin(origin: Dataset["origin"]): DataSource["origin"] {
  if (origin === "kaggle_import") return "kaggle_import";
  if (origin === "transform" || origin === "preprocessing_output") return "preprocessing_output";
  return undefined; // "data_hub" | "database" — both default to the back-compat-undefined case
}

// DuckDB gives back `null` for a missing value and real booleans for BOOLEAN-typed columns —
// DataHubCell now represents both natively (the chunk-2 "DataHubCell -> CellValue" widening
// this file's own comment used to flag as deferred), so both pass through as-is. Only a value
// engine/duckdb.ts's own coerceCell wouldn't already have handed back as a plain JS primitive
// falls through to String(value) as a last resort.
function toDataHubCell(value: unknown): DataHubCell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
  return String(value);
}

/**
 * Resolves a Dataset's current version into the old flat DataSource shape. Returns null when the
 * version has no primary asset yet (still building), the primary asset row is missing, its blob
 * can't be resolved, or — for a real, non-legacy blob — no live engine was supplied to parse it.
 *
 * `getEngine` is optional and lazy: omit it and a real (non-legacy) asset simply can't be read
 * back here, matching the exact pre-fix behavior for that case; legacyDataRegistry.ts always
 * supplies one. It's a provider rather than a handle so a caller resolving many datasets in one
 * batch can share a single engine/connection and only pay for it if one is actually needed.
 */
export async function datasetToDataSource(
  dataset: Dataset,
  version: DatasetVersion,
  getEngine?: () => Promise<EngineHandle | null>,
): Promise<DataSource | null> {
  if (!version.primaryAssetPath) return null;
  const asset = await useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath);
  if (!asset || !asset.blob) return null;

  const base = {
    id: dataset.id,
    versionId: version.id,
    name: dataset.name,
    folderPath: dataset.folderPath,
    format: asset.formatId,
    formatId: asset.formatId,
    kind: dataset.kind,
    size: asset.blob.size,
    addedAt: dataset.createdAt,
    inferredSchema: asset.schema ?? version.schema,
    origin: toLegacyOrigin(dataset.origin),
    kaggleRef: version.kaggleRef,
    diskPath: version.diskPath,
    modelMeta: version.modelMeta,
    mlSchema: dataset.mlSchema,
  };

  if (asset.rowIndex) {
    // cursor.ts's openCursor() tries a per-project hash lookup first (chunk 3/5's ingest Stage 2)
    // and falls back to a literal flat-namespace OPFS key — so blobKey/rowIndexKey here can be
    // either a real content hash or a legacy opfsKey; both resolve correctly on that read path,
    // matching the inline branch below's identical `legacyBlobKeyFromHash(...) ?? hash` fallback.
    const rowIndex = await readJsonBlob<{ offsets: number[]; totalRows: number }>(
      await getBlobByHash(dataset.projectId, asset.rowIndex.hash),
    );
    if (!rowIndex) return null;
    return {
      ...base,
      access: "cursor",
      headers: asset.headers ?? asset.schema?.columns.map((c) => c.name) ?? [],
      blobKey: legacyBlobKeyFromHash(asset.blob.hash) ?? asset.blob.hash,
      rowIndexKey: legacyBlobKeyFromHash(asset.rowIndex.hash) ?? asset.rowIndex.hash,
      rowIndex,
      totalRows: version.stats.rowCount ?? rowIndex.totalRows,
    };
  }

  const file = await getBlobByHash(dataset.projectId, asset.blob.hash);
  if (!file) return null;

  let headers: string[];
  let rows: DataHubCell[][];

  if (isLegacyBlobHash(asset.blob.hash)) {
    const payload = await readJsonBlob<{ headers?: unknown; rows?: unknown }>(file);
    if (!payload) return null;
    headers = Array.isArray(payload.headers)
      ? payload.headers.filter((h): h is string => typeof h === "string")
      : (asset.headers ?? []);
    rows = Array.isArray(payload.rows) ? (payload.rows as DataHubCell[][]) : [];
    if (!headers.length) return null;
  } else {
    const engine = (await getEngine?.()) ?? null;
    const duckdbReader = getFormat(asset.formatId)?.duckdbReader;
    if (!engine || !duckdbReader) return null;
    const registeredName = `legacy-src-${dataset.id}-${version.id}`;
    try {
      await engine.registerFile(registeredName, file);
      const result = await engine.query(`SELECT * FROM ${duckdbReader(registeredName)}`);
      headers = asset.headers?.length ? asset.headers : result.columns.map((c) => c.name);
      rows = result.rows.map((row) => row.map(toDataHubCell));
    } catch {
      return null;
    } finally {
      await engine.dropFile(registeredName).catch(() => {});
    }
    if (!headers.length) return null;
  }

  const records: Record<string, DataHubCell>[] = rows.map((row) => {
    const record: Record<string, DataHubCell> = {};
    headers.forEach((h, i) => {
      record[h] = row[i];
    });
    return record;
  });

  return {
    ...base,
    access: "inline",
    headers,
    rows,
    records,
    parsed: { headers, rows },
    blobKey: legacyBlobKeyFromHash(asset.blob.hash) ?? asset.blob.hash,
  };
}
