// Opt-in: a pipeline's WRITE to a database, for real — performWrite and the three engine backends (lib/database/write/) against a REAL Postgres, MySQL and SQL Server, checked by reading the
// table back with the driver's own client. What the fake-engine tests can't say: that the statements are valid for each engine, that values with quotes, backslashes, unicode and nulls arrive as
// they left, that a failure on the last chunk leaves the table as it was, and that each engine's catalogue answers the questions the safeguards ask (is it a view? what are its unique keys?).
//
// Skipped per engine unless its URL is set. Each test DROPS and re-creates a schema/database named "dlway_write" there — point it at a throwaway server:
//   DLWAY_LIVE_POSTGRES_URL=postgres://postgres@127.0.0.1:54321/postgres
//   DLWAY_LIVE_MYSQL_URL=mysql://root@127.0.0.1:33061
//   DLWAY_LIVE_MSSQL_URL=mssql://sa:YourStrong!Passw0rd@127.0.0.1:1433   (NOT YET RUN: no SQL Server was available when this was written)
//   npx vitest run __tests__/live/databaseWrite.live.test.ts

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createWriteBackend } from "@/lib/database/write/backends";
import { performWrite, WriteError, type WriteRequest } from "@/lib/database/write/execute";
import { createMemoryWriteLog } from "@/lib/database/write/log";
import type { WritePolicy } from "@/lib/database/write/policy";
import type { LoadedDatabaseConnection } from "@/lib/database/types";

type Row = Record<string, unknown>;

interface EngineSpec {
  engine: "postgres" | "mysql" | "mssql";
  url: string | undefined;
  /** Opens the admin client, rebuilds the schema and returns helpers. */
  setup(): Promise<{ query(sql: string): Promise<Row[]>; close(): Promise<void>; connection: LoadedDatabaseConnection }>;
  /** The schema the tables are in, as a write names it. */
  schema: string | undefined;
  /** How to name a table in the admin's own SQL. */
  qualified(table: string): string;
  /** A column read back as the text the database holds, not as a Date the driver moved into this machine's time zone. */
  asText(column: string): string;
  /** A view of orders, a table with a unique e-mail, and two plain tables, in that engine's dialect. */
  viewSql: string;
}

const connectionOf = (engine: EngineSpec["engine"], id: string, config: LoadedDatabaseConnection["config"], password: string): LoadedDatabaseConnection =>
  ({
    id,
    userId: "u",
    name: "live",
    engine,
    adminMode: false,
    writePolicy: { mode: "auto", tables: [], maxRows: 20_000 },
    config,
    secrets: { password },
    createdAt: "",
    updatedAt: "",
  }) as LoadedDatabaseConnection;

