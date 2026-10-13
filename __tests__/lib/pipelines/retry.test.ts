// Automatic retries (plan §9.5), through the real coordinator and job runner with a fake step that fails a
// chosen number of times. The promises: only a failure that says it can pass by itself is retried, only a
// bounded number of times, each attempt is recorded and visible, a person's Cancel stops the waiting, and
// a step that has nothing to retry can't be given a retry setting.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ArtifactReference, ExecuteResult, OperationAdapter, PipelineNode, RetryPolicy } from "../../../lib/pipelines/types";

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

const baseCaps = { cancellation: true, resume: false, batching: false, retries: true, samplePreview: false, deterministicCaching: false, fitApplyModes: false };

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

interface Behaviour {
  /** How many attempts fail before one succeeds; Infinity = never succeeds. */
  failTimes: number;
  /** Whether those failures say they can pass by themselves. */
  transient: boolean;
}

/** A step that fails the first `failTimes` attempts (transiently or not), then succeeds. */
function registerFlaky(env: Env, behaviour: Behaviour, calls: { attempts: string[] }, retries = true) {
  const adapter: OperationAdapter<{ projectId: string }> = {
    operationId: retries ? "test.flaky" : "test.noretry",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: { ...baseCaps, retries },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      calls.attempts.push(ctx.attemptId);
      if (calls.attempts.length <= behaviour.failTimes) {
        return { ok: false, outputs: {}, diagnostics: [], reason: "The worker couldn't start.", ...(behaviour.transient ? { transient: true } : {}) };
      }
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "out", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } as ArtifactReference }, diagnostics: [] };
    },
  };
  env.registry.registerOperationAdapter(adapter as OperationAdapter);
}

const node = (operationId: string, retryPolicy?: RetryPolicy): PipelineNode => ({
  id: "step",
  operationId,
  operationVersion: 1,
  config: { projectId: "proj-1" },
  inputs: [],
  outputs: ["out"],
  ...(retryPolicy ? { retryPolicy } : {}),
});

