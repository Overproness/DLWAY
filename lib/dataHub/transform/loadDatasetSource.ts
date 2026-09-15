// Resolves a Dataset id into a live DuckDB-backed source: a sample DataFrame for preview, a bare
// FROM-clause SQL reference, and a lazy loader for the full DataFrame. Shared by whoever mounts
// TransformWindow (loading the *primary* dataset) and by the secondary-dataset picker built for
// join/union (loading the *secondary* one) — both need the exact same resolution: dataset ->
// current version -> primary asset -> blob (preferring the parquet sidecar when one exists) ->
// register with the engine -> query. Nothing in product code needed this conversion before now,
// since TransformWindow was never mounted; EngineColumn's own doc comment already flags "not yet
// mapped onto ColumnType — callers needing that do it themselves" — this is that caller.

import { useDatasetStore } from "../store/datasetStore";
import { getBlobByHash } from "../storage/opfs";
import { getFormat } from "../formats/registry";
import type { EngineColumn, EngineHandle, EngineQueryResult } from "../engine/types";
import type { DataFrame, ColumnType } from "@/lib/ml/preprocessing/types";
import type { DatasetAsset } from "../model/types";

// Mirrors engine/profile.ts's own NUMERIC_TYPE_PREFIXES convention (Arrow.js class names, e.g.
// "Int64"/"Float64"/"Utf8"/"Bool" — not DuckDB SQL type names) for the numeric/boolean/datetime
// split; anything else (Utf8, etc.) defaults to string, which is safe for every non-numeric type
// this app's dataset formats actually produce.
export function arrowTypeToColumnType(type: string): ColumnType {
  if (type.startsWith("Bool")) return "boolean";
  if (type.startsWith("Date") || type.startsWith("Timestamp")) return "datetime";
  if (type.startsWith("Int") || type.startsWith("Uint")) return "int64";
  if (type.startsWith("Float") || type.startsWith("Decimal")) return "float64";
  return "string";
}

export function engineResultToDataFrame(result: EngineQueryResult): DataFrame {
  const columns = result.columns.map((col, ci) => ({
    name: col.name,
    type: arrowTypeToColumnType(col.type),
    values: result.rows.map((row) => row[ci] as DataFrame["columns"][number]["values"][number]),
  }));
  return { rowCount: result.rowCount, columns };
}

export interface LoadedDatasetSource {
  sampleDf: DataFrame;
  /** Bare FROM-clause reference (a duckdbReader(...) result) — never a full SELECT statement. */
  tableSql: string;
  loadFull: () => Promise<DataFrame>;
  /** The sample query's own .columns — real column names + Arrow-type-name strings (the same
   *  convention engine/profile.ts's own isNumericType check already uses), reused as-is by any
   *  caller needing a DuckDbProfileSource (lib/dataHub/profile/index.ts) built from this same
   *  resolved source, without a second LIMIT 0 probe query. */
  columns: EngineColumn[];
}

/** Returns null (never throws) when the dataset/version/asset can't be resolved, or when its
 *  format has no duckdbReader — the same "fall back gracefully" contract useDuckDbProfileSource.ts
 *  already established for the same class of lookup. */
export async function loadDatasetSource(
  projectId: string,
  datasetId: string,
  engine: EngineHandle,
  sampleRows: number,
): Promise<LoadedDatasetSource | null> {
  const store = useDatasetStore.getState();
  const dataset = store.datasets[datasetId];
  if (!dataset) return null;
  const version = store.versions[dataset.currentVersionId];
  if (!version || !version.primaryAssetPath) return null;
  const asset = await store.getAsset(version.treeId, version.primaryAssetPath);
  if (!asset) return null;

  const name = `dh-src-${datasetId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let tableSql: string;
  if (asset.remote) {
    // A Hugging Face dataset queried in place. Unlike the blob path, a failure here is worth
    // surfacing (expired token, unaccepted terms), so it throws instead of returning null.
    const [{ registerRemoteParquet }, { getHfToken }] = await Promise.all([import("@/lib/huggingface/remoteSource"), import("@/lib/huggingface/token")]);
    tableSql = await registerRemoteParquet(engine, asset.remote, name, { token: await getHfToken() });
  } else {
    const resolved = await registerBlobAsset(projectId, asset, engine, name);
    if (!resolved) return null;
    tableSql = resolved;
  }

  const sampleResult = await engine.query(`SELECT * FROM ${tableSql} LIMIT ${sampleRows}`);
  const sampleDf = engineResultToDataFrame(sampleResult);

  const loadFull = async (): Promise<DataFrame> => {
    const fullResult = await engine.query(`SELECT * FROM ${tableSql}`);
    return engineResultToDataFrame(fullResult);
  };

  return { sampleDf, tableSql, loadFull, columns: sampleResult.columns };
}

async function registerBlobAsset(projectId: string, asset: DatasetAsset, engine: EngineHandle, name: string): Promise<string | null> {
  // The parquet sidecar reads faster and is always DuckDB-native when present ("reads prefer
  // this" — DatasetAsset's own doc comment); fall back to the raw original blob otherwise.
  const blobRef = asset.parquet ?? asset.blob;
  if (!blobRef) return null;
  const file = await getBlobByHash(projectId, blobRef.hash);
  if (!file) return null;

  const formatId = asset.parquet ? "parquet" : asset.formatId;
  const duckdbReader = getFormat(formatId)?.duckdbReader;
  if (!duckdbReader) return null;

  await engine.registerFile(name, file);
  return duckdbReader(name);
}
