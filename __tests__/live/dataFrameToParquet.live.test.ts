// Opt-in: a DataFrame written to Parquet keeps its column types when read back by a REAL DuckDB (plan P1). Skipped unless
// DLWAY_LIVE_DUCKDB is set — see __tests__/helpers/duckdbNodeEngine.ts.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { dataFrameToParquet } from "../../lib/dataHub/engine/dataFrameToParquet";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import { churnDataFrame, churnReference, churnRows } from "../helpers/churnFixture";

// DuckDB caches a Parquet file's metadata by name, so every read-back uses a name it has never seen.
let readBacks = 0;
async function readBack(engine: Awaited<ReturnType<typeof realEngine>>, bytes: Uint8Array, sql: (t: string) => string) {
  const name = `rb-${++readBacks}.parquet`;
  await engine.registerFile(name, new File([new Uint8Array(bytes)], name));
  const result = await engine.query(sql(`read_parquet('${name}')`));
  await engine.dropFile(name);
  return result;
}

describe.skipIf(!DUCKDB_ENABLED)("dataFrameToParquet on a real DuckDB", { timeout: 120_000 }, () => {
  it("keeps text that looks like a number as text, and numbers as numbers", async () => {
    const engine = await realEngine();
    const df: DataFrame = {
      rowCount: 3,
      columns: [
        { name: "zip", type: "string", values: ["00123", "98101", "00007"] },
        { name: "n", type: "int64", values: [1, 2, 3] },
        { name: "price", type: "float64", values: [1.5, null, 3] },
        { name: "ok", type: "boolean", values: [true, false, null] },
      ],
    };
    const out = await dataFrameToParquet(engine, df);
    expect(out.rowCount).toBe(3);
    const types = await readBack(engine, out.bytes, (t) => `SELECT typeof(zip) AS a, typeof(n) AS b, typeof(price) AS c, typeof(ok) AS d FROM ${t} LIMIT 1`);
    expect(types.rows[0]).toEqual(["VARCHAR", "BIGINT", "DOUBLE", "BOOLEAN"]);
    const rows = await readBack(engine, out.bytes, (t) => `SELECT zip, price, ok FROM ${t} ORDER BY n`);
    expect(rows.rows).toEqual([
      ["00123", 1.5, true],
      ["98101", null, false],
      ["00007", 3, null],
    ]);
    await engine.close();
  });

  it("handles awkward names, quotes, commas and line breaks in text", async () => {
    const engine = await realEngine();
    const df: DataFrame = {
      rowCount: 2,
      columns: [
        { name: 'we"ird, name', type: "string", values: ['say "hi", please', "two\nlines"] },
        { name: "", type: "int64", values: [1, 2] },
        { name: "", type: "int64", values: [3, 4] },
      ],
    };
    const out = await dataFrameToParquet(engine, df);
    expect(out.columns).toEqual(['we"ird, name', "column", "column_2"]);
    const rows = await readBack(engine, out.bytes, (t) => `SELECT * FROM ${t} ORDER BY 2`);
    expect(rows.rows).toEqual([
      ['say "hi", please', 1, 3],
      ["two\nlines", 2, 4],
    ]);
    await engine.close();
  });

  it("writes an empty table and a table whose integer column holds a fraction", async () => {
    const engine = await realEngine();
    const empty = await dataFrameToParquet(engine, { rowCount: 0, columns: [{ name: "a", type: "string", values: [] }] });
    const count = await readBack(engine, empty.bytes, (t) => `SELECT count(*) FROM ${t}`);
    expect(count.rows[0][0]).toBe(0);
    const frac = await dataFrameToParquet(engine, { rowCount: 2, columns: [{ name: "a", type: "int64", values: [1, 2.5] }] });
    const kept = await readBack(engine, frac.bytes, (t) => `SELECT a FROM ${t} ORDER BY a`);
    expect(kept.rows).toEqual([[1], [2.5]]);
    await engine.close();
  });

  it("round-trips dates and the 7,043-row churn table with its blanks", async () => {
    const engine = await realEngine();
    const dates = await dataFrameToParquet(engine, { rowCount: 2, columns: [{ name: "d", type: "datetime", values: ["2024-01-05T00:00:00.000Z", "2024-03-09T13:45:10.000Z"] }] });
    const d = await readBack(engine, dates.bytes, (t) => `SELECT typeof(d), CAST(d AS VARCHAR) FROM ${t} ORDER BY d`);
    expect(d.rows[0][0]).toBe("TIMESTAMP");
    expect(String(d.rows[0][1])).toContain("2024-01-05");
    expect(String(d.rows[1][1])).toContain("13:45:10");
    // a date held as milliseconds is written as the date it is, not lost
    const millis = await dataFrameToParquet(engine, { rowCount: 2, columns: [{ name: "d", type: "datetime", values: [Date.UTC(2024, 0, 5), Date.UTC(2024, 2, 9, 13, 45, 10)] }] });
    const m = await readBack(engine, millis.bytes, (t) => `SELECT CAST(d AS VARCHAR) FROM ${t} ORDER BY d`);
    expect(String(m.rows[0][0])).toContain("2024-01-05");
    expect(String(m.rows[1][0])).toContain("2024-03-09 13:45:10");

    const rows = churnRows();
    const out = await dataFrameToParquet(engine, churnDataFrame(rows));
    const ref = churnReference(rows);
    const totals = await readBack(engine, out.bytes, (t) => `SELECT count(*), count(*) FILTER (WHERE TotalCharges IS NULL), count(*) FILTER (WHERE Churn = 'Yes') FROM ${t}`);
    expect(totals.rows[0]).toEqual([ref.customers, ref.blankTotals, ref.churned]);
    const types = await readBack(engine, out.bytes, (t) => `SELECT typeof(TotalCharges), typeof(customerID), typeof(tenure) FROM ${t} LIMIT 1`);
    expect(types.rows[0]).toEqual(["DOUBLE", "VARCHAR", "BIGINT"]);
    await engine.close();
  });
});
