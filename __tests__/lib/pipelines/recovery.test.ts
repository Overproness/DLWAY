// Focused unit coverage for recoverInterruptedRuns beyond the single end-to-end scenario already
// exercised in coordinator.test.ts — terminal runs are left alone, cross-project isolation holds,
// and a run with no NodeRuns at all doesn't crash it.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach } from "vitest";
import { resetStudioDbHandle } from "../../../lib/idb/schema";
import { createRun, getNodeRuns, getRun } from "../../../lib/pipelines/runs/store";
import { recoverInterruptedRuns } from "../../../lib/pipelines/runtime/recovery";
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
    status: "running",
    createdAt: 0,
    updatedAt: 0,
    fencingToken: 1,
    outputRefs: [],
    ...overrides,
  };
}

function makeNodeRun(runId: string, nodeId: string, overrides: Partial<NodeRun> = {}): NodeRun {
  return { runId, nodeId, resolvedInputHashes: {}, status: "pending", attempt: 0, outputCommitRefs: [], ...overrides };
}

describe("lib/pipelines/runtime/recovery.ts", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("a queued run (never started) still resolves to interrupted, with its pending nodes cancelled", async () => {
    await createRun(makeRun({ status: "queued" }), [makeNodeRun("run-1", "n1"), makeNodeRun("run-1", "n2")]);
    await recoverInterruptedRuns("proj-1");

    expect((await getRun("run-1"))?.status).toBe("interrupted");
    const nodeRuns = await getNodeRuns("run-1");
    expect(nodeRuns.every((n) => n.status === "cancelled")).toBe(true);
  });

  it("leaves an already-terminal run untouched", async () => {
    await createRun(makeRun({ status: "succeeded" }), [makeNodeRun("run-1", "n1", { status: "succeeded" })]);
    await recoverInterruptedRuns("proj-1");

    expect((await getRun("run-1"))?.status).toBe("succeeded");
    expect((await getNodeRuns("run-1"))[0].status).toBe("succeeded");
  });

  it("only processes the given project's runs, leaving other projects' interrupted runs alone", async () => {
    await createRun(makeRun({ id: "run-a", projectId: "proj-1", status: "running" }), [makeNodeRun("run-a", "n1", { status: "running" })]);
    await createRun(makeRun({ id: "run-b", projectId: "proj-2", status: "running" }), [makeNodeRun("run-b", "n1", { status: "running" })]);

    await recoverInterruptedRuns("proj-1");

    expect((await getRun("run-a"))?.status).toBe("interrupted");
    expect((await getRun("run-b"))?.status).toBe("running"); // untouched — different project
  });

  it("handles a run with no NodeRuns at all without throwing", async () => {
    await createRun(makeRun({ status: "validating" }), []);
    await expect(recoverInterruptedRuns("proj-1")).resolves.toBeUndefined();
    expect((await getRun("run-1"))?.status).toBe("interrupted");
  });

  it("is idempotent, running it twice on an already-recovered run is a no-op", async () => {
    await createRun(makeRun({ status: "running" }), [makeNodeRun("run-1", "n1", { status: "running" })]);
    await recoverInterruptedRuns("proj-1");
    await recoverInterruptedRuns("proj-1");

    expect((await getRun("run-1"))?.status).toBe("interrupted");
    expect((await getNodeRuns("run-1"))[0].status).toBe("needs_reconciliation");
  });
});
