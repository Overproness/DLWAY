// The engine the parity suites run on: the same DuckDB-WASM module the app runs in the browser (see __tests__/helpers/duckdbWasmNodeEngine.ts), with the Mini CSVs registered the
// way the Data Hub registers a CSV it has imported (`read_csv_auto('name')`, the CSV format's own reader), so every suite starts from what a person's dataset looks like to the tool.
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { quoteLiteral } from "../../../lib/dataHub/engine/sql";
import { engineResultToDataFrame } from "../../../lib/dataHub/transform/loadDatasetSource";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import { MINI_CSV, type MiniTable } from "../fixtures/globalmartMini";

export type Cell = string | number | boolean | null;

/** A fresh engine connection. Close it in afterAll. */
export function openEngine(): Promise<EngineHandle> {
  return wasmEngine();
}

/** What the Data Hub's CSV format reads a registered file with. */
export const csvReader = (file: string): string => `read_csv_auto(${quoteLiteral(file)})`;

/** Registers CSV text under a file name and returns the FROM-clause that reads it. */
export async function registerCsv(engine: EngineHandle, file: string, csv: string): Promise<string> {
  await engine.registerFile(file, new Blob([csv], { type: "text/csv" }));
  return csvReader(file);
}

/** Registers every Mini table (or the named ones) and returns their readers by table name. */
export async function loadMini(engine: EngineHandle, only?: MiniTable[]): Promise<Record<MiniTable, string>> {
  const out = {} as Record<MiniTable, string>;
  for (const name of (only ?? (Object.keys(MINI_CSV) as MiniTable[]))) out[name] = await registerCsv(engine, `mini_${name}.csv`, MINI_CSV[name]);
  return out;
}

/** The whole table as the DataFrame the JavaScript steps work on (what Transform's `loadFull` gives). */
export async function frameOf(engine: EngineHandle, fromSql: string): Promise<DataFrame> {
  return engineResultToDataFrame(await engine.query(`SELECT * FROM ${fromSql}`));
}

export async function query(engine: EngineHandle, sql: string): Promise<EngineQueryResult> {
  return engine.query(sql);
}

/** Rows of a query as objects keyed by column name. */
export async function rowsOf(engine: EngineHandle, sql: string): Promise<Record<string, Cell>[]> {
  const result = await engine.query(sql);
  return result.rows.map((row) => Object.fromEntries(result.columns.map((c, i) => [c.name, row[i] as Cell])));
}

/** One cell of a query that returns one row and one column. */
export async function scalar(engine: EngineHandle, sql: string): Promise<Cell> {
  return (await engine.query(sql)).rows[0]?.[0] as Cell;
}

/** A DataFrame as objects keyed by column name. */
export function frameRows(df: DataFrame): Record<string, Cell>[] {
  return Array.from({ length: df.rowCount }, (_, i) => Object.fromEntries(df.columns.map((c) => [c.name, c.values[i] as Cell])));
}

export function frameColumn(df: DataFrame, name: string): Cell[] {
  const column = df.columns.find((c) => c.name === name);
  if (!column) throw new Error(`No column "${name}" in [${df.columns.map((c) => c.name).join(", ")}]`);
  return column.values as Cell[];
}
