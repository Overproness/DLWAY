import type { DataSource, ParsedDataset } from "@/lib/dataHub/types";
import { useAccountStore } from "@/lib/account-store";
import { openCursorForSource } from "@/lib/dataHub/cursor";

export interface ResolvedDatasetSample {
  parsed: ParsedDataset;
  /** Real row count when known (cursor-backed); otherwise parsed.rows.length. */
  totalRows: number;
  sourceKind: "file" | "databaseQuery";
}

/** Fetches a sampled preview for a live-database-backed source via the studio API. */
export async function fetchDatabasePreview(
  connectionId: string,
  tableRef: unknown,
  limit: number,
): Promise<ParsedDataset> {
  const token = await useAccountStore.getState().getValidToken();
  if (!token) throw new Error("Sign in is required to fetch a database preview.");
  const response = await fetch(
    `/api/studio/database/connections/${connectionId}/preview`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ tableRef, limit, format: "json" }),
    },
  );
  if (!response.ok) throw new Error(`Preview request failed with ${response.status}`);
  return (await response.json()) as ParsedDataset;
}

/**
 * Resolves a Data Hub DataSource into a sampled {headers, rows} + real row count, handling all
 * three storage shapes (inline-ready, cursor-backed on OPFS, query-backed-but-unfetched
 * database source). Shared by useDatasetBridge and useAttachedDatasetsBridge (every Source node
 * on the PrepFlow canvas resolves through here), so this logic exists in one place instead of
 * being duplicated per consumer.
 */
export async function resolveDataSourceSample(
  source: DataSource,
  sampleSize = 5000,
): Promise<ResolvedDatasetSample | null> {
  const sourceKind = source.sourceKind ?? (source.queryBacked ? "databaseQuery" : "file");

  if (source.access === "cursor") {
    const cursor = await openCursorForSource(source);
    const rows = await cursor.getSampleRows(sampleSize);
    return { parsed: { headers: cursor.headers, rows }, totalRows: cursor.totalRows, sourceKind };
  }

  const parsed = source.parsed ?? { headers: source.headers ?? [], rows: source.rows ?? [] };
  if (parsed.headers.length && parsed.rows.length) {
    return { parsed, totalRows: parsed.rows.length, sourceKind };
  }

  if (source.queryBacked && source.connectionId && source.tableRef) {
    const dbParsed = await fetchDatabasePreview(source.connectionId, source.tableRef, sampleSize);
    return { parsed: dbParsed, totalRows: dbParsed.rows.length, sourceKind };
  }

  return null;
}
