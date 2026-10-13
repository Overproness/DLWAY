// data.newRows on a version too big to hold as JavaScript rows: the comparison is handed to the engine (data/newRowsSql.ts — its SQL is checked against the JavaScript
// finder on a real DuckDB, by hand) and the new rows are published as a Parquet file. Checked here, through real runs: when the engine is used (either version over 200,000
// rows), what a first read, a comparison and "nothing new" each publish and say, and that the position still moves only with the run.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { PipelineNode } from "../../../lib/pipelines/types";

/** What the mocked comparison answers, and what it was asked. */
const finder = { calls: [] as Record<string, unknown>[], cleanups: 0, newCount: 0, changedCount: 0, added: [] as string[], removed: [] as string[], failWith: null as string | null };
vi.mock("../../../lib/pipelines/data/newRowsSql", () => ({
  findNewRowsInEngine: async (input: Record<string, unknown>) => {
    finder.calls.push(input);
    if (finder.failWith) return { ok: false, message: finder.failWith };
    return { ok: true, selectSql: 'SELECT "id", "name" FROM found ORDER BY __n', newCount: finder.newCount, changedCount: finder.changedCount, added: finder.added, removed: finder.removed, columns: ["id", "name"], cleanup: async () => void finder.cleanups++ };
  },
}));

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

/** A fake engine that never serves rows: it counts what it is asked to write and records every statement. */
function makeEngine(state: { rows: number; statements: string[] }): EngineHandle {
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      state.statements.push(sql);
      if (/^SELECT count\(\*\)/i.test(sql)) return { columns: [{ name: "n", type: "BIGINT" }], rowCount: 1, rows: [[state.rows]] };
      if (/LIMIT 0$/i.test(sql)) return { columns: [{ name: "id", type: "INTEGER" }, { name: "name", type: "VARCHAR" }], rowCount: 0, rows: [] };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array([1, 2, 3]),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  finder.calls = [];
  finder.cleanups = 0;
  finder.failWith = null;
  finder.added = [];
  finder.removed = [];
  finder.newCount = 0;
  finder.changedCount = 0;
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, revisionStore, coordinator, runsStore, runner, jobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

let counter = 0;
/** A version that CLAIMS `rowCount` rows (the file is a stub; the engine is fake). */
async function addVersion(env: Env, datasetId: string, rowCount: number) {
  const stored = await env.opfs.putBlob("proj-1", new File([`id,name\n${++counter},x`], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 2 } });
}

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });

async function setup(env: Env, rowsAtFirst: number, extra: { keyColumns?: string[]; includeChanged?: boolean } = {}) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "events", kind: "tabular", origin: "data_hub" });
  await addVersion(env, dataset.id, rowsAtFirst);
  const engineState = { rows: 0, statements: [] as string[] };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => makeEngine(engineState));
  const nodes = [
    node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "latestReady" } }),
    node("new", "data.newRows", { projectId: "proj-1", keyColumns: extra.keyColumns ?? [], includeChanged: extra.includeChanged ?? false }),
  ];
  const edges = [{ sourceNodeId: "read", sourcePort: "output", targetNodeId: "new", targetPort: "data", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "incremental", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "new")!;
    return { run: finished, nodeRun, output: nodeRun.outputsByPort?.output };
  };
  return { dataset, engineState, run, stop };
}

describe("data.newRows in the engine", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("publishes every row of a big first read as a Parquet copy, without comparing anything", async () => {
    const env = await freshEnv();
    const s = await setup(env, 300_000);
    try {
      s.engineState.rows = 300_000;
      const first = await s.run();
      expect(first.run?.status).toBe("succeeded");
      expect(first.nodeRun.note).toBe("First read, every row (300,000) is new. The data is at v2.");
      expect(finder.calls).toEqual([]); // nothing to compare with the first time
      expect(s.engineState.statements.some((st) => /^COPY \(SELECT \* FROM read_csv_auto\('pipe-newrows-[^']+-now'\)\n\) TO '[^']+\.parquet'/.test(st))).toBe(true);
      expect(first.output?.label).toBe("300000 rows · 2 columns");
      const asset = await env.useDatasetStore.getState().getAsset(env.useDatasetStore.getState().versions[first.output!.versionId!].treeId, "data.parquet");
      expect(asset).toMatchObject({ formatId: "parquet", rowCount: 300_000 });
      expect(first.nodeRun.watermark).toMatchObject({ datasetId: s.dataset.id, rows: 300_000 });
    } finally {
      s.stop();
    }
  });

  it("asks the engine to compare the two versions, and publishes just the rows it finds", async () => {
    const env = await freshEnv();
    const s = await setup(env, 300_000, { keyColumns: ["id"], includeChanged: true });
    try {
      s.engineState.rows = 300_000;
      await s.run();
      await addVersion(env, s.dataset.id, 300_500);
      finder.newCount = 480;
      finder.changedCount = 20;
      finder.added = ["region"];
      s.engineState.rows = 500;
      const second = await s.run();
      expect(second.run?.status).toBe("succeeded");
      expect(finder.calls).toHaveLength(1);
      expect(finder.calls[0]).toMatchObject({ keyColumns: ["id"], includeChanged: true });
      expect(String(finder.calls[0].currentRef)).toContain("-now");
      expect(String(finder.calls[0].previousRef)).toContain("-before");
      expect(second.nodeRun.note).toMatch(/^500 new rows \(480 added, 20 changed\) since v\d+(?:, |: |\. | - )the data is now at v\d+\. New column: region\.$/);
      expect(second.output?.label).toBe("500 rows · 2 columns");
      expect(s.engineState.statements.some((st) => st.startsWith('COPY (SELECT "id", "name" FROM found ORDER BY __n'))).toBe(true);
      expect(finder.cleanups).toBe(1);
    } finally {
      s.stop();
    }
  });

  it("says so, and publishes nothing, when the engine finds no new rows", async () => {
    const env = await freshEnv();
    const s = await setup(env, 300_000);
    try {
      await s.run();
      await addVersion(env, s.dataset.id, 300_000);
      finder.newCount = 0;
      s.engineState.rows = 0;
      const second = await s.run();
      expect(second.run?.status).toBe("succeeded");
      expect(second.nodeRun.note).toMatch(/^No new rows since v\d+(?:, |: |\. | - )the data is now at v\d+\.$/);
      expect(second.output).toBeUndefined();
      expect(second.nodeRun.watermark?.versionNumber).toBe(3); // the position still moves: those rows were looked at
    } finally {
      s.stop();
    }
  });

  it("uses the engine when only the version read last time was big, and passes the engine's refusal on", async () => {
    const env = await freshEnv();
    const s = await setup(env, 250_000, { keyColumns: ["id"] });
    try {
      s.engineState.rows = 250_000;
      await s.run();
      await addVersion(env, s.dataset.id, 10); // the newest version is small; the one read last time was not
      finder.failWith = 'The key column "id" isn\'t in the newest data.';
      const second = await s.run();
      expect(second.run?.status).toBe("failed");
      expect(second.nodeRun.errorMessage).toBe('The key column "id" isn\'t in the newest data.');
      expect(finder.calls).toHaveLength(1);
    } finally {
      s.stop();
    }
  });
});
