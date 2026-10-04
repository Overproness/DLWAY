// The queue behind the approval dialog: questions wait for an answer, in order; an answer settles exactly its own question; a question nobody answers, or whose run is stopped, is
// answered "no". And the helpers that word a write for a person.

import { describe, it, expect, afterEach, vi } from "vitest";
import { APPROVAL_TIMEOUT_MS, createApprovalQueue, getWriteApprovalHandler, setWriteApprovalHandler, type WriteApprovalRequest } from "../../../lib/pipelines/runtime/writeApprovals";
import { describePendingWrite, describeWrite, frameToWriteRows, writeIdFor, writeSettingsProblem, writeTableLabel } from "../../../lib/pipelines/data/databaseWrite";

const request = (patch: Partial<WriteApprovalRequest> = {}): WriteApprovalRequest => ({
  requirement: "ask",
  connectionName: "Warehouse",
  table: "public.orders",
  kind: "append",
  rows: 3,
  confirmationText: "public.orders",
  ...patch,
});

afterEach(() => {
  vi.useRealTimers();
  setWriteApprovalHandler(null);
});

describe("the approval queue", () => {
  it("holds a question until it is answered, and resolves with the answer", async () => {
    const queue = createApprovalQueue();
    const answer = queue.request(request());
    expect(queue.pending()).toHaveLength(1);
    expect(queue.pending()[0].request.table).toBe("public.orders");
    queue.answer(queue.pending()[0].id, { approved: true, typed: "x" });
    await expect(answer).resolves.toEqual({ approved: true, typed: "x" });
    expect(queue.pending()).toEqual([]);
  });

  it("keeps questions in the order they were asked, and an answer settles only its own", async () => {
    const queue = createApprovalQueue();
    const first = queue.request(request({ table: "a" }));
    const second = queue.request(request({ table: "b" }));
    const [a, b] = queue.pending();
    expect([a.request.table, b.request.table]).toEqual(["a", "b"]);
    queue.answer(b.id, { approved: false });
    await expect(second).resolves.toEqual({ approved: false });
    expect(queue.pending().map((p) => p.request.table)).toEqual(["a"]);
    queue.answer(a.id, { approved: true });
    await expect(first).resolves.toEqual({ approved: true });
  });

  it("answering twice, or answering something that isn't there, changes nothing", async () => {
    const queue = createApprovalQueue();
    const answer = queue.request(request());
    const id = queue.pending()[0].id;
    queue.answer(id, { approved: true });
    queue.answer(id, { approved: false });
    queue.answer("nope", { approved: true });
    await expect(answer).resolves.toEqual({ approved: true });
  });

  it("tells whoever is watching when the questions change", async () => {
    const queue = createApprovalQueue();
    const seen: number[] = [];
    const unsubscribe = queue.subscribe(() => seen.push(queue.pending().length));
    const answer = queue.request(request());
    queue.answer(queue.pending()[0].id, { approved: true });
    await answer;
    unsubscribe();
    queue.request(request());
    expect(seen).toEqual([1, 0]);
  });

  it("a question nobody answers is answered no after the timeout", async () => {
    vi.useFakeTimers();
    const queue = createApprovalQueue();
    const answer = queue.request(request());
    await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS + 1);
    await expect(answer).resolves.toEqual({ approved: false });
    expect(queue.pending()).toEqual([]);
  });

  it("a stopped run withdraws its question, and a run that was already stopped never asks", async () => {
    const queue = createApprovalQueue();
    const controller = new AbortController();
    const answer = queue.request(request(), controller.signal);
    controller.abort();
    await expect(answer).resolves.toEqual({ approved: false });
    expect(queue.pending()).toEqual([]);
    const already = new AbortController();
    already.abort();
    await expect(queue.request(request(), already.signal)).resolves.toEqual({ approved: false });
    expect(queue.pending()).toEqual([]);
  });

  it("is reached through one registered handler, which can be removed", () => {
    expect(getWriteApprovalHandler()).toBeNull();
    const queue = createApprovalQueue();
    setWriteApprovalHandler(queue.request);
    expect(getWriteApprovalHandler()).toBe(queue.request);
    setWriteApprovalHandler(null);
    expect(getWriteApprovalHandler()).toBeNull();
  });
});

