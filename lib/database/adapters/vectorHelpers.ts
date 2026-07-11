import type { ColumnMeta } from "../types";

export interface NormalizedVectorRow {
  id: string;
  metadata: Record<string, unknown>;
  embedding?: number[];
}

function flattenValue(value: unknown): string | number {
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/** Shared `id, <metadata columns>, embedding` row shape for every vector provider. */
export function vectorRowsToTable(
  points: NormalizedVectorRow[],
): { columns: ColumnMeta[]; rows: Record<string, string | number>[] } {
  const metadataKeys = Array.from(new Set(points.flatMap((p) => Object.keys(p.metadata || {}))));
  const columns: ColumnMeta[] = [
    { name: "id", type: "string", ordinal: 1 },
    ...metadataKeys.map((key, index) => ({ name: key, type: "mixed", ordinal: index + 2 })),
    { name: "embedding", type: "object", ordinal: metadataKeys.length + 2 },
  ];
  const rows = points.map((p) => {
    const row: Record<string, string | number> = { id: p.id };
    for (const key of metadataKeys) row[key] = flattenValue(p.metadata?.[key]);
    row.embedding = p.embedding ? JSON.stringify(p.embedding) : "";
    return row;
  });
  return { columns, rows };
}

// ---- Qdrant: POST /collections/{name}/points/scroll -----------------------
interface QdrantPoint {
  id: string | number;
  payload?: Record<string, unknown>;
  vector?: number[] | Record<string, number[]>;
}

export function qdrantPointsToRows(points: QdrantPoint[]): NormalizedVectorRow[] {
  return points.map((p) => ({
    id: String(p.id),
    metadata: p.payload || {},
    embedding: Array.isArray(p.vector) ? p.vector : undefined,
  }));
}

// ---- Chroma v2 "get" response: parallel arrays, not row objects -----------
interface ChromaGetResult {
  ids: string[];
  metadatas?: (Record<string, unknown> | null)[] | null;
  embeddings?: (number[] | null)[] | null;
}

export function chromaGetToRows(result: ChromaGetResult): NormalizedVectorRow[] {
  return result.ids.map((id, i) => ({
    id,
    metadata: result.metadatas?.[i] || {},
    embedding: result.embeddings?.[i] || undefined,
  }));
}

// ---- Pinecone: GET /vectors/list then GET /vectors/fetch ------------------
interface PineconeVector {
  id: string;
  values?: number[];
  metadata?: Record<string, unknown>;
}

export function pineconeFetchToRows(vectors: Record<string, PineconeVector>): NormalizedVectorRow[] {
  return Object.values(vectors).map((v) => ({
    id: v.id,
    metadata: v.metadata || {},
    embedding: v.values,
  }));
}
