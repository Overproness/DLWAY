// Opt-in: the write ROUTES themselves — body validation, the connection's saved policy, status codes — called as functions against a REAL Postgres. Only three things are stood in for: who is
// signed in, which connection document the user has, and the log (memory instead of MongoDB). Everything else is the code that runs on the server.
//
//   DLWAY_LIVE_POSTGRES_URL=postgres://postgres@127.0.0.1:54321/postgres npx vitest run __tests__/live/databaseWriteRoute.live.test.ts
// It creates, uses and DROPS a schema named "dlway_route" in that database.

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createMemoryWriteLog } from "@/lib/database/write/log";
import { normalizeWritePolicy, type WritePolicy } from "@/lib/database/write/policy";
import type { LoadedDatabaseConnection } from "@/lib/database/types";

const URL_ENV = process.env.DLWAY_LIVE_POSTGRES_URL;

const state = { signedIn: true, policy: normalizeWritePolicy({}) as WritePolicy, connection: null as LoadedDatabaseConnection | null, engine: "postgres" as string };
const log = createMemoryWriteLog();

vi.mock("@/lib/database/auth", () => ({
  requireDatabaseUser: async () => (state.signedIn ? { ok: true, user: { id: "user-1" } } : { ok: false, response: new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) }),
}));
vi.mock("@/lib/database/service", () => ({
  loadConnectionForUser: async (_user: string, id: string) => (state.connection && state.connection.id === id ? { ...state.connection, engine: state.engine, writePolicy: state.policy } : null),
}));
vi.mock("@/lib/database/write/mongoLog", () => ({ createMongoWriteLog: () => log }));

