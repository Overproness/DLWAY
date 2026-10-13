// data.replacePartitions — keeping a table in partitions, through real runs: the table is created on the first run, a partition that
// arrives again replaces its old rows (so re-running a window never duplicates), the same rows again change nothing, and bad input
// fails clearly.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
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

type Cell = string | number | null;
interface Table { headers: string[]; rows: Cell[][] }

/** Serves the rows coming in ("-in") or the table as it stands ("-table"), whichever the step read last. */
function tableEngine(state: { incoming: Table; table: Table }): EngineHandle {
  let last = "";
  const typeOf = (t: Table, i: number) => (t.rows.every((r) => r[i] === null || typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => {
      const t = last.endsWith("-table") ? state.table : state.incoming;
      return { columns: t.headers.map((n, i) => ({ name: n, type: typeOf(t, i) })), rowCount: t.rows.length, rows: t.rows };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name: string) => void (last = name),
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
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, revisionStore, coordinator, runsStore, runner, jobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

let counter = 0;
async function addVersion(env: Env, datasetId: string, rowCount: number) {
  const stored = await env.opfs.putBlob("proj-1", new File([`a,b\n${++counter}`], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 3 } });
}

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });
const headers = ["month", "day", "n"];

async function setup(env: Env, partitionColumn = "month") {
  const source = await env.useDatasetStore.getState().addDataset({ name: "feed", kind: "tabular", origin: "data_hub" });
  await addVersion(env, source.id, 2);
  const state = { incoming: { headers, rows: [["2026-01", 1, 1], ["2026-01", 2, 1]] } as Table, table: { headers, rows: [] } as Table };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
  const nodes = [
    node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: source.id, policy: { policy: "latestReady" } }),
    node("part", "data.replacePartitions", { projectId: "proj-1", partitionColumn }),
  ];
  const edges = [{ sourceNodeId: "read", sourcePort: "output", targetNodeId: "part", targetPort: "data", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "partitions", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "part")!;
    return { run: finished, nodeRun, output: nodeRun.outputsByPort?.output };
  };
  return { source, state, run, stop };
}

describe("data.replacePartitions in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("creates the table on the first run, then replaces only the partition that arrives again", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(first.nodeRun.note).toMatch(/^0 partitions replaced \(0 rows out\), 1 added(?:, |: |\. | - )2 rows in; the table now has 2 rows \(v\d+\)\.$/);
      const table = env.projectStore.getAsset(first.output!.assetId!, "proj-1")!;
      expect(table.name).toBe("feed (partitioned)");
      expect(table.metadata.pipelineOutput).toBeDefined(); // a dedicated dataset of this step

      // the table now holds January and February; February comes in again with different rows
      s.state.table = { headers, rows: [["2026-01", 1, 1], ["2026-01", 2, 1], ["2026-02", 1, 2]] };
      s.state.incoming = { headers, rows: [["2026-02", 1, 20], ["2026-02", 2, 20]] };
      const second = await s.run();
      expect(second.nodeRun.note).toMatch(/^1 partition replaced \(1 rows out\), 0 added(?:, |: |\. | - )2 rows in; the table now has 4 rows/);
      expect(second.output?.assetId).toBe(first.output?.assetId);
      expect(second.output?.versionId).not.toBe(first.output?.versionId);
    } finally {
      s.stop();
    }
  });

  it("adds no version when a partition comes in again with exactly the rows it has, and passes the current version on", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      s.state.table = { headers, rows: [["2026-01", 1, 1], ["2026-01", 2, 1]] }; // what the first run wrote
      const again = await s.run();
      expect(again.run.status).toBe("succeeded");
      expect(again.nodeRun.note).toMatch(/^Nothing to change(?:, |: |\. | - )1 partition already held exactly these rows \(2 rows, v\d+\)\.$/);
      expect(again.output?.versionId).toBe(first.output?.versionId);
      expect(await env.useDatasetStore.getState().loadVersionHistory(first.output!.assetId!)).toHaveLength(2); // the seed and the one real version
    } finally {
      s.stop();
    }
  });

  it("fails clearly on a row with no partition, a column the rows lack, and a step with no partition column", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.state.incoming = { headers, rows: [[null, 1, 1], ["2026-01", 2, 1]] };
      const empty = await s.run();
      expect(empty.run.status).toBe("failed");
      expect(empty.nodeRun.errorMessage).toContain('no value in "month"');

      s.state.incoming = { headers: ["day", "n"], rows: [[1, 1]] };
      const missing = await s.run();
      expect(missing.nodeRun.errorMessage).toContain('The partition column "month" isn\'t in the rows coming in');
    } finally {
      s.stop();
    }
    const adapter = (await import("../../../lib/pipelines/adapters/registry")).getOperationAdapter("data.replacePartitions")!;
    expect((await adapter.validate({ projectId: "proj-1", partitionColumn: "  " })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", partitionColumn: "month" })).ok).toBe(true);
  });

  it("refuses to write its table into the dataset it reads", async () => {
    const env = await freshEnv();
    const source = await env.useDatasetStore.getState().addDataset({ name: "feed", kind: "tabular", origin: "data_hub" });
    await addVersion(env, source.id, 2);
    const state = { incoming: { headers, rows: [["2026-01", 1, 1]] } as Table, table: { headers, rows: [] } as Table };
    env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
    const nodes = [
      node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: source.id, policy: { policy: "latestReady" } }),
      node("part", "data.replacePartitions", { projectId: "proj-1", partitionColumn: "month", output: { mode: "existing", datasetId: source.id } }),
    ];
    const edges = [{ sourceNodeId: "read", sourcePort: "output", targetNodeId: "part", targetPort: "data", kind: "data" as const }];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "self", nodes, edges, requiredCapabilities: ["manualExecution"] });
    env.jobHandler.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    try {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error("run refused");
      const run = await env.coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("failed");
      const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "part")!;
      expect(nodeRun.errorMessage).toContain("one of its own inputs");
    } finally {
      stop();
    }
  });
});
