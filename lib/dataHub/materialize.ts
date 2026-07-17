import type { DataFrame } from "../ml/preprocessing/types";
import type { DataHubCell, InlineDataSource } from "./types";
import { INLINE_SPILL_PREVIEW_ROWS, shouldSpillInline } from "./inlineSpill";
import { storeBlob } from "./storage";

function dfToParsed(df: DataFrame): { headers: string[]; rows: DataHubCell[][] } {
  const headers = df.columns.map((c) => c.name);
  const rows: DataHubCell[][] = [];
  for (let i = 0; i < df.rowCount; i++) {
    rows.push(df.columns.map((c) => {
      const v = c.values[i];
      return v == null ? "" : typeof v === "number" ? v : String(v);
    }));
  }
  return { headers, rows };
}

function toRecords(headers: string[], rows: DataHubCell[][]): Record<string, DataHubCell>[] {
  return rows.map((row) => {
    const rec: Record<string, DataHubCell> = {};
    headers.forEach((h, i) => { rec[h] = row[i]; });
    return rec;
  });
}

/** Appends "_v1", "_v2", … the first time `base` collides with an existing name — keeps prior
 *  materializations around instead of silently overwriting (PLAN 4.4). */
export function nextVersionedName(base: string, existingNames: string[]): string {
  const existing = new Set(existingNames);
  if (!existing.has(base)) return base;
  let v = 1;
  while (existing.has(`${base}_v${v}`)) v++;
  return `${base}_v${v}`;
}

/** Converts a preprocessing step's output DataFrame into a new Data Hub DataSource, persisting
 *  the full rows to OPFS the same way DataHub's own file-ingest path does (blobKey + inlineSpill
 *  for large outputs) — see DataHub.tsx::emitToRegistry for the pattern this mirrors. Tags the
 *  result `origin: "preprocessing_output"` (PLAN 4.2) so Data Hub / Model Builder can tell it
 *  apart from a directly-ingested source. Snapshot semantics: this is a one-time materialization
 *  of the step's current output, not a live view (PLAN 4.2 Option A — the recommended MVP).
 */
export async function materializeStepOutput(df: DataFrame, name: string): Promise<InlineDataSource> {
  const { headers, rows } = dfToParsed(df);
  const id = `prepflow-output-${crypto.randomUUID()}`;
  const blobKey = `dataset-${id}`;
  const blob = new Blob([JSON.stringify({ headers, rows })], { type: "application/json" });
  await storeBlob(blobKey, blob);
  const records = toRecords(headers, rows);

  const full: InlineDataSource = {
    access: "inline",
    id,
    name,
    headers,
    rows,
    records,
    parsed: { headers, rows },
    format: "derived",
    formatId: "derived",
    size: blob.size,
    blobKey,
    addedAt: Date.now(),
    origin: "preprocessing_output",
    sourceKind: "file",
  };

  if (!shouldSpillInline(headers, rows)) return full;

  const inlineSpillKey = `inline-spill-${id}`;
  await storeBlob(inlineSpillKey, new Blob([JSON.stringify({ headers, rows, records })], { type: "application/json" }));
  return {
    ...full,
    rows: rows.slice(0, INLINE_SPILL_PREVIEW_ROWS),
    records: records.slice(0, INLINE_SPILL_PREVIEW_ROWS),
    parsed: { headers, rows: rows.slice(0, INLINE_SPILL_PREVIEW_ROWS) },
    inlineSpillKey,
  };
}