describe("what a write says about itself", () => {
  it("names the table the way it is typed to confirm", () => {
    expect(writeTableLabel({ schema: "sales", name: "orders" })).toBe("sales.orders");
    expect(writeTableLabel({ name: "orders" })).toBe("orders");
    expect(writeIdFor("run9", "node3")).toBe("run9:node3");
  });

  it("finds what is wrong with a step's settings", () => {
    const ok = { connectionId: "c", table: { engine: "postgres", name: "t" }, kind: "append" as const };
    expect(writeSettingsProblem(ok)).toBeNull();
    expect(writeSettingsProblem({ ...ok, connectionId: " " })).toMatch(/Choose a database connection/);
    expect(writeSettingsProblem({ ...ok, table: { engine: "postgres", name: "" } })).toMatch(/Choose the table/);
    expect(writeSettingsProblem({ ...ok, table: { engine: "snowflake", name: "t" } })).toMatch(/Postgres, MySQL and SQL Server/);
    expect(writeSettingsProblem({ ...ok, kind: "upsert" })).toMatch(/key columns/);
    expect(writeSettingsProblem({ ...ok, kind: "upsert", keyColumns: ["", " "] })).toMatch(/key columns/);
    expect(writeSettingsProblem({ ...ok, kind: "upsert", keyColumns: ["id"] })).toBeNull();
  });

  it("sends a dataset as rows of plain values in column order", () => {
    const df = {
      rowCount: 3,
      columns: [
        { name: "a", type: "float64" as const, values: [1, Number.NaN, undefined as unknown as number] },
        { name: "b", type: "string" as const, values: ["x", null, "z"] },
        { name: "c", type: "boolean" as const, values: [true, false, null] },
      ],
    };
    expect(frameToWriteRows(df)).toEqual({
      columns: ["a", "b", "c"],
      rows: [
        [1, "x", true],
        [null, null, false],
        [null, "z", null],
      ],
    });
  });

  it("describes what was done, and what would be", () => {
    const counts = { rows: 120, inserted: 70, updated: 50, deleted: 0, duplicatesDropped: 0 };
    expect(describeWrite("append", counts, "orders")).toBe("Added 120 rows to orders.");
    expect(describeWrite("append", counts, "orders", true)).toBe("Would add 120 rows to orders.");
    expect(describeWrite("upsert", counts, "orders")).toBe("Wrote 120 rows to orders: 50 replaced, 70 added.");
    expect(describeWrite("upsert", counts, "orders", true)).toBe("Would write 120 rows to orders: 50 replacing existing rows, 70 added.");
    expect(describeWrite("replace", { ...counts, deleted: 1 }, "orders")).toBe("Replaced the 1 row of orders with 120 rows.");
    expect(describeWrite("upsert", { ...counts, duplicatesDropped: 2 }, "orders")).toContain("(2 rows shared a key with a later row and were left out)");
    expect(describeWrite("append", { ...counts, rows: 1 }, "orders")).toBe("Added 1 row to orders.");
  });

  it("before any dry run it says only what the kind of write does, never a breakdown it cannot know", () => {
    expect(describePendingWrite("append", 120, "orders")).toBe("Would add 120 rows to orders.");
    expect(describePendingWrite("replace", 1, "orders")).toBe("Would remove every row of orders and put 1 row in their place.");
    const upsert = describePendingWrite("upsert", 5, "orders");
    expect(upsert).toBe("Would write 5 rows to orders: a row whose key is already there is replaced, the others are added.");
    expect(upsert).not.toMatch(/\d+ added|\d+ replaced/);
  });
});
