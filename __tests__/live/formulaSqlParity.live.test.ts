// Opt-in: a formula must give the same cell whether the JavaScript engine works it out (the preview, and any table small enough to run in the tab) or DuckDB does
// (what Apply runs on a large table). Run on a REAL DuckDB (DLWAY_LIVE_DUCKDB=wasm) over a table full of awkward values: numbers written as text, Yes/No words, empty
// and blank cells, thousands commas, hex and underscores that only look like numbers, decimals that round differently in binary, non-ASCII letters.
//
// Two parts: a fixed list of formulas (every translated function and operator at least once), and a seeded generator of random formulas, so a mismatch names the
// exact formula and row. A formula the translator declines is counted and skipped; that is its documented right. What it does translate must match.
import fs from "node:fs";
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { evaluateFormulaColumn } from "../../lib/ml/preprocessing/expressionEngine";
import { columnFromDuckType, formulaToSql, type SqlColumn } from "../../lib/formula/sql";
import { quoteLiteral } from "../../lib/dataHub/engine/sql";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

import { FIXED, buildRows, dataFrame, generator, type Row } from "../helpers/formulaFuzz";

// ---- the table --------------------------------------------------------------------------------------------------------------------------------

async function loadTable(engine: EngineHandle, rows: Row[]): Promise<string> {
  const table = `fz_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${table} (id INTEGER, n DOUBLE, i INTEGER, b BOOLEAN, t VARCHAR, a VARCHAR, u VARCHAR, d VARCHAR, e VARCHAR)`);
  const lit = (v: unknown) => (v === null ? "NULL" : typeof v === "string" ? quoteLiteral(v) : typeof v === "boolean" ? String(v) : `CAST(${quoteLiteral(String(v))} AS DOUBLE)`);
  for (let from = 0; from < rows.length; from += 120) {
    const chunk = rows.slice(from, from + 120);
    await engine.query(`INSERT INTO ${table} VALUES ${chunk.map((r) => `(${r.id}, ${lit(r.n)}, ${r.i === null ? "NULL" : r.i}, ${lit(r.b)}, ${lit(r.t)}, ${lit(r.a)}, ${lit(r.u)}, ${lit(r.d)}, ${lit(r.e)})`).join(", ")}`);
  }
  return table;
}

// ---- comparing one formula --------------------------------------------------------------------------------------------------------------------

interface Context {
  engine: EngineHandle;
  table: string;
  columns: Record<string, SqlColumn>;
  rows: Row[];
  df: DataFrame;
  nonAscii: Set<string>;
}

type Outcome = { status: "same" } | { status: "declined"; reason: string } | { status: "different"; detail: string };

const same = (a: unknown, b: unknown, tolerance: number): boolean => {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  if (typeof a === "number" && typeof b === "number") {
    if (a === b) return true;
    if (tolerance === 0) return false;
    return Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
  }
  return a === b;
};

async function compare(ctx: Context, formula: string, tolerance = 0): Promise<Outcome> {
  const translated = formulaToSql(formula, ctx.columns, { rowOrder: "_rn" });
  if (!translated.ok) return { status: "declined", reason: translated.reason };
  // The folder checks these columns with one query; the test does the same from the table it built.
  if (translated.asciiOnly.some((column) => ctx.nonAscii.has(column))) return { status: "declined", reason: "non-ASCII text" };
  const js = evaluateFormulaColumn(ctx.df, formula);
  if (js.error) return { status: "different", detail: `JavaScript failed: ${js.error}` };
  let sql: unknown[];
  try {
    // The rows are numbered in the table's own order (the order they were inserted in), as the folder does, and read back in it.
    const result = await ctx.engine.query(`SELECT (${translated.sql}) AS v FROM (SELECT *, row_number() OVER () AS _rn FROM ${ctx.table}) ORDER BY _rn`);
    sql = result.rows.map((row) => row[0]);
  } catch (error) {
    return { status: "different", detail: `SQL failed: ${(error as Error).message.slice(0, 300)}\n${translated.sql.slice(0, 600)}` };
  }
  for (let r = 0; r < ctx.rows.length; r++) {
    const a = js.values[r];
    const b = sql[r];
    // JavaScript writes a text cell as a string, a number as a number; the SQL column has the type the translator reported.
    if (!same(a, b, tolerance)) {
      const row = ctx.rows[r];
      return { status: "different", detail: `row ${r} ${JSON.stringify(row)}\n  JS  = ${JSON.stringify(a)}\n  SQL = ${JSON.stringify(b)}\n  ${translated.sql.slice(0, 500)}` };
    }
  }
  const types = new Set(js.values.filter((v) => v !== null).map((v) => typeof v));
  const expected = translated.type === "number" ? "number" : translated.type === "boolean" ? "boolean" : "string";
  if (types.size > 0 && (types.size > 1 || !types.has(expected))) return { status: "different", detail: `JavaScript gave ${[...types].join("/")} but the translation says ${translated.type}` };
  return { status: "same" };
}

