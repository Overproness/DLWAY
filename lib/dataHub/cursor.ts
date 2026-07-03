// lib/dataHub/cursor.ts

import type { DataHubCell } from "./types";
import type { RowIndex } from "./rowIndex";
import type { TableRef, DatabaseRowsResult } from "@/lib/database/types";
import { getBlob } from "./storage";
import type { CursorDataSource } from "./types";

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
  parseLine: (line: string) => DataHubCell[],
): Promise<DatasetCursor> {
  const file = await getBlob(blobKey);

  if (!file) throw new Error(`Dataset blob missing: ${blobKey}`);

  const getRows = async (start: number, end: number) => {
    const byteStart = index.offsets[start+1] ?? 0;
    const byteEnd = index.offsets[end+1] ?? file.size;
    const slice = file.slice(byteStart, byteEnd);
    const text = await slice.text();
    return text.split("\n").filter(Boolean).map(parseLine);
  };

  return {
    totalRows: index.totalRows,
    headers,
    getRows,
    getSampleRows: (n: number) => getRows(0, Math.min(n, index.totalRows)),
  };
}

export function openDatabaseCursor(
  connectionId: string,
  tableRef: TableRef,
  headers: string[],
  totalRows: number,
  databaseApi: <T>(url: string, init?: RequestInit) => Promise<T>,
): DatasetCursor {
  const getRows = async (start: number, end: number) => {
    const result = await databaseApi<DatabaseRowsResult>(
      `/api/studio/database/connections/${connectionId}/query-batch`,
      {
        method: "POST",
        body: JSON.stringify({ tableRef, offset: start, limit: end - start }),
      },
    );
    return result.rows;
  };

  return {
    totalRows,
    headers,
    getRows,
    getSampleRows: (n: number) => getRows(0, n),
  };
}

export async function openCursorForSource(
  source: CursorDataSource,
): Promise<DatasetCursor> {
  function splitCSVLine(line: string): string[] {
    const result: string[] = [];
    let inQuote = false;
    let current = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuote = !inQuote;
        continue;
      }
      if (ch === "," && !inQuote) {
        result.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    result.push(current.trim());
    return result;
  }

  // replace the default parseLine used in openCursorForSource:
  const parseLine = (line: string): (string | number)[] =>
    splitCSVLine(line).map((cell) => {
      const n = Number(cell);
      return isNaN(n) || cell === "" ? cell : n;
    });
  return openCursor(source.blobKey, source.headers, source.rowIndex, parseLine);
}