describe("retrying a step that failed in a way that can pass by itself", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(behaviour: Behaviour, retries = true) {
    const env = await freshEnv();
    const calls = { attempts: [] as string[] };
    registerFlaky(env, behaviour, calls, retries);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, calls, stop };
  }

  async function run(env: Env, n: PipelineNode) {
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "retry", nodes: [n], edges: [], requiredCapabilities: ["manualExecution"] });
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id, reuseResults: false });
    if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message) };
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { ok: true as const, runId: started.runId, run: finished, nodeRun: nodeRuns.find((r) => r.nodeId === "step")! };
  }

  const FAST: RetryPolicy = { maxAttempts: 3, baseDelayMs: 1 };

  it("tries again and succeeds, and each attempt is recorded under its own id", async () => {
    const { env, calls, stop } = await setup({ failTimes: 2, transient: true });
    try {
      const result = await run(env, node("test.flaky", FAST));
      expect(result.ok && result.run.status).toBe("succeeded");
      expect(result.ok && result.nodeRun.status).toBe("succeeded");
      expect(result.ok && result.nodeRun.attempt).toBe(3);
      expect(calls.attempts).toHaveLength(3);
      expect(new Set(calls.attempts).size).toBe(3); // each attempt is its own job

      const attempts = await env.runsStore.getNodeAttempts(result.ok ? result.runId : "", "step");
      expect(attempts.map((a) => a.attemptNumber)).toEqual([1, 2, 3]);
      expect(attempts.map((a) => a.errorClass)).toEqual(["transient", "transient", undefined]); // the failed ones are marked as such
      expect(attempts[0].endedAt).toBeDefined();
    } finally {
      stop();
    }
  });

  it("gives up after the limit, says how many attempts it made, and fails the run", async () => {
    const { env, calls, stop } = await setup({ failTimes: Infinity, transient: true });
    try {
      const result = await run(env, node("test.flaky", FAST));
      expect(result.ok && result.run.status).toBe("failed");
      expect(calls.attempts).toHaveLength(3);
      expect(result.ok && result.nodeRun.status).toBe("failed");
      expect(result.ok && result.nodeRun.errorMessage).toBe("The worker couldn't start. (attempt 3 of 3)");
      expect(result.ok && result.run.failureSummary).toContain("attempt 3 of 3");
    } finally {
      stop();
    }
  });

  it("uses the default of three attempts when the step has no policy", async () => {
    const { env, calls, stop } = await setup({ failTimes: Infinity, transient: true });
    try {
      // The default waits 2 s then 4 s; only the count matters here, so wait it out (about 6 s).
      const result = await run(env, node("test.flaky"));
      expect(calls.attempts).toHaveLength(3);
      expect(result.ok && result.run.status).toBe("failed");
    } finally {
      stop();
    }
  }, 20_000);

  it("does not retry a failure that can't pass by itself", async () => {
    const { env, calls, stop } = await setup({ failTimes: Infinity, transient: false });
    try {
      const result = await run(env, node("test.flaky", FAST));
      expect(calls.attempts).toHaveLength(1);
      expect(result.ok && result.nodeRun.errorMessage).toBe("The worker couldn't start."); // no "(attempt …)" suffix: it was the only attempt
    } finally {
      stop();
    }
  });

  it("honours the step's own limit: one attempt means no retries, four means up to four", async () => {
    const one = await setup({ failTimes: Infinity, transient: true });
    try {
      await run(one.env, node("test.flaky", { maxAttempts: 1, baseDelayMs: 1 }));
      expect(one.calls.attempts).toHaveLength(1);
    } finally {
      one.stop();
    }
    const four = await setup({ failTimes: 3, transient: true });
    try {
      const result = await run(four.env, node("test.flaky", { maxAttempts: 4, baseDelayMs: 1 }));
      expect(four.calls.attempts).toHaveLength(4);
      expect(result.ok && result.run.status).toBe("succeeded");
    } finally {
      four.stop();
    }
  });

  it("shows the step as waiting to try again, with the reason and how long", async () => {
    const { env, calls, stop } = await setup({ failTimes: 1, transient: true });
    try {
      const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "retry", nodes: [node("test.flaky", { maxAttempts: 2, baseDelayMs: 600 })], edges: [], requiredCapabilities: ["manualExecution"] });
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error("did not start");
      let seen: { status: string; errorMessage?: string; attempt: number } | undefined;
      await vi.waitFor(async () => {
        const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((r) => r.nodeId === "step")!;
        if (nodeRun.status === "retry_wait") seen = nodeRun;
        expect(seen).toBeDefined();
      });
      expect(seen!.errorMessage).toContain("Attempt 1 of 2 failed: The worker couldn't start.");
      expect(seen!.errorMessage).toContain("Trying again in");
      expect(seen!.attempt).toBe(1);
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      expect(finished.status).toBe("succeeded");
      expect(calls.attempts).toHaveLength(2);
      // Once it runs again the old message is gone.
      expect((await env.runsStore.getNodeRuns(started.runId)).find((r) => r.nodeId === "step")!.errorMessage).toBeUndefined();
    } finally {
      stop();
    }
  });

  it("stops waiting the moment a person cancels, and the step is cancelled, not failed", async () => {
    const { env, calls, stop } = await setup({ failTimes: Infinity, transient: true });
    try {
      const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "retry", nodes: [node("test.flaky", { maxAttempts: 3, baseDelayMs: 30_000 })], edges: [], requiredCapabilities: ["manualExecution"] });
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error("did not start");
      await vi.waitFor(async () => expect((await env.runsStore.getNodeRuns(started.runId)).find((r) => r.nodeId === "step")!.status).toBe("retry_wait"));
      const before = Date.now();
      env.coordinator.cancelRun(started.runId);
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      expect(Date.now() - before).toBeLessThan(3000); // it did not sit out the ~30 s wait
      expect(finished.status).toBe("cancelled");
      const nodeRun = (await env.runsStore.getNodeRuns(started.runId)).find((r) => r.nodeId === "step")!;
      expect(nodeRun.status).toBe("cancelled");
      expect(nodeRun.errorMessage).toContain("Cancelled while waiting");
      expect(calls.attempts).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it("refuses a retry setting on a step that is never retried, or one that isn't sensible, before anything runs", async () => {
    const { env, calls, stop } = await setup({ failTimes: 0, transient: true });
    // A second step kind with no retry support.
    registerFlaky(env, { failTimes: 0, transient: true }, calls, false);
    try {
      const noSupport = await run(env, node("test.noretry", { maxAttempts: 2 }));
      expect(noSupport.ok).toBe(false);
      if (!noSupport.ok) expect(noSupport.issues.join(" ")).toContain("is never retried");

      for (const bad of [{ maxAttempts: 0 }, { maxAttempts: 6 }, { maxAttempts: 2.5 }, { maxAttempts: 2, baseDelayMs: -1 }, { maxAttempts: 2, baseDelayMs: 61_000 }]) {
        const result = await run(env, node("test.flaky", bad));
        expect(result.ok, JSON.stringify(bad)).toBe(false);
      }
      expect(calls.attempts).toEqual([]);
    } finally {
      stop();
    }
  });
});

