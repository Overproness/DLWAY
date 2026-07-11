import type { DataHubCell } from "../types";

export interface ParsedTable {
  headers: string[];
  rows: DataHubCell[][];
}

export interface ManifestRowInput {
  sample_id: string;
  media_ref: string;
  file_name: string;
  folder: string;
  size_bytes: number;
  [extra: string]: DataHubCell;
}

const BASE_HEADERS = ["sample_id", "media_ref", "file_name", "folder", "size_bytes"];

/** Normalizes media samples (one row per file) into the shared manifest table shape. */
export function buildManifestTable(rows: ManifestRowInput[], extraHeaders: string[] = []): ParsedTable {
  const headers = [...BASE_HEADERS, ...extraHeaders];
  const tableRows = rows.map((row) => headers.map((h) => row[h] ?? ""));
  return { headers, rows: tableRows };
}
