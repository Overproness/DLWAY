// The read-side counterpart to migrate.ts — reconstructs the old flat DataSource shape (still
// what app/studio/page.tsx's DataRegistry and every downstream consumer — DataHub, PrepFlow,
// Dashboard, ModelBuilder, FineTune — expects) from a Dataset + its current DatasetVersion +
// primary DatasetAsset.
//
// This replaces app/studio/page.tsx's old dataSourceFromAsset for the async-catch-up path.
// The key improvement over that function isn't performance (it still reads the same OPFS
// blobs today, since chunk 3's real per-project/content-addressed storage doesn't exist yet)
// — it's correctness: every field here is read off a properly-typed struct field that
// migrate.ts populated, not a hand-maintained allowlist that could silently drift out of sync
// with DataSource's own fields as they evolved (which is exactly what happened to
// dataSourceFromAsset's legacy branch — see the plan's chunk 2 notes).

import { getBlob } from "@/lib/dataHub/storage";
import type { DataSource } from "@/lib/dataHub/types";
import type { Dataset, DatasetVersion } from "./types";
import { legacyBlobKeyFromHash } from "./migrate";
import { useDatasetStore } from "../store/datasetStore";

async function readJsonBlob<T>(opfsKey: string): Promise<T | null> {
  const blob = await getBlob(opfsKey);
  if (!blob) return null;
  try {
    return JSON.parse(await blob.text()) as T;
  } catch {
    return null;
  }
}

function toLegacyOrigin(origin: Dataset["origin"]): DataSource["origin"] {
  if (origin === "kaggle_import") return "kaggle_import";
  if (origin === "transform" || origin === "preprocessing_output") return "preprocessing_output";
  return undefined; // "data_hub" | "database" — both default to the back-compat-undefined case
}

/**
 * Resolves a Dataset's current version into the old flat DataSource shape. Returns null when
 * the version has no primary asset yet (still building), the primary asset row is missing, or
 * its blob can't be resolved (a real — not legacy-placeholder — hash isn't readable until
 * chunk 3's OPFS restructure lands).
 */
export async function datasetToDataSource(dataset: Dataset, version: DatasetVersion): Promise<DataSource | null> {
  if (!version.primaryAssetPath) return null;
  const asset = await useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath);
  if (!asset || !asset.blob) return null;

  const base = {
    id: dataset.id,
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
  };

  if (asset.rowIndex) {
    const rowIndexKey = legacyBlobKeyFromHash(asset.rowIndex.hash);
    const blobKey = legacyBlobKeyFromHash(asset.blob.hash);
    if (!rowIndexKey || !blobKey) return null; // not resolvable until chunk 3
    const rowIndex = await readJsonBlob<{ offsets: number[]; totalRows: number }>(rowIndexKey);
    if (!rowIndex) return null;
    return {
      ...base,
      access: "cursor",
      headers: asset.headers ?? asset.schema?.columns.map((c) => c.name) ?? [],
      blobKey,
      rowIndexKey,
      rowIndex,
      totalRows: version.stats.rowCount ?? rowIndex.totalRows,
    };
  }

  const blobKey = legacyBlobKeyFromHash(asset.blob.hash);
  if (!blobKey) return null; // not resolvable until chunk 3
  const payload = await readJsonBlob<{ headers?: unknown; rows?: unknown }>(blobKey);
  if (!payload) return null;

  const headers = Array.isArray(payload.headers)
    ? payload.headers.filter((h): h is string => typeof h === "string")
    : (asset.headers ?? []);
  const rows = Array.isArray(payload.rows) ? (payload.rows as (string | number)[][]) : [];
  if (!headers.length) return null;

  const records: Record<string, string | number>[] = rows.map((row) => {
    const record: Record<string, string | number> = {};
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
    blobKey,
  };
}
