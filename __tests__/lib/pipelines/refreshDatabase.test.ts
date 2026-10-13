// data.refreshDatabase — a table of a saved connection, read through DLWAY's own server routes and published when its rows changed.
// What is checked: the table's naming and settings, that a first refresh reads every page and publishes, that identical rows (in
// any order) add nothing, that changed rows publish again, that a table over the row limit fails instead of being clipped, that an
// expired read key is renewed once, and that every way it can go wrong says what happened. The routes are a fake fetch.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { DATABASE_PAGE_ROWS, databaseSettingsProblem, databaseSignature, tableLabel } from "../../../lib/pipelines/data/databaseRef";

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

const table = { engine: "postgres", kind: "table" as const, database: "shop", schema: "public", name: "orders" };

describe("naming a table and checking the settings", () => {
  it("writes database.schema.name unless the table has a display name", () => {
    expect(tableLabel(table)).toBe("shop.public.orders");
    expect(tableLabel({ name: "orders" })).toBe("orders");
    expect(tableLabel({ ...table, displayName: "Orders (live)" })).toBe("Orders (live)");
  });

  it("asks for a connection and a table before anything is read", () => {
    expect(databaseSettingsProblem({ connectionId: "", table })).toBe("Choose a database connection.");
    expect(databaseSettingsProblem({ connectionId: "c1", table: { engine: "", kind: "table", name: "" } })).toBe("Choose a table.");
    expect(databaseSettingsProblem({ connectionId: "c1", table })).toBeNull();
  });

  it("changes the signature with the connection, the table, or a request to publish again, not with how the table is displayed", () => {
    const base = { connectionId: "c1", table };
    expect(databaseSignature(base)).toBe(databaseSignature({ ...base, table: { ...table, displayName: "Orders" } }));
    expect(databaseSignature(base)).not.toBe(databaseSignature({ ...base, connectionId: "c2" }));
    expect(databaseSignature(base)).not.toBe(databaseSignature({ ...base, table: { ...table, name: "customers" } }));
    expect(databaseSignature(base)).not.toBe(databaseSignature({ ...base, restartToken: 1 }));
  });
});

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

interface Remote {
  rows: Record<string, string | number>[];
  /** Answer the token request with this status. */
  tokenStatus?: number;
  /** Answer the next batch request with 401 once (an expired key). */
  expireOnce?: boolean;
  batchStatus?: number;
}

async function setup(env: Env, configPatch: Record<string, unknown> = {}) {
  const remote: Remote = { rows: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `n${i + 1}` })) };
  const requests: { url: string; body: Record<string, unknown> | null; auth: string | null }[] = [];
  let issued = 0;
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    requests.push({ url, body, auth: new Headers(init?.headers).get("authorization") });
    if (url.endsWith("/datasets/token")) {
      if (remote.tokenStatus) return new Response(JSON.stringify({ error: "Connection not found" }), { status: remote.tokenStatus });
      return new Response(JSON.stringify({ token: `key-${++issued}`, binding: {}, expiresInMs: 900000 }), { status: 200 });
    }
    if (url.endsWith("/datasets/batch")) {
      if (remote.expireOnce) {
        remote.expireOnce = false;
        return new Response(JSON.stringify({ error: "Dataset token expired or invalid" }), { status: 401 });
      }
      if (remote.batchStatus) return new Response(JSON.stringify({ error: "the database is unreachable" }), { status: remote.batchStatus });
      const { limit, offset } = body as { limit: number; offset: number };
      const page = remote.rows.slice(offset, offset + limit);
      return new Response(JSON.stringify({ headers: Object.keys(page[0] ?? remote.rows[0] ?? {}), rows: [], records: page, columns: [], rowCountEstimate: remote.rows.length, nextOffset: page.length >= limit ? offset + page.length : null }), { status: 200 });
    }
    throw new Error("unexpected request " + url);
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
    return { run: finished, step: nodeRuns.find((n) => n.nodeId === "db")!, afterRun: nodeRuns.find((n) => n.nodeId === "after")! };
  };
  return { remote, requests, behaviour, run, stop };
}

