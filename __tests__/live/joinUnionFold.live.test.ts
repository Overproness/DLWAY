// Opt-in: Join and Append folded into SQL (lib/dataHub/transform/compileMultiInputSql.ts, what Apply runs when both tables are too large for memory) must give the same rows as the
// steps themselves, on a REAL DuckDB: every join kind and name-conflict rule, empty and repeated keys, two-column keys, text against numbers, and appending with mixed types.
// Compared as sets of rows (a database may return a join's rows in any order; the in-memory step has one). Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { join } from "../../lib/ml/preprocessing/transforms/combine/join";
import { union } from "../../lib/ml/preprocessing/transforms/combine/union";
import { foldJoin, foldUnion } from "../../lib/dataHub/transform/compileMultiInputSql";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import { quoteLiteral } from "../../lib/dataHub/engine/sql";
import type { ColumnType, DataFrame } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

type Cell = string | number | boolean | null;
interface Spec {
  columns: Record<string, { type: "VARCHAR" | "INTEGER" | "DOUBLE" | "BOOLEAN"; values: Cell[] }>;
}

async function load(engine: EngineHandle, spec: Spec): Promise<{ table: string; df: DataFrame }> {
  const table = `ju_${Math.random().toString(36).slice(2)}`;
  const names = Object.keys(spec.columns);
  const rowCount = spec.columns[names[0]].values.length;
  await engine.query(`CREATE TABLE ${table} (${names.map((n) => `"${n}" ${spec.columns[n].type}`).join(", ")})`);
  const lit = (v: Cell) => (v === null ? "NULL" : typeof v === "string" ? quoteLiteral(v) : String(v));
  if (rowCount > 0) await engine.query(`INSERT INTO ${table} VALUES ${Array.from({ length: rowCount }, (_, i) => `(${names.map((n) => lit(spec.columns[n].values[i])).join(", ")})`).join(", ")}`);
  const typeOf = (t: string): ColumnType => (t === "VARCHAR" ? "string" : t === "BOOLEAN" ? "boolean" : t === "INTEGER" ? "int64" : "float64");
  return { table, df: { rowCount, columns: names.map((n) => ({ name: n, type: typeOf(spec.columns[n].type), values: spec.columns[n].values })) } as DataFrame };
}

const rowsOf = (columns: string[], rows: unknown[][]): string[] => rows.map((r) => JSON.stringify(r.map((v) => (v === undefined || v === "" ? null : v)))).sort();
const jsRowsOf = (df: DataFrame): string[] => rowsOf(df.columns.map((c) => c.name), Array.from({ length: df.rowCount }, (_, i) => df.columns.map((c) => c.values[i])));

