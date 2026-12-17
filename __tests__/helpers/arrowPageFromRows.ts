import type { ArrowPage, EngineQueryResult } from "@/lib/dataHub/engine/types";

/** A query result as the columnar page queryArrow gives, for stand-in engines that only produce rows. */
export function arrowPageFromRows(result: Pick<EngineQueryResult, "columns" | "rows"> & { rowCount?: number }): ArrowPage {
  const rowCount = result.rowCount ?? result.rows.length;
  return {
    rowCount,
    columns: result.columns.map((column, c) => ({
      name: column.name,
      type: column.type,
      length: rowCount,
      get: (row: number) => result.rows[row]?.[c] ?? null,
      isNull: (row: number) => (result.rows[row]?.[c] ?? null) === null,
    })),
  };
}
