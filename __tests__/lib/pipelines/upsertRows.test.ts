// data.upsertRows — merging rows into a table by key. The pure merge first, then the step in real runs: the table is created on
// the first run, each change is a new version of it, merging the same rows again changes nothing, and bad input fails clearly.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { upsertRows } from "../../../lib/pipelines/data/upsertRows";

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
const frame = (headers: string[], rows: Cell[][]): DataFrame => ({
  rowCount: rows.length,
  columns: headers.map((name, i) => ({ name, type: rows.every((r) => r[i] === null || typeof r[i] === "number") ? "float64" : "string", values: rows.map((r) => r[i]) })),
});
const rowsOf = (df: DataFrame): Cell[][] => Array.from({ length: df.rowCount }, (_, i) => df.columns.map((c) => c.values[i] as Cell));

describe("merging rows into a table", () => {
  const table = frame(["id", "name", "score"], [[1, "a", 10], [2, "b", 20], [3, "c", 30]]);

  it("replaces rows with a matching key in place and adds new keys at the end", () => {
    const incoming = frame(["id", "name", "score"], [[2, "b", 99], [4, "d", 40]]);
    const merged = upsertRows(table, incoming, ["id"]);
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, "a", 10], [2, "b", 99], [3, "c", 30], [4, "d", 40]]);
    expect(merged).toMatchObject({ ok: true, added: 1, updated: 1, unchanged: 2, duplicatesInIncoming: 0, addedColumns: [] });
  });

  it("counts a matching row with the same values as unchanged, not updated", () => {
    const merged = upsertRows(table, frame(["id", "name", "score"], [[1, "a", 10], [2, "b", 20]]), ["id"]);
    expect(merged).toMatchObject({ ok: true, added: 0, updated: 0, unchanged: 3 });
    expect(merged.ok && rowsOf(merged.df)).toEqual(rowsOf(table));
  });

  it("matches on a combination of columns", () => {
    const sales = frame(["day", "shop", "n"], [["mon", "x", 1], ["mon", "y", 2]]);
    const merged = upsertRows(sales, frame(["day", "shop", "n"], [["mon", "y", 5], ["tue", "y", 6]]), ["day", "shop"]);
    expect(merged.ok && rowsOf(merged.df)).toEqual([["mon", "x", 1], ["mon", "y", 5], ["tue", "y", 6]]);
  });

  it("uses the last row when the incoming rows repeat a key, and says how many it dropped", () => {
    const merged = upsertRows(table, frame(["id", "name", "score"], [[5, "e", 1], [5, "e", 2], [2, "b", 21]]), ["id"]);
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, "a", 10], [2, "b", 21], [3, "c", 30], [5, "e", 2]]);
    expect(merged).toMatchObject({ added: 1, updated: 1, duplicatesInIncoming: 1 });
  });

  it("collapses a key the table already held more than once into the one incoming row", () => {
    const messy = frame(["id", "v"], [[1, 1], [2, 2], [1, 3]]);
    const merged = upsertRows(messy, frame(["id", "v"], [[1, 9]]), ["id"]);
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, 9], [2, 2]]);
  });

  it("adds the columns the table lacks, leaving earlier rows empty there, and keeps mixed kinds as text", () => {
    const merged = upsertRows(frame(["id", "v"], [[1, 5]]), frame(["id", "v", "note"], [[2, "six", "new"]]), ["id"]);
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, 5, null], [2, "six", "new"]]);
    expect(merged).toMatchObject({ ok: true, addedColumns: ["note"] });
    expect(merged.ok && merged.df.columns.map((c) => c.type)).toEqual(["float64", "string", "string"]);
  });

  it("starts a table from nothing", () => {
    const merged = upsertRows(null, frame(["id"], [[1], [2]]), ["id"]);
    expect(merged).toMatchObject({ ok: true, added: 2, updated: 0, unchanged: 0 });
  });

  it("refuses without a key, with a key column missing on either side, or with an empty key value", () => {
    expect(upsertRows(table, table, [])).toEqual({ ok: false, message: expect.stringContaining("at least one key column") });
    expect(upsertRows(table, frame(["name"], [["x"]]), ["id"])).toEqual({ ok: false, message: expect.stringContaining("rows being merged in") });
    expect(upsertRows(frame(["name"], [["x"]]), table, ["id"])).toEqual({ ok: false, message: expect.stringContaining("table being updated") });
    expect(upsertRows(table, frame(["id", "name"], [[null, "x"], [7, "y"]]), ["id"])).toEqual({ ok: false, message: expect.stringContaining("no value in a key column") });
  });

  it("is idempotent: merging the same rows twice gives the same table", () => {
    const incoming = frame(["id", "name", "score"], [[2, "b", 99], [4, "d", 40]]);
    const once = upsertRows(table, incoming, ["id"]);
    if (!once.ok) throw new Error("merge failed");
    const twice = upsertRows(once.df, incoming, ["id"]);
    expect(twice).toMatchObject({ ok: true, added: 0, updated: 0 });
    expect(twice.ok && rowsOf(twice.df)).toEqual(rowsOf(once.df));
  });
});

// ── the step, in real runs ──────────────────────────────────────────────────────────────────

interface Table { headers: string[]; rows: Cell[][] }

