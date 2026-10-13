// data.refreshDatabase read in key order and incrementally: pages that no write can shift, a position that moves only when the whole run
// succeeds, an overlap window for late rows, and honest notes when the table can only be read by position. The routes are a fake fetch that
// answers the way the real batch route does for a table with a primary key (and, when asked, the way it does for one without).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { DATABASE_PAGE_ROWS, databaseSignature } from "../../../lib/pipelines/data/databaseRef";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

const signedIn = (token: string | null) => vi.doMock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => token }) } }));

const table = { engine: "postgres", kind: "table" as const, database: "shop", schema: "public", name: "orders" };

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, registry, revisionStore, coordinator, runsStore, runner, jobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });

type Row = { id: number; updated: number; name: string };

interface Remote {
  rows: Row[];
  /** False: a table with no primary key(?:, |: |\. | - )the server answers by position and says nothing about paging. */
  keyed: boolean;
  /** Runs just before each batch is answered (1-based), so a test can write to the table while it is being read. */
  beforeBatch?: (call: number) => void;
  /** Answer every batch with this status and message. */
  failWith?: { status: number; error: string };
}

interface BatchRequest {
  limit: number;
  offset: number;
  keyset?: { columns?: string[]; after?: number[]; upTo?: number[] };
  incremental?: { column: string; since?: number };
}

async function setup(env: Env, rows: Row[], configPatch: Record<string, unknown> = {}) {
  const remote: Remote = { rows, keyed: true };
  const batches: BatchRequest[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    if (url.endsWith("/datasets/token")) return new Response(JSON.stringify({ token: "key", binding: {}, expiresInMs: 900000 }), { status: 200 });
    if (!url.endsWith("/datasets/batch")) throw new Error("unexpected request " + url);
    const request = body as unknown as BatchRequest;
    batches.push(request);
    remote.beforeBatch?.(batches.length);
    if (remote.failWith) return new Response(JSON.stringify({ error: remote.failWith.error }), { status: remote.failWith.status });

    if (!remote.keyed) {
      const page = remote.rows.slice(request.offset, request.offset + request.limit);
      return new Response(JSON.stringify({ records: page, nextOffset: page.length >= request.limit ? request.offset + page.length : null, paging: null }), { status: 200 });
    }
    // Key order: sorted by id, past `after`, no further than `upTo` (the highest id when the reading began), and past `since` when incremental.
    let rowsInOrder = [...remote.rows].sort((a, b) => a.id - b.id);
    if (request.incremental?.since !== undefined) rowsInOrder = rowsInOrder.filter((r) => r[request.incremental!.column as "updated"] >= request.incremental!.since!);
    const first = !request.keyset?.after && !request.keyset?.upTo;
    if (first && rowsInOrder.length === 0) return new Response(JSON.stringify({ records: [], nextOffset: null, paging: { consistency: "key", keyColumns: ["id"], nextAfter: null, upTo: null } }), { status: 200 });
    const upTo = request.keyset?.upTo?.[0] ?? (first ? rowsInOrder[rowsInOrder.length - 1].id : undefined);
    const after = request.keyset?.after?.[0];
    const page = rowsInOrder.filter((r) => (after === undefined || r.id > after) && (upTo === undefined || r.id <= upTo)).slice(0, request.limit);
    return new Response(
      JSON.stringify({ records: page, nextOffset: null, paging: { consistency: "key", keyColumns: ["id"], nextAfter: page.length >= request.limit ? [page[page.length - 1].id] : null, upTo: upTo === undefined ? null : [upTo] } }),
      { status: 200 },
    );
  });
  const behaviour = { downstreamFails: false };
  env.registry.registerOperationAdapter({
    operationId: "test.after", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async () => (behaviour.downstreamFails ? { ok: false, outputs: {}, diagnostics: [], reason: "downstream failed" } : { ok: true, outputs: {}, diagnostics: [] }),
  });
  const nodes = [
    node("db", "data.refreshDatabase", { projectId: "proj-1", connectionId: "conn-1", connectionName: "Shop", table, ...configPatch }),
    node("after", "test.after", { projectId: "proj-1" }),
  ];
  const edges = [{ sourceNodeId: "db", sourcePort: "output", targetNodeId: "after", targetPort: "in", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "db", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run: finished, step: nodeRuns.find((n) => n.nodeId === "db")! };
  };
  /** The ids the last run published, read back from the dataset version it made. */
  const publishedIds = async (versionId: string): Promise<number[]> => {
    const version = env.useDatasetStore.getState().versions[versionId];
    const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
    const { getBlobByHash } = await import("../../../lib/dataHub/storage/opfs");
    const text = await (await getBlobByHash("proj-1", asset!.blob!.hash))!.text();
    const [header, ...lines] = text.trim().split("\n");
    const column = header.split(",").indexOf("id");
    return lines.map((l) => Number(l.split(",")[column]));
  };
  return { remote, batches, behaviour, run, stop, publishedIds };
}

