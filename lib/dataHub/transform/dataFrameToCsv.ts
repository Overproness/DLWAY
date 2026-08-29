// Pure, dependency-free. Serializes a PipelineRunner result back to bytes for storage when the
// JS-fallback execution path was taken (the SQL-folded path already produces Parquet directly
// via the engine). CSV, not Arrow IPC — every value type already has an obvious, lossless text
// form, and it keeps this file free of any Arrow dependency.

import type { DataFrame } from "../../ml/preprocessing/types";

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function dataFrameToCsv(df: DataFrame): string {
  const header = df.columns.map((c) => escapeCsvCell(c.name)).join(",");
  const lines = [header];
  for (let i = 0; i < df.rowCount; i++) {
    lines.push(df.columns.map((c) => escapeCsvCell(c.values[i])).join(","));
  }
  return lines.join("\n") + "\n";
}
