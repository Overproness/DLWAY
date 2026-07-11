// lib/dataHub/cursor.ts

import { parseDelimitedRows } from "./parse/csv";
import { parseJSONLRows } from "./parse/jsonl";
import { getBlob } from "./storage";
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
  const file = await getBlob(blobKey);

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
