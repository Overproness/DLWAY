// A step's time limit (plan §9.5), through the real coordinator and job runner with fake steps that
// wait until they finish or are interrupted. The promises: a step that overruns its limit is stopped and
// FAILS with a reason (it is not reported as a user cancellation), a step inside its limit is untouched,
// a person's Cancel stays a cancellation, and a limit can only be put on a step that can be interrupted.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ArtifactReference, ExecuteResult, OperationAdapter, PipelineNode } from "../../../lib/pipelines/types";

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

const caps = { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false };

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, registry, revisionStore, coordinator, runsStore, runner, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

interface Config {
  projectId: string;
  /** How long the fake step "works" before finishing on its own. */
  holdMs?: number;
}

/** A step that works for `holdMs` and ends early (as an interruption) if it is aborted. */
function makeStep(env: Env, operationId: string, cancellable: boolean, ran: string[]): OperationAdapter<Config> {
  return {
    operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: { ...caps, cancellation: cancellable },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      ran.push(ctx.nodeId);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ctx.config.holdMs ?? 5);
        ctx.cancellationSignal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new Error("interrupted"));
          },
          { once: true },
        );
      });
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: `${ctx.nodeId}`, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } as ArtifactReference }, diagnostics: [] };
    },
  };
}

const node = (id: string, operationId: string, holdMs: number, timeoutMs?: number): PipelineNode => ({
  id,
  operationId,
  operationVersion: 1,
  config: { projectId: "proj-1", holdMs },
  inputs: [],
  outputs: ["out"],
  ...(timeoutMs !== undefined ? { timeoutMs } : {}),
});

describe("a step's time limit", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    const env = await freshEnv();
    const ran: string[] = [];
    env.registry.registerOperationAdapter(makeStep(env, "test.cancellable", true, ran) as OperationAdapter);
    env.registry.registerOperationAdapter(makeStep(env, "test.plain", false, ran) as OperationAdapter);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, ran, stop };
  }

  async function publish(env: Env, nodes: PipelineNode[]) {
    return env.revisionStore.publishRevision({ projectId: "proj-1", name: "limits", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
  }

  async function run(env: Env, revisionId: string) {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId, reuseResults: false });
    if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message) };
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { ok: true as const, runId: started.runId, run: finished, nodeRun: (id: string) => nodeRuns.find((n) => n.nodeId === id)! };
  }

  it("stops a step that overruns it, and the step FAILS with the reason. It is not a cancellation", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, [node("slow", "test.cancellable", 10_000, 80)]);
      const started = Date.now();
      const result = await run(env, revision.id);
      expect(Date.now() - started).toBeLessThan(5_000); // it did not wait out the 10 s
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.nodeRun("slow").status).toBe("failed");
      expect(result.nodeRun("slow").errorMessage).toBe("Stopped after its time limit (80 ms).");
      expect(result.run.status).toBe("failed");
      expect(result.run.failureSummary).toContain("Stopped after its time limit");
    } finally {
      stop();
    }
  });

  it("leaves a step that finishes inside its limit alone, and a step with no limit runs as usual", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, [node("quick", "test.cancellable", 10, 5_000), node("free", "test.cancellable", 30)]);
      const result = await run(env, revision.id);
      expect(result.ok && result.run.status).toBe("succeeded");
      expect(result.ok && result.nodeRun("quick").status).toBe("succeeded");
      expect(result.ok && result.nodeRun("free").status).toBe("succeeded");
    } finally {
      stop();
    }
  });

  it("keeps a person's Cancel a cancellation even when the step also has a limit", async () => {
    const { env, ran, stop } = await setup();
    try {
      const revision = await publish(env, [node("slow", "test.cancellable", 10_000, 60_000)]);
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      await vi.waitFor(() => expect(ran).toContain("slow"));
      env.coordinator.cancelRun(started.runId);
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      expect(finished.status).toBe("cancelled");
      expect((await env.runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "slow")!.status).toBe("cancelled");
    } finally {
      stop();
    }
  });

  it("refuses a limit on a step that can't be interrupted, before anything runs", async () => {
    const { env, ran, stop } = await setup();
    try {
      const revision = await publish(env, [node("plain", "test.plain", 5, 1000)]);
      const result = await run(env, revision.id);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.join(" ")).toContain("can't be interrupted, so it can't have a time limit");
      expect(ran).toEqual([]);
      expect(await env.runsStore.queryRunsByProject("proj-1")).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it("refuses a limit that isn't between 1 ms and 24 hours", async () => {
    const { env, stop } = await setup();
    try {
      for (const bad of [0, -5, 1.5, 25 * 60 * 60 * 1000]) {
        const revision = await publish(env, [node(`n${String(bad).replace(/\D/g, "")}`, "test.cancellable", 5, bad)]);
        const result = await run(env, revision.id);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.join(" ")).toContain("time limit must be between");
      }
    } finally {
      stop();
    }
  });
});
