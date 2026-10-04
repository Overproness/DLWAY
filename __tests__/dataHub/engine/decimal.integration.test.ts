// DECIMAL values through the real DuckDB-WASM and the app's own row mapping. Arrow JS hands a DECIMAL(p, s) over as its unscaled integer (1.5 as 15); the engine layer has to put the
// scale back, or every Decimal column — a `price * 1.1`, the sum of one, a Parquet file another tool wrote — reads 10^scale too large in the grid, the profile and any step that loads rows.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { tableRows } from "@/lib/dataHub/engine/duckdb";

async function database() {
  const require = createRequire(import.meta.url);
  const duckdb = await import("@duckdb/duckdb-wasm/blocking");
  const db = await duckdb.createDuckDB(
    {
      mvp: { mainModule: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm"), mainWorker: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs") },
      eh: { mainModule: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm"), mainWorker: require.resolve("@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs") },
    },
    new duckdb.ConsoleLogger(duckdb.LogLevel.ERROR),
    duckdb.NODE_RUNTIME,
  );
  await db.instantiate();
  return db;
}

describe("DECIMAL columns against real DuckDB-WASM", () => {
  it("reads scaled decimals as the numbers they are, and keeps the text of one a double would round", async () => {
    const db = await database();
    const conn = db.connect();
    try {
      const read = (sql: string) => tableRows(conn.query(sql));
      expect(read("SELECT 1.5::DECIMAL(10,1), 12.345::DECIMAL(10,3), 100::DECIMAL(10,2), (-2.25)::DECIMAL(18,2), 0.05::DECIMAL(4,2)")).toEqual([[1.5, 12.345, 100, -2.25, 0.05]]);
      // what a decimal literal does to an integer, and what summing one gives
      expect(read("SELECT i * 1.5 FROM range(1, 4) t(i)")).toEqual([[1.5], [3], [4.5]]);
      expect(read("SELECT sum(i * 0.5) FROM range(0, 3000000) t(i)")).toEqual([[2249999250000]]);
      expect(read("SELECT 123456789012345678.5::DECIMAL(38,1)")).toEqual([["123456789012345678.5"]]);
      expect(read("SELECT NULL::DECIMAL(10,2)")).toEqual([[null]]);
      // a scale of zero (a sum of integers is a DECIMAL(38,0)) and plain integers are as before
      expect(read("SELECT sum(i), count(*) FROM range(0, 10) t(i)")).toEqual([[45, 10]]);
    } finally {
      conn.close();
      db.reset();
    }
  }, 60_000);

  it("keeps a decimal column's values through a Parquet file, which is how a pipeline passes a table on", async () => {
    const db = await database();
    const conn = db.connect();
    try {
      // the Node runtime would write an unregistered file to the real working directory; an empty registered buffer keeps the write in memory, as in a tab
      db.registerFileBuffer("prices.parquet", new Uint8Array(0));
      conn.query("COPY (SELECT i AS id, i * 1.1 AS price FROM range(1, 4) t(i)) TO 'prices.parquet' (FORMAT PARQUET, USE_TMP_FILE false)");
      expect(tableRows(conn.query("SELECT id, price FROM 'prices.parquet' ORDER BY id"))).toEqual([
        [1, 1.1],
        [2, 2.2],
        [3, 3.3],
      ]);
      db.dropFile("prices.parquet");
    } finally {
      conn.close();
      db.reset();
    }
  }, 60_000);
});
