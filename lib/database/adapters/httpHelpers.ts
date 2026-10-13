import type { ColumnMeta } from "../types";

/**
 * Navigates a dot-path into a JSON response to find the record array (e.g.
 * "data.items" for `{data: {items: [...]}}`). An empty/undefined path means
 * the response body itself is expected to be the array.
 */
export function extractRecordsAtPath(json: unknown, path?: string): Record<string, unknown>[] {
  let cursor: unknown = json;
  const segments = (path || "").split(".").filter(Boolean);
  for (const segment of segments) {
    if (cursor == null || typeof cursor !== "object") {
      throw new Error(`Records path "${path}" not found in response (stopped at "${segment}").`);
    }
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  if (!Array.isArray(cursor)) {
    throw new Error(
      path
        ? `Records path "${path}" did not resolve to an array.`
        : "Response body is not a JSON array, set a records path.",
    );
  }
  return cursor as Record<string, unknown>[];
}

export type HttpPaginationStrategy = "none" | "offset" | "page";

export interface PaginationParams {
  strategy: HttpPaginationStrategy;
  pageParam?: string;
  limitParam?: string;
  limit: number;
  offset: number;
}

/** Adds offset/limit or page/pageSize query params for the given pagination strategy. */
export function buildPaginatedUrl(baseUrl: string, params: PaginationParams): string {
  const url = new URL(baseUrl);
  if (params.strategy === "none") return url.toString();

  const limitParam = params.limitParam || "limit";
  url.searchParams.set(limitParam, String(params.limit));

  if (params.strategy === "offset") {
    const pageParam = params.pageParam || "offset";
    url.searchParams.set(pageParam, String(params.offset));
  } else if (params.strategy === "page") {
    const pageParam = params.pageParam || "page";
    const pageNumber = Math.floor(params.offset / Math.max(1, params.limit)) + 1;
    url.searchParams.set(pageParam, String(pageNumber));
  }
  return url.toString();
}

function flattenValue(value: unknown): string | number {
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/** Flattens a heterogeneous list of JSON records into a shared column set (union of top-level keys). */
export function recordsToRows(
  records: Record<string, unknown>[],
): { columns: ColumnMeta[]; rows: Record<string, string | number>[] } {
  const keys = Array.from(new Set(records.flatMap((record) => Object.keys(record))));
  const columns: ColumnMeta[] = keys.map((key, index) => ({
    name: key,
    type: records.some((r) => r[key] != null && typeof r[key] === "object") ? "object" : "mixed",
    ordinal: index + 1,
  }));
  const rows = records.map((record) => {
    const row: Record<string, string | number> = {};
    for (const key of keys) row[key] = flattenValue(record[key]);
    return row;
  });
  return { columns, rows };
}
