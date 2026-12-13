// Shared by the live tests that hold a step's SQL (a folder, lib/dataHub/transform/fold*.ts) to the step in memory on a REAL DuckDB (DLWAY_LIVE_DUCKDB=wasm): a table made from rows,
// the step run both ways, and the two tables compared cell by cell (numbers to 1e-9 relative: the engine adds in its own order). `notes` compares what the step says about the run.
import { expect } from "vitest";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { foldStep } from "../../lib/dataHub/transform/compileSql";
import type { CellValue, ColumnType, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { arrowTypeToColumnType, engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import { readDate } from "../../lib/ml/preprocessing/transforms/datetime/extractDateParts";

export const lit = (v: CellValue): string =>
  v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : Number.isFinite(v) ? String(v) : `CAST('${String(v).replace("Infinity", "inf")}' AS DOUBLE)`;

export interface ColumnSpec {
  name: string;
  /** The DuckDB type the column is created with. */
  sql: string;
  /** The type the step in memory sees it as. */
  type: ColumnType;
}

export interface FoldTable {
  name: string;
  df: DataFrame;
}

/** A table of these rows (one cell per column, in order), as the engine holds it and as the steps in memory are given it (read back from the engine; `type` documents what they should be). */
export async function foldTable(engine: EngineHandle, columns: ColumnSpec[], rows: CellValue[][]): Promise<FoldTable> {
  const name = `fp_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} (${columns.map((c) => `"${c.name}" ${c.sql}`).join(", ")})`);
  if (rows.length > 0) await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  // The steps in memory are given what the page gets from the engine (a date as the engine reads it out, a decimal as a number), as loadVersionFrame hands it over.
  return { name, df: engineResultToDataFrame(await engine.query(`SELECT * FROM ${name}`)) };
}

export const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
export const step = (transformId: string, params: Record<string, unknown>, id = "s"): PipelineStep => ({ id, transformId, enabled: true, params });

export const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  if (a instanceof Date || b instanceof Date) return new Date(a as never).getTime() === new Date(b as never).getTime();
  return a === b;
};

export interface Both {
  folded: { sql: string; state?: Record<string, unknown>; notes?: string[]; assertionPassed?: boolean } | null;
  js: DataFrame;
  jsNotes: string[];
  jsAssertionPassed: boolean | undefined;
  /** What the step in memory learned. */
  jsState: unknown;
  sql: { columns: { name: string; type?: string }[]; rows: unknown[][]; rowCount: number } | null;
}

/** The step run in memory and folded onto the table and run in the engine. */
export async function both(engine: EngineHandle, t: FoldTable, transformId: string, params: Record<string, unknown>): Promise<Both> {
  const s = step(transformId, params);
  const from = `SELECT * FROM ${t.name}`;
  const typed = await foldTypedStep(s, from, engine);
  const folded = typed !== undefined ? typed : foldStep(from, s);
  const fitted = await PipelineRunner.fitTransform(pipelineOf([s]), t.df);
  const sql = folded ? await engine.query(folded.sql) : null;
  return { folded, js: fitted.df, jsNotes: fitted.stepNotes?.[s.id]?.messages ?? [], jsAssertionPassed: fitted.stepNotes?.[s.id]?.assertionPassed, jsState: fitted.pipeline.fittedStates[s.id]?.state, sql };
}

/** Two fitted states are the same: numbers to 1e-9 (a number the engine could not tell from the step's as NaN or an infinity too). Null when they are, else where they differ. */
export function sameState(a: unknown, b: unknown, path = ""): string | null {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
    for (let i = 0; i < a.length; i++) {
      const found = sameState(a[i], b[i], `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = (o: object) => Object.keys(o).filter((k) => (o as Record<string, unknown>)[k] !== undefined).sort();
    const [ka, kb] = [keys(a), keys(b)];
    if (JSON.stringify(ka) !== JSON.stringify(kb)) return `${path}: keys ${JSON.stringify(ka)} vs ${JSON.stringify(kb)}`;
    for (const k of ka) {
      const found = sameState((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (found) return found;
    }
    return null;
  }
  return same(a, b) ? null : `${path}: ${String(a)} vs ${String(b)}`;
}

/**
 * Two cells of a column of dates are the same when they are the same moment: the engine gives a count of milliseconds, and a step in memory may have written the date as text ("2024-01-05"), which the
 * steps read as the same moment (`readDate`). An empty cell is the same as an empty text.
 */
export const sameMoment = (a: unknown, b: unknown): boolean => {
  const [x, y] = [a, b].map((v) => (v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? null : readDate(v, true)));
  return x === y;
};

export function sameFrame(label: string, sql: { columns: { name: string; type?: string }[]; rows: unknown[][]; rowCount?: number }, js: DataFrame, opts: { textDates?: boolean } = {}): void {
  expect(sql.columns.map((c) => c.name), `${label}: columns`).toEqual(js.columns.map((c) => c.name));
  expect(sql.rows.length, `${label}: rows`).toBe(js.rowCount);
  js.columns.forEach((c, i) => {
    const dates = c.type === "datetime";
    // a column of dates is one in the engine too, with the same moments (`textDates`: a step whose own SQL writes its dates as text, the calendar of Generate date table, D-47)
    if (dates && !opts.textDates && sql.columns[i].type !== undefined) expect(arrowTypeToColumnType(sql.columns[i].type!), `${label}: ${c.name} is a column of dates`).toBe("datetime");
    c.values.forEach((v, r) => expect(dates ? sameMoment(sql.rows[r][i], v) : same(sql.rows[r][i], v), `${label}: ${c.name} row ${r}: SQL ${String(sql.rows[r][i])} vs JS ${String(v)}`).toBe(true));
  });
}

/** The step folds, and the table, its notes and its verdict are the step in memory's. */
export async function equalFold(engine: EngineHandle, t: FoldTable, transformId: string, params: Record<string, unknown>, label: string, opts: { notes?: boolean; state?: boolean; textDates?: boolean } = {}): Promise<Both> {
  const r = await both(engine, t, transformId, params);
  expect(r.folded, `${label}: folds`).not.toBeNull();
  sameFrame(label, r.sql!, r.js, { textDates: opts.textDates });
  if (opts.notes) {
    expect(r.folded!.notes, `${label}: notes`).toEqual(r.jsNotes);
    // the in-memory run notes only a check that failed
    expect(r.folded!.assertionPassed === false, `${label}: verdict`).toBe(r.jsAssertionPassed === false);
  }
  if (opts.state) expect(sameState(r.folded!.state, r.jsState), `${label}: what it learned`).toBeNull();
  return r;
}

/** The step does not fold (it stays in memory). */
export async function staysInMemory(engine: EngineHandle, t: FoldTable, transformId: string, params: Record<string, unknown>, label: string): Promise<void> {
  const s = step(transformId, params);
  const from = `SELECT * FROM ${t.name}`;
  const typed = await foldTypedStep(s, from, engine);
  const folded = typed !== undefined ? typed : foldStep(from, s);
  expect(folded, `${label}: stays in memory`).toBeNull();
}
