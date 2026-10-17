// ml.scoreEndpoint through the real coordinator: a dataset fetched by the real fetch step is sent, in batches, to a stand-in scoring service, and the predictions come back as a new version of the step's
// dataset. What is checked: the request the service receives (method, headers, body, batches), what the new version holds, and that every way the service can fail ends the step with what it said.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { PipelineNode } from "../../../lib/pipelines/types";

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

interface Table { headers: string[]; rows: (string | number | null)[][] }

function tableEngine(state: { table: Table; published: Table[] }): EngineHandle {
  const typeOf = (t: Table, i: number) => (t.rows.every((r) => r[i] === null || typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: state.table.headers.map((n, i) => ({ name: n, type: typeOf(state.table, i) })), rowCount: state.table.rows.length, rows: state.table.rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  } as unknown as EngineHandle;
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
const ENDPOINT = "https://models.example.org/score";

interface Call { url: string; method?: string; headers: Record<string, string>; body: unknown }

async function setup(env: Env, configPatch: Record<string, unknown>, service: (call: Call, n: number) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === ENDPOINT) {
      const call = { url, method: init?.method, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) };
      calls.push(call);
      return service(call, calls.length);
    }
    return new Response("age,plan\n31,pro\n52,free\n19,pro\n", { status: 200, headers: { "content-type": "text/csv" } });
  });
  const state = { table: { headers: ["age", "plan"], rows: [[31, "pro"], [52, "free"], [19, "pro"]] } as Table, published: [] as Table[] };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
  env.registry.registerOperationAdapter({
    operationId: "test.after", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async () => ({ ok: true, outputs: {}, diagnostics: [] }),
  });
  const nodes = [
    node("fetch", "data.fetchUrl", { projectId: "proj-1", url: "https://data.example.org/people.csv" }),
    node("score", "ml.scoreEndpoint", { projectId: "proj-1", url: ENDPOINT, format: "records", responsePath: "predictions", outputColumn: "risk", batchSize: 2, headers: [{ name: "Authorization", value: "Bearer abc" }], ...configPatch }),
    node("after", "test.after", { projectId: "proj-1" }),
  ];
  const edges = [
    { sourceNodeId: "fetch", sourcePort: "output", targetNodeId: "score", targetPort: "data", kind: "data" as const },
    { sourceNodeId: "score", sourcePort: "scored", targetNodeId: "after", targetPort: "in", kind: "data" as const },
  ];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "score", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run: finished, scoreRun: nodeRuns.find((n) => n.nodeId === "score")!, afterRun: nodeRuns.find((n) => n.nodeId === "after")! };
  };
  return { calls, run, stop };
}

describe("ml.scoreEndpoint in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("sends the rows in batches with the key, publishes the scored table, and hands it on", async () => {
    const env = await freshEnv();
    const s = await setup(env, {}, (call) => new Response(JSON.stringify({ predictions: (call.body as { inputs: { age: number }[] }).inputs.map((r) => r.age / 100) }), { headers: { "content-type": "application/json" } }));
    try {
      const { run, scoreRun, afterRun } = await s.run();
      expect(run.status).toBe("succeeded");
      expect(s.calls).toHaveLength(2);
      expect(s.calls[0].method).toBe("POST");
      expect(s.calls[0].headers.Authorization).toBe("Bearer abc");
      expect(s.calls[0].body).toEqual({ inputs: [{ age: 31, plan: "pro" }, { age: 52, plan: "free" }] });
      expect(s.calls[1].body).toEqual({ inputs: [{ age: 19, plan: "pro" }] });
      expect(scoreRun.note).toMatch(/Scored 3 row\(s\) at models\.example\.org in 2 requests; added risk\./);
      expect(scoreRun.outputsByPort?.scored.versionId).toBeTruthy();
      expect(afterRun.status).toBe("succeeded");
      const dataset = env.projectStore.getAsset(scoreRun.outputsByPort!.scored.assetId!, "proj-1")!;
      expect(dataset.name).toBe("people.csv (scored)");
    } finally {
      s.stop();
    }
  });

  it("fails the step with what the service said, and does not run what follows", async () => {
    const env = await freshEnv();
    const s = await setup(env, {}, () => new Response("invalid key", { status: 401, statusText: "Unauthorized" }));
    try {
      const { run, scoreRun, afterRun } = await s.run();
      expect(run.status).toBe("failed");
      expect(scoreRun.status).toBe("failed");
      expect(scoreRun.errorMessage).toContain("answered 401");
      expect(scoreRun.errorMessage).toContain("invalid key");
      expect(afterRun.status).toBe("blocked");
    } finally {
      s.stop();
    }
  });

  it("fails when the service returns a different number of predictions than rows", async () => {
    const env = await freshEnv();
    const s = await setup(env, {}, () => new Response(JSON.stringify({ predictions: [0.1] }), { headers: { "content-type": "application/json" } }));
    try {
      const { scoreRun } = await s.run();
      expect(scoreRun.status).toBe("failed");
      expect(scoreRun.errorMessage).toContain("returned 1 prediction for 2 rows");
    } finally {
      s.stop();
    }
  });

  it("refuses an address that is not usable before anything runs, and a column the data lacks", async () => {
    const env = await freshEnv();
    const adapter = env.registry.getOperationAdapter("ml.scoreEndpoint")!;
    expect((await adapter.validate({ projectId: "proj-1", url: "ftp://models.example.org", format: "records" })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", url: "https://user:pw@models.example.org", format: "records" })).issues[0].message).toMatch(/no user name/);
    expect((await adapter.validate({ projectId: "proj-1", url: "", format: "records" })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", url: ENDPOINT, format: "records" })).ok).toBe(true);
    const s = await setup(env, { columns: ["age", "income"] }, () => new Response("{}"));
    try {
      const { scoreRun } = await s.run();
      expect(scoreRun.status).toBe("failed");
      expect(scoreRun.errorMessage).toContain('no column "income"');
      expect(s.calls).toHaveLength(0);
    } finally {
      s.stop();
    }
  });
});