async function context(engine: EngineHandle): Promise<Context> {
  const rows = buildRows();
  const table = await loadTable(engine, rows);
  const described = await engine.query(`DESCRIBE SELECT * FROM ${table}`);
  const columns: Record<string, SqlColumn> = {};
  for (const [name, type] of described.rows) {
    const column = columnFromDuckType(String(type));
    if (column) columns[String(name)] = column;
  }
  const nonAscii = new Set<string>();
  for (const name of ["t", "a", "u"] as const) if (rows.some((r) => r[name] !== null && /[^\x00-\x7f]/.test(r[name] as string))) nonAscii.add(name);
  return { engine, table, columns, rows, df: dataFrame(rows), nonAscii };
}


// ---- the tests --------------------------------------------------------------------------------------------------------------------------------

describe.skipIf(!DUCKDB_ENABLED)("a formula gives the same cells as JavaScript and as SQL on a real DuckDB", { timeout: 900_000 }, () => {
  it("every translated function and operator, on awkward values", async () => {
    const engine = await realEngine();
    const ctx = await context(engine);
    const failures: string[] = [];
    let translated = 0;
    const declined: string[] = [];
    for (const { formula, tolerance } of FIXED) {
      if (!formula) continue;
      const outcome = await compare(ctx, formula, tolerance ?? 0);
      if (outcome.status === "different") failures.push(`${formula}\n  ${outcome.detail}`);
      else if (outcome.status === "declined") declined.push(`${formula}  (${outcome.reason})`);
      else translated++;
    }
    await engine.close();
    if (process.env.DLWAY_LIVE_LOG) fs.writeFileSync(process.env.DLWAY_LIVE_LOG, `fixed: translated ${translated}, declined ${declined.length}\n${declined.join("\n")}\n`);
    expect(failures.join("\n\n")).toBe("");
    expect(translated).toBeGreaterThan(FIXED.length * 0.8);
  });

  it("random formulas", async () => {
    const engine = await realEngine();
    const ctx = await context(engine);
    const next = generator(Number(process.env.DLWAY_FUZZ_SEED ?? 20260512));
    const count = Number(process.env.DLWAY_FUZZ_COUNT ?? 700);
    const failures: string[] = [];
    let translated = 0;
    let declined = 0;
    const reasons = new Map<string, number>();
    for (let i = 0; i < count && failures.length < 12; i++) {
      const formula = next();
      const outcome = await compare(ctx, formula);
      if (outcome.status === "different") failures.push(`${formula}\n  ${outcome.detail}`);
      else if (outcome.status === "declined") {
        declined++;
        reasons.set(outcome.reason, (reasons.get(outcome.reason) ?? 0) + 1);
      } else translated++;
    }
    await engine.close();
    if (process.env.DLWAY_LIVE_LOG) {
      const why = [...reasons].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `  ${n} x ${reason}`);
      fs.appendFileSync(process.env.DLWAY_LIVE_LOG, `random: translated ${translated}, declined ${declined}\n${why.join("\n")}\n`);
    }
    expect(failures.join("\n\n")).toBe("");
    expect(translated).toBeGreaterThan(count * 0.25);
  });
});
