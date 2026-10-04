// Opt-in: the DuckDB merge of Upsert rows (data/upsertSql.ts) against the JavaScript merge (data/upsertRows.ts) over random inputs, on a REAL DuckDB (its Node build). Skipped unless DLWAY_LIVE_DUCKDB points at @duckdb/node-api's entry point — see __tests__/helpers/duckdbNodeEngine.ts.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { upsertRows } from "../../lib/pipelines/data/upsertRows";
import { upsertInEngine } from "../../lib/pipelines/data/upsertSql";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

type Cell = string | number | null;

// A small seeded generator, so a failure reproduces.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

interface Case {
  existing: Cell[][] | null;
  incoming: Cell[][];
  incomingCols: string[];
  existingCols: string[];
  flagValue?: string;
  missing: boolean;
}

function makeCase(seed: number): Case {
  const r = rng(seed);
  const int = (n: number) => Math.floor(r() * n);
  const hasExisting = r() > 0.1;
  const extraCol = r() > 0.6; // the incoming rows bring a column the table lacks
  const flag = r() > 0.55; // …and a delete marker
  const existingCols = ["id", "name", "score"];
  const incomingCols = ["id", "name", "score", ...(extraCol ? ["note"] : []), ...(flag ? ["gone"] : [])];
  const keyRange = 12;
  const existing: Cell[][] | null = hasExisting
    ? Array.from({ length: int(14) }, () => [r() > 0.08 ? int(keyRange) : null, `n${int(5)}`, r() > 0.5 ? int(100) : int(100) + 0.5])
    : null;
  const incoming: Cell[][] = Array.from({ length: 1 + int(14) }, () => {
    const row: Cell[] = [int(keyRange + 3), `n${int(5)}`, int(100)];
    if (extraCol) row.push(`x${int(3)}`);
    if (flag) row.push(r() > 0.7 ? "yes" : "no");
    return row;
  });
  return { existing, incoming, existingCols, incomingCols, flagValue: flag ? "yes" : undefined, missing: !flag && r() > 0.7 };
}

const frameOf = (cols: string[], rows: Cell[][]): DataFrame => ({
  rowCount: rows.length,
  columns: cols.map((name, i) => ({ name, type: rows.every((row) => row[i] === null || typeof row[i] === "number") ? "float64" : "string", values: rows.map((row) => row[i]) })),
});

const literal = (v: Cell) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replaceAll("'", "''")}'`);

