// What a step registers is committed once: the same step of the same run always writes the same asset (so running it twice can't
// leave a copy), the asset is only a confirmed result after the run has durably recorded the step, a failed step takes back what it
// registered, and a run cut off in between keeps it but says it was never confirmed.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { NodeRun, PipelineNode, PipelineRun } from "../../../lib/pipelines/types";

let mockedActiveProjectId: string | null = null;
let mockedLockState: "leader" | "blocked" = "leader";

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => mockedLockState,
    subscribeProjectLock: () => () => {},
  };
});

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const recovery = await import("../../../lib/pipelines/runtime/recovery");
  const provenance = await import("../../../lib/pipelines/assets/commitProvenance");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, registry, revisionStore, coordinator, runsStore, recovery, provenance, runner, jobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const commitOf = (runId: string, nodeId: string) => ({ runId, nodeId, attemptId: "a1" });
const draft = (name: string, type: "trainingRun" | "evaluationRun" = "trainingRun") => ({ type, name, status: "ready" as const, module: "modelBuilder" as const, inputs: [], metadata: { note: name } });

describe("committing what a step registers", () => {
  beforeEach(() => {
    mockedLockState = "leader";
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("gives the same step of the same run the same asset id, and different ones anything else", async () => {
    const env = await freshEnv();
    const { commitAssetId } = env.provenance;
    const a = commitAssetId("trainingRun", { runId: "run-1", nodeId: "train" });
    expect(commitAssetId("trainingRun", { runId: "run-1", nodeId: "train" })).toBe(a);
    expect(commitAssetId("trainingRun", { runId: "run-2", nodeId: "train" })).not.toBe(a);
    expect(commitAssetId("trainingRun", { runId: "run-1", nodeId: "other" })).not.toBe(a);
    expect(commitAssetId("evaluationRun", { runId: "run-1", nodeId: "train" })).not.toBe(a);
    expect(commitAssetId("trainingRun", { runId: "run-1", nodeId: "train" }, "second")).not.toBe(a);
    expect(a).toMatch(/^training-run-[0-9a-f]{16}$/); // a plain id, safe as a file name
  });

  it("writes a step's asset once however many times the step runs, staged until confirmed", async () => {
    const env = await freshEnv();
    const first = env.provenance.upsertStepAsset(draft("run 1 training"), "proj-1", commitOf("run-1", "train"))!;
    const again = env.provenance.upsertStepAsset(draft("run 1 training (again)"), "proj-1", commitOf("run-1", "train"))!;
    expect(again.id).toBe(first.id);
    expect(env.projectStore.getProjectAssets("proj-1").filter((a) => a.type === "trainingRun")).toHaveLength(1);
    expect(env.projectStore.getAsset(first.id, "proj-1")!.metadata).toMatchObject({ pipelineRunId: "run-1", nodeId: "train", commitState: "staged" });

    expect(env.provenance.confirmStepAssets("proj-1", "run-1", "train")).toBe(1);
    expect(env.projectStore.getAsset(first.id, "proj-1")!.metadata.commitState).toBe("committed");
    expect(env.provenance.confirmStepAssets("proj-1", "run-1", "train")).toBe(0); // nothing staged any more
  });

  it("takes back only what is still staged, and leaves committed results and other steps alone", async () => {
    const env = await freshEnv();
    const kept = env.provenance.upsertStepAsset(draft("kept"), "proj-1", commitOf("run-1", "a"))!;
    env.provenance.confirmStepAssets("proj-1", "run-1", "a");
    const staged = env.provenance.upsertStepAsset(draft("staged"), "proj-1", commitOf("run-1", "b"))!;
    const other = env.provenance.upsertStepAsset(draft("elsewhere"), "proj-1", commitOf("run-1", "c"))!;

    expect(env.provenance.rollBackStepAssets("proj-1", "run-1", "b")).toEqual(["staged"]);
    expect(env.projectStore.getAsset(staged.id, "proj-1")).toBeNull();
    expect(env.projectStore.getAsset(kept.id, "proj-1")).not.toBeNull();
    expect(env.projectStore.getAsset(other.id, "proj-1")).not.toBeNull();
    expect(env.provenance.rollBackStepAssets("proj-1", "run-1", "a")).toEqual([]); // already committed: never taken back
  });

  it("commits evidence straight away when a step asks to keep it after failing", async () => {
    const env = await freshEnv();
    const report = env.provenance.upsertStepAsset(draft("report", "evaluationRun"), "proj-1", commitOf("run-1", "v"), { keepOnFailure: true })!;
    expect(env.projectStore.getAsset(report.id, "proj-1")!.metadata.commitState).toBe("committed");
    expect(env.provenance.rollBackStepAssets("proj-1", "run-1", "v")).toEqual([]);
    expect(env.projectStore.getAsset(report.id, "proj-1")).not.toBeNull();
  });

  it("keeps two assets of one type from one step apart with a role", async () => {
    const env = await freshEnv();
    const a = env.provenance.upsertStepAsset(draft("left"), "proj-1", commitOf("run-1", "n"), { role: "left" })!;
    const b = env.provenance.upsertStepAsset(draft("right"), "proj-1", commitOf("run-1", "n"), { role: "right" })!;
    expect(a.id).not.toBe(b.id);
  });
});

describe("through a run", () => {
  beforeEach(() => {
    mockedLockState = "leader";
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const node = (id: string, operationId: string): PipelineNode => ({ id, operationId, operationVersion: 1, config: { projectId: "proj-1" }, inputs: [], outputs: [] });

  async function setup(env: Env) {
    const behaviour = { fail: false, twice: false };
    env.registry.registerOperationAdapter({
      operationId: "test.produce", operationVersion: 1, owningModule: "test", inputPorts: [], outputPorts: [],
      requiredCapabilities: ["manualExecution"], sideEffects: "writes-artifact", usesEngine: false,
      capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (c) => {
        // A step that registers its result and — when told to — registers it again, as a re-executed step would.
        env.provenance.upsertStepAsset(draft("the result"), "proj-1", c);
        if (behaviour.twice) env.provenance.upsertStepAsset(draft("the result"), "proj-1", c);
        return behaviour.fail ? { ok: false, outputs: {}, diagnostics: [], reason: "failed after registering" } : { ok: true, outputs: {}, diagnostics: [] };
      },
    });
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "commit", nodes: [node("make", "test.produce")], edges: [], requiredCapabilities: ["manualExecution"] });
    env.jobHandler.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    const run = async () => {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      return { run: finished, assets: env.projectStore.getProjectAssets("proj-1").filter((a) => a.type === "trainingRun" && a.metadata?.pipelineRunId === started.runId) };
    };
    return { behaviour, run, stop };
  }

  it("confirms what a step registered once the step's outcome is recorded, exactly one copy per run", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.behaviour.twice = true;
      const first = await s.run();
      expect(first.run.status).toBe("succeeded");
      expect(first.assets).toHaveLength(1);
      expect(first.assets[0].metadata.commitState).toBe("committed");
      const second = await s.run();
      expect(second.assets).toHaveLength(1);
      expect(second.assets[0].id).not.toBe(first.assets[0].id); // a different run is a different result
    } finally {
      s.stop();
    }
  });

  it("removes what a step registered when the step then fails", async () => {
    const env = await freshEnv();
    const s = await setup(env);
    try {
      s.behaviour.fail = true;
      const failed = await s.run();
      expect(failed.run.status).toBe("failed");
      expect(failed.assets).toHaveLength(0);
    } finally {
      s.stop();
    }
  });
});

