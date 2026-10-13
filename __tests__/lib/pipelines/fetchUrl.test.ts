// data.fetchUrl — a source that refreshes itself from a public URL. What is checked: which URLs are refused, that a first fetch
// publishes, that unchanged content adds nothing (and skips or hands on what follows), that a change publishes again, that a run
// which did not succeed doesn't count as delivered, and that every way the fetch can go wrong says what happened.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { urlProblem } from "../../../lib/pipelines/adapters/fetchUrlAdapter";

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

describe("which URLs are accepted", () => {
  it("takes http and https and refuses the rest, in words", () => {
    expect(urlProblem("https://example.com/data.csv")).toBeNull();
    expect(urlProblem("http://example.com/data.csv?x=1")).toBeNull();
    expect(urlProblem("not a url")).toContain("valid URL");
    expect(urlProblem("file:///etc/passwd")).toContain("http:// and https://");
    expect(urlProblem("javascript:alert(1)")).toContain("http:// and https://");
    expect(urlProblem("https://user:secret@example.com/data.csv")).toContain("no user name or password");
  });
});

interface Table { headers: string[]; rows: (string | number | null)[][] }

/** The rows the step reads back from what it downloaded (the real engine would parse the file; this hands over a table). */
function tableEngine(state: { table: Table }): EngineHandle {
  const typeOf = (t: Table, i: number) => (t.rows.every((r) => r[i] === null || typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: state.table.headers.map((n, i) => ({ name: n, type: typeOf(state.table, i) })), rowCount: state.table.rows.length, rows: state.table.rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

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

interface Remote { body: string; status: number; headers: Record<string, string>; fail?: boolean }

async function setup(env: Env, configPatch: Record<string, unknown> = {}) {
  const remote: Remote = { body: "id,name\n1,a\n2,b\n", status: 200, headers: { "content-type": "text/csv" } };
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    requested.push(String(input));
    if (remote.fail) throw new TypeError("Failed to fetch");
    return new Response(remote.body, { status: remote.status, statusText: remote.status === 404 ? "Not Found" : "OK", headers: remote.headers });
  });
  const state = { table: { headers: ["id", "name"], rows: [[1, "a"], [2, "b"]] } as Table };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
  const behaviour = { downstreamFails: false };
  env.registry.registerOperationAdapter({
    operationId: "test.after", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async () => (behaviour.downstreamFails ? { ok: false, outputs: {}, diagnostics: [], reason: "downstream failed" } : { ok: true, outputs: {}, diagnostics: [] }),
  });
  const nodes = [
    node("fetch", "data.fetchUrl", { projectId: "proj-1", url: "https://data.example.org/orders/latest.csv", ...configPatch }),
    node("after", "test.after", { projectId: "proj-1" }),
  ];
  const edges = [{ sourceNodeId: "fetch", sourcePort: "output", targetNodeId: "after", targetPort: "in", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "fetch", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run: finished, fetchRun: nodeRuns.find((n) => n.nodeId === "fetch")!, afterRun: nodeRuns.find((n) => n.nodeId === "after")! };
  };
  return { remote, requested, state, behaviour, run, stop };
}

describe("data.fetchUrl in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("publishes the first fetch to a dataset named after the file, and only fetches what it was asked to", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(s.requested).toEqual(["https://data.example.org/orders/latest.csv"]);
      expect(first.fetchRun.note).toMatch(/^First fetch: 2 rows × 2 columns from data\.example\.org \(\d+ bytes\)(?:, |: |\. | - )latest\.csv is now at v\d+\.$/);
      expect(first.fetchRun.outputsByPort?.output.label).toBe("2 rows · 2 columns");
      const dataset = env.projectStore.getAsset(first.fetchRun.outputsByPort!.output.assetId!, "proj-1")!;
      expect(dataset.name).toBe("latest.csv");
      expect(first.fetchRun.watermark?.contentHash).toMatch(/^sha256-/);
      expect(first.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("adds nothing and skips what follows when the content hasn't changed, and publishes again when it has", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      const same = await s.run();
      expect(same.run.status).toBe("succeeded");
      expect(same.fetchRun.note).toContain("hasn't changed since the last successful run");
      expect(same.fetchRun.outputsByPort).toEqual({});
      expect(same.afterRun.status).toBe("skipped");
      expect(await env.useDatasetStore.getState().loadVersionHistory(first.fetchRun.outputsByPort!.output.assetId!)).toHaveLength(2); // the seed and the one fetch

      s.remote.body = "id,name\n1,a\n2,b\n3,c\n";
      s.state.table = { headers: ["id", "name"], rows: [[1, "a"], [2, "b"], [3, "c"]] };
      const changed = await s.run();
      expect(changed.fetchRun.note).toMatch(/^The file changed: 3 rows/);
      expect(changed.fetchRun.outputsByPort?.output.assetId).toBe(first.fetchRun.outputsByPort?.output.assetId);
      expect(changed.fetchRun.outputsByPort?.output.versionId).not.toBe(first.fetchRun.outputsByPort?.output.versionId);
      expect(changed.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("can hand on the last delivered version instead of skipping", async () => {
    const env = await freshEnv();
    const s = await setup(env, { whenUnchanged: "pass" });
    try {
      const first = await s.run();
      const same = await s.run();
      expect(same.fetchRun.note).toContain("handing on v");
      expect(same.fetchRun.outputsByPort?.output.versionId).toBe(first.fetchRun.outputsByPort?.output.versionId);
      expect(same.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("does not count a fetch as delivered when the run did not succeed", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.behaviour.downstreamFails = true;
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.run.watermarkNodeIds).toBeUndefined();

      s.behaviour.downstreamFails = false;
      const again = await s.run();
      expect(again.fetchRun.note).toMatch(/^First fetch/); // what was fetched last time never reached the end, so it is delivered now
      expect(again.afterRun.status).toBe("succeeded");
    } finally {
      s.stop();
    }
  });

  it("publishes the same content again when asked to (the restart number changed)", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run();
      const nodes = (await env.revisionStore.listRevisionsByDefinition((await env.revisionStore.listDefinitionsByProject("proj-1"))[0].id))[0].nodes.map((n) => (n.id === "fetch" ? { ...n, config: { ...(n.config as object), restartToken: 1 } } : n));
      const definition = (await env.revisionStore.listDefinitionsByProject("proj-1"))[0];
      const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: definition.id, name: "fetch", nodes, edges: [{ sourceNodeId: "fetch", sourcePort: "output", targetNodeId: "after", targetPort: "in", kind: "data" }], requiredCapabilities: ["manualExecution"] });
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error("run refused");
      await env.coordinator.awaitRunTerminal(started.runId);
      const fetchRun = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "fetch")!;
      expect(fetchRun.note).toMatch(/^Settings changed: /);
    } finally {
      s.stop();
    }
  });

  it("says what went wrong: a missing file, no network, a file too large, an empty file", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.remote.status = 404;
      const missing = await s.run();
      expect(missing.run.status).toBe("failed");
      expect(missing.fetchRun.errorMessage).toBe("data.example.org answered 404 Not Found.");
      expect(missing.afterRun.status).toBe("blocked");

      s.remote.status = 200;
      s.remote.fail = true;
      const offline = await s.run();
      expect(offline.fetchRun.errorMessage).toContain("Couldn't fetch data.example.org");
      expect(offline.fetchRun.errorMessage).toContain("cross-origin");

      s.remote.fail = false;
      s.remote.headers = { "content-type": "text/csv", "content-length": String(200 * 1024 * 1024) };
      const big = await s.run();
      expect(big.fetchRun.errorMessage).toContain("larger than 100 MB");

      s.remote.headers = { "content-type": "text/csv" };
      s.remote.body = "";
      const empty = await s.run();
      expect(empty.fetchRun.errorMessage).toBe("The file is empty.");
    } finally {
      s.stop();
    }
  });

  it("refuses a file it can't read as a table, and validates the address", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.remote.body = "%PDF-1.4 not a table";
      s.remote.headers = { "content-type": "application/pdf", "content-disposition": 'attachment; filename="report.pdf"' };
      const pdf = await s.run();
      expect(pdf.run.status).toBe("failed");
      expect(pdf.fetchRun.errorMessage).toContain('This pipeline can\'t read "report.pdf"');
    } finally {
      s.stop();
    }
    const adapter = env.registry.getOperationAdapter("data.fetchUrl")!;
    expect((await adapter.validate({ projectId: "proj-1", url: "" })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", url: "ftp://x/y.csv" })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", url: "https://x.org/y.csv" })).ok).toBe(true);
  });
});
