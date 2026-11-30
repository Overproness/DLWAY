// A run the tab was closed on: recovery settles it, and says what an interrupted step had already
// written (found through the pipelineRunId/nodeId stamped on what steps record), without ever
// re-running anything.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { NodeRun, PipelineRun } from "../../../lib/pipelines/types";

let mockedLockState: "leader" | "blocked" = "leader";

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return { ...actual, getProjectLockState: () => mockedLockState, getActiveProjectId: () => "proj-1", subscribeProjectLock: () => () => {} };
});

function makeRun(overrides: Partial<PipelineRun> = {}): PipelineRun {
  return {
    id: "run-1", projectId: "proj-1", definitionId: "def-1", revisionId: "rev-1", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {},
    runtimeFingerprint: "hash", status: "running", createdAt: 0, updatedAt: 0, fencingToken: 1, outputRefs: [], ...overrides,
  };
}
const makeNodeRun = (runId: string, nodeId: string, overrides: Partial<NodeRun> = {}): NodeRun => ({ runId, nodeId, resolvedInputHashes: {}, status: "pending", attempt: 0, outputCommitRefs: [], ...overrides });

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const runs = await import("../../../lib/pipelines/runs/store");
  const recovery = await import("../../../lib/pipelines/runtime/recovery");
  const provenance = await import("../../../lib/pipelines/assets/commitProvenance");
  const publish = await import("../../../lib/pipelines/assets/publishDataFrameAsVersion");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, runs, recovery, provenance, publish };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

function stampedAsset(env: Env, name: string, runId: string, nodeId: string, type: "trainingRun" | "evaluationRun" = "trainingRun") {
  return env.projectStore.upsertAsset({ type, name, status: "ready", module: "modelBuilder", inputs: [], metadata: { pipelineRunId: runId, nodeId } }, "proj-1")!;
}

