// Opt-in: how far the data steps' SQL goes on DuckDB-WASM — the engine in the browser — before it runs out of room. Runs only with DLWAY_LIVE_DUCKDB=wasm (see
// __tests__/helpers/duckdbNodeEngine.ts), at the table size in DLWAY_LIVE_ROWS (default 2,000,000), and logs what it measured. Run one size per process: a WebAssembly instance that
// ran out of memory is not worth reusing.
//
//   DLWAY_LIVE_DUCKDB=wasm DLWAY_LIVE_ROWS=5000000 npx vitest run __tests__/live/duckdbWasmLimits.live.test.ts
//
// What this is not: a browser tab. The module and the SQL are the browser's; the tab's own heap limit and the browser's ranged file reads are not here. Inputs are held in the module's
// memory whole (in a tab they are read by ranges), so the figures lean toward using MORE memory than a tab does for the same steps.

import fs from "node:fs";
import { describe, it, expect } from "vitest";
import { USING_WASM, realEngine } from "../helpers/duckdbNodeEngine";
import { upsertInEngine } from "../../lib/pipelines/data/upsertSql";

const ROWS = Number(process.env.DLWAY_LIVE_ROWS ?? 2_000_000);
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;
/** Vitest hides the console of a passing test, so what was measured is also appended to the file named by DLWAY_LIVE_LOG, when there is one. */
function report(line: string) {
  console.log(line);
  if (process.env.DLWAY_LIVE_LOG) fs.appendFileSync(process.env.DLWAY_LIVE_LOG, `${line}\n`);
}

describe.skipIf(!USING_WASM)("DuckDB-WASM at scale", { timeout: 3_600_000 }, () => {
  it(`runs a query of ${ROWS.toLocaleString()} rows to a Parquet file and reads the file out`, async () => {
    const engine = await realEngine();
    const started = Date.now();
    await engine.query(`COPY (SELECT i AS id, i % 1000 AS bucket, 'name-' || (i % 50000) AS name, i * 0.5 AS amount FROM range(0, ${ROWS}) t(i)) TO 'result.parquet' (FORMAT PARQUET)`);
    const written = Date.now() - started;
    const bytes = await engine.readFile("result.parquet");
    report(
      `[${ROWS.toLocaleString()} rows] Run SQL → Parquet: ${written} ms to write, ${mb(bytes.length)} file, read out in ${Date.now() - started - written} ms, process memory ${mb(process.memoryUsage().rss)}`,
    );
    const count = await engine.query("SELECT count(*) FROM read_parquet('result.parquet')");
    expect(Number(count.rows[0][0])).toBe(ROWS);
    await engine.dropFile("result.parquet");
    await engine.close();
  });

  it(`merges ${(ROWS / 4).toLocaleString()} rows into a table of ${ROWS.toLocaleString()} by key, as the Upsert step does, and writes the Parquet`, async () => {
    const engine = await realEngine();
    await engine.query(`COPY (SELECT i AS id, 'v' || (i % 100) AS name, i * 1.0 AS score FROM range(0, ${ROWS}) t(i)) TO 'table.parquet' (FORMAT PARQUET)`);
    // half of the incoming rows replace existing keys, half are new
    await engine.query(
      `COPY (SELECT CASE WHEN i % 2 = 0 THEN i * 2 ELSE ${ROWS} + i END AS id, 'v' || (i % 100) AS name, CASE WHEN i % 4 = 0 THEN i * 2 * 1.0 ELSE -1.0 END AS score FROM range(0, ${ROWS / 4}) t(i)) TO 'incoming.parquet' (FORMAT PARQUET)`,
    );
    const started = Date.now();
    const merge = await upsertInEngine({ engine, existingRef: "read_parquet('table.parquet')", incomingRef: "read_parquet('incoming.parquet')", keyColumns: ["id"] });
    expect(merge.ok).toBe(true);
    if (!merge.ok) return;
    await engine.query(`COPY (${merge.selectSql}) TO 'merged.parquet' (FORMAT PARQUET)`);
    const elapsed = Date.now() - started;
    const bytes = await engine.readFile("merged.parquet");
    report(`[${ROWS.toLocaleString()} rows] Upsert: ${elapsed} ms, ${merge.counts.rows.toLocaleString()} rows out, ${mb(bytes.length)} file, process memory ${mb(process.memoryUsage().rss)}`);
    expect(merge.counts.added).toBe(ROWS / 8);
    await merge.cleanup();
    await engine.close();
  });
});
