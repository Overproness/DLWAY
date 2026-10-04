// Opt-in: the DuckDB partition replacer (data/replacePartitionsSql.ts) against the JavaScript one (data/replacePartitions.ts) over random inputs, on a REAL DuckDB (its Node build). Skipped unless DLWAY_LIVE_DUCKDB points at @duckdb/node-api's entry point — see __tests__/helpers/duckdbNodeEngine.ts.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { replacePartitions } from "../../lib/pipelines/data/replacePartitions";
import { replacePartitionsInEngine } from "../../lib/pipelines/data/replacePartitionsSql";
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

describe.skipIf(!DUCKDB_ENABLED)("the DuckDB partition replacer equals the JavaScript one", { timeout: 180_000 }, () => {
  it("gives the same table, in the same order, with the same counts, over 400 random replacements", async () => {
    const engine = await realEngine();
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed * 104729);
      const int = (n: number) => Math.floor(r() * n);
      const hasExisting = r() > 0.12;
      const existing: Cell[][] | null = hasExisting ? Array.from({ length: int(16) }, () => [r() > 0.06 ? `p${int(5)}` : null, int(6), r() > 0.5 ? int(50) : int(50) + 0.5]) : null;
      const sameAsTable = hasExisting && existing!.length > 0 && r() > 0.7; // sometimes re-send exactly what one partition holds
      let incoming: Cell[][] = Array.from({ length: int(14) }, () => [`p${int(7)}`, int(6), int(50)]);
      if (sameAsTable) {
        const p = existing!.find((row) => row[0] !== null)?.[0] ?? "p0";
        incoming = existing!.filter((row) => row[0] === p).map((row) => [...row]);
      }
      if (r() > 0.93) incoming.push([null, 1, 1]); // an incoming row with no partition
      const extra = r() > 0.8;
      const incomingCols = ["part", "n", "score", ...(extra ? ["note"] : [])];
      const incomingRows = incoming.map((row) => (extra ? [...row, `x${int(2)}`] : row));

      const js = replacePartitions(existing ? frameOf(["part", "n", "score"], existing) : null, frameOf(incomingCols, incomingRows), "part");

      await engine.query("DROP TABLE IF EXISTS ex_t");
      await engine.query("DROP TABLE IF EXISTS in_t");
      if (existing) {
        await engine.query("CREATE TABLE ex_t (part VARCHAR, n INTEGER, score DOUBLE)");
        for (const row of existing) await engine.query(`INSERT INTO ex_t VALUES (${row.map(literal).join(", ")})`);
      }
      await engine.query(`CREATE TABLE in_t (part VARCHAR, n INTEGER, score ${sameAsTable ? "DOUBLE" : "INTEGER"}${extra ? ", note VARCHAR" : ""})`);
      for (const row of incomingRows) await engine.query(`INSERT INTO in_t VALUES (${row.map(literal).join(", ")})`);

      const sql = await replacePartitionsInEngine({ engine, existingRef: existing ? "ex_t" : null, incomingRef: "in_t", partitionColumn: "part" });
      expect(sql.ok, `seed ${seed}: ${js.ok ? "" : js.message} / ${sql.ok ? "" : sql.message}`).toBe(js.ok);
      if (!js.ok) {
        if (!sql.ok) expect(sql.message, `seed ${seed}`).toBe(js.message);
        continue;
      }
      if (!sql.ok) continue;
      const out = await engine.query(sql.selectSql);
      const jsRows = Array.from({ length: js.df.rowCount }, (_, i) => js.df.columns.map((col) => col.values[i] as Cell));
      if (JSON.stringify(out.rows) !== JSON.stringify(jsRows)) console.log("SEED", seed, JSON.stringify({ existing, incomingRows, sql: out.rows, js: jsRows }));
      expect(out.rows, `seed ${seed}: rows`).toEqual(jsRows);
      expect(sql.columns, `seed ${seed}: columns`).toEqual(js.df.columns.map((col) => col.name));
      expect({ replaced: sql.counts.replaced, added: sql.counts.added, rowsRemoved: sql.counts.rowsRemoved, rowsAdded: sql.counts.rowsAdded, rows: sql.counts.rows, addedColumns: sql.addedColumns, unchanged: sql.unchanged }, `seed ${seed}: counts`).toEqual({
        replaced: js.replaced, added: js.added, rowsRemoved: js.rowsRemoved, rowsAdded: js.rowsAdded, rows: js.df.rowCount, addedColumns: js.addedColumns, unchanged: js.unchanged,
      });
      await sql.cleanup();
    }
  });

  it("replaces a few partitions of a million-row table without touching the rest", async () => {
    const engine = await realEngine();
    await engine.query("CREATE TABLE big AS SELECT 'm' || (i % 50) AS part, i AS n FROM range(0, 1000000) t(i)");
    await engine.query("CREATE TABLE inc AS SELECT 'm' || (i % 3) AS part, -i AS n FROM range(0, 30000) t(i)");
    const started = Date.now();
    const sql = await replacePartitionsInEngine({ engine, existingRef: "big", incomingRef: "inc", partitionColumn: "part" });
    expect(sql.ok).toBe(true);
    if (!sql.ok) return;
    console.log(`1M table, 3 partitions replaced: ${Date.now() - started} ms; ${JSON.stringify(sql.counts)}`);
    expect(sql.counts.replaced).toBe(3);
    expect(sql.counts.added).toBe(0);
    expect(sql.counts.rows).toBe(1_000_000 - sql.counts.rowsRemoved + 30_000);
    const out = await engine.query(`SELECT count(*), sum(CASE WHEN n < 0 THEN 1 ELSE 0 END) FROM (${sql.selectSql})`);
    expect(Number(out.rows[0][0])).toBe(sql.counts.rows);
    expect(Number(out.rows[0][1])).toBe(30_000 - 1); // -0 is not negative
    await sql.cleanup();
  });
});
