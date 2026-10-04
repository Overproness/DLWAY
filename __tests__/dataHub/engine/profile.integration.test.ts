import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { profileTableSql } from "@/lib/dataHub/engine/profile";
import { profileDataset } from "@/lib/dataHub/profile";
import { loadLocalTable } from "@/lib/dataHub/profile/localTable";
import { tableRows } from "@/lib/dataHub/engine/duckdb";
import type { EngineHandle } from "@/lib/dataHub/engine/types";

describe("profiling against real DuckDB-WASM", () => {
  it("matches small-table numeric statistics, missing values and case-sensitive categories", async () => {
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
    const conn = db.connect();
    const csv = "amount,label,mixed,flag,constant,empty\n1,A,1,true,7,\n2,a,2,false,7,\n,NA,unknown,true,7,\n4,,4,false,7,\n";
    db.registerFileText("profile.csv", csv);
    let queries = 0;
    const engine = {
      query: async (sql: string) => {
        queries++;
        const table = conn.query(sql);
        return {
          columns: table.schema.fields.map((field) => ({ name: field.name, type: String(field.type) })),
          rowCount: table.numRows,
          rows: tableRows(table),
        };
      },
    } as EngineHandle;
    try {
      const probe = await engine.query("SELECT * FROM read_csv_auto('profile.csv') LIMIT 0");
      queries = 0;
      const sql = await profileTableSql(engine, "read_csv_auto('profile.csv')", probe.columns);
      const local = await loadLocalTable(new Blob([csv]), "csv");
      const js = await profileDataset(local!.source!);
      expect(queries).toBe(5); // one combined aggregate, one histogram, three categorical queries
      for (let i = 0; i < sql.length; i++) {
        expect(js[i]).toMatchObject({ header: sql[i].header, kind: sql[i].kind, count: sql[i].count, missing: sql[i].missing });
        if (sql[i].numeric) {
          for (const key of ["min", "max", "mean", "median", "std"] as const) expect(js[i].numeric![key]).toBeCloseTo(sql[i].numeric![key], 10);
          expect(js[i].numeric?.histogram).toEqual(sql[i].numeric?.histogram);
        }
        if (sql[i].categorical) {
          const values = (profile: (typeof sql)[number]) => [...profile.categorical!.topValues].sort((a, b) => a.value.localeCompare(b.value));
          expect(values(js[i])).toEqual(values(sql[i]));
        }
      }
      // The live HF Iris IDs 1..150 used to produce approx_count_distinct=156.
      const ids = await engine.query("SELECT i AS Id FROM range(1, 151) AS r(i) LIMIT 0");
      const [profile] = await profileTableSql(engine, "range(1, 151) AS r(Id)", ids.columns);
      expect(profile.count).toBe(150);
      expect(profile.distinct).toBe(150);
    } finally {
      conn.close();
      db.dropFile("profile.csv");
      db.reset();
    }
  }, 30_000);
});
