// performWrite: the whole path from request to commit, with a fake engine that records what it was asked to do and a log kept in memory. What is checked is the ORDER of the
// safeguards (nothing reaches the engine until the policy, the table and the approval have passed), and that a failure leaves nothing behind.

import { describe, it, expect, beforeEach } from "vitest";
import { createMemoryWriteLog } from "../../../lib/database/write/log";
import { performWrite, WriteError, DRY_RUN_VALID_MS, type TargetInfo, type WriteBackend, type WriteRequest } from "../../../lib/database/write/execute";
import type { WritePolicy } from "../../../lib/database/write/policy";
import type { Statement, WriteDialect } from "../../../lib/database/write/sql";

interface FakeBackend extends WriteBackend {
  statements: Statement[];
  transactions: { commit: boolean; completed: boolean }[];
  existingKeys: number;
  failOn: RegExp | null;
}

function fakeBackend(patch: { dialect?: WriteDialect; info?: TargetInfo | null; unique?: string[][]; existingKeys?: number } = {}): FakeBackend {
  const backend: FakeBackend = {
    dialect: patch.dialect ?? "postgres",
    defaultSchema: patch.dialect === "mysql" ? undefined : "public",
    systemSchemas: ["pg_catalog", "information_schema", "sys", "mysql"],
    statements: [],
    transactions: [],
    existingKeys: patch.existingKeys ?? 0,
    failOn: null,
    async describe() {
      return patch.info === undefined
        ? {
            kind: "table",
            columns: [
              { name: "id", nullable: false },
              { name: "name", nullable: true },
              { name: "score", nullable: true },
            ],
          }
        : patch.info;
    },
    async uniqueKeys() {
      return patch.unique ?? [["id"]];
    },
    async transaction(commit, fn) {
      const record = { commit, completed: false };
      backend.transactions.push(record);
      const value = await fn({
        async exec(statement) {
          backend.statements.push(statement);
          if (backend.failOn?.test(statement.sql)) throw new Error("duplicate key value violates unique constraint");
          if (/^SELECT COUNT/.test(statement.sql)) return { rowCount: 1, rows: [{ n: String(backend.existingKeys) }] };
          if (/^DELETE/.test(statement.sql)) return { rowCount: 7, rows: [] };
          return { rowCount: 1, rows: [] };
        },
      });
      record.completed = true;
      return value;
    },
  };
  return backend;
}

const POLICY = (patch: Partial<WritePolicy> = {}): WritePolicy => ({ mode: "auto", tables: ["orders"], maxRows: 1000, ...patch });
const request = (patch: Partial<WriteRequest> = {}): WriteRequest => ({
  table: { name: "orders" },
  kind: "append",
  columns: ["id", "name"],
  rows: [
    [1, "a"],
    [2, "b"],
  ],
  dryRun: false,
  writeId: "run1:step1",
  ...patch,
});

let log: ReturnType<typeof createMemoryWriteLog>;
let clock = 1_000_000;
const identity = { userId: "u1", connectionId: "c1" };
const deps = (backend: FakeBackend, policy: WritePolicy) => ({ backend, policy, log, identity, now: () => clock });
const refusal = async (promise: Promise<unknown>): Promise<WriteError> => {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(WriteError);
    return err as WriteError;
  }
  throw new Error("expected the write to be refused");
};

beforeEach(() => {
  log = createMemoryWriteLog();
  clock = 1_000_000;
});

