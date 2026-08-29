import type { CellValue, GridDataSource, GridPage } from "../types";

/** Wraps an already-in-memory headers/rows array (the shape most Data Hub preview surfaces
 *  already produce) as a GridDataSource. No sort/filter support — the array is a snapshot, not
 *  a live backend. */
export function arraySource(id: string, headers: string[], rows: CellValue[][]): GridDataSource {
  return {
    id,
    totalRows: rows.length,
    columns: headers.map((h) => ({ key: h, label: h })),
    async getPage(offset: number, limit: number): Promise<GridPage> {
      return { offset, rows: rows.slice(offset, offset + limit) };
    },
    sort() {
      return undefined;
    },
    filter() {
      return undefined;
    },
  };
}
