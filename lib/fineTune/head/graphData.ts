// The data a head drawn as a graph trains on. The Model Builder's generated code reads a table; for a head on an encoder that table is the
// vectors the encoder made of the person's texts, one row each, with the class beside them: columns e0 … e383 and the label (and the
// data's own split column, when it has one, so a train / val partition still means what it said). The code that trains on it is the
// ordinary tabular code, which is why a head graph needs no generator of its own.
//
// Like the Fine-Tune head tuner it reads each text once, on the main thread, one at a time for a quantized encoder (see lib/ml/encoders.ts), and
// remembers the vectors for the session, so training again after a change to the layers does not embed anything.

import { headVectorColumns } from "@/components/studio/builder/hubGraph";
import { EncoderCancelled, loadEncoder, type EmbedProgress, type EncoderProgress, type EncoderSpec, type RuntimeFactory } from "@/lib/ml/encoders";
import type { ModelEncoderRef } from "@/lib/ml/modelArtifact";
import { isBlank } from "../rows";

/** The same limit the graph's problems state (hubGraph.ts's HEAD_GRAPH_MAX_ROWS), held here so the check is made where the rows are read. */
export const GRAPH_MAX_ROWS = 5_000;

export interface GraphDataset {
  name: string;
  headers: string[];
  records: Record<string, unknown>[];
  /** The same rows as arrays; not read here (a dataset the builder holds has both). */
  rows?: unknown[][];
}

export interface EmbeddedGraphData {
  /** The table the generated code reads as hubData: the real dataset's name (so the model is linked to it), the vectors' columns, the label. */
  dataset: { name: string; headers: string[]; records: Record<string, string | number>[] };
  encoder: ModelEncoderRef;
  /** Rows kept. */
  rows: number;
  /** Rows left out for having no text or no label. */
  dropped: number;
  rowsPerSecond: number | null;
}

export type GraphPhase = ({ phase: "loading" } & EncoderProgress) | ({ phase: "reading" } & EmbedProgress);

export interface EmbedGraphInput {
  spec: EncoderSpec;
  dataset: GraphDataset;
  textColumn: string;
  labelColumn: string;
  signal?: AbortSignal;
  onPhase?: (phase: GraphPhase) => void;
  runtimeFactory?: RuntimeFactory;
}

export async function embedGraphRows(input: EmbedGraphInput): Promise<EmbeddedGraphData> {
  const { dataset, textColumn, labelColumn } = input;
  if (dataset.records.length > GRAPH_MAX_ROWS) throw new Error(`${dataset.name} has ${dataset.records.length.toLocaleString()} rows; a head drawn as a graph reads up to ${GRAPH_MAX_ROWS.toLocaleString()}.`);
  const splitColumn = dataset.headers.find((header) => header.trim().toLowerCase() === "split") ?? null;
  const usable = dataset.records.filter((record) => !isBlank(record[textColumn]) && String(record[textColumn]).trim() !== "" && !isBlank(record[labelColumn]) && String(record[labelColumn]).trim() !== "");
  const dropped = dataset.records.length - usable.length;
  if (usable.length === 0) throw new Error(`No row of ${dataset.name} has both a text in “${textColumn}” and a class in “${labelColumn}”.`);

  const loaded = await loadEncoder(input.spec, { onProgress: (info) => input.onPhase?.({ phase: "loading", ...info }), factory: input.runtimeFactory }).catch((cause) => {
    throw cause instanceof EncoderCancelled ? cause : new Error(`The encoder “${input.spec.modelId}” could not be loaded: ${cause instanceof Error ? cause.message : String(cause)} Check the connection, or choose another encoder.`);
  });
  let rowsPerSecond: number | null = null;
  const vectors = await loaded.embed(
    usable.map((record) => String(record[textColumn]).trim()),
    {
      signal: input.signal,
      onProgress: (progress) => {
        if (progress.rowsPerSecond > 0) rowsPerSecond = progress.rowsPerSecond;
        input.onPhase?.({ phase: "reading", ...progress });
      },
    },
  );

  const { dimension } = loaded.ref;
  const columns = headVectorColumns(dimension, labelColumn);
  const headers = [...columns, labelColumn, ...(splitColumn ? [splitColumn] : [])];
  const records = usable.map((record, row) => {
    const out: Record<string, string | number> = {};
    // Five decimals are more than a head can tell apart, and a table that goes into the code as text is as long as its digits.
    for (let d = 0; d < dimension; d++) out[columns[d]] = Math.round(vectors[row * dimension + d] * 1e5) / 1e5;
    out[labelColumn] = String(record[labelColumn]).trim();
    if (splitColumn) out[splitColumn] = String(record[splitColumn] ?? "");
    return out;
  });
  return { dataset: { name: dataset.name, headers, records }, encoder: loaded.ref, rows: records.length, dropped, rowsPerSecond };
}
