// data.writeDatabase: the step that changes something outside the project. Its flow is checked with the server and the person both stood in for: what it sends, when it asks, what it asks
// with, what it does when nobody can be asked, and what it says when the reply is lost. (The server's own rules are in __tests__/database/write; the engines in __tests__/live.)

import { describe, it, expect, beforeEach, vi } from "vitest";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import type { ExecuteContext } from "../../../lib/pipelines/types";
import type { WriteDatabaseAdapterConfig, WriteReply } from "../../../lib/pipelines/adapters/writeDatabaseAdapter";
import { setWriteApprovalHandler } from "../../../lib/pipelines/runtime/writeApprovals";

const state = { df: null as DataFrame | null, runs: new Map<string, { triggerContext: unknown }>() };

vi.mock("../../../lib/pipelines/assets/loadVersionFrame", () => ({
  ML_MAX_ROWS: 200_000,
  loadVersionFrame: async () => (state.df ? { ok: true, df: state.df, version: { id: "v1" } } : { ok: false, message: 'The "data" input isn\'t connected to a step that produced a dataset.' }),
}));
vi.mock("../../../lib/pipelines/runs/store", () => ({ getRun: async (id: string) => state.runs.get(id) }));

const { writeDatabaseAdapter, isRunAttended } = await import("../../../lib/pipelines/adapters/writeDatabaseAdapter");

const frame = (headers: string[], rows: (string | number | null)[][]): DataFrame => ({
  rowCount: rows.length,
  columns: headers.map((name, i) => ({ name, type: "string", values: rows.map((r) => r[i]) })),
});

const config = (patch: Partial<WriteDatabaseAdapterConfig> = {}): WriteDatabaseAdapterConfig => ({
  projectId: "p1",
  connectionId: "conn1",
  connectionName: "Warehouse",
  table: { engine: "postgres", schema: "public", name: "orders" },
  kind: "append",
  ...patch,
});

function makeCtx(options: {
  replies: (WriteReply | Error)[];
  config?: WriteDatabaseAdapterConfig;
  answers?: ({ approved: true; typed?: string } | { approved: false })[];
  status?: unknown;
  runId?: string;
}) {
  const sent: Record<string, unknown>[] = [];
  const asked: Record<string, unknown>[] = [];
  const replies = [...options.replies];
  const answers = [...(options.answers ?? [])];
  const signals: (AbortSignal | undefined)[] = [];
  const services = {
    engine: {},
    getAccountToken: async () => "token",
    databaseWrite: async (_id: string, body: unknown) => {
      sent.push(body as Record<string, unknown>);
      const next = replies.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return next;
    },
    databaseWriteStatus: async () => {
      if (options.status instanceof Error) throw options.status;
      return options.status ?? null;
    },
    requestWriteApproval: options.answers
      ? async (request: Record<string, unknown>, signal?: AbortSignal) => {
          asked.push(request);
          signals.push(signal);
          return answers.shift() ?? { approved: false as const };
        }
      : undefined,
  } as Record<string, unknown>;
  const ctx: ExecuteContext<WriteDatabaseAdapterConfig> = {
    projectId: "p1",
    definitionId: "d1",
    runId: options.runId ?? "run1",
    nodeId: "node1",
    attemptId: "a1",
    config: options.config ?? config(),
    inputs: { data: { kind: "Dataset", projectId: "p1", assetId: "ds1", versionId: "v1", completeness: "full", label: "3 rows" } },
    runtimeServices: services,
    cancellationSignal: new AbortController().signal,
  };
  return { ctx, sent, asked, signals, services };
}

const applied = (counts = { rows: 3, inserted: 3, updated: 0, deleted: 0, duplicatesDropped: 0 }): WriteReply => ({
  ok: true,
  status: 200,
  body: { result: { status: "applied", counts, fingerprint: "fp", table: "public.orders", mode: "auto" } },
});
const needs = (requirement: string, extra: Record<string, unknown> = {}): WriteReply => ({
  ok: false,
  status: 409,
  body: { error: `needs ${requirement}`, needs: requirement, code: "approval_required", confirmationText: "public.orders", ...extra },
});
const dryRun = (counts = { rows: 3, inserted: 2, updated: 1, deleted: 0, duplicatesDropped: 0 }): WriteReply => ({
  ok: true,
  status: 200,
  body: { result: { status: "dryrun", counts, fingerprint: "fp-preview", table: "public.orders", mode: "dryrun" } },
});