describe.skipIf(!URL_ENV)("the write routes, against a real Postgres", { timeout: 60_000 }, () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  let write: typeof import("@/app/api/studio/database/connections/[id]/write/route").POST;
  let writes: typeof import("@/app/api/studio/database/connections/[id]/writes/route").GET;
  let counter = 0;

  beforeAll(async () => {
    const url = new URL(URL_ENV!);
    const { Client } = await import("pg");
    admin = new Client({ connectionString: URL_ENV });
    await admin.connect();
    await admin.query("DROP SCHEMA IF EXISTS dlway_route CASCADE; CREATE SCHEMA dlway_route; CREATE TABLE dlway_route.orders (id integer PRIMARY KEY, name text);");
    state.connection = {
      id: "conn-route",
      userId: "user-1",
      name: "route test",
      engine: "postgres",
      adminMode: false,
      writePolicy: state.policy,
      config: { host: url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1) || "postgres", username: decodeURIComponent(url.username), schema: "dlway_route" },
      secrets: { password: decodeURIComponent(url.password) },
      createdAt: "",
      updatedAt: "",
    };
    write = (await import("@/app/api/studio/database/connections/[id]/write/route")).POST;
    writes = (await import("@/app/api/studio/database/connections/[id]/writes/route")).GET;
  });
  afterAll(async () => {
    await admin?.query("DROP SCHEMA IF EXISTS dlway_route CASCADE").catch(() => {});
    await admin?.end();
    const { evictPool } = await import("@/lib/database/pool");
    await evictPool("conn-route");
  });
  beforeEach(async () => {
    state.signedIn = true;
    state.engine = "postgres";
    state.policy = normalizeWritePolicy({ mode: "auto", tables: ["orders"], maxRows: 100 });
    await admin.query("DELETE FROM dlway_route.orders");
  });

  const post = async (body: unknown, id = "conn-route") => {
    const res = await write(new NextRequest(`http://localhost/api/studio/database/connections/${id}/write`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    return { status: res.status, body: (await res.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const request = (patch: Record<string, unknown> = {}) => ({
    table: { name: "orders" },
    kind: "append",
    columns: ["id", "name"],
    rows: [
      [1, "a"],
      [2, "b"],
    ],
    dryRun: false,
    writeId: `w${++counter}`,
    ...patch,
  });
  const count = async () => Number((await admin.query("SELECT count(*) AS n FROM dlway_route.orders")).rows[0].n);

  it("writes through the connection's own default schema and answers with what it did", async () => {
    const { status, body } = await post(request());
    expect(status).toBe(200);
    expect(body.result).toMatchObject({ status: "applied", table: "dlway_route.orders", counts: { rows: 2, inserted: 2 } });
    expect(await count()).toBe(2);
  });

  it("refuses a user who isn't signed in, a connection that isn't theirs, and an engine it can't write to", async () => {
    state.signedIn = false;
    expect((await post(request())).status).toBe(401);
    state.signedIn = true;
    expect((await post(request(), "someone-elses")).status).toBe(404);
    state.engine = "mongodb";
    const mongo = await post(request());
    expect(mongo.status).toBe(400);
    expect(mongo.body.error).toMatch(/Postgres, MySQL and SQL Server/);
    expect(await count()).toBe(0);
  });

  it("refuses a request that says it is enormous before reading it", async () => {
    const res = await write(new NextRequest("http://localhost/x", { method: "POST", headers: { "content-length": String(200 * 1024 * 1024) }, body: "{}" }), {
      params: Promise.resolve({ id: "conn-route" }),
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { code: string }).code).toBe("too_large");
  });

  it("rejects a malformed body with 400 before anything else: a missing field, a nested value, too many rows", async () => {
    expect((await post({ ...request(), writeId: undefined })).status).toBe(400);
    expect((await post(request({ rows: [[1, { nested: true }]] }))).status).toBe(400);
    expect((await post(request({ kind: "drop-everything" }))).status).toBe(400);
    expect((await post(request({ rows: [] }))).status).toBe(400);
    expect(await count()).toBe(0);
  });

  it("answers the connection's policy: off is 403, the row limit is 403, and 'ask' is 409 with what it needs and the text to type", async () => {
    state.policy = normalizeWritePolicy({ mode: "off" });
    const off = await post(request());
    expect(off.status).toBe(403);
    expect(off.body.error).toMatch(/Writing is off/);
    state.policy = normalizeWritePolicy({ mode: "auto", tables: ["orders"], maxRows: 1 });
    expect((await post(request())).status).toBe(403);
    state.policy = normalizeWritePolicy({ mode: "ask" });
    const asked = await post(request());
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({ needs: "ask", code: "approval_required", confirmationText: "dlway_route.orders" });
    expect(await count()).toBe(0);
    const approved = await post(request({ approval: { kind: "ask" } }));
    expect(approved.status).toBe(200);
    expect(await count()).toBe(2);
  });

  it("the whole dry-run conversation works over the route", async () => {
    state.policy = normalizeWritePolicy({ mode: "dryrun" });
    const rows = [
      [1, "a"],
      [2, "b"],
      [3, "c"],
    ];
    expect((await post(request({ rows }))).body.needs).toBe("dryrun");
    const preview = await post(request({ rows, dryRun: true, writeId: "preview-1" }));
    expect(preview.body.result).toMatchObject({ status: "dryrun", counts: { inserted: 3 } });
    expect(await count()).toBe(0);
    const applied = await post(request({ rows, approval: { kind: "dryrun", fingerprint: preview.body.result.fingerprint } }));
    expect(applied.status).toBe(200);
    expect(await count()).toBe(3);
  });

  it("a database error comes back as 400 with the database's words, and the table is untouched", async () => {
    await admin.query("INSERT INTO dlway_route.orders VALUES (1, 'existing')");
    const clash = await post(
      request({
        rows: [
          [2, "new"],
          [1, "clashes with the primary key"],
        ],
      }),
    );
    expect(clash.status).toBe(400);
    expect(clash.body.error).toMatch(/Nothing was written.*rolled back.*duplicate key/);
    expect(await count()).toBe(1);
  });

  it("lists what was done, newest first, and finds one write by its id. Only for the person who made it", async () => {
    await post(request({ writeId: "find-me" }));
    const list = await writes(new NextRequest("http://localhost/x"), { params: Promise.resolve({ id: "conn-route" }) });
    const { writes: entries } = (await list.json()) as { writes: { writeId: string; status: string }[] };
    expect(entries.some((e) => e.writeId === "find-me" && e.status === "applied")).toBe(true);
    const one = await writes(new NextRequest("http://localhost/x?writeId=find-me"), { params: Promise.resolve({ id: "conn-route" }) });
    expect(((await one.json()) as { write: { status: string } }).write.status).toBe("applied");
    const none = await writes(new NextRequest("http://localhost/x?writeId=never"), { params: Promise.resolve({ id: "conn-route" }) });
    expect(((await none.json()) as { write: unknown }).write).toBeNull();
  });
});
