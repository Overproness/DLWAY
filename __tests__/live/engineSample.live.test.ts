// Opt-in (DLWAY_LIVE_DUCKDB=wasm): the sample the Model Builder trains on when a dataset is too big for the page (lib/dataHub/cursor.ts `randomSampleSql`, drawn by the
// data engine). On DuckDB-WASM, the same DuckDB 1.5 the native build runs.
import { describe, it, expect } from "vitest";
import { realEngine, DUCKDB_ENABLED } from "../helpers/duckdbNodeEngine";
import { randomSampleSql } from "../../lib/dataHub/cursor";

describe.skipIf(!DUCKDB_ENABLED)("a random sample drawn by the data engine", { timeout: 120_000 }, () => {
  it("has the rows asked for, from all over the table, and is the same for the same seed", async () => {
    const engine = await realEngine();
    await engine.query("CREATE TABLE big AS SELECT i AS n, 'row ' || i AS label FROM range(0, 20000) t(i)");
    const draw = async (rows: number, seed: number) => (await engine.query(randomSampleSql("big", rows, seed))).rows.map((r) => Number(r[0]));
    const a = await draw(500, 7);
    const b = await draw(500, 7);
    const c = await draw(500, 8);
    expect(a).toHaveLength(500);
    expect(new Set(a).size).toBe(500);
    expect([...b].sort((x, y) => x - y)).toEqual([...a].sort((x, y) => x - y));
    expect([...c].sort((x, y) => x - y)).not.toEqual([...a].sort((x, y) => x - y));
    // not the first rows of the table: some come from each fifth of it
    for (let fifth = 0; fifth < 5; fifth++) expect(a.some((n) => n >= fifth * 4000 && n < (fifth + 1) * 4000), `a row from fifth ${fifth}`).toBe(true);
    expect((await draw(50_000, 1)).length).toBe(20_000);
    expect(randomSampleSql("t", 0, -3)).toMatch(/reservoir\(1 ROWS\) REPEATABLE \(3\)/);
    await engine.close();
  });
});