const specs: EngineSpec[] = [
  {
    engine: "postgres",
    url: process.env.DLWAY_LIVE_POSTGRES_URL,
    schema: "dlway_write",
    qualified: (t) => `dlway_write.${t}`,
    asText: (c) => `${c}::text`,
    viewSql: "CREATE VIEW dlway_write.v_orders AS SELECT id, name FROM dlway_write.orders",
    async setup() {
      const url = new URL(this.url!);
      const { Client } = await import("pg");
      const admin = new Client({ connectionString: this.url });
      await admin.connect();
      await admin.query(`
        DROP SCHEMA IF EXISTS dlway_write CASCADE;
        CREATE SCHEMA dlway_write;
        CREATE TABLE dlway_write.orders (id integer PRIMARY KEY, name text, score numeric(10,2), stamp timestamp, flag boolean);
        CREATE TABLE dlway_write.order_lines (order_id integer, line_no integer, qty integer, PRIMARY KEY (order_id, line_no));
        CREATE TABLE dlway_write.users (id integer PRIMARY KEY, email text UNIQUE NOT NULL, nm text);
        CREATE TABLE dlway_write.plain (a integer, b text);
      `);
      await admin.query(this.viewSql);
      const connection = connectionOf(
        "postgres",
        "live-write-pg",
        { host: url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1) || "postgres", username: decodeURIComponent(url.username), schema: "dlway_write" },
        decodeURIComponent(url.password),
      );
      return {
        query: async (sql) => (await admin.query(sql)).rows,
        close: async () => {
          await admin.query("DROP SCHEMA IF EXISTS dlway_write CASCADE").catch(() => {});
          await admin.end();
        },
        connection,
      };
    },
  },
  {
    engine: "mysql",
    url: process.env.DLWAY_LIVE_MYSQL_URL,
    schema: undefined,
    qualified: (t) => `dlway_write.${t}`,
    asText: (c) => `CAST(${c} AS CHAR)`,
    viewSql: "CREATE VIEW v_orders AS SELECT id, name FROM orders",
    async setup() {
      const url = new URL(this.url!);
      const base = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
      const mysql = await import("mysql2/promise");
      const root = await mysql.createConnection({ ...base, multipleStatements: true });
      await root.query("DROP DATABASE IF EXISTS dlway_write; CREATE DATABASE dlway_write;");
      await root.end();
      const admin = await mysql.createConnection({ ...base, database: "dlway_write", multipleStatements: true, dateStrings: true });
      await admin.query(`
        CREATE TABLE orders (id INT PRIMARY KEY, name VARCHAR(100) CHARACTER SET utf8mb4, score DECIMAL(10,2), stamp DATETIME NULL, flag TINYINT(1));
        CREATE TABLE order_lines (order_id INT, line_no INT, qty INT, PRIMARY KEY (order_id, line_no));
        CREATE TABLE users (id INT PRIMARY KEY, email VARCHAR(100) NOT NULL UNIQUE, nm VARCHAR(40));
        CREATE TABLE plain (a INT, b VARCHAR(40));
      `);
      await admin.query(this.viewSql);
      const connection = connectionOf("mysql", "live-write-mysql", { host: base.host, port: base.port, database: "dlway_write", username: base.user }, base.password);
      return {
        query: async (sql) => (await admin.query(sql))[0] as Row[],
        close: async () => {
          await admin.query("DROP DATABASE IF EXISTS dlway_write").catch(() => {});
          await admin.end();
        },
        connection,
      };
    },
  },
  {
    engine: "mssql",
    url: process.env.DLWAY_LIVE_MSSQL_URL,
    schema: "dbo",
    qualified: (t) => `dbo.${t}`,
    asText: (c) => `CONVERT(varchar(30), ${c}, 126)`,
    viewSql: "CREATE VIEW dbo.v_orders AS SELECT id, name FROM dbo.orders",
    async setup() {
      const url = new URL(this.url!.replace(/^mssql:/, "http:"));
      const base = {
        server: url.hostname,
        port: Number(url.port || 1433),
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        options: { encrypt: false, trustServerCertificate: true },
      };
      const sql = await import("mssql");
      const master = new sql.ConnectionPool({ ...base, database: "master" });
      await master.connect();
      await master.request().query("IF DB_ID('dlway_write') IS NOT NULL BEGIN ALTER DATABASE dlway_write SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE dlway_write; END");
      await master.request().query("CREATE DATABASE dlway_write");
      await master.close();
      const admin = new sql.ConnectionPool({ ...base, database: "dlway_write" });
      await admin.connect();
      await admin.request().query(`
        CREATE TABLE dbo.orders (id INT PRIMARY KEY, name NVARCHAR(100), score DECIMAL(10,2), stamp DATETIME2 NULL, flag BIT);
        CREATE TABLE dbo.order_lines (order_id INT, line_no INT, qty INT, PRIMARY KEY (order_id, line_no));
        CREATE TABLE dbo.users (id INT PRIMARY KEY, email NVARCHAR(100) NOT NULL UNIQUE, nm NVARCHAR(40));
        CREATE TABLE dbo.plain (a INT, b NVARCHAR(40));
      `);
      await admin.request().query(this.viewSql);
      const connection = connectionOf("mssql", "live-write-mssql", { host: url.hostname, port: base.port, database: "dlway_write", username: base.user }, base.password);
      return {
        query: async (sql) => (await admin.request().query(sql)).recordset as Row[],
        close: async () => {
          await admin.close().catch(() => {});
          const cleanup = new sql.ConnectionPool({ ...base, database: "master" });
          await cleanup.connect().catch(() => {});
          await cleanup
            .request()
            .query("IF DB_ID('dlway_write') IS NOT NULL BEGIN ALTER DATABASE dlway_write SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE dlway_write; END")
            .catch(() => {});
          await cleanup.close().catch(() => {});
        },
        connection,
      };
    },
  },
];