beforeEach(() => {
  state.df = frame(
    ["id", "name"],
    [
      [1, "a"],
      [2, "b"],
      [3, null],
    ],
  );
  state.runs = new Map();
  setWriteApprovalHandler(null);
});

describe("settings", () => {
  it("are checked before anything is read or sent", async () => {
    const problem = async (c: Partial<WriteDatabaseAdapterConfig>) => (await writeDatabaseAdapter.validate!(config(c))).issues.map((i) => i.message).join(" | ");
    expect(await problem({})).toBe("");
    expect(await problem({ connectionId: "" })).toMatch(/Choose a database connection/);
    expect(await problem({ table: { engine: "postgres", name: "" } })).toMatch(/Choose the table/);
    expect(await problem({ table: { engine: "mongodb", name: "x" } })).toMatch(/Postgres, MySQL and SQL Server/);
    expect(await problem({ kind: "upsert" })).toMatch(/Name the key columns/);
    expect(await problem({ kind: "upsert", keyColumns: ["id"] })).toBe("");
  });

  it("is declared as a write outside the project that is never retried, cached or cancelled mid-write", () => {
    expect(writeDatabaseAdapter).toMatchObject({ sideEffects: "external-write", capabilities: { retries: false, cancellation: false, deterministicCaching: false } });
    expect(writeDatabaseAdapter.cacheResult).toBeFalsy();
  });
});

