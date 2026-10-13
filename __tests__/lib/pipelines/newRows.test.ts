// data.newRows — the incremental read. The pure comparison (which rows are new), then the step in real runs: the first run reads
// everything, later runs pass on only what arrived, a run that did not succeed does not use the rows up, "nothing new" skips what
// follows instead of failing it, and history clean-up never removes the run that holds the position.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { findNewRows, selectRows } from "../../../lib/pipelines/data/newRows";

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

describe("finding the new rows", () => {
  const before = frame(["id", "name", "score"], [[1, "a", 10], [2, "b", 20], [3, "c", 30]]);

  it("compares whole rows when there is no key, counting duplicates", () => {
    const now = frame(["id", "name", "score"], [[1, "a", 10], [2, "b", 21], [3, "c", 30], [4, "d", 40], [3, "c", 30]]);
    const found = findNewRows(now, before, { keyColumns: [], includeChanged: false });
    // 2/b/21 differs from 2/b/20; 4/d/40 is new; the second 3/c/30 is a copy the older data didn't have
    expect(found).toMatchObject({ ok: true, indexes: [1, 3, 4], newCount: 3, changedCount: 0 });
    expect(selectRows(now, found.ok ? found.indexes : []).columns[0].values).toEqual([2, 4, 3]);
  });

  it("passes on only new keys, and changed rows too when asked", () => {
    const now = frame(["id", "name", "score"], [[1, "a", 10], [2, "b", 99], [4, "d", 40]]);
    expect(findNewRows(now, before, { keyColumns: ["id"], includeChanged: false })).toMatchObject({ ok: true, indexes: [2], newCount: 1, changedCount: 0 });
    expect(findNewRows(now, before, { keyColumns: ["id"], includeChanged: true })).toMatchObject({ ok: true, indexes: [1, 2], newCount: 1, changedCount: 1 });
  });

  it("supports a composite key", () => {
    const a = frame(["day", "shop", "sales"], [["mon", "x", 1], ["mon", "y", 2]]);
    const b = frame(["day", "shop", "sales"], [["mon", "x", 1], ["mon", "y", 2], ["mon", "z", 3], ["tue", "x", 4]]);
    expect(findNewRows(b, a, { keyColumns: ["day", "shop"], includeChanged: false })).toMatchObject({ ok: true, indexes: [2, 3] });
  });

  it("treats empty cells, nulls and 1 versus 1.0 as the same value", () => {
    const a = frame(["id", "v"], [[1, null], [2, 5]]);
    const b = frame(["id", "v"], [[1, Number.NaN], [2, 5.0]]);
    expect(findNewRows(b, a, { keyColumns: [], includeChanged: false })).toMatchObject({ ok: true, indexes: [] });
  });

  it("ignores a column that was added or removed when comparing, and says so", () => {
    const now = frame(["id", "name", "extra"], [[1, "a", "x"], [2, "b", "y"], [9, "z", "w"]]);
    const found = findNewRows(now, before, { keyColumns: [], includeChanged: false });
    expect(found).toMatchObject({ ok: true, indexes: [2], added: ["extra"], removed: ["score"] });
  });

  it("says which side lacks a key column, and treats data with nothing in common as all new", () => {
    expect(findNewRows(before, frame(["name"], [["a"]]), { keyColumns: ["id"], includeChanged: false })).toEqual({ ok: false, message: expect.stringContaining("wasn't in the data read last time") });
    expect(findNewRows(frame(["x"], [[1]]), before, { keyColumns: ["id"], includeChanged: false })).toEqual({ ok: false, message: expect.stringContaining("isn't in the newest data") });
    expect(findNewRows(frame(["other"], [[1], [2]]), before, { keyColumns: [], includeChanged: false })).toMatchObject({ ok: true, indexes: [0, 1], newCount: 2 });
  });

  it("reports nothing new for identical data and for data that only lost rows", () => {
    expect(findNewRows(before, before, { keyColumns: [], includeChanged: false })).toMatchObject({ ok: true, indexes: [] });
    expect(findNewRows(frame(["id", "name", "score"], [[1, "a", 10]]), before, { keyColumns: ["id"], includeChanged: true })).toMatchObject({ ok: true, indexes: [] });
  });
});

// ── the step, in real runs ──────────────────────────────────────────────────────────────────

interface Table { headers: string[]; rows: Cell[][] }