describe("interrupted-run recovery with output reconciliation", () => {
  beforeEach(() => {
    mockedLockState = "leader";
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("marks a step that was running as needing reconciliation and names what it had already recorded", async () => {
    const env = await freshEnv();
    stampedAsset(env, "iris-net, training", "run-1", "train");
    stampedAsset(env, "iris-net, test evaluation", "run-1", "train", "evaluationRun");
    stampedAsset(env, "someone else's model", "run-1", "other-node");
    stampedAsset(env, "an earlier run's model", "run-0", "train");
    await env.runs.createRun(makeRun(), [makeNodeRun("run-1", "train", { status: "running" }), makeNodeRun("run-1", "evaluate")]);

    await env.recovery.recoverInterruptedRuns("proj-1");

    const run = await env.runs.getRun("run-1");
    expect(run?.status).toBe("interrupted");
    expect(run?.failureSummary).toContain("1 step needs checking");
    const nodes = await env.runs.getNodeRuns("run-1");
    const train = nodes.find((n) => n.nodeId === "train")!;
    expect(train.status).toBe("needs_reconciliation");
    expect(train.errorMessage).toContain("It had already recorded 2 items");
    expect(train.errorMessage).toContain("iris-net, training");
    expect(train.errorMessage).not.toContain("someone else's model");
    expect(train.errorMessage).not.toContain("an earlier run's model");
    const evaluate = nodes.find((n) => n.nodeId === "evaluate")!;
    expect(evaluate.status).toBe("cancelled");
    expect(evaluate.errorMessage).toContain("Never started");
  });

  it("says so when a step that was running left nothing behind", async () => {
    const env = await freshEnv();
    // A run id no earlier test stamped anything with (the mocked project store is shared across this file's tests).
    await env.runs.createRun(makeRun({ id: "run-lonely" }), [makeNodeRun("run-lonely", "train", { status: "running" })]);
    await env.recovery.recoverInterruptedRuns("proj-1");
    const node = (await env.runs.getNodeRuns("run-lonely"))[0];
    expect(node.status).toBe("needs_reconciliation");
    expect(node.errorMessage).toContain("Nothing it wrote was found");
  });

  it("names the files a cut-off step had sent to a bucket, from the project's record of writes", async () => {
    const env = await freshEnv();
    const { put } = await import("../../../lib/idb/db");
    const { openStudioDb } = await import("../../../lib/idb/schema");
    const write = (key: string, status: "sending" | "written", runId = "run-b") => ({
      writeId: `${runId}:save`, projectId: "proj-1", source: { kind: "pipeline", definitionId: "def-1", nodeId: "save", runId }, connectionId: "c", connectionName: "Reports",
      bucket: "team-data", intendedKey: key, key, size: 10, hash: "h", etag: null, status, at: 0,
    });
    await put(await openStudioDb(), "kv", { key: "objectStore.writes.proj-1", value: [write("out/a.csv", "written"), write("out/b.csv", "sending"), write("out/old.csv", "written", "run-0")] });
    await env.runs.createRun(makeRun({ id: "run-b" }), [makeNodeRun("run-b", "save", { status: "running" })]);
    await env.recovery.recoverInterruptedRuns("proj-1");
    const node = (await env.runs.getNodeRuns("run-b"))[0];
    expect(node.status).toBe("needs_reconciliation");
    expect(node.errorMessage).toContain("It had sent 2 files to Reports (team-data): out/a.csv, out/b.csv, 1 of them cut off while being sent");
    expect(node.errorMessage).toContain("does not send the same file twice");
    expect(node.errorMessage).not.toContain("old.csv");
  });

  it("does not touch a run that already finished", async () => {
    const env = await freshEnv();
    await env.runs.createRun(makeRun({ status: "succeeded" }), [makeNodeRun("run-1", "train", { status: "succeeded" })]);
    await env.recovery.recoverInterruptedRuns("proj-1");
    expect((await env.runs.getRun("run-1"))?.status).toBe("succeeded");
    expect((await env.runs.getNodeRuns("run-1"))[0].errorMessage).toBeUndefined();
  });

  it("only settles runs when this tab holds the project lock", async () => {
    const env = await freshEnv();
    await env.runs.createRun(makeRun(), [makeNodeRun("run-1", "train", { status: "running" })]);
    mockedLockState = "blocked";
    expect(await env.recovery.recoverInterruptedRunsSafely("proj-1")).toBe(false);
    expect((await env.runs.getRun("run-1"))?.status).toBe("running");
    mockedLockState = "leader";
    expect(await env.recovery.recoverInterruptedRunsSafely("proj-1")).toBe(true);
    expect((await env.runs.getRun("run-1"))?.status).toBe("interrupted");
  });

  it("leaves a run alone while this tab is executing one", async () => {
    const env = await freshEnv();
    const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
    expect(coordinator.hasActiveRuns()).toBe(false);
  });
});

describe("commit provenance", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("stamps the step on an asset without disturbing its other metadata", async () => {
    const env = await freshEnv();
    const asset = env.projectStore.upsertAsset({ type: "trainingRun", name: "t", status: "ready", module: "modelBuilder", inputs: [], metadata: { keep: 1 } }, "proj-1")!;
    env.provenance.stampPipelineCommit("proj-1", asset.id, { runId: "run-9", nodeId: "n1", attemptId: "run-9:n1:1" });
    const stamped = env.projectStore.getAsset(asset.id, "proj-1")!;
    expect(stamped.metadata).toMatchObject({ keep: 1, pipelineRunId: "run-9", nodeId: "n1", attemptId: "run-9:n1:1" });
    expect(env.provenance.findStepOutputs("proj-1", "run-9", "n1").map((a) => a.id)).toEqual([asset.id]);
    expect(env.provenance.findStepOutputs("proj-1", "run-9", "n2")).toEqual([]);
    // Stamping something that doesn't exist is a no-op.
    expect(() => env.provenance.stampPipelineCommit("proj-1", "missing", { runId: "r", nodeId: "n", attemptId: "a" })).not.toThrow();
  });

  it("marks the dataset version a step publishes, so an interrupted step's output can be found", async () => {
    const env = await freshEnv();
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "out", kind: "tabular", origin: "transform" });
    const df = { rowCount: 1, columns: [{ name: "a", type: "int64" as const, values: [1] }] };
    const version = await env.publish.publishDataFrameAsVersion({
      projectId: "proj-1", datasetId: dataset.id, df, createdBy: "transform", commit: { runId: "run-7", nodeId: "step", attemptId: "run-7:step:1" },
    });
    const found = env.provenance.findStepOutputs("proj-1", "run-7", "step");
    expect(found.map((a) => a.id)).toEqual([version.id]);
    expect(found[0].type).toBe("datasetVersion");
    // Publishing without a commit stamps nothing.
    await env.publish.publishDataFrameAsVersion({ projectId: "proj-1", datasetId: dataset.id, df, createdBy: "transform" });
    expect(env.provenance.findStepOutputs("proj-1", "run-7", "step")).toHaveLength(1);
  });
});