const rowsOf = (n: number, updated = (i: number) => i * 10): Row[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, updated: updated(i + 1), name: `n${i + 1}` }));

describe("reading in key order", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/lib/account-store");
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("asks for key order from the first page and then resumes after the last key, up to the highest key at the start", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { batches, run, stop, publishedIds } = await setup(env, rowsOf(12_000));
    try {
      const { run: finished, step } = await run();
      expect(finished?.status).toBe("succeeded");
      expect(batches).toHaveLength(Math.ceil(12_000 / DATABASE_PAGE_ROWS));
      expect(batches[0].keyset).toEqual({});
      expect(batches[1].keyset).toEqual({ after: [DATABASE_PAGE_ROWS], upTo: [12_000] });
      expect(batches[2].keyset).toEqual({ after: [2 * DATABASE_PAGE_ROWS], upTo: [12_000] });
      const ids = await publishedIds(step.outputsByPort!.output.versionId!);
      expect(ids).toHaveLength(12_000);
      expect(new Set(ids).size).toBe(12_000);
      expect(step.note).toContain("Read in key order (id)");
    } finally {
      stop();
    }
  });

  it("is not thrown off by rows written while it reads: none repeated, none lost, none added after the start", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { remote, run, stop, publishedIds } = await setup(env, rowsOf(12_000));
    // Between the first and second page: a row already read is deleted (reading by position would now slide the next page up by one and skip a row),
    // a row not yet read is deleted too, and a row is added far past where the reading began.
    remote.beforeBatch = (call) => {
      if (call !== 2) return;
      remote.rows = remote.rows.filter((r) => r.id !== 100 && r.id !== 6000);
      remote.rows.push({ id: 99_999, updated: 1, name: "late" });
    };
    try {
      const { step } = await run();
      const ids = await publishedIds(step.outputsByPort!.output.versionId!);
      expect(new Set(ids).size).toBe(ids.length); // nothing read twice
      const missing = Array.from({ length: 12_000 }, (_, i) => i + 1).filter((id) => !ids.includes(id));
      expect(missing).toEqual([6000]); // only the row that was deleted before its page came: row 100 was read before it went, and no neighbour was skipped for it
      expect(ids).not.toContain(99_999); // a row added after the reading began is not half of it
    } finally {
      stop();
    }
  });

  it("says plainly when the table has no key and was read by position", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { remote, run, stop } = await setup(env, rowsOf(12));
    remote.keyed = false;
    try {
      const { run: finished, step } = await run();
      // A warning, not a line in a log: rows can have been missed, and the run says so.
      expect(finished?.status).toBe("succeeded_with_warnings");
      expect(step.warnings?.[0]).toMatch(/read by position/);
      expect(step.warnings?.[0]).toMatch(/choose key columns/);
    } finally {
      stop();
    }
  });

  it("sends the key columns it was told to use", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { batches, run, stop } = await setup(env, rowsOf(12), { keyColumns: ["id"] });
    try {
      await run();
      expect(batches[0].keyset).toEqual({ columns: ["id"] });
    } finally {
      stop();
    }
  });
});

