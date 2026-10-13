import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach } from "vitest";
import { get as idbGet } from "../../../lib/idb/db";
import { openStudioDb, resetStudioDbHandle } from "../../../lib/idb/schema";
import {
  appendNodeAttempt,
  appendRunEvent,
  commitNodeResult,
  commitRunResult,
  createRun,
  getNodeRuns,
  getRun,
  queryRunsByProject,
} from "../../../lib/pipelines/runs/store";
import type { NodeRun, PipelineRun } from "../../../lib/pipelines/types";

function makeRun(overrides: Partial<PipelineRun> = {}): PipelineRun {
  return {
    id: "run-1",
    projectId: "proj-1",
    definitionId: "def-1",
    revisionId: "rev-1",
    triggerContext: {},
    resolvedInputManifest: {},
    parameterValues: {},
    runtimeFingerprint: "hash",
    status: "queued",
    createdAt: 0,
    updatedAt: 0,
    fencingToken: 1,
    outputRefs: [],
    ...overrides,
  };
}

function makeNodeRun(nodeId: string, overrides: Partial<NodeRun> = {}): NodeRun {
  return { runId: "run-1", nodeId, resolvedInputHashes: {}, status: "pending", attempt: 0, outputCommitRefs: [], ...overrides };
}

describe("lib/pipelines/runs/store.ts", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("createRun persists the run and all its node runs together", async () => {
    const run = makeRun();
    await createRun(run, [makeNodeRun("n1"), makeNodeRun("n2")]);

    const loadedRun = await getRun(run.id);
    expect(loadedRun).toEqual(run);
    const nodeRuns = await getNodeRuns(run.id);
    expect(nodeRuns.map((n) => n.nodeId).sort()).toEqual(["n1", "n2"]);
  });

  it("getNodeRuns scopes correctly to one run even when other runs exist", async () => {
    await createRun(makeRun({ id: "run-1" }), [makeNodeRun("n1", { runId: "run-1" })]);
    await createRun(makeRun({ id: "run-2" }), [makeNodeRun("n1", { runId: "run-2" }), makeNodeRun("n2", { runId: "run-2" })]);

    expect((await getNodeRuns("run-1")).length).toBe(1);
    expect((await getNodeRuns("run-2")).length).toBe(2);
  });

  it("appendNodeAttempt and appendRunEvent persist their rows", async () => {
    await createRun(makeRun(), [makeNodeRun("n1")]);
    await appendNodeAttempt({ attemptId: "run-1:n1:1", runId: "run-1", nodeId: "n1", attemptNumber: 1, startedAt: 0, logRefs: [], idempotencyKey: "run-1:n1:1" });
    await appendRunEvent({ runId: "run-1", sequence: 1, timestamp: 0, type: "node.started", payload: { nodeId: "n1" } });

    const db = await openStudioDb();
    expect(await idbGet(db, "nodeAttempts", "run-1:n1:1")).toBeTruthy();
    expect(await idbGet(db, "runEvents", ["run-1", 1])).toBeTruthy();
  });

  it("queryRunsByProject returns only that project's runs", async () => {
    await createRun(makeRun({ id: "run-1", projectId: "proj-1" }), []);
    await createRun(makeRun({ id: "run-2", projectId: "proj-2" }), []);
    const runs = await queryRunsByProject("proj-1");
    expect(runs.map((r) => r.id)).toEqual(["run-1"]);
  });

  it("commitNodeResult writes the patch when the fencing token matches", async () => {
    await createRun(makeRun({ fencingToken: 7 }), [makeNodeRun("n1")]);
    const result = await commitNodeResult("run-1", "n1", 7, { status: "succeeded" }, { status: "succeeded" });
    expect(result.ok).toBe(true);

    expect((await getRun("run-1"))?.status).toBe("succeeded");
    const [nodeRun] = await getNodeRuns("run-1");
    expect(nodeRun.status).toBe("succeeded");
  });

  it("commitNodeResult REFUSES to write when the fencing token is stale. The core 'no duplicate outputs from an expired owner' guarantee", async () => {
    await createRun(makeRun({ fencingToken: 7 }), [makeNodeRun("n1")]);

    // Simulate another tab having taken over: a legitimate commit (authorized by the CURRENT
    // token, 7) bumps the run to a new fencing token.
    const takeover = await commitRunResult("run-1", 7, { fencingToken: 8 });
    expect(takeover.ok).toBe(true);

    // The original (now-stale) owner's late commit attempt, still holding token 7, must be
    // refused and must write nothing.
    const result = await commitNodeResult("run-1", "n1", 7, { status: "succeeded" }, { status: "succeeded" });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("stale-fencing-token");

    expect((await getRun("run-1"))?.status).toBe("queued"); // untouched by the stale commit
    const [nodeRun] = await getNodeRuns("run-1");
    expect(nodeRun.status).toBe("pending"); // untouched
  });

  it("commitNodeResult reports run-not-found for a nonexistent run", async () => {
    const result = await commitNodeResult("ghost", "n1", 1, {});
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("run-not-found");
  });

  it("commitRunResult writes only when the fencing token matches", async () => {
    await createRun(makeRun({ fencingToken: 3 }), []);
    const stale = await commitRunResult("run-1", 99, { status: "failed" });
    expect(stale.ok).toBe(false);
    expect(stale.reason).toBe("stale-fencing-token");

    const ok = await commitRunResult("run-1", 3, { status: "succeeded" });
    expect(ok.ok).toBe(true);
    expect((await getRun("run-1"))?.status).toBe("succeeded");
  });
});