/** Serves the table for whichever read the step asked for last: the newest data ("-now") or the version read last time ("-before"). */
function switchableEngine(state: { now: Table; before: Table }): EngineHandle {
  let last = "";
  const typeOf = (t: Table, i: number) => (t.rows.every((r) => r[i] === null || typeof r[i] === "number") ? "Float64" : "Utf8");
  return {
    query: async (): Promise<EngineQueryResult> => {
      const t = last.endsWith("-before") ? state.before : state.now;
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

let versionCounter = 0;
async function addVersion(env: Env, datasetId: string, rowCount: number) {
  const stored = await env.opfs.putBlob("proj-1", new File([`a,b\n${++versionCounter}`], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount, columnCount: 3 } });
}

const t1: Table = { headers: ["id", "name", "score"], rows: [[1, "a", 10], [2, "b", 20], [3, "c", 30]] };
const t2: Table = { headers: ["id", "name", "score"], rows: [...t1.rows, [4, "d", 40], [5, "e", 50]] };

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });

async function setup(env: Env, extra: { keyColumns?: string[]; includeChanged?: boolean; withGuard?: boolean } = {}) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
  await addVersion(env, dataset.id, 3);
  const state = { now: t1, before: t1 };
  env.jobHandler.setPipelineStepEngineFactoryForTests(async () => switchableEngine(state));
  const seen: string[] = [];
  const behaviour = { failAfter: false, guardFails: false };
  // A step beside the incremental one that can fail the run whether or not anything new arrived.
  env.registry.registerOperationAdapter({
    operationId: "test.guard", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async () => (behaviour.guardFails ? { ok: false, outputs: {}, diagnostics: [], reason: "guard failed" } : { ok: true, outputs: {}, diagnostics: [] }),
  });
  env.registry.registerOperationAdapter({
    operationId: "test.after", operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "Dataset", required: true }], outputPorts: [],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (c) => {
      seen.push(c.nodeId);
      return behaviour.failAfter ? { ok: false, outputs: {}, diagnostics: [], reason: "boom" } : { ok: true, outputs: {}, diagnostics: [] };
    },
  });
  const nodes = [
    node("read", "dataHub.readDataset", { projectId: "proj-1", datasetId: dataset.id, policy: { policy: "latestReady" } }),
    node("new", "data.newRows", { projectId: "proj-1", keyColumns: extra.keyColumns ?? [], includeChanged: extra.includeChanged ?? false }),
    node("after", "test.after", { projectId: "proj-1" }),
    ...(extra.withGuard ? [node("guard", "test.guard", { projectId: "proj-1" })] : []),
  ];
  const edges = [
    { sourceNodeId: "read", sourcePort: "output", targetNodeId: "new", targetPort: "data", kind: "data" as const },
    { sourceNodeId: "new", sourcePort: "output", targetNodeId: "after", targetPort: "in", kind: "data" as const },
    ...(extra.withGuard ? [{ sourceNodeId: "read", sourcePort: "output", targetNodeId: "guard", targetPort: "in", kind: "data" as const }] : []),
  ];
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "incremental", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.jobHandler.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  const run = async () => {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run: finished, nodeRuns, newRun: nodeRuns.find((n) => n.nodeId === "new")!, afterRun: nodeRuns.find((n) => n.nodeId === "after")! };
  };
  return { dataset, state, seen, behaviour, run, stop, revision };
}