/** Serves the rows being merged in ("-in") or the table as it stands ("-table"), whichever the step read last. */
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
const headers = ["id", "name", "score"];

async function setup(env: Env, keyColumns: string[] = ["id"], extra: Record<string, unknown> = {}, sourceNodes?: (sourceId: string) => PipelineNode[]) {
  const source = await env.useDatasetStore.getState().addDataset({ name: "feed", kind: "tabular", origin: "data_hub" });
  await addVersion(env, source.id, 2);
  const state = { incoming: { headers, rows: [[1, "a", 10], [2, "b", 20]] } as Table, table: { headers, rows: [] } as Table };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
  const nodes = [
    node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: source.id, policy: { policy: "latestReady" } }),
    node("upsert", "data.upsertRows", { projectId: "proj-1", keyColumns, ...extra }),
  ];
  const edges = [{ sourceNodeId: "read", sourcePort: "output", targetNodeId: "upsert", targetPort: "data", kind: "data" as const }];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "table", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "upsert")!;
    return { run: finished, nodeRun, output: nodeRun.outputsByPort?.output };
  };
  return { source, state, run, stop };
}

describe("data.upsertRows in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("creates the table on the first run and adds a version for each change", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(first.nodeRun.note).toMatch(/^2 added, 0 updated(?:, |: |\. | - )the table now has 2 rows \(v\d+\)\.$/);
      expect(first.output?.label).toBe("2 rows · 3 columns");
      const table = env.projectStore.getAsset(first.output!.assetId!, "proj-1")!;
      expect(table.name).toBe("feed (table)");
      expect(table.metadata.pipelineOutput).toBeDefined(); // a dedicated dataset of this step

      // the table now holds what was written; one row changes and one arrives
      s.state.table = { headers, rows: [[1, "a", 10], [2, "b", 20]] };
      s.state.incoming = { headers, rows: [[2, "b", 99], [3, "c", 30]] };
      const second = await s.run();
      expect(second.nodeRun.note).toMatch(/^1 added, 1 updated(?:, |: |\. | - )the table now has 3 rows/);
      expect(second.output?.assetId).toBe(first.output?.assetId);
      expect(second.output?.versionId).not.toBe(first.output?.versionId);
      const history = await env.useDatasetStore.getState().loadVersionHistory(first.output!.assetId!);
      expect(history.map((v) => v.stats.rowCount).filter(Boolean)).toEqual(expect.arrayContaining([2, 3]));
    } finally {
      s.stop();
    }
  });

  it("adds no version when the rows are already in the table, and passes the current one on", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      s.state.table = { headers, rows: [[1, "a", 10], [2, "b", 20]] }; // what the first run wrote
      const again = await s.run();
      expect(again.run.status).toBe("succeeded");
      expect(again.nodeRun.note).toMatch(/^Nothing to change(?:, |: |\. | - )the table already has these rows \(2 rows, v\d+\)\.$/);
      expect(again.output?.versionId).toBe(first.output?.versionId);
      expect(await env.useDatasetStore.getState().loadVersionHistory(first.output!.assetId!)).toHaveLength(2); // the seed and the one real version
    } finally {
      s.stop();
    }
  });

  it("fails clearly on an empty key, on a key column the rows lack, and on a step with no key", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.state.incoming = { headers, rows: [[null, "x", 1], [7, "y", 2]] };
      const empty = await s.run();
      expect(empty.run.status).toBe("failed");
      expect(empty.nodeRun.errorMessage).toContain("no value in a key column");

      s.state.incoming = { headers: ["name", "score"], rows: [["x", 1]] };
      const missing = await s.run();
      expect(missing.nodeRun.errorMessage).toContain('The key column "id" isn\'t in the rows being merged in');
    } finally {
      s.stop();
    }
    const adapter = (await import("../../../lib/pipelines/adapters/registry")).getOperationAdapter("data.upsertRows")!;
    expect((await adapter.validate({ projectId: "proj-1", keyColumns: [] })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", keyColumns: ["id", "id"] })).ok).toBe(false);
    expect((await adapter.validate({ projectId: "proj-1", keyColumns: ["id"] })).ok).toBe(true);
  });

  it("refuses to write its table into the dataset it reads", async () => {
    const env = await freshEnv();
    const source = await env.useDatasetStore.getState().addDataset({ name: "feed", kind: "tabular", origin: "data_hub" });
    await addVersion(env, source.id, 2);
    const state = { incoming: { headers, rows: [[1, "a", 10]] } as Table, table: { headers, rows: [] } as Table };
    env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
    const nodes = [
      node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: source.id, policy: { policy: "latestReady" } }),
      node("upsert", "data.upsertRows", { projectId: "proj-1", keyColumns: ["id"], output: { mode: "existing", datasetId: source.id } }),
    ];
    const edges = [{ sourceNodeId: "read", sourcePort: "output", targetNodeId: "upsert", targetPort: "data", kind: "data" as const }];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "self", nodes, edges, requiredCapabilities: ["manualExecution"] });
    env.jobHandler.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    try {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error("run refused");
      const run = await env.coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("failed");
      const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "upsert")!;
      expect(nodeRun.errorMessage).toContain("one of its own inputs");
    } finally {
      stop();
    }
  });
});
