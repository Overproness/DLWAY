// Opt-in: the DuckDB new-rows finder (data/newRowsSql.ts) against the JavaScript one (data/newRows.ts) over random inputs, on a REAL DuckDB (its Node build). Skipped unless DLWAY_LIVE_DUCKDB points at @duckdb/node-api's entry point — see __tests__/helpers/duckdbNodeEngine.ts.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { findNewRows } from "../../lib/pipelines/data/newRows";
import { findNewRowsInEngine } from "../../lib/pipelines/data/newRowsSql";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

type Cell = string | number | null;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const frameOf = (cols: string[], rows: Cell[][]): DataFrame => ({
  rowCount: rows.length,
  columns: cols.map((name, i) => ({ name, type: rows.every((row) => row[i] === null || typeof row[i] === "number") ? "float64" : "string", values: rows.map((row) => row[i]) })),
});
const literal = (v: Cell) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replaceAll("'", "''")}'`);

describe.skipIf(!DUCKDB_ENABLED)("the DuckDB new-rows finder equals the JavaScript one", { timeout: 180_000 }, () => {
  it("returns the same rows in the same order with the same counts over 400 random comparisons", async () => {
    const engine = await realEngine();
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed * 7919);
      const int = (n: number) => Math.floor(r() * n);
      const cell = (): Cell[] => [r() > 0.07 ? int(6) : null, r() > 0.07 ? `n${int(3)}` : null, int(4)];
      const previous: Cell[][] = Array.from({ length: int(12) }, cell);
      const current: Cell[][] = Array.from({ length: int(14) }, cell);
      const extra = r() > 0.75; // the newest data has a column the older lacked
      const dropped = r() > 0.85; // …or the older had one the newest lacks
      const curCols = ["id", "name", "score", ...(extra ? ["note"] : [])];
      const prevCols = ["id", "name", "score", ...(dropped ? ["old"] : [])];
      const curRows = current.map((row) => (extra ? [...row, `x${int(2)}`] : row));
      const prevRows = previous.map((row) => (dropped ? [...row, "o"] : row));
      const withKey = r() > 0.45;
      const options = { keyColumns: withKey ? ["id"] : [], includeChanged: withKey && r() > 0.4 };

      const js = findNewRows(frameOf(curCols, curRows), frameOf(prevCols, prevRows), options);

      await engine.query("DROP TABLE IF EXISTS cur_t");
      await engine.query("DROP TABLE IF EXISTS prev_t");
      // the older data keeps score as DOUBLE, the newest as INTEGER: they have to be read as one type to be compared
      await engine.query(`CREATE TABLE cur_t (id INTEGER, name VARCHAR, score INTEGER${extra ? ", note VARCHAR" : ""})`);
      await engine.query(`CREATE TABLE prev_t (id INTEGER, name VARCHAR, score DOUBLE${dropped ? ", old VARCHAR" : ""})`);
      for (const row of curRows) await engine.query(`INSERT INTO cur_t VALUES (${row.map(literal).join(", ")})`);
      for (const row of prevRows) await engine.query(`INSERT INTO prev_t VALUES (${row.map(literal).join(", ")})`);

      const sql = await findNewRowsInEngine({ engine, currentRef: "cur_t", previousRef: "prev_t", ...options });
      expect(sql.ok, `seed ${seed}`).toBe(js.ok);
      if (!js.ok || !sql.ok) continue;
      const out = await engine.query(sql.selectSql);
      const expected = js.indexes.map((i) => curRows[i]);
      expect(out.rows, `seed ${seed}: rows`).toEqual(expected);
      expect({ newCount: sql.newCount, changedCount: sql.changedCount, added: sql.added, removed: sql.removed }, `seed ${seed}: counts`).toEqual({ newCount: js.newCount, changedCount: js.changedCount, added: js.added, removed: js.removed });
      await sql.cleanup();
    }
  });

  it("refuses a key the data doesn't have, on either side", async () => {
    const engine = await realEngine();
    await engine.query("CREATE TABLE a1 (id INTEGER, v VARCHAR)");
    await engine.query("CREATE TABLE b1 (v VARCHAR)");
    expect(await findNewRowsInEngine({ engine, currentRef: "b1", previousRef: "a1", keyColumns: ["id"], includeChanged: false })).toEqual({ ok: false, message: "The key column \"id\" isn't in the newest data." });
    expect(await findNewRowsInEngine({ engine, currentRef: "a1", previousRef: "b1", keyColumns: ["id"], includeChanged: false })).toEqual({ ok: false, message: expect.stringContaining("wasn't in the data read last time") });
  });

  it("treats every row as new when the two versions share no column, and finds the new rows of a million-row table", async () => {
    const engine = await realEngine();
    await engine.query("CREATE TABLE s1 (a INTEGER)");
    await engine.query("INSERT INTO s1 VALUES (1), (2)");
    await engine.query("CREATE TABLE s2 (b INTEGER)");
    const none = await findNewRowsInEngine({ engine, currentRef: "s1", previousRef: "s2", keyColumns: [], includeChanged: false });
    expect(none.ok && none.newCount).toBe(2);

    await engine.query("CREATE TABLE m_prev AS SELECT i AS id, 'n' || (i % 7) AS name FROM range(0, 1000000) t(i)");
    await engine.query("CREATE TABLE m_cur AS SELECT i AS id, CASE WHEN i % 100 = 0 THEN 'changed' ELSE 'n' || (i % 7) END AS name FROM range(0, 1100000) t(i)");
    const started = Date.now();
    const big = await findNewRowsInEngine({ engine, currentRef: "m_cur", previousRef: "m_prev", keyColumns: ["id"], includeChanged: true });
    expect(big.ok).toBe(true);
    if (!big.ok) return;
    console.log(`1.1M vs 1M rows by key: ${Date.now() - started} ms; ${JSON.stringify({ n: big.newCount, c: big.changedCount })}`);
    expect(big.newCount).toBe(100_000);
    expect(big.changedCount).toBe(10_000);
    await big.cleanup();
  });
});