describe("reading only what changed", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("@/lib/account-store");
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const incremental = { column: "updated", overlap: 15 };

  it("reads everything the first time, then only rows from a little before where it got to", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { remote, batches, run, stop, publishedIds } = await setup(env, rowsOf(10), { incremental }); // updated = 10..100
    try {
      const first = await run();
      expect(first.run?.status).toBe("succeeded");
      expect(batches[0].incremental).toEqual({ column: "updated" }); // no position yet: all of it
      expect(first.step.watermark?.position).toEqual({ column: "updated", value: 100 });
      expect(await publishedIds(first.step.outputsByPort!.output.versionId!)).toHaveLength(10);

      // Two rows arrive, and one stamped earlier than the newest lands late (within the overlap).
      remote.rows.push({ id: 11, updated: 110, name: "new" }, { id: 12, updated: 120, name: "new" }, { id: 13, updated: 90, name: "late" });
      const second = await run();
      expect(second.run?.status).toBe("succeeded");
      expect(batches[batches.length - 1].incremental).toEqual({ column: "updated", since: 85 }); // 100 less the 15 overlap
      const ids = await publishedIds(second.step.outputsByPort!.output.versionId!);
      expect(ids.sort((a, b) => a - b)).toEqual([9, 10, 11, 12, 13]); // 90 and 100 re-read, plus the three new; nothing older
      expect(second.step.watermark?.position).toEqual({ column: "updated", value: 120 });
    } finally {
      stop();
    }
  });

  it("ends without an output when nothing is newer, and keeps its position", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { run, stop } = await setup(env, rowsOf(10), { incremental });
    try {
      const first = await run();
      const second = await run(); // the same rows come back inside the overlap window: the same reading as before
      expect(second.run?.status).toBe("succeeded");
      expect(second.step.outputsByPort ?? {}).toEqual({});
      expect(second.step.watermark?.position).toEqual(first.step.watermark?.position);
    } finally {
      stop();
    }
  });

  it("moves its position only when the whole run succeeds: an interrupted run's rows are read again by the next", async () => {
    signedIn("t");
    const env = await freshEnv();
    const { remote, behaviour, batches, run, stop, publishedIds } = await setup(env, rowsOf(10), { incremental });
    try {
      await run(); // position 100
      remote.rows.push({ id: 11, updated: 200, name: "n11" }, { id: 12, updated: 210, name: "n12" });

      behaviour.downstreamFails = true; // the step after the read fails: the run fails, so the rows it read were never taken in
      const failed = await run();
      expect(failed.run?.status).toBe("failed");
      expect(failed.step.watermark?.position).toEqual({ column: "updated", value: 210 }); // what this attempt saw…
      behaviour.downstreamFails = false;

      const third = await run();
      expect(third.run?.status).toBe("succeeded");
      // …but the next run starts from the last run that SUCCEEDED (position 100), so rows 11 and 12 are read again — at least once, never lost.
      expect(batches[batches.length - 1].incremental).toEqual({ column: "updated", since: 85 });
      expect(await publishedIds(third.step.outputsByPort!.output.versionId!)).toEqual(expect.arrayContaining([11, 12]));
    } finally {
      stop();
    }
  });

  it("starts over when the column that marks the position is changed", async () => {
    signedIn("t");
    const base = { connectionId: "conn-1", table };
    expect(databaseSignature({ ...base, incremental: { column: "updated" } })).not.toBe(databaseSignature({ ...base, incremental: { column: "created" } }));
    expect(databaseSignature({ ...base, incremental: { column: "updated", overlap: 5 } })).toBe(databaseSignature({ ...base, incremental: { column: "updated", overlap: 60 } }));
    // Switching it off and on again is a different reading too — and a step that never used it keeps the signature it always had.
    expect(databaseSignature({ ...base })).toBe(JSON.stringify({ db: "conn-1", table: { engine: "postgres", kind: "table", database: "shop", schema: "public", name: "orders" }, restart: 0 }));
  });

  it("fails clearly when the column isn't among the rows, or the server can't read new rows for this kind of database", async () => {
    signedIn("t");
    const env = await freshEnv();
    const missing = await setup(env, rowsOf(5), { incremental: { column: "nope" } });
    try {
      const { run: finished, step } = await missing.run();
      expect(finished?.status).toBe("failed");
      expect(step.errorMessage).toMatch(/no column “nope”/);
    } finally {
      missing.stop();
    }

    const env2 = await freshEnv();
    const unsupported = await setup(env2, rowsOf(5), { incremental });
    unsupported.remote.failWith = { status: 400, error: "Reading only the rows that changed isn't supported for mongodb connections yet, read the whole table instead." };
    try {
      const { run: finished, step } = await unsupported.run();
      expect(finished?.status).toBe("failed");
      expect(step.errorMessage).toMatch(/isn't supported for mongodb/);
    } finally {
      unsupported.stop();
    }
  });

  it("fails rather than start from nothing when every row's position is empty", async () => {
    signedIn("t");
    const env = await freshEnv();
    const rows = rowsOf(3).map((r) => ({ ...r, updated: "" as unknown as number }));
    const { run, stop } = await setup(env, rows, { incremental });
    try {
      const { step } = await run();
      expect(step.errorMessage).toMatch(/empty “updated”/);
    } finally {
      stop();
    }
  });
});