describe("the wait between attempts", () => {
  it("doubles each time, is capped, and varies a little so that runs that failed together don't return together", async () => {
    const { retryDelayMs } = await import("../../../lib/pipelines/runtime/coordinator");
    const middle = () => 0.5; // no randomness: exactly the base value
    expect([1, 2, 3, 4].map((n) => retryDelayMs(n, 2000, middle))).toEqual([2000, 4000, 8000, 16000]);
    expect(retryDelayMs(10, 2000, middle)).toBe(30_000); // capped
    expect(retryDelayMs(1, 2000, () => 0)).toBe(1500); // −25 %
    expect(retryDelayMs(1, 2000, () => 1)).toBe(2500); // +25 %
    expect(retryDelayMs(1, 0, middle)).toBe(0);
  });
});

describe("what counts as a transient TF.js failure", () => {
  it("is exactly a worker that couldn't start", async () => {
    const { TfjsInitError } = await import("../../../lib/runtime/tfjsClient");
    const { isTransientTfjsFailure, runInTfjsWorker, TfjsRunCancelled } = await import("../../../lib/pipelines/ml/tfjsRun");
    expect(isTransientTfjsFailure(new TfjsInitError())).toBe(true);
    expect(isTransientTfjsFailure(new Error("TF.js worker failed to initialize."))).toBe(false); // by class, not by wording
    expect(isTransientTfjsFailure(new Error("The script threw."))).toBe(false);
    expect(isTransientTfjsFailure(new TfjsRunCancelled())).toBe(false);
    expect(isTransientTfjsFailure("nope")).toBe(false);

    // A worker that reports an init error is what pipelines see as transient…
    const brokenStart = () => {
      const worker: { onmessage: ((e: { data: Record<string, unknown> }) => void) | null; onerror: (() => void) | null; postMessage: () => void; terminate: () => void } = {
        onmessage: null,
        onerror: null,
        postMessage: () => {},
        terminate: () => {},
      };
      setTimeout(() => worker.onmessage?.({ data: { type: "init-error" } }), 0);
      return worker;
    };
    const failed = await runInTfjsWorker({ code: "", workerFactory: brokenStart }).catch((e) => e);
    expect(isTransientTfjsFailure(failed)).toBe(true);

    // …and one that dies with an error event before it was ready, too.
    const dieOnLoad = () => {
      const worker: { onmessage: null; onerror: (() => void) | null; postMessage: () => void; terminate: () => void } = { onmessage: null, onerror: null, postMessage: () => {}, terminate: () => {} };
      setTimeout(() => worker.onerror?.(), 0);
      return worker;
    };
    const died = await runInTfjsWorker({ code: "", workerFactory: dieOnLoad as never }).catch((e) => e);
    expect(isTransientTfjsFailure(died)).toBe(true);
  });

  it("a worker error AFTER it was ready is the script's own failure, not a start-up one", async () => {
    const { TfjsClient } = await import("../../../lib/runtime/tfjsClient");
    const { isTransientTfjsFailure } = await import("../../../lib/pipelines/ml/tfjsRun");
    const worker: { onmessage: ((e: { data: Record<string, unknown> }) => void) | null; onerror: (() => void) | null; postMessage: () => void; terminate: () => void } = { onmessage: null, onerror: null, postMessage: () => {}, terminate: () => {} };
    const client = new TfjsClient({ workerFactory: () => worker });
    client.spawn();
    worker.onmessage?.({ data: { type: "ready" } });
    await client.waitUntilReady();
    const running = client.run({ code: "" });
    worker.onerror?.();
    const error = await running.catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(isTransientTfjsFailure(error)).toBe(false);
  });
});

describe("the retry defaults come from the pipeline settings", () => {
  it("a step with no policy of its own gets the configured attempts and wait; its own policy still wins", async () => {
    vi.resetModules();
    const settings = await import("../../../lib/pipelines/settings");
    const { resolveRetryPolicy } = await import("../../../lib/pipelines/runtime/coordinator");
    const step = (retryPolicy?: RetryPolicy): PipelineNode => ({ id: "n", operationId: "x", operationVersion: 1, config: {}, inputs: [], outputs: [], ...(retryPolicy ? { retryPolicy } : {}) });
    expect(resolveRetryPolicy(step())).toEqual({ maxAttempts: 3, baseDelayMs: 2000 });
    await settings.savePipelineSettings({ retryAttempts: 5, retryDelaySeconds: 10 });
    expect(resolveRetryPolicy(step())).toEqual({ maxAttempts: 5, baseDelayMs: 10_000 });
    expect(resolveRetryPolicy(step({ maxAttempts: 2 }))).toEqual({ maxAttempts: 2, baseDelayMs: 10_000 });
    expect(resolveRetryPolicy(step({ maxAttempts: 2, baseDelayMs: 500 }))).toEqual({ maxAttempts: 2, baseDelayMs: 500 });
  });
});