describe("what is refused before anything is sent to the engine", () => {
  it("a connection with writing off", async () => {
    const backend = fakeBackend();
    const error = await refusal(performWrite(deps(backend, POLICY({ mode: "off" })), request()));
    expect(error).toMatchObject({ status: 403, extra: { code: "not_allowed" } });
    expect(backend.statements).toEqual([]);
    expect(backend.transactions).toEqual([]);
  });

  it("a table that isn't on the list, too many rows, and a system schema", async () => {
    const backend = fakeBackend();
    expect((await refusal(performWrite(deps(backend, POLICY({ tables: ["items"] })), request()))).message).toMatch(/isn't on this connection's list/);
    expect(await refusal(performWrite(deps(backend, POLICY({ maxRows: 1 })), request()))).toMatchObject({ status: 403, extra: { code: "too_many_rows" } });
    expect(await refusal(performWrite(deps(backend, POLICY({ tables: [] })), request({ table: { schema: "pg_catalog", name: "pg_class" } })))).toMatchObject({ extra: { code: "system_schema" } });
    expect(backend.transactions).toEqual([]);
  });

  it("a write with too many values in all, however few rows: rows × columns is bounded, not just rows", async () => {
    const backend = fakeBackend();
    const columns = Array.from({ length: 500 }, (_, i) => `c${i}`);
    // 500 columns × 10,001 rows is just over 5,000,000 values
    const rows = Array.from({ length: 10_001 }, () => columns.map(() => 1));
    const error = await refusal(performWrite(deps(backend, POLICY({ maxRows: 20_000 })), request({ columns, rows })));
    expect(error).toMatchObject({ status: 403, extra: { code: "too_many_values" } });
    expect(error.message).toMatch(/one write can carry up to 5,000,000/);
    expect(backend.transactions).toEqual([]);
  });

  it("a malformed request: no rows, a ragged row, a value that isn't plain, an infinite number, a repeated column", async () => {
    const backend = fakeBackend();
    const code = async (patch: Partial<WriteRequest>) => (await refusal(performWrite(deps(backend, POLICY()), request(patch)))).extra.code;
    expect(await code({ rows: [] })).toBe("no_rows");
    expect(await code({ rows: [[1]] })).toBe("bad_request");
    expect(await code({ rows: [[1, { nested: true } as never]] })).toBe("bad_value");
    expect(await code({ rows: [[1, Infinity]] })).toBe("bad_value");
    expect(await code({ columns: ["id", "ID"] })).toBe("bad_request");
    expect(await code({ writeId: "" })).toBe("bad_request");
    expect(backend.transactions).toEqual([]);
  });

  it("a table that doesn't exist, a view, and columns the table doesn't have", async () => {
    expect(await refusal(performWrite(deps(fakeBackend({ info: null }), POLICY()), request()))).toMatchObject({ extra: { code: "no_table" } });
    expect(await refusal(performWrite(deps(fakeBackend({ info: { kind: "view", columns: [] } }), POLICY()), request()))).toMatchObject({ extra: { code: "not_a_table" } });
    const error = await refusal(performWrite(deps(fakeBackend(), POLICY()), request({ columns: ["id", "nope"] })));
    expect(error.extra.code).toBe("unknown_columns");
    expect(error.message).toMatch(/no column named "nope"\. Its columns are id, name, score/);
  });

  it("MySQL with no default database asks for the database to be named", async () => {
    const error = await refusal(performWrite(deps(fakeBackend({ dialect: "mysql" }), POLICY()), request()));
    expect(error.message).toMatch(/Name the database/);
  });

  it("Postgres column names are exact, MySQL and SQL Server find a column in another case", async () => {
    const asked = request({ columns: ["ID", "NAME"] });
    expect((await refusal(performWrite(deps(fakeBackend({ dialect: "postgres" }), POLICY()), asked))).extra.code).toBe("unknown_columns");
    const backend = fakeBackend({ dialect: "mssql" });
    const result = await performWrite(deps(backend, POLICY()), asked);
    expect(result.status).toBe("applied");
    expect(backend.statements[0].sql).toContain("([id], [name])");
  });
});

describe("append", () => {
  it("writes the rows in one committed transaction and records it", async () => {
    const backend = fakeBackend();
    const result = await performWrite(deps(backend, POLICY()), request());
    expect(result).toMatchObject({ status: "applied", table: "public.orders", mode: "auto", counts: { rows: 2, inserted: 2, updated: 0, deleted: 0 } });
    expect(backend.transactions).toEqual([{ commit: true, completed: true }]);
    expect(backend.statements).toHaveLength(1);
    expect(backend.statements[0].sql).toMatch(/^INSERT INTO "public"."orders"/);
    expect(log.entries).toMatchObject([{ writeId: "run1:step1", status: "applied", kind: "append", mode: "auto", approval: "none", rows: 2, table: "public.orders" }]);
  });

  it("splits a large write into statements the engine accepts, still in one transaction", async () => {
    const backend = fakeBackend({ dialect: "mssql" });
    const rows = Array.from({ length: 450 }, (_, i) => [i, `n${i}`]);
    await performWrite(deps(backend, POLICY({ maxRows: 1000 })), request({ rows }));
    expect(backend.statements.map((s) => s.params.length / 2)).toEqual([450]); // 2 columns: 1,000 rows fit under 2,000 parameters
    const wide = fakeBackend({ dialect: "mssql", info: { kind: "table", columns: Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, nullable: true })) } });
    await performWrite(
      deps(wide, POLICY({ maxRows: 1000 })),
      request({ writeId: "run1:wide", columns: Array.from({ length: 20 }, (_, i) => `c${i}`), rows: Array.from({ length: 250 }, () => Array.from({ length: 20 }, () => 1)) }),
    );
    expect(wide.statements.map((s) => s.params.length)).toEqual([2000, 2000, 1000]);
    expect(wide.transactions).toHaveLength(1);
  });
});