describe("a connection that needs no approval (auto)", () => {
  it("sends the dataset as rows, in one request that names the write after the run and the step, and passes the dataset on", async () => {
    const { ctx, sent } = makeCtx({ replies: [applied()] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result.ok, result.reason).toBe(true);
    expect(sent).toEqual([
      {
        table: { schema: "public", name: "orders" },
        kind: "append",
        columns: ["id", "name"],
        rows: [
          [1, "a"],
          [2, "b"],
          [3, null],
        ],
        writeId: "run1:node1",
        dryRun: false,
      },
    ]);
    expect(result.outputs.output).toMatchObject({ assetId: "ds1", versionId: "v1", producedByOperationId: "data.writeDatabase" });
    expect(result.note).toBe("Added 3 rows to Warehouse: public.orders. All in one transaction.");
  });

  it("an upsert sends its key columns and says how many rows replaced and how many were added", async () => {
    const { ctx, sent } = makeCtx({ config: config({ kind: "upsert", keyColumns: [" id "] }), replies: [applied({ rows: 3, inserted: 1, updated: 2, deleted: 0, duplicatesDropped: 0 })] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(sent[0]).toMatchObject({ kind: "upsert", keyColumns: ["id"] });
    expect(result.note).toMatch(/Wrote 3 rows to Warehouse: public\.orders: 2 replaced, 1 added/);
  });

  it("a number that isn't one (NaN, infinity) goes as empty, never as text a database can't read", async () => {
    state.df = frame(["x"], [[Number.NaN], [Number.POSITIVE_INFINITY], [1.5]]);
    const { ctx, sent } = makeCtx({ replies: [applied()] });
    await writeDatabaseAdapter.execute(ctx);
    expect(sent[0].rows).toEqual([[null], [null], [1.5]]);
  });

  it("no rows: nothing is sent and the step still passes the dataset on, but replacing a table with nothing is refused", async () => {
    state.df = frame(["id"], []);
    const append = makeCtx({ replies: [] });
    const result = await writeDatabaseAdapter.execute(append.ctx);
    expect(result).toMatchObject({ ok: true, note: expect.stringMatching(/No rows to write.*nothing was sent/) });
    expect(append.sent).toEqual([]);
    const replace = makeCtx({ config: config({ kind: "replace" }), replies: [] });
    const refused = await writeDatabaseAdapter.execute(replace.ctx);
    expect(refused).toMatchObject({ ok: false, reason: expect.stringMatching(/would empty it/) });
    expect(replace.sent).toEqual([]);
  });

  it("a dataset with too many values is refused before anything is built or sent, and says what to do", async () => {
    const wide = Array.from({ length: 200 }, (_, i) => `c${i}`);
    state.df = frame(
      wide,
      Array.from({ length: 25_001 }, () => wide.map(() => 1)),
    );
    const { ctx, sent } = makeCtx({ replies: [] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/5,000,200 values.*up to 5,000,000.*fewer columns/) });
    expect(sent).toEqual([]);
  });

  it("fails with the server's own words when it refuses", async () => {
    const { ctx } = makeCtx({ replies: [{ ok: false, status: 403, body: { error: "Writing is off for this connection.", code: "not_allowed" } }] });
    expect(await writeDatabaseAdapter.execute(ctx)).toMatchObject({ ok: false, reason: "Writing is off for this connection." });
  });

  it("fails when the input isn't a dataset, and when there is no signed-in account", async () => {
    state.df = null;
    expect(await writeDatabaseAdapter.execute(makeCtx({ replies: [] }).ctx)).toMatchObject({ ok: false, reason: expect.stringMatching(/isn't connected/) });
    state.df = frame(["id"], [[1]]);
    const noAccount = makeCtx({ replies: [] });
    (noAccount.services as { getAccountToken: () => Promise<null> }).getAccountToken = async () => null;
    expect(await writeDatabaseAdapter.execute(noAccount.ctx)).toMatchObject({ ok: false, reason: expect.stringMatching(/Sign in to DLWAY/) });
  });
});

describe("a connection that asks", () => {
  it("ask: shows what it is about to do and sends the write again with a click's worth of approval", async () => {
    const { ctx, sent, asked } = makeCtx({ replies: [needs("ask"), applied()], answers: [{ approved: true }] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result.ok, result.reason).toBe(true);
    expect(asked).toEqual([{ requirement: "ask", connectionName: "Warehouse", table: "public.orders", kind: "append", rows: 3, confirmationText: "public.orders" }]);
    expect(sent).toHaveLength(2);
    expect(sent[0].approval).toBeUndefined();
    expect(sent[1]).toMatchObject({ approval: { kind: "ask" }, dryRun: false, writeId: "run1:node1" });
  });

  it("declined: nothing more is sent, and the step fails saying nothing was written", async () => {
    const { ctx, sent } = makeCtx({ replies: [needs("ask")], answers: [{ approved: false }] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/wasn't approved, so nothing was written/) });
    expect(sent).toHaveLength(1);
  });

  it("typed: sends exactly what was typed", async () => {
    const { ctx, sent } = makeCtx({ replies: [needs("typed"), applied()], answers: [{ approved: true, typed: "public.orders" }] });
    await writeDatabaseAdapter.execute(ctx);
    expect(sent[1]).toMatchObject({ approval: { kind: "typed", typed: "public.orders" } });
  });

  it("dry run: previews first, shows the counts, and applies with the preview's fingerprint", async () => {
    const { ctx, sent, asked } = makeCtx({ replies: [needs("dryrun"), dryRun(), applied()], answers: [{ approved: true }] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result.ok, result.reason).toBe(true);
    expect(sent.map((s) => s.dryRun)).toEqual([false, true, false]);
    expect(asked[0]).toMatchObject({ requirement: "dryrun", preview: { inserted: 2, updated: 1 } });
    expect(sent[2]).toMatchObject({ approval: { kind: "dryrun", fingerprint: "fp-preview" }, dryRun: false });
  });

  it("dry run: a preview that fails stops before anyone is asked", async () => {
    const { ctx, asked } = makeCtx({ replies: [needs("dryrun"), { ok: false, status: 400, body: { error: "The preview failed: no such column" } }], answers: [{ approved: true }] });
    expect(await writeDatabaseAdapter.execute(ctx)).toMatchObject({ ok: false, reason: "The preview failed: no such column" });
    expect(asked).toEqual([]);
  });

  it("gives up if the server keeps asking, instead of looping", async () => {
    const { ctx, sent } = makeCtx({ replies: Array.from({ length: 10 }, () => needs("ask")), answers: Array.from({ length: 10 }, () => ({ approved: true as const })) });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/kept asking/) });
    expect(sent).toHaveLength(4);
  });

  it("the question is cancellable: the run's stop signal travels with it", async () => {
    const { ctx, signals } = makeCtx({ replies: [needs("ask"), applied()], answers: [{ approved: true }] });
    await writeDatabaseAdapter.execute(ctx);
    expect(signals[0]).toBe(ctx.cancellationSignal);
  });
});

describe("when nobody can be asked", () => {
  it("a scheduled run fails against a connection that asks, and the person is not interrupted", async () => {
    state.runs.set("run1", { triggerContext: { kind: "interval", scheduled: true } });
    const { ctx, asked } = makeCtx({ replies: [needs("ask")], answers: [{ approved: true }] });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/needs your approval.*a click.*nobody is here to give it(?:, |: |\. | - )a scheduled run can't be asked/) });
    expect(asked).toEqual([]);
  });

  it("with no approver registered at all (a test, a headless run) it fails the same way", async () => {
    const { ctx } = makeCtx({ replies: [needs("typed")] });
    expect(await writeDatabaseAdapter.execute(ctx)).toMatchObject({ ok: false, reason: expect.stringMatching(/typing the table's name.*nobody is here/) });
  });

  it("uses the registered approver when the step is given none of its own", async () => {
    const asked: unknown[] = [];
    setWriteApprovalHandler(async (request) => {
      asked.push(request);
      return { approved: true };
    });
    const { ctx, sent } = makeCtx({ replies: [needs("ask"), applied()] });
    expect((await writeDatabaseAdapter.execute(ctx)).ok).toBe(true);
    expect(asked).toHaveLength(1);
    expect(sent).toHaveLength(2);
  });

  it("knows a run is unattended when it was scheduled, or nested inside one that was", async () => {
    state.runs.set("manual", { triggerContext: { kind: "manual" } });
    state.runs.set("timer", { triggerContext: { kind: "interval", scheduled: true } });
    state.runs.set("child-of-timer", { triggerContext: { kind: "nested", parentRunId: "timer" } });
    state.runs.set("child-of-manual", { triggerContext: { kind: "nested", parentRunId: "manual" } });
    expect(await isRunAttended("manual")).toBe(true);
    expect(await isRunAttended("timer")).toBe(false);
    expect(await isRunAttended("child-of-timer")).toBe(false);
    expect(await isRunAttended("child-of-manual")).toBe(true);
    expect(await isRunAttended("unknown-run")).toBe(true);
  });
});

describe("a reply that was lost", () => {
  it("asks the server what became of the write: if it landed, the step succeeds and says how it knows", async () => {
    const { ctx } = makeCtx({ replies: [new Error("fetch failed")], status: { status: "applied", counts: { rows: 3, inserted: 3, updated: 0, deleted: 0, duplicatesDropped: 0 } } });
    const result = await writeDatabaseAdapter.execute(ctx);
    expect(result.ok, result.reason).toBe(true);
    expect(result.note).toMatch(/Added 3 rows.*the reply was lost, but the server's record shows it landed/);
  });

  it("if the server has no record, nothing was written, and it says so", async () => {
    const { ctx } = makeCtx({ replies: [new Error("fetch failed")], status: null });
    expect(await writeDatabaseAdapter.execute(ctx)).toMatchObject({ ok: false, reason: expect.stringMatching(/no record of this write\. Nothing was written\. Run the pipeline again/) });
  });

  it("if it started and never finished, or the record can't be read, it does not guess: look at the table", async () => {
    const started = makeCtx({ replies: [new Error("fetch failed")], status: { status: "started" } });
    expect(await writeDatabaseAdapter.execute(started.ctx)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/shows the write as "started" rather than finished.*not repeated automatically/),
    });
    const unreadable = makeCtx({ replies: [new Error("fetch failed")], status: new Error("503") });
    expect(await writeDatabaseAdapter.execute(unreadable.ctx)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/couldn't be checked whether the rows landed.*Look at public\.orders before running again/),
    });
  });
});
