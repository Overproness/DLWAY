// Shared virtualized-grid contract. Lives outside datahub/ and PrepFlowPanel/ so both surfaces
// (and, later, the Transform window) can render the same component over different backends —
// a materialized DataFrame, a byte-seeking DatasetCursor, or (chunk 5+) a DuckDB query.

import type { CellValue, ColumnType } from "../../../lib/ml/preprocessing/types";

export type { CellValue };

export interface GridColumnQuality {
  /** Fraction of sampled/known values that are null, in [0, 1]. */
  nullFraction: number;
  /** Fraction of sampled/known values that are distinct, in [0, 1]. */
  distinctFraction: number;
}

export interface GridColumn {
  /** Stable identifier — matched against row cells by column index, not by this key. */
  key: string;
  label: string;
  type?: ColumnType;
  semanticType?: string;
  width?: number;
  pinned?: "left" | "right";
  quality?: GridColumnQuality;
  /** Set by a caller comparing this column set against an upstream one (e.g. PrepFlowGrid's
   *  before/after diff) — the grid itself never computes this. */
  diff?: "added" | "dropped" | "changed";
}

export interface GridPage {
  /** Absolute row index of rows[0]. */
  offset: number;
  rows: CellValue[][];
}

export interface GridSortKey {
  column: string;
  desc: boolean;
}

export type GridPredicateOp = "eq" | "neq" | "contains" | "gt" | "gte" | "lt" | "lte" | "isNull" | "notNull";

export interface GridPredicate {
  column: string;
  op: GridPredicateOp;
  value?: CellValue;
}

/**
 * A pluggable data backend for DataGrid. `sort`/`filter` return a NEW GridDataSource rather than
 * mutating in place — that's what lets each adapter express its own capability honestly:
 * dataFrameSource returns a source over a permutation index, engineSource (chunk 5+) one wrapping
 * different SQL, and cursorSource returns undefined so the column menu can show
 * "Sort requires Parquet conversion" instead of a control that silently does nothing.
 */
export interface GridDataSource {
  /** Cache key. Changing it invalidates every page cached against the previous source. */
  readonly id: string;
  /** -1 if unknown (e.g. a still-building cursor). */
  readonly totalRows: number;
  readonly columns: GridColumn[];
  getPage(offset: number, limit: number, signal?: AbortSignal): Promise<GridPage>;
  sort(keys: GridSortKey[]): GridDataSource | undefined;
  filter(predicate: GridPredicate): GridDataSource | undefined;
}