describe("recovery of a run that was cut off", () => {
  beforeEach(() => {
    mockedLockState = "leader";
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const makeRun = (): PipelineRun => ({
    id: "run-1", projectId: "proj-1", definitionId: "def-1", revisionId: "rev-1", triggerContext: {}, resolvedInputManifest: {}, parameterValues: {},
    runtimeFingerprint: "hash", status: "running", createdAt: 0, updatedAt: 0, fencingToken: 1, outputRefs: [],
  });
  const nodeRun = (nodeId: string, status: NodeRun["status"]): NodeRun => ({ runId: "run-1", nodeId, resolvedInputHashes: {}, status, attempt: 0, outputCommitRefs: [] });

  it("keeps but flags what an unfinished step registered, confirms what a recorded step registered, and takes back what a failed step did", async () => {
    const env = await freshEnv();
    const unfinished = env.provenance.upsertStepAsset(draft("unfinished model"), "proj-1", commitOf("run-1", "running-step"))!;
    const recorded = env.provenance.upsertStepAsset(draft("recorded model"), "proj-1", commitOf("run-1", "done-step"))!;
    const failed = env.provenance.upsertStepAsset(draft("failed model"), "proj-1", commitOf("run-1", "failed-step"))!;
    await env.runsStore.createRun(makeRun(), [nodeRun("running-step", "running"), nodeRun("done-step", "succeeded"), nodeRun("failed-step", "failed")]);

    await env.recovery.recoverInterruptedRuns("proj-1");

    const get = (id: string) => env.projectStore.getAsset(id, "proj-1");
    expect(get(unfinished.id)?.metadata.commitState).toBe("unconfirmed");
    expect(get(recorded.id)?.metadata.commitState).toBe("committed");
    expect(get(failed.id)).toBeNull();
    const running = (await env.runsStore.getNodeRuns("run-1")).find((n) => n.nodeId === "running-step")!;
    expect(running.errorMessage).toContain("It had already recorded 1 item");
    expect(running.errorMessage).toContain("was never confirmed by the run");
  });
});
