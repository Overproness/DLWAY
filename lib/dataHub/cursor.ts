// lib/dataHub/cursor.ts

import { parseDelimitedRows } from "./parse/csv";
import { parseJSONLRows } from "./parse/jsonl";
import { getBlob } from "./storage";
import { getBlobByHash } from "./storage/opfs";
import { getActiveProject } from "@/lib/project-store";
import type { CursorDataSource, DataHubCell, RowIndex } from "./types";

export interface DatasetCursor {
  totalRows: number;
  headers: string[];
  /** Reads rows [start, end) without loading anything outside that window. */
  getRows(start: number, end: number): Promise<DataHubCell[][]>;
  /** Cheap, already-computed at index time. */
  getSampleRows(n: number): Promise<DataHubCell[][]>;
}

export async function openCursor(
  blobKey: string,
  headers: string[],
  index: RowIndex,
  parseRows: (text: string) => DataHubCell[][],
): Promise<DatasetCursor> {
  // blobKey holds either a real, chunk-3 per-project content hash (or a "legacy-<opfsKey>"
  // placeholder) for a dataset ingested since the cursor-mode wiring below, or — for anything
  // ingested before it — a literal flat OPFS key from the old, un-namespaced storage. Try the
  // per-project resolver first (it transparently handles both a real hash and a legacy-prefixed
  // one); a raw flat key doesn't match either shape there and resolves to null, so this falls
  // through to the old direct lookup with zero behavior change for any dataset created before
  // this. No new parameter needed — getActiveProject() is a plain, non-hook accessor already
  // used this way from other non-component lib files (toLegacyDataSource.ts, migrate.ts).
  const projectId = getActiveProject()?.id;
  const file = (projectId ? await getBlobByHash(projectId, blobKey) : null) ?? (await getBlob(blobKey));

  if (!file) throw new Error(`Dataset blob missing: ${blobKey}`);

  const getRows = async (start: number, end: number) => {
    const byteStart = index.offsets[start + 1] ?? 0;
    const byteEnd = index.offsets[end + 1] ?? file.size;
    const slice = file.slice(byteStart, byteEnd);
    const text = await slice.text();
    return parseRows(text);
    // const result = Papa.parse<string[]>(text, { skipEmptyLines: true });
    // return result.data.map((row) =>
    //   row.map((cell) => {
    //     const n = Number(cell);
    //     return isNaN(n) || cell === "" ? cell : n;
    //   }),
    // );
  };

  return {
    totalRows: index.totalRows,
    headers,
    getRows,
    getSampleRows: (n: number) => getRows(0, Math.min(n, index.totalRows)),
  };
}

export async function openCursorForSource(
  source: CursorDataSource,
): Promise<DatasetCursor> {
  const formatId = source.formatId ?? source.format ?? "csv";
  if (formatId === "jsonl") {
    return openCursor(source.blobKey, source.headers, source.rowIndex, (text) =>
      parseJSONLRows(text, source.headers),
    );
  }
  const delimiter = formatId === "tsv" ? "\t" : formatId === "psv" ? "|" : ",";
  return openCursor(source.blobKey, source.headers, source.rowIndex, (text) =>
    parseDelimitedRows(text, delimiter),
  );
}