describe("data.newRows in runs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("reads everything the first time, then only what arrived, and skips what follows when nothing did", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(first.newRun.note).toContain("First read, every row (3) is new");
      expect(first.newRun.outputsByPort?.output.label).toBe("3 rows · 3 columns");
      expect(first.newRun.watermark).toMatchObject({ datasetId: s.dataset.id });
      expect(first.run.watermarkNodeIds).toEqual(["new"]);
      expect(s.seen).toEqual(["after"]);

      // two rows arrive as a new version of the data
      s.state.now = t2;
      s.state.before = t1;
      await addVersion(env, s.dataset.id, 5);
      const second = await s.run();
      expect(second.run.status).toBe("succeeded");
      expect(second.newRun.note).toMatch(/^2 new rows since v\d+(?:, |: |\. | - )the data is now at v\d+\.$/);
      expect(second.newRun.outputsByPort?.output.label).toBe("2 rows · 3 columns");
      expect(second.newRun.outputsByPort?.output.assetId).toBe(first.newRun.outputsByPort?.output.assetId); // the same dedicated dataset gains a version
      expect(second.newRun.outputsByPort?.output.versionId).not.toBe(first.newRun.outputsByPort?.output.versionId);

      // nothing arrives: the step finishes with no output and the step after it is skipped, not failed
      s.seen.length = 0;
      const third = await s.run();
      expect(third.run.status).toBe("succeeded");
      expect(third.newRun.status).toBe("succeeded");
      expect(third.newRun.note).toMatch(/^No new rows(?:, |: |\. | - )the data is still at v\d+\.$/);
      expect(third.newRun.outputsByPort).toEqual({});
      expect(third.afterRun.status).toBe("skipped");
      expect(third.afterRun.errorMessage).toBe('Skipped: "new" had nothing new to pass on.');
      expect(s.seen).toEqual([]);
    } finally {
      s.stop();
    }
  });

  it("does not use up rows when the run does not succeed: the next run reads them again", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      await s.run(); // first read: v1 committed
      s.state.now = t2;
      s.state.before = t1;
      await addVersion(env, s.dataset.id, 5);

      s.behaviour.failAfter = true;
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.newRun.note).toMatch(/^2 new rows/); // it did read them…
      expect(failed.run.watermarkNodeIds).toBeUndefined(); // …but the run failed, so nothing is committed

      s.behaviour.failAfter = false;
      const retry = await s.run();
      expect(retry.run.status).toBe("succeeded");
      expect(retry.newRun.note).toMatch(/^2 new rows/); // the same two rows, again
      expect(retry.run.watermarkNodeIds).toEqual(["new"]);

      const after = await s.run();
      expect(after.newRun.note).toContain("No new rows");
    } finally {
      s.stop();
    }
  });

  it("reads everything again after its settings change, or when asked to", async () => {
    const env = await freshEnv();
    const s = await setup(env, { keyColumns: ["id"] });
    try {
      await s.run();
      const same = await s.run();
      expect(same.newRun.note).toContain("No new rows");

      // a step with a different restart number is a different reading
      const config = { projectId: "proj-1", keyColumns: ["id"], includeChanged: false, restartToken: 1 };
      const nodes = (await env.revisionStore.getRevision(s.revision.id))!.nodes.map((n) => (n.id === "new" ? { ...n, config } : n));
      const edges = (await env.revisionStore.getRevision(s.revision.id))!.edges;
      const changed = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: s.revision.definitionId, name: "incremental", nodes, edges, requiredCapabilities: ["manualExecution"] });
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: changed.id });
      if (!started.ok) throw new Error("run refused");
      await env.coordinator.awaitRunTerminal(started.runId);
      const restarted = (await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "new")!;
      expect(restarted.note).toContain("settings changed since it last read");
      expect(restarted.note).toContain("every row (3) is new");
    } finally {
      s.stop();
    }
  });

  it("includes changed rows only when asked, and fails clearly when the key column is gone", async () => {
    const env = await freshEnv();
    const s = await setup(env, { keyColumns: ["id"], includeChanged: true });
    try {
      await s.run();
      s.state.before = t1;
      s.state.now = { headers: t1.headers, rows: [[1, "a", 10], [2, "b", 99], [3, "c", 30], [4, "d", 40]] };
      await addVersion(env, s.dataset.id, 4);
      const changed = await s.run();
      expect(changed.newRun.note).toMatch(/^2 new rows \(1 added, 1 changed\)/);

      s.state.before = s.state.now;
      s.state.now = { headers: ["name", "score"], rows: [["a", 1]] };
      await addVersion(env, s.dataset.id, 1);
      const broken = await s.run();
      expect(broken.run.status).toBe("failed");
      expect(broken.newRun.errorMessage).toContain('The key column "id" isn\'t in the newest data');
      expect(broken.afterRun.status).toBe("blocked");
    } finally {
      s.stop();
    }
  });

  it("keeps the run that holds the position when history is cleaned up, however many later runs failed", async () => {
    const env = await freshEnv();
    const s = await setup(env, { withGuard: true });
    try {
      const good = await s.run(); // commits the position
      s.behaviour.guardFails = true;
      const failures = [];
      // Runs are ordered by their creation time, so keep the test's runs apart in time as real ones are.
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setTimeout(r, 5));
        failures.push(await s.run());
      }
      const removed = await env.runsStore.pruneRunHistory("proj-1", { keepPerPipeline: 1, definitionId: s.revision.definitionId });
      expect(failures.every((f) => f.run.status === "failed")).toBe(true);
      expect(removed).toBe(2); // two of the three failed runs (the newest is kept); the good run is protected
      const left = (await env.runsStore.queryRunsByProject("proj-1")).map((r) => r.id);
      expect(left).toContain(good.run.id);
      expect(left).toContain(failures[2].run.id);

      // and the step still knows where it was
      s.behaviour.guardFails = false;
      const again = await s.run();
      expect(again.newRun.note).toContain("No new rows");
    } finally {
      s.stop();
    }
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const adapter = env.registry.getOperationAdapter("data.newRows")!;
    const v = (patch: Record<string, unknown>) => adapter.validate({ projectId: "proj-1", keyColumns: [], includeChanged: false, ...patch });
    expect((await v({})).ok).toBe(true);
    expect((await v({ keyColumns: ["id", "id"] })).ok).toBe(false);
    expect((await v({ keyColumns: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"] })).ok).toBe(false);
    expect((await v({ restartToken: -1 })).ok).toBe(false);
  });
});
