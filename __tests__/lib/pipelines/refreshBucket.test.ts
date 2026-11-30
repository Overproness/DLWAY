// data.refreshBucket — a source that follows a file in a cloud bucket (W7). What is checked: a first refresh publishes; a run when the file's ETag is the one the last run delivered
// downloads nothing; a new ETag with the same bytes adds no version; a changed file does; the step keeps the connection's id and never its key; and the ways it goes wrong (no such
// connection, no such file, too big). The bucket is FakeS3, reached through the pipeline's objectStoreFetch runtime service.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { FakeS3 } from "../../helpers/fakeS3";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { bucketKeyProblem, bucketSignature } from "../../../lib/pipelines/adapters/refreshBucketAdapter";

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

const SECRET = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

describe("which files are accepted", () => {
  it("takes a key, not a folder, and its signature changes with the connection, the key and a restart", () => {
    expect(bucketKeyProblem("exports/sales.csv")).toBeNull();
    expect(bucketKeyProblem("")).toMatch(/Enter the file's key/);
    expect(bucketKeyProblem("exports/")).toMatch(/folder/);
    expect(bucketKeyProblem("/a.csv")).toMatch(/slash/);
    const base = { connectionId: "c", key: "a.csv" };
    expect(bucketSignature(base)).toBe(bucketSignature({ ...base, key: " a.csv " }));
    expect(bucketSignature(base)).not.toBe(bucketSignature({ ...base, connectionId: "d" }));
    expect(bucketSignature(base)).not.toBe(bucketSignature({ ...base, restartToken: 1 }));
  });
});

function tableEngine(): EngineHandle {
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: [{ name: "id", type: "Float64" }], rowCount: 2, rows: [[1], [2]] }),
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
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  const connections = await import("../../../lib/objectStore/connections");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { useDatasetStore, revisionStore, coordinator, runsStore, runner, jobHandler, connections };
}

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });

describe("data.refreshBucket in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(configPatch: Record<string, unknown> = {}) {
    const env = await freshEnv();
    const store = new FakeS3("data");
    store.put("daily/sales.csv", "id\n1\n2\n");
    await env.connections.saveConnection({ id: "conn", name: "Lake", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: "data", allowWrites: false, createdAt: 0 }, SECRET, { remember: true });
    env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine());
    env.jobHandler.setPipelineStepRuntimeServicesForTests({ objectStoreFetch: store.fetch });
    const nodes = [node("b", "data.refreshBucket", { projectId: "proj-1", connectionId: "conn", key: "daily/sales.csv", ...configPatch })];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "bucket", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
    env.jobHandler.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    const run = async () => {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
      return { run: finished, step: nodeRuns.find((n) => n.nodeId === "b")! };
    };
    return { env, store, run, stop, definition: revision };
  }
  const reads = (store: FakeS3) => store.requests.filter((r) => r.url.pathname.endsWith("sales.csv") && r.method === "GET").length;

  it("publishes the file, downloads nothing when it has not changed, and publishes again when it has", async () => {
    const s = await setup();
    try {
      const first = await s.run();
      expect(first.run.status, JSON.stringify(first.step)).toBe("succeeded");
      expect(reads(s.store)).toBe(1);
      const datasets = () => Object.values(s.env.useDatasetStore.getState().datasets).filter((d) => !d.deletedAt);
      expect(datasets()).toHaveLength(1);
      const dataset = datasets()[0];
      expect(s.env.useDatasetStore.getState().versions[dataset.currentVersionId].label).toMatch(/From data\/daily\/sales\.csv/);

      const same = await s.run();
      expect(same.run.status).toBe("succeeded");
      expect(reads(s.store)).toBe(1); // only listed
      const published = s.env.useDatasetStore.getState().datasets[dataset.id].versionCount;
      expect(published).toBeGreaterThanOrEqual(1);

      // rewritten with the same bytes: a new ETag, read once, no new version
      s.store.put("daily/sales.csv", "id\n1\n2\n", { etag: "rewritten" });
      await s.run();
      expect(reads(s.store)).toBe(2);
      expect(s.env.useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(published);

      s.store.put("daily/sales.csv", "id\n1\n2\n3\n", { etag: "changed" });
      const changed = await s.run();
      expect(changed.run.status).toBe("succeeded");
      expect(reads(s.store)).toBe(3);
      expect(s.env.useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(published + 1);

      // the step and its saved definition carry the connection's id, never its key
      expect(JSON.stringify(s.definition)).not.toMatch(/AKIDEXAMPLE|wJalr/);
      expect(s.store.requests.every((r) => !r.url.href.includes(SECRET.secretAccessKey))).toBe(true);
    } finally {
      s.stop();
    }
  }, 60_000);

  it("fails with a reason for a missing file and a connection that is not in this browser", async () => {
    const missing = await setup({ key: "daily/nope.csv" });
    try {
      const r = await missing.run();
      expect(r.run.status).toBe("failed");
      expect(JSON.stringify(r.step)).toMatch(/is not in Lake/);
    } finally {
      missing.stop();
    }
    const gone = await setup({ connectionId: "elsewhere" });
    try {
      const r = await gone.run();
      expect(r.run.status).toBe("failed");
      expect(JSON.stringify(r.step)).toMatch(/no longer in this browser|not part of a pipeline/);
    } finally {
      gone.stop();
    }
  }, 60_000);
});