const left: Spec = {
  columns: {
    k: { type: "VARCHAR", values: ["a", "b", "c", "c", null, "", "A", " a", "e", "d"] },
    n: { type: "INTEGER", values: [1, 2, 3, 3, null, 5, 6, 7, 8, 9] },
    x: { type: "DOUBLE", values: [1.5, 2, null, 4, 5, 6, 7, 8, 9, 10] },
    shared: { type: "VARCHAR", values: ["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10"] },
  },
};
const right: Spec = {
  columns: {
    k: { type: "VARCHAR", values: ["c", "a", "a", "z", "e", "", null, "A", "b"] },
    n: { type: "INTEGER", values: [3, 1, 1, 9, 8, 5, null, 6, 99] },
    y: { type: "DOUBLE", values: [10, 20, 21, 30, 40, 50, 60, 70, 80] },
    shared: { type: "VARCHAR", values: ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"] },
  },
};

describe.skipIf(!DUCKDB_ENABLED)("Join and Append folded into SQL give the same rows as the steps", { timeout: 300_000 }, () => {
  it("every join kind and name-conflict rule, on text keys, number keys and two-column keys", async () => {
    const engine = await realEngine();
    const l = await load(engine, left);
    const r = await load(engine, right);
    let folded = 0;
    for (const keyPairs of [[{ left: "k", right: "k" }], [{ left: "n", right: "n" }], [{ left: "k", right: "k" }, { left: "n", right: "n" }], [{ left: "n", right: "y" }]]) {
      for (const joinType of ["inner", "left", "right", "outer", "anti_left", "anti_right"]) {
        for (const columnConflictResolution of ["suffix_both", "prefer_left", "prefer_right", "manual"]) {
          const params = { keyPairs, joinType, columnConflictResolution, manualRenames: { shared_left: "from_left" }, fuzzyMatch: false, fuzzyThreshold: 2, fuzzyMethod: "levenshtein" };
          const js = join.fitTransformMulti!([l.df, r.df], params as never).result.df;
          const sql = await foldJoin(params, `SELECT * FROM ${l.table}`, `SELECT * FROM ${r.table}`, engine);
          expect(sql, JSON.stringify(params)).not.toBeNull();
          const result = await engine.query(sql!.sql);
          expect(result.columns.map((c) => c.name), JSON.stringify(params)).toEqual(js.columns.map((c) => c.name));
          expect(rowsOf([], result.rows), JSON.stringify(params)).toEqual(jsRowsOf(js));
          folded++;
        }
      }
    }
    expect(folded).toBe(96);
    await engine.close();
  });

  it("a key pair SQL would compare differently stays in memory: text against numbers, and fuzzy matching", async () => {
    const engine = await realEngine();
    const l = await load(engine, left);
    const r = await load(engine, right);
    const base = { joinType: "inner", columnConflictResolution: "suffix_both", manualRenames: {}, fuzzyMatch: false };
    expect(await foldJoin({ ...base, keyPairs: [{ left: "k", right: "n" }] }, `SELECT * FROM ${l.table}`, `SELECT * FROM ${r.table}`, engine)).toBeNull();
    expect(await foldJoin({ ...base, keyPairs: [{ left: "n", right: "k" }] }, `SELECT * FROM ${l.table}`, `SELECT * FROM ${r.table}`, engine)).toBeNull();
    expect(await foldJoin({ ...base, keyPairs: [{ left: "k", right: "k" }], fuzzyMatch: true }, `SELECT * FROM ${l.table}`, `SELECT * FROM ${r.table}`, engine)).toBeNull();
    expect(await foldJoin({ ...base, keyPairs: [{ left: "k", right: "nope" }] }, `SELECT * FROM ${l.table}`, `SELECT * FROM ${r.table}`, engine)).toBeNull();
    expect(await foldJoin({ ...base, keyPairs: [] }, `SELECT * FROM ${l.table}`, `SELECT * FROM ${r.table}`, engine)).toBeNull();
    await engine.close();
  });

  it("number keys of different kinds (whole numbers against decimals) and true/false keys match as they do in memory", async () => {
    const engine = await realEngine();
    const a = await load(engine, { columns: { id: { type: "INTEGER", values: [1, 2, 3, null, 5] }, flag: { type: "BOOLEAN", values: [true, false, null, true, false] } } });
    const b = await load(engine, { columns: { id: { type: "DOUBLE", values: [1, 2.5, 3, null, 5.0] }, flag: { type: "BOOLEAN", values: [true, true, false, null, false] }, v: { type: "VARCHAR", values: ["p", "q", "r", "s", "t"] } } });
    for (const keyPairs of [[{ left: "id", right: "id" }], [{ left: "flag", right: "flag" }], [{ left: "id", right: "id" }, { left: "flag", right: "flag" }]]) {
      for (const joinType of ["inner", "left", "outer", "anti_left"]) {
        const params = { keyPairs, joinType, columnConflictResolution: "suffix_both", manualRenames: {}, fuzzyMatch: false };
        const js = join.fitTransformMulti!([a.df, b.df], params as never).result.df;
        const sql = await foldJoin(params, `SELECT * FROM ${a.table}`, `SELECT * FROM ${b.table}`, engine);
        expect(sql, JSON.stringify(params)).not.toBeNull();
        expect(rowsOf([], (await engine.query(sql!.sql)).rows), JSON.stringify(params)).toEqual(jsRowsOf(js));
      }
    }
    await engine.close();
  });

  it("keys that hold dates and timestamps match as they do in memory: a date against a timestamp at its midnight, timestamps to the microsecond, and no match on a blank", async () => {
    const engine = await realEngine();
    const suffix = Math.random().toString(36).slice(2);
    const [a, b] = [`jd_a_${suffix}`, `jd_b_${suffix}`];
    // the left holds DATEs (some blank) and microsecond TIMESTAMPs; the right holds TIMESTAMPs at midnight, DATEs, millisecond and second timestamps, repeated and blank keys
    await engine.query(`CREATE TABLE ${a} AS SELECT i AS id, CASE WHEN i % 9 = 4 THEN NULL ELSE DATE '2024-01-01' + CAST(i % 12 AS INTEGER) END AS day, CASE WHEN i % 7 = 3 THEN NULL ELSE TIMESTAMP '2024-03-05 10:00:00' + INTERVAL (i * 61) SECOND + INTERVAL (i % 3 * 100) MICROSECOND END AS ts FROM range(30) t(i)`);
    await engine.query(`CREATE TABLE ${b} AS SELECT 100 + i AS rid, TIMESTAMP '2024-01-01 00:00:00' + INTERVAL (i % 8) DAY AS midnight, CASE WHEN i % 6 = 5 THEN NULL ELSE DATE '2024-01-03' + CAST(i % 5 AS INTEGER) END AS day, CAST(TIMESTAMP '2024-03-05 10:00:00' + INTERVAL (i * 61) SECOND AS TIMESTAMP_MS) AS ts_ms, CAST(TIMESTAMP '2024-03-05 10:00:00' + INTERVAL (i * 122) SECOND AS TIMESTAMP_S) AS ts_s, 'r' || CAST(i AS VARCHAR) AS tag FROM range(24) t(i)`);
    const dfOf = async (table: string) => engineResultToDataFrame(await engine.query(`SELECT * FROM ${table}`));
    const [l, r] = [await dfOf(a), await dfOf(b)];
    let folded = 0;
    for (const keyPairs of [
      [{ left: "day", right: "day" }],
      [{ left: "day", right: "midnight" }],
      [{ left: "ts", right: "ts_ms" }],
      [{ left: "ts", right: "ts_s" }],
      [{ left: "day", right: "day" }, { left: "ts", right: "ts_ms" }],
    ]) {
      for (const joinType of ["inner", "left", "right", "outer", "anti_left", "anti_right"]) {
        const params = { keyPairs, joinType, columnConflictResolution: "suffix_both", manualRenames: {}, fuzzyMatch: false };
        const js = join.fitTransformMulti!([l, r], params as never).result.df;
        const sql = await foldJoin(params, `SELECT * FROM ${a}`, `SELECT * FROM ${b}`, engine);
        expect(sql, `folds: ${JSON.stringify(params)}`).not.toBeNull();
        const via = engineResultToDataFrame(await engine.query(sql!.sql));
        expect(via.columns.map((c) => c.name), JSON.stringify(params)).toEqual(js.columns.map((c) => c.name));
        expect(jsRowsOf(via), JSON.stringify(params)).toEqual(jsRowsOf(js));
        folded++;
      }
    }
    expect(folded).toBe(30);
    // a date against text is still not folded: the step decides by the text the cells show
    await engine.query(`CREATE TABLE ${a}_t AS SELECT CAST(DATE '2024-01-01' + CAST(i AS INTEGER) AS VARCHAR) AS day FROM range(3) t(i)`);
    expect(await foldJoin({ keyPairs: [{ left: "day", right: "day" }], joinType: "inner", fuzzyMatch: false }, `SELECT * FROM ${a}`, `SELECT * FROM ${a}_t`, engine)).toBeNull();
    await engine.close();
  });

  it("append by name and by position, with different columns, widths and types", async () => {
    const engine = await realEngine();
    const a = await load(engine, { columns: { id: { type: "INTEGER", values: [1, 2, null] }, name: { type: "VARCHAR", values: ["Ann", null, "Cy"] }, score: { type: "INTEGER", values: [10, 20, 30] } } });
    const wider = await load(engine, { columns: { id: { type: "DOUBLE", values: [4.5, 5] }, name: { type: "VARCHAR", values: ["Di", "Ed"] }, score: { type: "DOUBLE", values: [1.5, 2] }, extra: { type: "VARCHAR", values: ["x", "y"] } } });
    const swapped = await load(engine, { columns: { name: { type: "VARCHAR", values: ["Fay"] }, id: { type: "INTEGER", values: [9] } } });
    const textual = await load(engine, { columns: { id: { type: "VARCHAR", values: ["7", "eight"] }, name: { type: "VARCHAR", values: ["Gus", "Hal"] }, score: { type: "INTEGER", values: [1, 2] } } });
    let folded = 0;
    for (const [other, label] of [[wider, "wider"], [swapped, "swapped"], [textual, "textual"]] as const) {
      for (const columnAlignment of ["by_name", "by_position"]) {
        for (const schemaMismatchStrategy of ["fill_null", "error", "coerce_type"]) {
          const params = { columnAlignment, schemaMismatchStrategy, columnMappings: {} };
          const js = union.fitTransformMulti!([a.df, other.df], params as never).result.df;
          const sql = await foldUnion(params, `SELECT * FROM ${a.table}`, `SELECT * FROM ${other.table}`, engine);
          if (!sql) continue; // stays in memory: the exact reason is asserted below
          const result = await engine.query(sql.sql);
          expect(result.columns.map((c) => c.name), `${label} ${JSON.stringify(params)}`).toEqual(js.columns.map((c) => c.name));
          expect(rowsOf([], result.rows), `${label} ${JSON.stringify(params)}`).toEqual(jsRowsOf(js));
          folded++;
        }
      }
    }
    expect(folded).toBe(4); // wider and swapped, by name, unless the step is set to refuse a mismatch
    // widths differ by position, a text column under a number column, a column mapping: all stay in memory
    const sqlOf = (other: { table: string }, params: Record<string, unknown>) => foldUnion(params, `SELECT * FROM ${a.table}`, `SELECT * FROM ${other.table}`, engine);
    expect(await sqlOf(wider, { columnAlignment: "by_position", schemaMismatchStrategy: "fill_null", columnMappings: {} })).toBeNull();
    expect(await sqlOf(textual, { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: {} })).toBeNull();
    expect(await sqlOf(swapped, { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: { 1: { id: "name" } } })).toBeNull();
    await engine.close();
  });
});