const POLICY = (patch: Partial<WritePolicy> = {}): WritePolicy => ({ mode: "auto", tables: ["orders", "order_lines", "users", "plain"], maxRows: 50_000, ...patch });

describe.each(specs)("writing to a real $engine", (spec) => {
  describe.skipIf(!spec.url)("(skipped without its URL)", { timeout: 120_000 }, () => {
    let admin: Awaited<ReturnType<EngineSpec["setup"]>>;
    const log = createMemoryWriteLog();
    let counter = 0;
    const lineCol = "line_no";

    beforeAll(async () => {
      admin = await spec.setup.call(spec);
    });
    afterAll(async () => {
      await admin?.close();
      const { evictPool } = await import("@/lib/database/pool");
      await evictPool(admin?.connection.id ?? "");
    });

    const write = async (patch: Partial<WriteRequest>, policy = POLICY()) => {
      const backend = await createWriteBackend(admin.connection);
      if (!backend) throw new Error("no backend");
      return performWrite({ backend, policy, log, identity: { userId: "u", connectionId: admin.connection.id } }, {
        table: { ...(spec.schema ? { schema: spec.schema } : {}), name: "orders" },
        kind: "append",
        columns: ["id", "name"],
        rows: [],
        dryRun: false,
        writeId: `w${++counter}`,
        ...patch,
      } as WriteRequest);
    };
    const refusal = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (err) {
        expect(err).toBeInstanceOf(WriteError);
        return err as WriteError;
      }
      throw new Error("expected a refusal");
    };
    const orders = async () =>
      (await admin.query(`SELECT id, name, score, flag FROM ${spec.qualified("orders")} ORDER BY id`)).map((r) => ({
        id: Number(r.id),
        name: r.name,
        score: r.score === null ? null : Number(r.score),
        flag: r.flag === null ? null : Number(r.flag),
      }));
    const count = async (table: string) => Number((await admin.query(`SELECT COUNT(*) AS n FROM ${spec.qualified(table)}`))[0].n);
    const clear = async (table = "orders") => admin.query(`DELETE FROM ${spec.qualified(table)}`);

    it("appends rows whose values would break a careless statement, and they come back exactly as they went", async () => {
      await clear();
      const nasty = ["O'Brien", 'say "hi"', "back\\slash", "ünï©ode ✓ 日本語", "", "line\nbreak", "'; DROP TABLE orders; --", "semi;colon", "percent % and _ underscore"];
      const rows = nasty.map((name, i) => [i + 1, name, i + 0.25, true]);
      rows.push([100, null as never, null as never, false]);
      const result = await write({ columns: ["id", "name", "score", "flag"], rows });
      expect(result).toMatchObject({ status: "applied", counts: { rows: 10, inserted: 10, updated: 0, deleted: 0 } });
      const back = await orders();
      expect(back.map((r) => r.name)).toEqual([...nasty, null]);
      expect(back.map((r) => r.score)).toEqual([...nasty.map((_, i) => i + 0.25), null]);
      expect(back.map((r) => r.flag)).toEqual([...nasty.map(() => 1), 0]);
      expect(await count("orders")).toBe(10); // the DROP TABLE in a value stayed a value
    });

    it("converts text to the column's type the way the database does: numbers and dates written as text", async () => {
      await clear();
      await write({ columns: ["id", "score", "stamp"], rows: [["7", "12.5", "2026-01-02 10:30:00"]] });
      const row = (await admin.query(`SELECT id, score, ${spec.asText("stamp")} AS stamp FROM ${spec.qualified("orders")}`))[0];
      expect(Number(row.id)).toBe(7);
      expect(Number(row.score)).toBe(12.5);
      expect(String(row.stamp)).toMatch(/2026-01-02[ T]10:30:00/);
    });

    it("upserts: rows with a key that is there are replaced, the others added, and the counts say which", async () => {
      await clear();
      await write({
        columns: ["id", "name", "score"],
        rows: [
          [1, "one", 1],
          [2, "two", 2],
          [3, "three", 3],
        ],
      });
      const result = await write({
        kind: "upsert",
        keyColumns: ["id"],
        columns: ["id", "name", "score"],
        rows: [
          [2, "TWO", 22],
          [3, "three", 3],
          [4, "four", 4],
        ],
      });
      expect(result.counts).toEqual({ rows: 3, inserted: 1, updated: 2, deleted: 0, duplicatesDropped: 0 });
      expect((await orders()).map((r) => [r.id, r.name, r.score])).toEqual([
        [1, "one", 1],
        [2, "TWO", 22],
        [3, "three", 3],
        [4, "four", 4],
      ]);
    });

    it("upserts by a composite key, and with the same key twice in one write the later row wins", async () => {
      await clear("order_lines");
      await write({
        table: { ...(spec.schema ? { schema: spec.schema } : {}), name: "order_lines" },
        columns: ["order_id", lineCol, "qty"],
        rows: [
          [1, 1, 10],
          [1, 2, 20],
        ],
      });
      const result = await write({
        table: { ...(spec.schema ? { schema: spec.schema } : {}), name: "order_lines" },
        kind: "upsert",
        keyColumns: ["order_id", lineCol],
        columns: ["order_id", lineCol, "qty"],
        rows: [
          [1, 2, 99],
          [2, 1, 5],
          [2, 1, 6],
        ],
      });
      expect(result.counts).toMatchObject({ rows: 2, inserted: 1, updated: 1, duplicatesDropped: 1 });
      expect(
        (await admin.query(`SELECT order_id, ${lineCol} AS ln, qty FROM ${spec.qualified("order_lines")} ORDER BY order_id, ${lineCol}`)).map((r) => [Number(r.order_id), Number(r.ln), Number(r.qty)]),
      ).toEqual([
        [1, 1, 10],
        [1, 2, 99],
        [2, 1, 6],
      ]);
    });

    it("upserts by another unique key (an e-mail) but refuses columns that aren't unique, naming the ones that are", async () => {
      await clear("users");
      const users = { ...(spec.schema ? { schema: spec.schema } : {}), name: "users" };
      await write({ table: users, columns: ["id", "email", "nm"], rows: [[1, "a@x.io", "A"]] });
      expect((await write({ table: users, kind: "upsert", keyColumns: ["email"], columns: ["id", "email", "nm"], rows: [[1, "a@x.io", "A2"]] })).counts).toMatchObject({ updated: 1, inserted: 0 });
      const error = await refusal(write({ table: users, kind: "upsert", keyColumns: ["nm"], columns: ["id", "email", "nm"], rows: [[2, "b@x.io", "B"]] }));
      expect(error.extra.code).toBe("key_not_unique");
      expect(error.message).toMatch(/Its unique keys are:/);
      const none = await refusal(write({ table: { ...(spec.schema ? { schema: spec.schema } : {}), name: "plain" }, kind: "upsert", keyColumns: ["a"], columns: ["a", "b"], rows: [[1, "x"]] }));
      expect(none.message).toMatch(/has no primary key or unique index/);
    });

    it("replaces a table's contents in one go and reports what it removed", async () => {
      await clear();
      await write({
        columns: ["id", "name"],
        rows: [
          [1, "old"],
          [2, "old"],
          [3, "old"],
        ],
      });
      const result = await write({ kind: "replace", columns: ["id", "name"], rows: [[10, "new"]] });
      expect(result.counts).toMatchObject({ deleted: 3, inserted: 1 });
      expect((await orders()).map((r) => r.id)).toEqual([10]);
    });

    it("is all or nothing: a bad row in the last chunk leaves the table as it was", async () => {
      await clear();
      await write({ columns: ["id", "name"], rows: [[1, "keep"]] });
      // 3,000 rows go in as three statements; the last row repeats an id, which the primary key refuses
      const rows = Array.from({ length: 3000 }, (_, i) => [1000 + i, `n${i}`]);
      rows.push([1000, "duplicate of the first"]);
      const error = await refusal(write({ columns: ["id", "name"], rows }));
      expect(error.extra.code).toBe("database_error");
      expect(error.message).toMatch(/Nothing was written/);
      expect((await orders()).map((r) => r.id)).toEqual([1]);
      // and the same for a replace: the old rows are still there when the new ones fail
      const replaceError = await refusal(
        write({
          kind: "replace",
          columns: ["id", "name"],
          rows: [
            [5, "a"],
            [5, "b"],
          ],
        }),
      );
      expect(replaceError.extra.code).toBe("database_error");
      expect((await orders()).map((r) => r.id)).toEqual([1]);
    });

    it("a dry run reports what would happen and leaves the table untouched; applying exactly those rows then does it", async () => {
      await clear();
      await write({
        columns: ["id", "name"],
        rows: [
          [1, "one"],
          [2, "two"],
        ],
      });
      const mode = POLICY({ mode: "dryrun" });
      const req = {
        kind: "upsert" as const,
        keyColumns: ["id"],
        columns: ["id", "name"],
        rows: [
          [2, "TWO"],
          [3, "three"],
        ],
      };
      expect((await refusal(write(req, mode))).extra.needs).toBe("dryrun");
      const preview = await write({ ...req, dryRun: true }, mode);
      expect(preview).toMatchObject({ status: "dryrun", counts: { inserted: 1, updated: 1 } });
      expect((await orders()).map((r) => [r.id, r.name])).toEqual([
        [1, "one"],
        [2, "two"],
      ]);
      const applied = await write({ ...req, approval: { kind: "dryrun", fingerprint: preview.fingerprint } }, mode);
      expect(applied.status).toBe("applied");
      expect((await orders()).map((r) => [r.id, r.name])).toEqual([
        [1, "one"],
        [2, "TWO"],
        [3, "three"],
      ]);
    });

    it("asking again for the same write id answers with what happened, not a second write", async () => {
      await clear();
      const first = await write({ writeId: "replay-me", columns: ["id", "name"], rows: [[1, "once"]] });
      const again = await write({ writeId: "replay-me", columns: ["id", "name"], rows: [[1, "once"]] });
      expect(again).toMatchObject({ replayed: true, counts: first.counts });
      expect(await count("orders")).toBe(1);
    });

    it("refuses a view, a missing table, a column the table lacks and a system schema, before touching anything", async () => {
      await clear();
      const named = (name: string, schema = spec.schema) => ({ ...(schema ? { schema } : {}), name });
      expect((await refusal(write({ table: named("v_orders"), columns: ["id", "name"], rows: [[1, "x"]] }, POLICY({ mode: "ask", tables: [] })))).extra.code).toBe("not_a_table");
      expect((await refusal(write({ table: named("no_such_table"), columns: ["id"], rows: [[1]] }, POLICY({ mode: "ask", tables: [] })))).extra.code).toBe("no_table");
      expect((await refusal(write({ columns: ["id", "nope"], rows: [[1, 2]] }))).extra.code).toBe("unknown_columns");
      const system = spec.engine === "postgres" ? "pg_catalog" : spec.engine === "mysql" ? "mysql" : "sys";
      expect((await refusal(write({ table: named("anything", system), columns: ["id"], rows: [[1]] }, POLICY({ mode: "ask", tables: [] })))).extra.code).toBe("system_schema");
      expect(await count("orders")).toBe(0);
    });

    it("writes 20,000 rows in one transaction", async () => {
      await clear();
      const rows = Array.from({ length: 20_000 }, (_, i) => [i + 1, `row ${i}`, i / 4]);
      const started = Date.now();
      const result = await write({ columns: ["id", "name", "score"], rows });
      expect(result.counts.inserted).toBe(20_000);
      expect(await count("orders")).toBe(20_000);
      console.log(`${spec.engine}: 20,000 rows written in ${Date.now() - started} ms`);
    });
  });
});
