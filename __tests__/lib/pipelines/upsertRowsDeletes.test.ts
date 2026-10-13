// data.upsertRows passing deletes on: rows marked as deleted in a column, or rows missing from a copy of the whole table. Off unless asked for. The pure merge
// first, then the step in real runs.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import type { ArtifactReference, PipelineNode } from "../../../lib/pipelines/types";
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

describe("deleting rows that are gone at the source", () => {
  const table = frame(["id", "name", "gone"], [[1, "a", "no"], [2, "b", "no"], [3, "c", "no"]]);

  it("never removes a row unless asked to, a marked row is simply a row", () => {
    const merged = upsertRows(table, frame(["id", "name", "gone"], [[2, "b", "yes"]]), ["id"]);
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, "a", "no"], [2, "b", "yes"], [3, "c", "no"]]);
    expect(merged).toMatchObject({ ok: true, deleted: 0, deletesNotFound: 0 });
  });

  it("removes the row with the key of an incoming row whose marker column holds the marker value, and doesn't add it back", () => {
    const merged = upsertRows(table, frame(["id", "name", "gone"], [[2, "b", "YES "], [3, "c2", "no"], [9, "z", "yes"]]), ["id"], { flag: { column: "gone", value: "yes" } });
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, "a", "no"], [3, "c2", "no"]]);
    expect(merged).toMatchObject({ ok: true, added: 0, updated: 1, deleted: 1, deletesNotFound: 1 }); // 9 was never in the table
  });

  it("goes by the last incoming row for a key: a delete then a re-add keeps it, a re-add then a delete removes it", () => {
    const keep = upsertRows(table, frame(["id", "name", "gone"], [[2, "b", "yes"], [2, "b", "no"]]), ["id"], { flag: { column: "gone", value: "yes" } });
    expect(keep.ok && rowsOf(keep.df)).toEqual([[1, "a", "no"], [2, "b", "no"], [3, "c", "no"]]);
    expect(keep).toMatchObject({ deleted: 0 });
    const drop = upsertRows(table, frame(["id", "name", "gone"], [[2, "b", "no"], [2, "b", "yes"]]), ["id"], { flag: { column: "gone", value: "yes" } });
    expect(drop.ok && rowsOf(drop.df)).toEqual([[1, "a", "no"], [3, "c", "no"]]);
    expect(drop).toMatchObject({ deleted: 1 });
  });

  it("removes every copy of a key the table held more than once, as one deletion", () => {
    const messy = frame(["id", "gone"], [[1, "no"], [2, "no"], [1, "no"]]);
    const merged = upsertRows(messy, frame(["id", "gone"], [[1, "yes"]]), ["id"], { flag: { column: "gone", value: "yes" } });
    expect(merged.ok && rowsOf(merged.df)).toEqual([[2, "no"]]);
    expect(merged).toMatchObject({ deleted: 1 });
  });

  it("matches the marker on how it reads, so 1 can be the marker as well as yes", () => {
    const merged = upsertRows(frame(["id", "gone"], [[1, 0], [2, 0]]), frame(["id", "gone"], [[1, 0], [2, 1]]), ["id"], { flag: { column: "gone", value: "1" } });
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, 0]]);
  });

  it("refuses a marker column the incoming rows don't have", () => {
    expect(upsertRows(table, frame(["id", "name"], [[1, "a"]]), ["id"], { flag: { column: "gone", value: "yes" } })).toEqual({ ok: false, message: expect.stringContaining('"gone" that marks a delete isn\'t in the rows') });
  });

  it("removes the rows missing from the incoming rows when those are the whole table", () => {
    const merged = upsertRows(table, frame(["id", "name", "gone"], [[1, "a", "no"], [3, "c", "no"], [4, "d", "no"]]), ["id"], { missing: true });
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, "a", "no"], [3, "c", "no"], [4, "d", "no"]]);
    expect(merged).toMatchObject({ ok: true, added: 1, updated: 0, deleted: 1, unchanged: 2 });
  });

  it("leaves a table row that has no key alone even then, since it can't be said to be missing", () => {
    const withBlank = frame(["id", "name"], [[1, "a"], [null, "orphan"], [2, "b"]]);
    const merged = upsertRows(withBlank, frame(["id", "name"], [[1, "a"]]), ["id"], { missing: true });
    expect(merged.ok && rowsOf(merged.df)).toEqual([[1, "a"], [null, "orphan"]]);
    expect(merged).toMatchObject({ deleted: 1 });
  });
});

// ── the step, in real runs ──────────────────────────────────────────────────────────────────

interface Table {
  headers: string[];
  rows: Cell[][];
}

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
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, registry, revisionStore, coordinator, runsStore, runner, jobHandler };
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
const cols = ["id", "name", "gone"];