describe.skipIf(!DUCKDB_ENABLED)("the DuckDB merge equals the JavaScript merge", { timeout: 180_000 }, () => {
  it("gives the same table, in the same order, with the same counts, over 400 random merges", async () => {
    const engine = await realEngine();
    let compared = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const c = makeCase(seed);
      const options = { ...(c.flagValue ? { flag: { column: "gone", value: c.flagValue } } : {}), ...(c.missing ? { missing: true } : {}) };
      const js = upsertRows(c.existing ? frameOf(c.existingCols, c.existing) : null, frameOf(c.incomingCols, c.incoming), ["id"], options);

      // the same two tables, in the engine, typed the way a real read types them
      await engine.query("DROP TABLE IF EXISTS ex_t");
      await engine.query("DROP TABLE IF EXISTS in_t");
      if (c.existing) {
        await engine.query("CREATE TABLE ex_t (id INTEGER, name VARCHAR, score DOUBLE)");
        for (const row of c.existing) await engine.query(`INSERT INTO ex_t VALUES (${row.map(literal).join(", ")})`);
      }
      await engine.query(`CREATE TABLE in_t (id INTEGER, name VARCHAR, score INTEGER${c.incomingCols.includes("note") ? ", note VARCHAR" : ""}${c.incomingCols.includes("gone") ? ", gone VARCHAR" : ""})`);
      for (const row of c.incoming) await engine.query(`INSERT INTO in_t VALUES (${row.map(literal).join(", ")})`);

      const sql = await upsertInEngine({ engine, existingRef: c.existing ? "ex_t" : null, incomingRef: "in_t", keyColumns: ["id"], deletes: options });
      if (!js.ok) {
        expect(sql.ok, `seed ${seed}: the JS merge refused (${js.message}); the engine merge should too`).toBe(false);
        continue;
      }
      expect(sql.ok, `seed ${seed}: ${sql.ok ? "" : sql.message}`).toBe(true);
      if (!sql.ok) continue;
      const result = await engine.query(sql.selectSql);
      const jsRows = Array.from({ length: js.df.rowCount }, (_, i) => js.df.columns.map((col) => col.values[i] as Cell));
      expect(result.rows, `seed ${seed}: rows`).toEqual(jsRows);
      expect(sql.columns, `seed ${seed}: columns`).toEqual(js.df.columns.map((col) => col.name));
      expect(sql.counts, `seed ${seed}: counts`).toMatchObject({
        added: js.added,
        updated: js.updated,
        unchanged: js.unchanged,
        deleted: js.deleted,
        deletesNotFound: js.deletesNotFound,
        duplicatesInIncoming: js.duplicatesInIncoming,
        addedColumns: js.addedColumns,
        rows: js.df.rowCount,
      });
      await sql.cleanup();
      compared++;
    }
    expect(compared).toBeGreaterThan(300);
  });

  it("refuses the same things the JavaScript merge refuses", async () => {
    const engine = await realEngine();
    await engine.query("CREATE TABLE t1 (id INTEGER, name VARCHAR)");
    await engine.query("INSERT INTO t1 VALUES (1, 'a'), (NULL, 'b')");
    await engine.query("CREATE TABLE t2 (name VARCHAR)");
    await engine.query("INSERT INTO t2 VALUES ('x')");
    expect(await upsertInEngine({ engine, existingRef: "t1", incomingRef: "t1", keyColumns: [] })).toEqual({ ok: false, message: expect.stringContaining("at least one key column") });
    expect(await upsertInEngine({ engine, existingRef: "t1", incomingRef: "t2", keyColumns: ["id"] })).toEqual({ ok: false, message: expect.stringContaining("rows being merged in") });
    expect(await upsertInEngine({ engine, existingRef: "t2", incomingRef: "t1", keyColumns: ["id"] })).toEqual({ ok: false, message: expect.stringContaining("table being updated") });
    expect(await upsertInEngine({ engine, existingRef: null, incomingRef: "t1", keyColumns: ["id"] })).toEqual({ ok: false, message: expect.stringContaining("no value in a key column") });
    expect(await upsertInEngine({ engine, existingRef: null, incomingRef: "t1", keyColumns: ["id"], deletes: { flag: { column: "gone", value: "y" } } })).toEqual({ ok: false, message: expect.stringContaining("that marks a delete isn't in the rows") });
  });

  it("merges a quarter of a million rows into a million-row table in the engine", async () => {
    const engine = await realEngine();
    await engine.query("CREATE TABLE big AS SELECT i AS id, 'v' || (i % 100) AS name, i * 1.0 AS score FROM range(0, 1000000) t(i)");
    // 250,000 incoming: half replace existing keys (some unchanged), half are new
    await engine.query("CREATE TABLE inc AS SELECT CASE WHEN i % 2 = 0 THEN i * 2 ELSE 1000000 + i END AS id, 'v' || (i % 100) AS name, CASE WHEN i % 4 = 0 THEN i * 2 * 1.0 ELSE -1.0 END AS score FROM range(0, 250000) t(i)");
    const started = Date.now();
    const sql = await upsertInEngine({ engine, existingRef: "big", incomingRef: "inc", keyColumns: ["id"] });
    expect(sql.ok).toBe(true);
    if (!sql.ok) return;
    const out = await engine.query(`SELECT count(*), count(distinct id), sum(CASE WHEN score = -1.0 THEN 1 ELSE 0 END) FROM (${sql.selectSql})`);
    console.log(`1M table + 250K rows: ${Date.now() - started} ms; counts ${JSON.stringify(sql.counts)}`);
    expect(Number(out.rows[0][0])).toBe(sql.counts.rows);
    expect(Number(out.rows[0][1])).toBe(sql.counts.rows); // no key twice
    expect(sql.counts.added).toBe(125_000);
    expect(sql.counts.updated + sql.counts.unchanged).toBe(1_000_000);
    await sql.cleanup();
  });
});