const batches = (requests: { url: string }[]) => requests.filter((r) => r.url.endsWith("/datasets/batch")).length;

describe("data.refreshDatabase in runs", () => {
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

  const signedIn = (token: string | null) => vi.doMock("@/lib/account-store", () => ({ useAccountStore: { getState: () => ({ getValidToken: async () => token }) } }));

  it("opens the table with the signed-in account, reads every page, and publishes the rows as a dataset named after the table", async () => {
    signedIn("acct-token");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded_with_warnings"); // the fake server reads by position, so the run says rows could have been missed
      expect(first.step.note).toMatch(/^First refresh: 12 rows × 2 columns from Shop: shop\.public\.orders(?:, |: |\. | - )orders is now at v\d+\.$/);
      const dataset = env.projectStore.getAsset(first.step.outputsByPort!.output.assetId!, "proj-1")!;
      expect(dataset.name).toBe("orders");
      // the read key was asked for by the signed-in account, for exactly this table
      const tokenRequest = s.requests.find((r) => r.url.endsWith("/datasets/token"))!;
      expect(tokenRequest.auth).toBe("Bearer acct-token");
      expect(tokenRequest.body).toMatchObject({ connectionId: "conn-1", tableRef: { engine: "postgres", kind: "table", database: "shop", schema: "public", name: "orders" } });
      // and the rows came back by key, not by account
      const batch = s.requests.find((r) => r.url.endsWith("/datasets/batch"))!;
      expect(batch.auth).toBeNull();
      expect(batch.body).toMatchObject({ token: "key-1", format: "json", offset: 0 });
      expect(first.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("reads a table larger than a page in pages, and asks for one row more than the limit to notice a table that is too big", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env, { maxRows: 12000 });
    try {
      s.remote.rows = Array.from({ length: DATABASE_PAGE_ROWS + 20 }, (_, i) => ({ id: i }));
      const first = await s.run();
      expect(first.run.status).toBe("succeeded_with_warnings");
      const asked = s.requests.filter((r) => r.url.endsWith("/datasets/batch")).map((r) => r.body as { limit: number; offset: number });
      expect(asked.map((a) => a.offset)).toEqual([0, DATABASE_PAGE_ROWS]);
      expect(asked[0].limit).toBe(DATABASE_PAGE_ROWS);
      expect(first.step.note).toContain(`${(DATABASE_PAGE_ROWS + 20).toLocaleString()} rows`);
    } finally {
      s.stop();
    }
  });

  it("fails, saying so, when the table has more rows than the limit. It never publishes part of a table", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env, { maxRows: 10 });
    try {
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.step.errorMessage).toContain("has more than 10 rows");
      expect(failed.step.errorMessage).toContain("partial copy");
      expect(Object.keys(failed.step.outputsByPort ?? {})).toEqual([]);
    } finally {
      s.stop();
    }
  });

  it("adds no version when the rows are the same, even sent in another order, and skips what follows", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      s.remote.rows = [...s.remote.rows].reverse();
      const second = await s.run();
      expect(second.step.note).toContain("Shop: shop.public.orders hasn't changed since the last successful run.");
      expect(Object.keys(second.step.outputsByPort ?? {})).toEqual([]);
      expect(second.afterRun.status).toBe("skipped");
      const versions = Object.values(env.useDatasetStore.getState().versions).filter((v) => v.datasetId === first.step.outputsByPort!.output.assetId && v.primaryAssetPath);
      expect(versions).toHaveLength(1);
    } finally {
      s.stop();
    }
  });

  it("hands on the version it delivered last time when asked to", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env, { whenUnchanged: "pass" });
    try {
      const first = await s.run();
      const second = await s.run();
      expect(second.step.note).toMatch(/handing on v\d+\./);
      expect(second.step.outputsByPort?.output.versionId).toBe(first.step.outputsByPort?.output.versionId);
      expect(second.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("publishes again when a row changed or arrived", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run();
      s.remote.rows = [...s.remote.rows, { id: 13, name: "n13" }];
      const second = await s.run();
      expect(second.step.note).toMatch(/^The table changed: 13 rows × 2 columns from Shop: shop\.public\.orders/);
    } finally {
      s.stop();
    }
  });

  it("renews an expired read key once and carries on from the same place", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.remote.expireOnce = true;
      const first = await s.run();
      expect(first.run.status).toBe("succeeded_with_warnings");
      expect(s.requests.filter((r) => r.url.endsWith("/datasets/token"))).toHaveLength(2);
      const asked = s.requests.filter((r) => r.url.endsWith("/datasets/batch")).map((r) => r.body as { token: string; offset: number });
      expect(asked.map((a) => a.token)).toEqual(["key-1", "key-2"]); // the first was refused, the second read
      expect(asked.every((a) => a.offset === 0)).toBe(true);
    } finally {
      s.stop();
    }
  });

  it("does not count a run that did not succeed as delivered", async () => {
    signedIn("t");
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.behaviour.downstreamFails = true;
      expect((await s.run()).run.status).toBe("failed");
      s.behaviour.downstreamFails = false;
      const retry = await s.run();
      expect(retry.step.note).toMatch(/^First refresh/);
    } finally {
      s.stop();
    }
  });

  it("says what is wrong when nobody is signed in, the connection is gone, the database can't be read, or the table is empty", async () => {
    signedIn(null);
    let env = await freshEnv();
    let s = await setup(env);
    try {
      const anonymous = await s.run();
      expect(anonymous.step.errorMessage).toContain("Sign in to DLWAY");
      expect(s.requests).toHaveLength(0);
    } finally {
      s.stop();
    }

    signedIn("t");
    env = await freshEnv();
    s = await setup(env);
    try {
      s.remote.tokenStatus = 404;
      expect((await s.run()).step.errorMessage).toContain("Couldn't open shop.public.orders: Connection not found");
    } finally {
      s.stop();
    }

    env = await freshEnv();
    s = await setup(env);
    try {
      s.remote.batchStatus = 500;
      const unreachable = await s.run();
      expect(unreachable.step.errorMessage).toContain("Couldn't read shop.public.orders after 0 row(s): the database is unreachable");
    } finally {
      s.stop();
    }

    env = await freshEnv();
    s = await setup(env);
    try {
      s.remote.rows = [];
      expect((await s.run()).step.errorMessage).toContain("has no rows");
      expect(batches(s.requests)).toBe(1);
    } finally {
      s.stop();
    }
  });

  it("validates its settings: a connection and a table are needed, and the row limit stays within bounds", async () => {
    const env = await freshEnv();
    const adapter = env.registry.getOperationAdapter("data.refreshDatabase")!;
    const ok = { projectId: "proj-1", connectionId: "c1", table };
    expect((await adapter.validate(ok)).ok).toBe(true);
    const noConnection = await adapter.validate({ ...ok, connectionId: "" });
    expect(noConnection.ok).toBe(false);
    expect(noConnection.issues[0].message).toBe("Choose a database connection.");
    const noTable = await adapter.validate({ ...ok, table: { engine: "", kind: "table", name: "" } });
    expect(noTable.ok).toBe(false);
    expect(noTable.issues[0].message).toBe("Choose a table.");
    expect((await adapter.validate({ ...ok, maxRows: 0 })).ok).toBe(false);
    expect((await adapter.validate({ ...ok, maxRows: 500_001 })).ok).toBe(false);
    expect((await adapter.validate({ ...ok, maxRows: 500_000 })).ok).toBe(true);
  });
});
