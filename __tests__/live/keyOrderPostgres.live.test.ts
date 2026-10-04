// Opt-in: the REAL Postgres adapter (the `pg` driver, real SQL) against a REAL Postgres, with writes between pages.
//
// Skipped unless DLWAY_LIVE_POSTGRES_URL is set, for example
//   DLWAY_LIVE_POSTGRES_URL=postgres://postgres:secret@127.0.0.1:5432/postgres npx vitest run __tests__/live
// The test creates, fills and finally DROPS its own schema "dlway_live" in that database — point it at a throwaway one.

import { describe, it, expect, beforeAll, afterAll } from "vitest";

const URL_ENV = process.env.DLWAY_LIVE_POSTGRES_URL;

describe.skipIf(!URL_ENV)("Postgres, for real: key-ordered and incremental reads", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  const target = new URL(URL_ENV ?? "postgres://x@127.0.0.1/postgres");
  const connection = {
    id: "live-pg",
    userId: "u",
    name: "live",
    engine: "postgres" as const,
    adminMode: false,
    config: { host: target.hostname, port: Number(target.port || 5432), database: target.pathname.slice(1) || "postgres", username: decodeURIComponent(target.username), ssl: target.searchParams.get("sslmode") === "require" },
    secrets: { password: decodeURIComponent(target.password) },
    createdAt: "",
    updatedAt: "",
  };
  const ctx = { connection } as never;
  const ref = (name: string) => ({ engine: "postgres" as const, kind: "table" as const, database: connection.config.database, schema: "dlway_live", name });

  beforeAll(async () => {
    const { Client } = await import("pg");
    admin = new Client({ connectionString: URL_ENV });
    await admin.connect();
    await admin.query(`
      DROP SCHEMA IF EXISTS dlway_live CASCADE;
      CREATE SCHEMA dlway_live;
      CREATE TABLE dlway_live.orders (id integer PRIMARY KEY, updated timestamp NOT NULL, amount numeric(10,2), name text);
      INSERT INTO dlway_live.orders SELECT g, TIMESTAMP '2026-01-01 00:00:00' + (g || ' minutes')::interval, g * 1.5, 'n' || g FROM generate_series(1, 12000) g;
      CREATE TABLE dlway_live.lines (order_id integer, line integer, qty integer, PRIMARY KEY (order_id, line));
      INSERT INTO dlway_live.lines SELECT o, l, o + l FROM generate_series(1, 300) o, generate_series(1, 4) l;
      CREATE TABLE dlway_live.nokey (a integer, stamp timestamp);
      INSERT INTO dlway_live.nokey SELECT g, TIMESTAMP '2026-02-01 00:00:00' + (g || ' hours')::interval FROM generate_series(1, 50) g;
      CREATE VIEW dlway_live.order_names AS SELECT id, name FROM dlway_live.orders;
    `);
  });

  afterAll(async () => {
    await admin?.query("DROP SCHEMA IF EXISTS dlway_live CASCADE").catch(() => {});
    await admin?.end();
    const { evictPool } = await import("@/lib/database/pool");
    await evictPool("live-pg");
  });

  const adapter = async () => (await import("@/lib/database/adapters")).getDatabaseAdapter("postgres");

  /** Reads a whole table the way the pipeline step does: the first page with no key, then each page after the last key, echoing the upper bound. */
  async function readAll(table: string, options: { incremental?: { column: string; since?: string | number }; keyColumns?: string[]; limit?: number; between?: (page: number) => Promise<void> } = {}) {
    const a = await adapter();
    const records: Record<string, unknown>[] = [];
    let after: (string | number)[] | undefined;
    let upTo: (string | number)[] | undefined;
    let offset = 0;
    let consistency: string | undefined;
    for (let page = 1; ; page++) {
      const result = await a.queryBatch(ctx, ref(table), {
        limit: options.limit ?? 5000,
        offset,
        keyset: { ...(options.keyColumns ? { columns: options.keyColumns } : {}), ...(after ? { after } : {}), ...(upTo ? { upTo } : {}) },
        ...(options.incremental ? { incremental: options.incremental } : {}),
      });
      records.push(...result.records);
      consistency = result.paging?.consistency ?? "offset";
      if (result.paging?.consistency === "key") {
        upTo = result.paging.upTo ?? upTo;
        if (!result.paging.nextAfter) break;
        after = result.paging.nextAfter;
      } else {
        if (result.nextOffset == null) break;
        offset = result.nextOffset;
      }
      await options.between?.(page);
    }
    return { records, consistency };
  }

  it("finds the primary key of a table (and of a composite one), and none for a table or view without one", async () => {
    const a = await adapter();
    expect((await a.describeTable(ctx, ref("orders"))).primaryKey).toEqual(["id"]);
    expect((await a.describeTable(ctx, ref("lines"))).primaryKey).toEqual(["order_id", "line"]);
    expect((await a.describeTable(ctx, ref("nokey"))).primaryKey).toBeUndefined();
    expect((await a.describeTable(ctx, ref("order_names"))).primaryKey).toBeUndefined();
  });

  it("reads 12,000 rows in key order, each exactly once", async () => {
    const { records, consistency } = await readAll("orders");
    expect(consistency).toBe("key");
    const ids = records.map((r) => Number(r.id));
    expect(ids).toHaveLength(12_000);
    expect(new Set(ids).size).toBe(12_000);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
  });

  it("is not thrown off by writes between pages: a deleted earlier row costs no neighbour, a row added past the start is left out", async () => {
    const { records } = await readAll("orders", {
      between: async (page) => {
        if (page !== 1) return;
        await admin.query("DELETE FROM dlway_live.orders WHERE id IN (100, 6000)");
        await admin.query("INSERT INTO dlway_live.orders VALUES (99999, TIMESTAMP '2026-06-01 00:00:00', 1, 'late')");
      },
    });
    const ids = new Set(records.map((r) => Number(r.id)));
    expect(records).toHaveLength(ids.size);
    expect(Array.from({ length: 12_000 }, (_, i) => i + 1).filter((id) => !ids.has(id))).toEqual([6000]); // row 100 was read before it went
    expect(ids.has(99_999)).toBe(false);
    await admin.query("INSERT INTO dlway_live.orders VALUES (100, TIMESTAMP '2026-01-01 01:40:00', 150, 'n100'), (6000, TIMESTAMP '2026-01-05 04:00:00', 9000, 'n6000')");
    await admin.query("DELETE FROM dlway_live.orders WHERE id = 99999");
  });

  it("reads a composite key in order", async () => {
    const { records, consistency } = await readAll("lines", { limit: 7 });
    expect(consistency).toBe("key");
    expect(new Set(records.map((r) => `${r.order_id}-${r.line}`)).size).toBe(1200);
  });

  it("reads only rows from a position on, by a timestamp column handed over as written", async () => {
    const all = await readAll("orders", { incremental: { column: "updated" } });
    expect(all.records).toHaveLength(12_000);
    const stamp = String(all.records.find((r) => Number(r.id) === 11_990)!.updated);
    expect(stamp).toMatch(/^2026-01-\d\d \d\d:\d\d:\d\d$/);
    const tail = await readAll("orders", { incremental: { column: "updated", since: stamp } });
    expect(tail.records.map((r) => Number(r.id)).sort((x, y) => x - y)).toEqual(Array.from({ length: 11 }, (_, i) => 11_990 + i));
  });

  it("reads a table without a key by position (filtered when asked), and a view in order when told the key", async () => {
    const whole = await readAll("nokey");
    expect(whole.consistency).toBe("offset");
    expect(whole.records).toHaveLength(50);
    const incremental = await readAll("nokey", { incremental: { column: "stamp", since: "2026-02-02 20:00:00" } });
    expect(incremental.records.map((r) => Number(r.a)).sort((x, y) => x - y)).toEqual([44, 45, 46, 47, 48, 49, 50]);
    const view = await readAll("order_names", { keyColumns: ["id"] });
    expect(view.consistency).toBe("key");
    expect(view.records).toHaveLength(12_000);
    await expect(readAll("order_names", { keyColumns: ["nope"] })).rejects.toThrow(/no column “nope”/);
  });
});
