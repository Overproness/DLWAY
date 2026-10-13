// Managing pipelines and their history: duplicate, delete, and pruning old runs.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach } from "vitest";
import { resetStudioDbHandle } from "../../../lib/idb/schema";
import { getAll as idbGetAll } from "../../../lib/idb/db";
import { openStudioDb } from "../../../lib/idb/schema";
import { appendNodeAttempt, appendRunEvent, createRun, deleteRuns, getNodeRuns, getRun, pruneRunHistory, queryRunsByProject } from "../../../lib/pipelines/runs/store";
import { deleteDefinition, duplicateDefinition, getDefinition, getRevision, publishRevision, saveDraft } from "../../../lib/pipelines/definitions/revisionStore";
import type { NodeRun, PipelineNode, PipelineRun, PipelineRunStatus } from "../../../lib/pipelines/types";

function makeRun(id: string, definitionId: string, createdAt: number, status: PipelineRunStatus = "succeeded", projectId = "proj-1"): PipelineRun {
  return {
    id, projectId, definitionId, revisionId: "rev", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "h",
    status, createdAt, updatedAt: createdAt, fencingToken: 1, outputRefs: [],
  };
}
const nodeRun = (runId: string, nodeId: string): NodeRun => ({ runId, nodeId, resolvedInputHashes: {}, status: "succeeded", attempt: 1, outputCommitRefs: [] });

async function seedRun(run: PipelineRun) {
  await createRun(run, [nodeRun(run.id, "n1"), nodeRun(run.id, "n2")]);
  await appendNodeAttempt({ attemptId: `${run.id}:n1:1`, runId: run.id, nodeId: "n1", attemptNumber: 1, startedAt: 1, logRefs: [], idempotencyKey: `${run.id}:n1:1` });
  await appendRunEvent({ runId: run.id, sequence: 1, timestamp: 1, type: "started", payload: {} });
}

async function counts() {
  const db = await openStudioDb();
  return {
    runs: (await idbGetAll(db, "pipelineRuns")).length,
    nodeRuns: (await idbGetAll(db, "nodeRuns")).length,
    attempts: (await idbGetAll(db, "nodeAttempts")).length,
    events: (await idbGetAll(db, "runEvents")).length,
  };
}

const node = (id: string): PipelineNode => ({ id, operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId: "d" }, inputs: [], outputs: ["output"] });

describe("deleteRuns and pruneRunHistory", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("removes a run with its node runs, attempts and events, and leaves other runs alone", async () => {
    await seedRun(makeRun("run-a", "def-1", 1));
    await seedRun(makeRun("run-b", "def-1", 2));
    await deleteRuns(["run-a"]);
    expect(await getRun("run-a")).toBeUndefined();
    expect(await getNodeRuns("run-a")).toEqual([]);
    expect(await counts()).toEqual({ runs: 1, nodeRuns: 2, attempts: 1, events: 1 });
    expect((await getNodeRuns("run-b")).map((n) => n.nodeId)).toEqual(["n1", "n2"]);
    await deleteRuns([]); // nothing to do
  });

  it("keeps each pipeline's newest runs and deletes older finished ones", async () => {
    for (let i = 1; i <= 5; i++) await seedRun(makeRun(`a-${i}`, "def-a", i));
    for (let i = 1; i <= 2; i++) await seedRun(makeRun(`b-${i}`, "def-b", i));
    const removed = await pruneRunHistory("proj-1", { keepPerPipeline: 2 });
    expect(removed).toBe(3);
    const left = (await queryRunsByProject("proj-1")).map((r) => r.id).sort();
    expect(left).toEqual(["a-4", "a-5", "b-1", "b-2"]);
    expect((await counts()).attempts).toBe(4);
  });

  it("never removes a run that is still active, and doesn't count it against the limit", async () => {
    await seedRun(makeRun("old-1", "def-a", 1));
    await seedRun(makeRun("old-2", "def-a", 2));
    await seedRun(makeRun("live", "def-a", 0, "running")); // the oldest, but still running
    const removed = await pruneRunHistory("proj-1", { keepPerPipeline: 1 });
    expect(removed).toBe(1);
    expect((await queryRunsByProject("proj-1")).map((r) => r.id).sort()).toEqual(["live", "old-2"]);
  });

  it("can be limited to one pipeline and never touches another project", async () => {
    for (let i = 1; i <= 3; i++) await seedRun(makeRun(`a-${i}`, "def-a", i));
    for (let i = 1; i <= 3; i++) await seedRun(makeRun(`b-${i}`, "def-b", i));
    for (let i = 1; i <= 3; i++) await seedRun(makeRun(`x-${i}`, "def-a", i, "succeeded", "proj-2"));
    expect(await pruneRunHistory("proj-1", { keepPerPipeline: 1, definitionId: "def-a" })).toBe(2);
    expect((await queryRunsByProject("proj-1")).map((r) => r.id).sort()).toEqual(["a-3", "b-1", "b-2", "b-3"]);
    expect(await queryRunsByProject("proj-2")).toHaveLength(3);
  });

  it("keeps everything when the limit is generous", async () => {
    for (let i = 1; i <= 3; i++) await seedRun(makeRun(`a-${i}`, "def-a", i));
    expect(await pruneRunHistory("proj-1", { keepPerPipeline: 10 })).toBe(0);
  });
});

