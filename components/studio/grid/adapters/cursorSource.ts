import type { DatasetCursor } from "../../../../lib/dataHub/cursor";
import type { GridDataSource, GridPage } from "../types";

/**
 * Wraps a byte-seeking DatasetCursor (lib/dataHub/cursor.ts) as a GridDataSource. Works day one
 * for any cursor-backed Data Hub file — no Parquet conversion required. Sort/filter aren't
 * expressible without reading the whole file, so both report unsupported (return undefined)
 * rather than silently no-op'ing; the grid's column menu is expected to read that as "requires
 * Parquet conversion" once the DuckDB engine (chunk 5) exists.
 */
export function cursorSource(id: string, cursor: DatasetCursor): GridDataSource {
  return {
    id,
    totalRows: cursor.totalRows,
    columns: cursor.headers.map((h) => ({ key: h, label: h })),
    async getPage(offset: number, limit: number, signal?: AbortSignal): Promise<GridPage> {
      const end = Math.min(offset + limit, cursor.totalRows);
      const rows = await cursor.getRows(offset, end);
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return { offset, rows };
    },
    sort() {
      return undefined;
    },
    filter() {
      return undefined;
    },
  };
}