/** A feed dataset, read by a step (the whole dataset), or handed over by a stand-in step that says it is only part of a table. */
async function setup(env: Env, deletes: Record<string, unknown>, options: { partialInput?: boolean } = {}) {
  const source = await env.useDatasetStore.getState().addDataset({ name: "feed", kind: "tabular", origin: "data_hub" });
  const version = await addVersion(env, source.id, 2);
  const state = { incoming: { headers: cols, rows: [[1, "a", "no"], [2, "b", "no"]] } as Table, table: { headers: cols, rows: [] } as Table };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine(state));
  if (options.partialInput) {
    env.registry.registerOperationAdapter({
      operationId: "test.partial", operationVersion: 1, owningModule: "test", inputPorts: [], outputPorts: [{ name: "output", kind: "Dataset", required: true }],
      requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
      capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
      validate: async () => ({ ok: true, issues: [] }),
      execute: async () => {
        const output: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: source.id, versionId: version.id, completeness: "unknown", label: "only what changed" };
        return { ok: true, outputs: { output }, diagnostics: [] };
      },
    });
  }
  const nodes = [
    options.partialInput ? node("read", "test.partial", { projectId: "proj-1" }) : node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: source.id, policy: { policy: "latestReady" } }),
    node("upsert", "data.upsertRows", { projectId: "proj-1", keyColumns: ["id"], deletes }),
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
  return { state, run, stop };
}

describe("data.upsertRows passing deletes on, in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("removes the rows marked as deleted, adds a version for it, and says how many in the note", async () => {
    const env = await freshEnv();
    const s = await setup(env, { mode: "flag", column: "gone", value: "yes" });
    try {
      s.state.incoming = { headers: cols, rows: [[1, "a", "no"], [2, "b", "no"], [3, "c", "no"]] };
      const first = await s.run();
      expect(first.run?.status).toBe("succeeded");
      expect(first.nodeRun.note).toMatch(/^3 added, 0 updated(?:, |: |\. | - )the table now has 3 rows/);

      s.state.table = { headers: cols, rows: [[1, "a", "no"], [2, "b", "no"], [3, "c", "no"]] };
      s.state.incoming = { headers: cols, rows: [[2, "b", "yes"], [4, "d", "no"]] };
      const second = await s.run();
      expect(second.run?.status).toBe("succeeded");
      expect(second.nodeRun.note).toMatch(/^1 added, 0 updated, 1 deleted(?:, |: |\. | - )the table now has 3 rows \(v\d+\)\.$/);
      expect(second.output?.versionId).not.toBe(first.output?.versionId);
    } finally {
      s.stop();
    }
  });

  it("adds a version for a run whose only change is a delete, rather than calling it nothing to change", async () => {
    const env = await freshEnv();
    const s = await setup(env, { mode: "flag", column: "gone", value: "yes" });
    try {
      const first = await s.run();
      s.state.table = { headers: cols, rows: [[1, "a", "no"], [2, "b", "no"]] };
      s.state.incoming = { headers: cols, rows: [[2, "b", "yes"]] };
      const second = await s.run();
      expect(second.nodeRun.note).toContain("1 deleted");
      expect(second.output?.versionId).not.toBe(first.output?.versionId);
    } finally {
      s.stop();
    }
  });

  it("removes the rows missing from a read of the whole table", async () => {
    const env = await freshEnv();
    const s = await setup(env, { mode: "missing" });
    try {
      await s.run();
      s.state.table = { headers: cols, rows: [[1, "a", "no"], [2, "b", "no"]] };
      s.state.incoming = { headers: cols, rows: [[2, "b", "no"], [9, "z", "no"]] };
      const second = await s.run();
      expect(second.run?.status).toBe("succeeded");
      expect(second.nodeRun.note).toMatch(/^1 added, 0 updated, 1 deleted(?:, |: |\. | - )the table now has 2 rows/);
    } finally {
      s.stop();
    }
  });

  it("refuses to treat missing rows as deleted when the rows coming in are not known to be the whole table, and changes nothing", async () => {
    const env = await freshEnv();
    const s = await setup(env, { mode: "missing" }, { partialInput: true });
    try {
      const refused = await s.run();
      expect(refused.run?.status).toBe("failed");
      expect(refused.nodeRun.errorMessage).toMatch(/needs the rows coming in to be the whole table/);
      expect(refused.nodeRun.errorMessage).toMatch(/Rows marked in a column/);
      expect(refused.output).toBeUndefined();
    } finally {
      s.stop();
    }
  });

  it("is valid with a marker column and value, or a whole-table merge, and nothing else", async () => {
    const env = await freshEnv();
    const adapter = env.registry.getOperationAdapter("data.upsertRows")!;
    const base = { projectId: "proj-1", keyColumns: ["id"] };
    expect((await adapter.validate({ ...base, deletes: { mode: "flag", column: "gone", value: "yes" } })).ok).toBe(true);
    expect((await adapter.validate({ ...base, deletes: { mode: "missing" } })).ok).toBe(true);
    expect((await adapter.validate({ ...base, deletes: { mode: "flag", column: "", value: "yes" } })).ok).toBe(false);
    expect((await adapter.validate({ ...base, deletes: { mode: "flag", column: "gone", value: "" } })).ok).toBe(false);
    expect((await adapter.validate({ ...base, deletes: { mode: "everything" } })).ok).toBe(false);
  });
});