describe("upsert", () => {
  const upsert = (patch: Partial<WriteRequest> = {}) => request({ kind: "upsert", keyColumns: ["id"], ...patch });

  it("counts the rows it replaces and the rows it adds", async () => {
    const backend = fakeBackend({ existingKeys: 1 });
    const result = await performWrite(deps(backend, POLICY()), upsert());
    expect(result.counts).toEqual({ rows: 2, inserted: 1, updated: 1, deleted: 0, duplicatesDropped: 0 });
    expect(backend.statements.map((s) => s.sql.split(" ")[0])).toEqual(["SELECT", "INSERT"]);
    expect(backend.statements[1].sql).toMatch(/ON CONFLICT \("id"\) DO UPDATE/);
  });

  it("refuses key columns that aren't a unique key of the table, and a table with none", async () => {
    const error = await refusal(performWrite(deps(fakeBackend({ unique: [["id", "name"]] }), POLICY()), upsert()));
    expect(error).toMatchObject({ extra: { code: "key_not_unique" } });
    expect(error.message).toMatch(/would add duplicates instead of replacing\. Its unique keys are: \(id, name\)/);
    expect((await refusal(performWrite(deps(fakeBackend({ unique: [] }), POLICY()), upsert()))).message).toMatch(/has no primary key or unique index/);
    // the same columns in another order are the same key
    expect((await performWrite(deps(fakeBackend({ unique: [["name", "id"]] }), POLICY()), upsert({ keyColumns: ["id", "name"] }))).status).toBe("applied");
  });

  it("refuses with no key, a key that isn't in the rows or the table, and a row with an empty key", async () => {
    const backend = fakeBackend();
    expect((await refusal(performWrite(deps(backend, POLICY()), upsert({ keyColumns: [] })))).extra.code).toBe("no_key");
    expect((await refusal(performWrite(deps(backend, POLICY()), upsert({ keyColumns: ["nope"] })))).extra.code).toBe("no_key");
    expect((await refusal(performWrite(deps(backend, POLICY()), upsert({ columns: ["name", "score"], rows: [["a", 1]] })))).message).toMatch(/key column "id" isn't in the rows/);
    expect((await refusal(performWrite(deps(backend, POLICY()), upsert({ rows: [[null, "a"]] })))).extra.code).toBe("null_key");
    expect(backend.transactions).toEqual([]);
  });

  it("when two rows share a key the later one wins, and says how many it dropped", async () => {
    const backend = fakeBackend();
    const result = await performWrite(
      deps(backend, POLICY()),
      upsert({
        rows: [
          [1, "first"],
          [2, "x"],
          [1, "last"],
        ],
      }),
    );
    expect(result.counts).toMatchObject({ rows: 2, duplicatesDropped: 1 });
    const insert = backend.statements.find((s) => s.sql.startsWith("INSERT"))!;
    expect(insert.params).toEqual([1, "last", 2, "x"]);
  });
});

describe("replace", () => {
  it("deletes first and then inserts, and reports what it removed", async () => {
    const backend = fakeBackend();
    const result = await performWrite(deps(backend, POLICY()), request({ kind: "replace" }));
    expect(backend.statements.map((s) => s.sql.split(" ")[0])).toEqual(["DELETE", "INSERT"]);
    expect(result.counts).toMatchObject({ deleted: 7, inserted: 2 });
  });
});

describe("approval", () => {
  it("ask: refused with what it needs, then done with a click", async () => {
    const backend = fakeBackend();
    const asking = POLICY({ mode: "ask" });
    const error = await refusal(performWrite(deps(backend, asking), request()));
    expect(error).toMatchObject({ status: 409, extra: { needs: "ask", code: "approval_required", confirmationText: "public.orders" } });
    expect(backend.transactions).toEqual([]);
    expect(log.entries).toEqual([]); // a write that wasn't allowed to start leaves no 'started' entry to block its retry
    const done = await performWrite(deps(backend, asking), request({ approval: { kind: "ask" } }));
    expect(done.status).toBe("applied");
    expect(log.entries[0].approval).toBe("ask");
  });

  it("ask: emptying a table needs its name typed", async () => {
    const asking = POLICY({ mode: "ask" });
    const error = await refusal(performWrite(deps(fakeBackend(), asking), request({ kind: "replace", approval: { kind: "ask" } })));
    expect(error.extra.needs).toBe("typed");
    expect((await performWrite(deps(fakeBackend(), asking), request({ kind: "replace", approval: { kind: "typed", typed: "public.orders" } }))).status).toBe("applied");
  });

  it("typed: the right name only", async () => {
    const typed = POLICY({ mode: "typed" });
    const wrong = await refusal(performWrite(deps(fakeBackend(), typed), request({ approval: { kind: "typed", typed: "orders" } })));
    expect(wrong).toMatchObject({ status: 409, extra: { needs: "typed" } });
    expect((await performWrite(deps(fakeBackend(), typed), request({ approval: { kind: "typed", typed: "public.orders" } }))).status).toBe("applied");
  });

  it("dry run first: a preview rolls back and changes nothing; only exactly those rows can then be applied", async () => {
    const backend = fakeBackend({ existingKeys: 1 });
    const mode = POLICY({ mode: "dryrun" });
    const upsert = (patch: Partial<WriteRequest> = {}) => request({ kind: "upsert", keyColumns: ["id"], ...patch });

    expect(await refusal(performWrite(deps(backend, mode), upsert()))).toMatchObject({ status: 409, extra: { needs: "dryrun" } });

    const preview = await performWrite(deps(backend, mode), upsert({ dryRun: true, writeId: "preview" }));
    expect(preview).toMatchObject({ status: "dryrun", counts: { inserted: 1, updated: 1 } });
    expect(backend.transactions).toEqual([{ commit: false, completed: true }]);
    expect(log.entries).toMatchObject([{ dryRun: true, status: "dryrun", writeId: null }]);

    // different rows than the ones previewed
    const other = await refusal(
      performWrite(
        deps(backend, mode),
        upsert({
          rows: [
            [1, "changed"],
            [2, "b"],
          ],
          approval: { kind: "dryrun", fingerprint: preview.fingerprint },
        }),
      ),
    );
    expect(other.message).toMatch(/aren't the ones that were previewed/);
    // a fingerprint the server never saw
    expect((await refusal(performWrite(deps(backend, mode), upsert({ approval: { kind: "dryrun", fingerprint: "made-up" } })))).message).toMatch(/aren't the ones that were previewed/);

    const applied = await performWrite(deps(backend, mode), upsert({ approval: { kind: "dryrun", fingerprint: preview.fingerprint } }));
    expect(applied).toMatchObject({ status: "applied", fingerprint: preview.fingerprint });
    expect(backend.transactions.at(-1)).toEqual({ commit: true, completed: true });
  });

  it("a preview goes stale: half an hour later it can no longer be applied", async () => {
    const mode = POLICY({ mode: "dryrun" });
    const backend = fakeBackend();
    const preview = await performWrite(deps(backend, mode), request({ dryRun: true, writeId: "preview" }));
    clock += DRY_RUN_VALID_MS + 1;
    const error = await refusal(performWrite(deps(backend, mode), request({ approval: { kind: "dryrun", fingerprint: preview.fingerprint } })));
    expect(error.message).toMatch(/expired or was never made/);
  });

  it("a preview made by someone else on the same connection doesn't count", async () => {
    const mode = POLICY({ mode: "dryrun" });
    const backend = fakeBackend();
    const preview = await performWrite({ ...deps(backend, mode), identity: { userId: "someone-else", connectionId: "c1" } }, request({ dryRun: true, writeId: "preview" }));
    const error = await refusal(performWrite(deps(backend, mode), request({ approval: { kind: "dryrun", fingerprint: preview.fingerprint } })));
    expect(error.extra.needs).toBe("dryrun");
  });

  it("auto needs no evidence, but a dry run is still allowed in it", async () => {
    const backend = fakeBackend();
    expect((await performWrite(deps(backend, POLICY()), request({ dryRun: true, writeId: "p" }))).status).toBe("dryrun");
    expect((await performWrite(deps(backend, POLICY()), request())).status).toBe("applied");
  });
});

describe("replays and failures", () => {
  it("asking again for a write that was applied returns what happened and writes nothing", async () => {
    const backend = fakeBackend();
    const first = await performWrite(deps(backend, POLICY()), request());
    const transactions = backend.transactions.length;
    const second = await performWrite(deps(backend, POLICY()), request());
    expect(second).toMatchObject({ status: "applied", replayed: true, counts: first.counts });
    expect(backend.transactions).toHaveLength(transactions);
  });

  it("the same id with different rows is refused, not replayed", async () => {
    const backend = fakeBackend();
    await performWrite(deps(backend, POLICY()), request());
    const error = await refusal(performWrite(deps(backend, POLICY()), request({ rows: [[9, "z"]] })));
    expect(error.extra.code).toBe("write_id_reused");
  });

  it("a write that started and never reported back is not repeated: nobody knows whether it landed", async () => {
    const backend = fakeBackend();
    const rows = request().rows;
    await log.start({
      userId: "u1",
      connectionId: "c1",
      writeId: "run1:step1",
      dryRun: false,
      table: "public.orders",
      kind: "append",
      mode: "auto",
      approval: "none",
      fingerprint: "irrelevant",
      rows: rows.length,
      status: "started",
      createdAt: clock,
    });
    // the fingerprint of the earlier attempt must match for it to be the same write; make it the same by running the same write through a probe first
    log.entries[0].fingerprint = (await performWrite(deps(fakeBackend(), POLICY()), request({ dryRun: true, writeId: "probe" }))).fingerprint;
    const error = await refusal(performWrite(deps(backend, POLICY()), request()));
    expect(error).toMatchObject({ status: 409, extra: { code: "unknown_outcome" } });
    expect(backend.transactions).toEqual([]);
  });

  it("a database error rolls everything back, is recorded as failed, and the write can be tried again", async () => {
    const backend = fakeBackend();
    backend.failOn = /^INSERT/;
    const error = await refusal(performWrite(deps(backend, POLICY()), request()));
    expect(error).toMatchObject({ status: 400, extra: { code: "database_error" } });
    expect(error.message).toMatch(/Nothing was written(?:, |: |\. | - )the database refused it, and the transaction was rolled back: duplicate key/);
    expect(backend.transactions).toEqual([{ commit: true, completed: false }]);
    expect(log.entries).toMatchObject([{ status: "failed", error: expect.stringContaining("duplicate key") }]);
    backend.failOn = null;
    const retry = await performWrite(deps(backend, POLICY()), request());
    expect(retry).toMatchObject({ status: "applied" });
    expect(retry.replayed).toBeUndefined();
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0].status).toBe("applied");
  });

  it("a preview that fails says so and writes nothing", async () => {
    const backend = fakeBackend();
    backend.failOn = /^INSERT/;
    const error = await refusal(performWrite(deps(backend, POLICY()), request({ dryRun: true, writeId: "p" })));
    expect(error.message).toMatch(/^The preview failed: duplicate key/);
    expect(log.entries).toEqual([]);
  });

  it("if the log can't be told after the commit, the write still reports as applied and a replay then refuses instead of writing twice", async () => {
    const backend = fakeBackend();
    const original = log.finish;
    log.finish = async () => {
      throw new Error("log is down");
    };
    const result = await performWrite(deps(backend, POLICY()), request());
    expect(result.status).toBe("applied");
    log.finish = original;
    expect(log.entries[0].status).toBe("started");
    expect((await refusal(performWrite(deps(backend, POLICY()), request()))).extra.code).toBe("unknown_outcome");
  });
});
