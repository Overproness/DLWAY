// Dispatches between the DuckDB-backed profiler (lib/dataHub/engine/profile.ts) and the original
// JS one (lib/dataHub/eda.ts) — both produce the same ColumnProfile[] shape, so callers and
// EDAPanel.tsx don't need to know which one ran. Which branch a given dataset should take (has a
// Parquet asset vs. inline preview array) is a decision that belongs to whatever wires this into
// a live dataset — not yet wired, since nothing produces a Parquet asset in the live app yet
// (chunk 5's engine isn't hooked into ingest). Both source shapes are accepted explicitly instead
// so this dispatcher is usable the moment that wiring lands, without changing its own signature.

import type { ColumnProfile } from "../eda";
import { profileTable } from "../eda";
import { profileTableSql } from "../engine/profile";
import type { EngineColumn, EngineHandle } from "../engine/types";
import type { DataHubCell } from "../types";
import { profileTypedTable } from "./localTable";

export interface DuckDbProfileSource {
  kind: "duckdb";
  engine: EngineHandle;
  /** FROM-clause table reference — a duckdbReader(...) expression or a real table name. */
  tableSql: string;
  columns: EngineColumn[];
}

export interface JsProfileSource {
  kind: "js";
  headers: string[];
  rows: DataHubCell[][];
  /** Known types and complete rows: use full-table, SQL-compatible statistics. */
  columns?: EngineColumn[];
}

export type ProfileSource = DuckDbProfileSource | JsProfileSource;

export async function profileDataset(source: ProfileSource): Promise<ColumnProfile[]> {
  if (source.kind === "duckdb") {
    return profileTableSql(source.engine, source.tableSql, source.columns);
  }
  return source.columns ? profileTypedTable(source.headers, source.rows, source.columns) : profileTable(source.headers, source.rows);
}
