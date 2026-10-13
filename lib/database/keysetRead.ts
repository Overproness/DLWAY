// One page of a table read in key order (and, for an incremental extract, only the rows past a watermark), the same for every SQL adapter: each
// supplies how to run a query; this decides what to ask. Returns null when the request wants neither, so the adapter reads the old way.

import { rowsFromRecords } from "./rows";
import { buildKeysetPage, buildUpperBoundQuery, keyOfRow, resolveKeyColumns, type BuiltQuery, type PagingDialect } from "./keysetPaging";
import type { AdapterPreviewOptions, DatabaseRowsResult, TableMeta } from "./types";

const quoteFor = (dialect: PagingDialect) => (dialect === "mysql" ? (n: string) => `\`${n.replaceAll("`", "``")}\`` : (n: string) => `"${n.replaceAll('"', '""')}"`);

/** The table's own spelling of a column the caller named, or an error that names it. */
function spelled(meta: TableMeta, column: string, what: string): string {
  const names = meta.columns?.map((c) => c.name);
  if (!names || names.length === 0) return column;
  const found = names.find((n) => n.toLowerCase() === column.toLowerCase());
  if (!found) throw new Error(`The table has no column “${column}” to ${what}.`);
  return found;
}

export async function readByKey(input: {
  dialect: PagingDialect;
  /** The table's name, already quoted for the dialect. */
  table: string;
  meta: TableMeta;
  options: AdapterPreviewOptions | undefined;
  limit: number;
  run: (query: BuiltQuery) => Promise<Record<string, unknown>[]>;
}): Promise<DatabaseRowsResult | null> {
  const { dialect, table, meta, options, limit, run } = input;
  const incrementalRequest = options?.incremental;
  // An incremental read is paged by key too: the filter alone says nothing about where a page ends.
  const keyset = options?.keyset ?? (incrementalRequest ? {} : undefined);
  if (!keyset) return null;

  const incremental = incrementalRequest ? { column: spelled(meta, incrementalRequest.column, "read new rows by"), since: incrementalRequest.since } : undefined;
  const resolved = resolveKeyColumns(keyset?.columns, meta.primaryKey, meta.columns?.map((c) => c.name));
  if (resolved && !resolved.ok) throw new Error(resolved.message);

  // No key to order by: the old way, still honouring the incremental filter (ordered by that column so pages are at least stable).
  if (!resolved) {
    if (!incremental) return null;
    const quote = quoteFor(dialect);
    const offset = Math.max(0, Math.floor(options?.offset ?? 0));
    const bounded = Math.max(1, Math.floor(limit));
    const where = incremental.since !== undefined ? ` where ${quote(incremental.column)} >= ${dialect === "postgres" ? "$1" : dialect === "mssql" ? "@p1" : "?"}` : "";
    const order = quote(incremental.column);
    const sql = dialect === "mssql" ? `select * from ${table}${where} order by ${order} offset ${offset} rows fetch next ${bounded} rows only` : `select * from ${table}${where} order by ${order} limit ${bounded} offset ${offset}`;
    const rows = await run({ sql, params: incremental.since !== undefined ? [incremental.since] : [] });
    const result = rowsFromRecords(rows, meta.columns, meta.rowCountEstimate, offset, bounded);
    result.paging = { consistency: "offset" };
    return result;
  }

  const keyColumns = resolved.columns;
  let upTo = keyset?.upTo;
  if (keyset && !keyset.after && !upTo) {
    const bound = await run(buildUpperBoundQuery({ dialect, table, keyColumns, incremental }));
    if (bound.length === 0) {
      // Nothing to read: say so as a finished reading, not as a page that might have a next one.
      const empty = rowsFromRecords([], meta.columns, meta.rowCountEstimate, 0, limit);
      empty.nextOffset = null;
      empty.paging = { consistency: "key", keyColumns, nextAfter: null, upTo: null };
      return empty;
    }
    const top = keyOfRow(bound[0], keyColumns);
    if (!top) throw new Error(`The key (${keyColumns.join(", ")}) has a value that can't be used to read in order, an empty or binary key. Choose a different key column.`);
    upTo = top;
  }

  const page = await run(buildKeysetPage({ dialect, table, keyColumns, limit, after: keyset?.after, upTo, incremental }));
  const result = rowsFromRecords(page, meta.columns, meta.rowCountEstimate, 0, limit);
  result.nextOffset = null;
  let nextAfter: ReturnType<typeof keyOfRow> = null;
  if (page.length >= limit) {
    nextAfter = keyOfRow(page[page.length - 1], keyColumns);
    if (!nextAfter) throw new Error(`The key (${keyColumns.join(", ")}) has a value that can't be used to read in order, an empty or binary key. Choose a different key column.`);
  }
  result.paging = { consistency: "key", keyColumns, nextAfter, upTo: upTo ?? null };
  return result;
}
