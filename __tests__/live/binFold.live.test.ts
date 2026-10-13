// Opt-in: the Bin tool folded into SQL (lib/dataHub/transform/foldBin.ts, what Apply runs on a table too large for memory) must give the same bins as the tool itself, on a REAL
// DuckDB: every method, label style, start and size, numbers written as text, empty cells, ties. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { bin } from "../../lib/ml/preprocessing/transforms/cleaning/bin";
import { foldBin } from "../../lib/dataHub/transform/foldBin";
import { quoteLiteral } from "../../lib/dataHub/engine/sql";
import type { DataFrame, PipelineStep } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Row {
  id: number;
  tenure: number | null;
  price: number | null;
  score: number | null;
  text: string | null;
  flag: boolean | null;
}

function rows(seed: number, count: number): Row[] {
  const rand = mulberry32(seed);
  const out: Row[] = [];
  for (let id = 0; id < count; id++) {
    const empty = () => rand() < 0.08;
    const tenure = empty() ? null : Math.floor(rand() * 73); // whole numbers 0-72, many ties
    const price = empty() ? null : Math.round((rand() * 140 - 20) * 100) / 100; // two decimals, some negative
    const score = empty() ? null : rand() < 0.2 ? 5 : Math.round(rand() * 1e6) / 1e5; // ties on 5, five decimals
    const textual = rand() < 0.1 ? "n/a" : rand() < 0.08 ? null : rand() < 0.15 ? ` ${Math.floor(rand() * 50)} ` : rand() < 0.1 ? `${Math.floor(rand() * 9)},${String(Math.floor(rand() * 999)).padStart(3, "0")}` : String(Math.round(rand() * 400) / 4);
    out.push({ id, tenure, price, score, text: textual, flag: rand() < 0.5 ? true : rand() < 0.5 ? false : null });
  }
  return out;
}

async function load(engine: EngineHandle, data: Row[]): Promise<{ table: string; df: DataFrame }> {
  const table = `bf_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${table} (id INTEGER, tenure INTEGER, price DOUBLE, score DOUBLE, text VARCHAR, flag BOOLEAN)`);
  const lit = (v: unknown) => (v === null ? "NULL" : typeof v === "string" ? quoteLiteral(v) : String(v));
  await engine.query(`INSERT INTO ${table} VALUES ${data.map((r) => `(${r.id}, ${lit(r.tenure)}, ${lit(r.price)}, ${lit(r.score)}, ${lit(r.text)}, ${lit(r.flag)})`).join(", ")}`);
  const col = (name: keyof Row, type: "int64" | "float64" | "string" | "boolean") => ({ name, type, values: data.map((r) => r[name]) });
  return { table, df: { rowCount: data.length, columns: [col("id", "int64"), col("tenure", "int64"), col("price", "float64"), col("score", "float64"), col("text", "string"), col("flag", "boolean")] } as DataFrame };
}

async function both(engine: EngineHandle, table: string, df: DataFrame, params: Record<string, unknown>) {
  const js = bin.fitTransform(df, params as never).result.df;
  const step: PipelineStep = { id: "s", transformId: "bin", enabled: true, params };
  const folded = await foldBin(step, `SELECT * FROM ${table}`, engine);
  if (!folded) return { js, sql: null };
  const result = await engine.query(folded.sql);
  return { js, sql: result };
}

function expectSame(js: DataFrame, sql: { columns: { name: string }[]; rows: unknown[][] }, label: string) {
  expect(sql.columns.map((c) => c.name), `${label}: columns`).toEqual(js.columns.map((c) => c.name));
  js.columns.forEach((c, i) => {
    for (let r = 0; r < js.rowCount; r++) {
      const expected = c.values[r] === undefined ? null : c.values[r];
      const actual = sql.rows[r][i];
      if (actual !== expected) throw new Error(`${label}: column ${c.name} row ${r}: JavaScript ${JSON.stringify(expected)}, SQL ${JSON.stringify(actual)}`);
    }
  });
}

describe.skipIf(!DUCKDB_ENABLED)("Bin folded into SQL gives the same bins as the tool", { timeout: 300_000 }, () => {
  it("by size: every start, size, label style and result, over whole numbers, decimals and numbers written as text", async () => {
    const engine = await realEngine();
    const { table, df } = await load(engine, rows(7, 400));
    let folded = 0;
    let turn = 0;
    for (const columns of [["tenure"], ["price"], ["score"], ["text"], ["tenure", "price", "score", "text"]]) {
      for (const binSize of [6, 10, 0.5, 2.5, 0.3, 7, 0.1, 25]) {
        for (const start of [undefined, null, 0, 3, -2.5, -20]) {
          for (const [returnType, labelStyle] of [["integer", undefined], ["label", "range"], ["label", "to"], ["label", "start"], ["label", "numbered"]] as const) {
            for (const outputMode of ["new", "replace"] as const) {
              if (turn++ % 5 >= 2) continue; // two in five of the grid keeps the run short; the data and the choice are fixed
              const params = { method: "size", binSize, start, columns, returnType, labelStyle, outputMode, bins: 5 };
              const { js, sql } = await both(engine, table, df, params);
              if (!sql) continue;
              expectSame(js, sql, JSON.stringify(params));
              folded++;
            }
          }
        }
      }
    }
    expect(folded).toBeGreaterThan(300);
    await engine.close();
  });

  it("by number of bins, equal width and equal count, with every label style and custom labels", async () => {
    const engine = await realEngine();
    const { table, df } = await load(engine, rows(11, 500));
    let folded = 0;
    for (const method of ["equiwidth", "equidepth"] as const) {
      for (const columns of [["tenure"], ["price"], ["score"], ["text"], []]) {
        for (const bins of [2, 3, 4, 5, 10, 37]) {
          for (const [returnType, labelStyle] of [["integer", undefined], ["label", "range"], ["label", "to"], ["label", "start"], ["label", "numbered"]] as const) {
            for (const outputMode of ["new", "replace"] as const) {
              const labels = returnType === "label" && labelStyle === "numbered" && bins === 4 ? ["low", "mid", "high", "top"] : undefined;
              const params = { method, bins, columns, returnType, labelStyle, outputMode, labels };
              const { js, sql } = await both(engine, table, df, params);
              if (!sql) continue;
              expectSame(js, sql, JSON.stringify(params));
              folded++;
            }
          }
        }
      }
    }
    expect(folded).toBeGreaterThan(300);
    await engine.close();
  });

  it("leaves a column with no numbers alone, skips a name that is not there, and refuses what it cannot do exactly", async () => {
    const engine = await realEngine();
    const { table, df } = await load(engine, rows(3, 50));
    const empty = await both(engine, table, df, { method: "size", binSize: 10, columns: ["flag", "nope"], returnType: "label", labelStyle: "range", outputMode: "new" });
    expect(empty.sql).not.toBeNull();
    expectSame(empty.js, empty.sql!, "no numbers");
    // a size too small to tell bins apart, and a table whose bins would run to thousands
    expect((await both(engine, table, df, { method: "size", binSize: 1e-9, columns: ["price"], returnType: "label" })).sql).toBeNull();
    expect((await both(engine, table, df, { method: "size", binSize: 0.001, columns: ["price"], returnType: "label", labelStyle: "to" })).sql).toBeNull();
    await engine.close();
  });
});
