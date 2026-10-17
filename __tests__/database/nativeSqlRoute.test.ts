// The native SQL route called as a function: who is signed in, the connection's engine, the body's checks, and the PostgreSQL session code path with a stand-in for the driver's client (it records every statement it is sent), so what reaches
// the database is seen exactly. The checks that refuse a query run before a connection is taken from the pool.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { LoadedDatabaseConnection } from "@/lib/database/types";

const state = { signedIn: true, engine: "postgres" as string, found: true, failOn: "" };
const sent: { sql: string; params?: unknown[] }[] = [];
let released: unknown = "not released";
let rowsToReturn: Record<string, unknown>[] = [{ id: 1, region: "West" }];

vi.mock("@/lib/database/auth", () => ({
  requireDatabaseUser: async () => (state.signedIn ? { ok: true, user: { id: "user-1" } } : { ok: false, response: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) }),
}));
vi.mock("@/lib/database/service", () => ({
  loadConnectionForUser: async (_user: string, id: string): Promise<LoadedDatabaseConnection | null> =>
    state.found ? ({ id, userId: "user-1", name: "test", engine: state.engine, adminMode: false, writePolicy: { mode: "off" }, config: {}, secrets: {}, createdAt: "", updatedAt: "" } as unknown as LoadedDatabaseConnection) : null,
}));
vi.mock("@/lib/database/pool", () => ({
  getPostgresPool: async () => ({
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => {
        sent.push({ sql, params });
        if (state.failOn && sql.includes(state.failOn)) throw new Error("connection reset by peer");
        return { rows: /^(BEGIN|SET|ROLLBACK)/.test(sql) ? [] : rowsToReturn };
      },
      release: (arg?: unknown) => {
        released = arg;
      },
    }),
  }),
  getMysqlPool: async () => {
    throw new Error("not used");
  },
  getMssqlPool: async () => {
    throw new Error("not used");
  },
  getSnowflakeConnection: async () => {
    throw new Error("not used");
  },
  getBigQueryClient: async () => {
    throw new Error("not used");
  },
}));

const call = async (body: unknown) => {
  const { POST } = await import("@/app/api/studio/database/connections/[id]/query/route");
  const res = await POST(new NextRequest("http://localhost/api/studio/database/connections/c1/query", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }), { params: Promise.resolve({ id: "c1" }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("the native SQL route", () => {
  beforeEach(() => {
    state.signedIn = true;
    state.engine = "postgres";
    state.found = true;
    state.failOn = "";
    sent.length = 0;
    released = "not released";
    rowsToReturn = [{ id: 1, region: "West" }];
  });

  it("runs a parameterised query in a read-only transaction and returns the rows", async () => {
    const { status, body } = await call({ sql: "select id, region from orders where region = :region", params: { region: "West" }, initSql: ["SET TIME ZONE 'UTC'"], limit: 50 });
    expect(status).toBe(200);
    expect(sent.map((s) => s.sql)).toEqual(["BEGIN READ ONLY", "SET LOCAL statement_timeout = 30000", "SET LOCAL TIME ZONE 'UTC'", "SELECT * FROM (select id, region from orders where region = $1) AS dlway_query LIMIT 51", "ROLLBACK"]);
    expect(sent[3].params).toEqual(["West"]);
    expect(body).toMatchObject({ headers: ["id", "region"], rows: [[1, "West"]], truncated: false, limit: 50 });
    expect(released).toBeUndefined(); // the connection went back to the pool
  });

  it("refuses what writes, before a connection is taken", async () => {
    for (const sql of ["delete from orders", "select 1; drop table orders", "select pg_sleep(60)"]) {
      const { status, body } = await call({ sql });
      expect(status).toBe(400);
      expect(String(body.error)).toMatch(/Only|not allowed|starts with/);
    }
    const bad = await call({ sql: "select 1", initSql: ["DROP TABLE orders"] });
    expect(bad.status).toBe(400);
    expect(sent).toEqual([]);
  });

  it("says what is missing: a parameter value, a signed-in user, a connection, an engine that cannot run SQL", async () => {
    expect((await call({ sql: "select :nope" })).body.error).toBe("Give a value for :nope.");
    expect((await call({})).status).toBe(400);
    state.engine = "mongodb";
    expect((await call({ sql: "select 1" })).body.error).toMatch(/SQL cannot be run on mongodb connections/);
    state.engine = "postgres";
    state.found = false;
    expect((await call({ sql: "select 1" })).status).toBe(404);
    state.found = true;
    state.signedIn = false;
    expect((await call({ sql: "select 1" })).status).toBe(401);
  });

  it("cuts the rows at the limit and says so", async () => {
    rowsToReturn = Array.from({ length: 11 }, (_, i) => ({ id: i }));
    const { body } = await call({ sql: "select id from t", limit: 10 });
    expect(body).toMatchObject({ truncated: true });
    expect((body.rows as unknown[]).length).toBe(10);
  });

  it("rolls back and closes the connection when the database fails", async () => {
    state.failOn = "dlway_query";
    const { status, body } = await call({ sql: "select * from orders" });
    expect(status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(body)).toMatch(/connection reset by peer/);
    expect(sent.at(-1)?.sql).toBe("ROLLBACK");
    expect(released).toBe(true); // closed, not given back to the pool
  });
});