describe("duplicateDefinition and deleteDefinition", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("copies the draft, steps, connections and layout, as a new unpublished pipeline", async () => {
    const source = await saveDraft({
      projectId: "proj-1", name: "Sales", nodes: [node("a"), node("b")],
      edges: [{ sourceNodeId: "a", sourcePort: "output", targetNodeId: "b", targetPort: "primary", kind: "data" }], layout: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } },
    });
    const copy = (await duplicateDefinition(source.id, "Sales (copy)"))!;
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe("Sales (copy)");
    expect(copy.publishedRevisionId).toBeUndefined();
    expect(copy.draft?.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(copy.draft?.edges).toHaveLength(1);
    expect(copy.draft?.layout).toEqual({ a: { x: 1, y: 2 }, b: { x: 3, y: 4 } });
    expect(copy.draft?.contentHash).toBe(source.draft?.contentHash);
    // Editing the copy's nodes can't reach back into the original.
    copy.draft!.nodes[0].config = { changed: true };
    expect((await getDefinition(source.id))!.draft!.nodes[0].config).toEqual({ projectId: "proj-1", datasetId: "d" });
  });

  it("copies a published pipeline that has no draft from its revision", async () => {
    const revision = await publishRevision({ projectId: "proj-1", name: "Live", nodes: [node("a")], edges: [], requiredCapabilities: ["manualExecution"] });
    const copy = (await duplicateDefinition(revision.definitionId, "Live (copy)"))!;
    expect(copy.draft?.nodes.map((n) => n.id)).toEqual(["a"]);
    expect(await duplicateDefinition("missing", "x")).toBeUndefined();
  });

  it("deletes a pipeline with its revisions and runs, and reports success for one that is already gone", async () => {
    const revision = await publishRevision({ projectId: "proj-1", name: "Old", nodes: [node("a")], edges: [], requiredCapabilities: ["manualExecution"] });
    await seedRun(makeRun("r1", revision.definitionId, 1));
    await seedRun(makeRun("keep", "another-def", 1));
    expect(await deleteDefinition(revision.definitionId)).toEqual({ ok: true });
    expect(await getDefinition(revision.definitionId)).toBeUndefined();
    expect(await getRevision(revision.id)).toBeUndefined();
    expect(await getRun("r1")).toBeUndefined();
    expect(await getRun("keep")).toBeDefined();
    expect(await deleteDefinition(revision.definitionId)).toEqual({ ok: true });
  });

  it("refuses to delete a pipeline while one of its runs is active", async () => {
    const revision = await publishRevision({ projectId: "proj-1", name: "Busy", nodes: [node("a")], edges: [], requiredCapabilities: ["manualExecution"] });
    await seedRun(makeRun("live", revision.definitionId, 1, "running"));
    const result = await deleteDefinition(revision.definitionId);
    expect(result.ok).toBe(false);
    expect(await getDefinition(revision.definitionId)).toBeDefined();
    expect(await getRun("live")).toBeDefined();
  });
});

describe("planRunPrune, the preview of cleaning up", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
  });

  it("lists exactly what pruneRunHistory would remove, and how many pipelines that touches, without removing anything", async () => {
    const { planRunPrune } = await import("../../../lib/pipelines/runs/store");
    for (let i = 1; i <= 5; i++) await seedRun(makeRun(`a-${i}`, "def-a", i));
    for (let i = 1; i <= 2; i++) await seedRun(makeRun(`b-${i}`, "def-b", i));
    await seedRun(makeRun("live", "def-b", 0, "running"));

    const plan = await planRunPrune("proj-1", { keepPerPipeline: 2 });
    expect(plan.runIds.sort()).toEqual(["a-1", "a-2", "a-3"]);
    expect(plan.pipelines).toBe(1);
    expect(await queryRunsByProject("proj-1")).toHaveLength(8); // the preview changed nothing

    const removed = await pruneRunHistory("proj-1", { keepPerPipeline: 2 });
    expect(removed).toBe(plan.runIds.length);
    expect((await queryRunsByProject("proj-1")).map((r) => r.id).sort()).toEqual(["a-4", "a-5", "b-1", "b-2", "live"]);
  });

  it("is empty when there is nothing to remove, and counts each affected pipeline once", async () => {
    const { planRunPrune } = await import("../../../lib/pipelines/runs/store");
    for (let i = 1; i <= 3; i++) await seedRun(makeRun(`a-${i}`, "def-a", i));
    expect(await planRunPrune("proj-1", { keepPerPipeline: 10 })).toEqual({ runIds: [], pipelines: 0 });
    for (let i = 1; i <= 3; i++) await seedRun(makeRun(`b-${i}`, "def-b", i));
    const plan = await planRunPrune("proj-1", { keepPerPipeline: 1 });
    expect(plan.runIds).toHaveLength(4);
    expect(plan.pipelines).toBe(2);
  });
});
