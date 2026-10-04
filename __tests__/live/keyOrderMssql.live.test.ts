// Opt-in: the REAL SQL Server adapter (the `mssql` driver, real T-SQL) against a REAL SQL Server, with writes between pages — and the date, decimal and big-integer handling that was wrong
// for MySQL and Postgres until it was checked against a real server.
//
// NOT YET RUN. This was written from the MySQL test without a SQL Server to try it on (none was available when it was written), so the first run is also the first check of the test
// itself: a failure may be the adapter, or an assertion that guessed the driver's output wrongly — read the failing line before changing the adapter.
//
// Skipped unless DLWAY_LIVE_MSSQL_URL is set, for example
//   DLWAY_LIVE_MSSQL_URL=mssql://sa:YourStrong!Passw0rd@127.0.0.1:1433 npx vitest run __tests__/live/keyOrderMssql.live.test.ts
// The test DROPS and re-creates a database named "dlway_live" on that server — point it at a throwaway one. The login needs the rights to create a database.

import { describe, it, expect, beforeAll, afterAll } from "vitest";

const URL_ENV = process.env.DLWAY_LIVE_MSSQL_URL;

describe.skipIf(!URL_ENV)("SQL Server, for real: key-ordered and incremental reads", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  const target = new URL((URL_ENV ?? "mssql://sa@127.0.0.1:1433").replace(/^mssql:/, "http:"));
  const base = { host: target.hostname, port: Number(target.port || 1433), user: decodeURIComponent(target.username), password: decodeURIComponent(target.password) };
  const connection = {
    id: "live-mssql",
    userId: "u",
    name: "live",
    engine: "mssql" as const,
    adminMode: false,
    config: { host: base.host, port: base.port, database: "dlway_live", username: base.user },
    secrets: { password: base.password },
    createdAt: "",
    updatedAt: "",
  };
  const ctx = { connection } as never;
  const ref = (name: string) => ({ engine: "mssql" as const, kind: "table" as const, database: "dlway_live", schema: "dbo", name });
  const driverOptions = { encrypt: false, trustServerCertificate: true };

  beforeAll(async () => {
    const sql = await import("mssql");
    const master = new sql.ConnectionPool({ server: base.host, port: base.port, user: base.user, password: base.password, database: "master", options: driverOptions });
    await master.connect();
    await master.request().query("IF DB_ID('dlway_live') IS NOT NULL BEGIN ALTER DATABASE dlway_live SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE dlway_live; END");
    await master.request().query("CREATE DATABASE dlway_live");
    await master.close();
    admin = new sql.ConnectionPool({ server: base.host, port: base.port, user: base.user, password: base.password, database: "dlway_live", options: driverOptions });
    await admin.connect();
    // a CREATE VIEW has to be the first statement of its batch, so the view has its own request
    await admin.request().query(`
      CREATE TABLE orders (id INT PRIMARY KEY, updated DATETIME2 NOT NULL, amount DECIMAL(10,2), name VARCHAR(40));
      WITH seq AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM seq WHERE n < 12000)
        INSERT INTO orders SELECT n, DATEADD(minute, n, CAST('2026-01-01T00:00:00' AS DATETIME2)), n * 1.5, CONCAT('n', n) FROM seq OPTION (MAXRECURSION 0);
      CREATE TABLE order_lines (order_id INT, line INT, qty INT, PRIMARY KEY (order_id, line));
      WITH o AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM o WHERE n < 300), l AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM l WHERE n < 4)
        INSERT INTO order_lines SELECT o.n, l.n, o.n + l.n FROM o CROSS JOIN l OPTION (MAXRECURSION 0);
      CREATE TABLE nokey (a INT, stamp DATETIME2);
      WITH seq AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM seq WHERE n < 50)
        INSERT INTO nokey SELECT n, DATEADD(hour, n, CAST('2026-02-01T00:00:00' AS DATETIME2)) FROM seq OPTION (MAXRECURSION 0);
      CREATE TABLE kinds (id INT PRIMARY KEY, d DATE, dt DATETIME2, dec_ DECIMAL(12,4), big BIGINT, flag BIT, txt NVARCHAR(40));
      INSERT INTO kinds VALUES (1, '2026-01-02', '2026-01-02T10:30:00', 12345.6789, 9007199254740993, 1, N'héllo');
    `);
    await admin.request().query("CREATE VIEW order_names AS SELECT id, name FROM orders");
  });

  afterAll(async () => {
    await admin?.close().catch(() => {});
    const { evictPool } = await import("@/lib/database/pool");
    await evictPool("live-mssql");
    const sql = await import("mssql");
    const master = new sql.ConnectionPool({ server: base.host, port: base.port, user: base.user, password: base.password, database: "master", options: driverOptions });
    await master.connect().catch(() => {});
    await master
      .request()
      .query("IF DB_ID('dlway_live') IS NOT NULL BEGIN ALTER DATABASE dlway_live SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE dlway_live; END")
      .catch(() => {});
    await master.close().catch(() => {});
  });

  const adapter = async () => (await import("@/lib/database/adapters")).getDatabaseAdapter("mssql");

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

  it("connects, and lists the user's tables but not the system schemas", async () => {
    const a = await adapter();
    expect((await a.test(ctx)).ok).toBe(true);
    const names = (await a.listSchemas(ctx)).schemas.flatMap((s) => s.tables.map((t) => `${s.name}.${t.ref.name}`));
    expect(names).toEqual(expect.arrayContaining(["dbo.orders", "dbo.order_lines", "dbo.nokey", "dbo.order_names"]));
    expect(names.some((n) => /^(sys|INFORMATION_SCHEMA)\./.test(n))).toBe(false);
  });

  it("finds the primary key (and a composite one), and none for a table or view without one", async () => {
    const a = await adapter();
    expect((await a.describeTable(ctx, ref("orders"))).primaryKey).toEqual(["id"]);
    expect((await a.describeTable(ctx, ref("order_lines"))).primaryKey).toEqual(["order_id", "line"]);
    expect((await a.describeTable(ctx, ref("nokey"))).primaryKey).toBeUndefined();
    expect((await a.describeTable(ctx, ref("order_names"))).primaryKey).toBeUndefined();
  });

  it("hands over dates, times, decimals and big integers as the database holds them, whatever time zone this machine is in", async () => {
    const a = await adapter();
    const row = (await a.queryBatch(ctx, ref("kinds"), { limit: 10 })).records[0];
    // The exact text is the driver's choice (an ISO string with a Z for a date-time); what must hold is that nothing is shifted by this machine's offset and nothing is rounded.
    expect(String(row.d)).toMatch(/^2026-01-02/); // a date is a day, not an instant: not 2026-01-01 on a machine east of UTC
    expect(String(row.dt)).toMatch(/^2026-01-02[T ]10:30:00/);
    expect(Number(row.dec_)).toBe(12345.6789);
    expect(String(row.big)).toBe("9007199254740993"); // beyond 2^53: not rounded
    expect(row.txt).toBe("héllo");
  });

  it("reads 12,000 rows in key order, each exactly once", async () => {
    const { records, consistency } = await readAll("orders");
    expect(consistency).toBe("key");
    const ids = records.map((r) => Number(r.id));
    expect(ids).toHaveLength(12_000);
    expect(new Set(ids).size).toBe(12_000);
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
  });

  it("is not thrown off by writes between pages", async () => {
    const { records } = await readAll("orders", {
      between: async (page) => {
        if (page !== 1) return;
        await admin.request().query("DELETE FROM orders WHERE id IN (100, 6000)");
        await admin.request().query("INSERT INTO orders VALUES (99999, '2026-06-01T00:00:00', 1, 'late')");
      },
    });
    const ids = new Set(records.map((r) => Number(r.id)));
    expect(records).toHaveLength(ids.size);
    expect(Array.from({ length: 12_000 }, (_, i) => i + 1).filter((id) => !ids.has(id))).toEqual([6000]);
    expect(ids.has(99_999)).toBe(false);
    await admin.request().query("INSERT INTO orders VALUES (100, '2026-01-01T01:40:00', 150, 'n100'), (6000, '2026-01-05T04:00:00', 9000, 'n6000')");
    await admin.request().query("DELETE FROM orders WHERE id = 99999");
  });

  it("reads a composite key in order", async () => {
    const { records, consistency } = await readAll("order_lines", { limit: 7 });
    expect(consistency).toBe("key");
    expect(new Set(records.map((r) => `${r.order_id}-${r.line}`)).size).toBe(1200);
  });

  it("reads only rows from a position on, by a datetime column", async () => {
    const all = await readAll("orders", { incremental: { column: "updated" } });
    expect(all.records).toHaveLength(12_000);
    // the stamp as the adapter hands it over: an ISO text. Asking again from it must find the tail, not nothing and not everything.
    const stamp = String(all.records.find((r) => Number(r.id) === 11_990)!.updated);
    expect(stamp).toMatch(/^2026-01-\d\d[T ]\d\d:\d\d:\d\d/);
    const tail = await readAll("orders", { incremental: { column: "updated", since: stamp } });
    expect(tail.records.map((r) => Number(r.id)).sort((x, y) => x - y)).toEqual(Array.from({ length: 11 }, (_, i) => 11_990 + i));
  });

  it("reads a table without a key by position (filtered when asked), and a view in order when told the key", async () => {
    const whole = await readAll("nokey");
    expect(whole.consistency).toBe("offset");
    expect(whole.records).toHaveLength(50);
    const incremental = await readAll("nokey", { incremental: { column: "stamp", since: "2026-02-02T20:00:00" } });
    expect(incremental.records.map((r) => Number(r.a)).sort((x, y) => x - y)).toEqual([44, 45, 46, 47, 48, 49, 50]);
    const view = await readAll("order_names", { keyColumns: ["id"] });
    expect(view.consistency).toBe("key");
    expect(view.records).toHaveLength(12_000);
  });
});
