import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { useJobStore } from "../../lib/jobs/jobStore";
import { startScheduler, cancelJob, resetJobRunnerForTests, isRetryableKind } from "../../lib/jobs/runner";
import { awaitJob } from "../../lib/jobs/enqueueAndAwait";
import { enqueueLiveJob, liveJobHandler, pauseJob, registerLiveJobHandlers, resetLiveWorkForTests, resumeJob } from "../../lib/jobs/liveWork";
import { PauseGate } from "../../lib/jobs/pauseGate";
import { hasGuardedJobs } from "../../components/studio/useJobLeaveGuard";
import { runStudy } from "../../lib/ml/tune/study";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("a pause gate", () => {
  it("lets work through when no pause is asked for", async () => {
    const gate = new PauseGate();
    await gate.hold();
    expect(gate.idle).toBe(false);
    expect(gate.heldMs()).toBe(0);
  });

  it("holds the work until released, and counts the time held", async () => {
    let now = 1000;
    const gate = new PauseGate(() => now);
    gate.request();
    expect(gate.requested).toBe(true);
    expect(gate.idle).toBe(false);
    const held = gate.hold();
    expect(gate.idle).toBe(true);
    now = 1700;
    expect(gate.heldMs()).toBe(700);
    gate.release();
    await held;
    expect(gate.idle).toBe(false);
    expect(gate.requested).toBe(false);
    expect(gate.heldMs()).toBe(700);
  });

  it("lets go when the work is cancelled while held", async () => {
    const gate = new PauseGate();
    gate.request();
    const controller = new AbortController();
    const held = gate.hold(controller.signal);
    controller.abort();
    await held;
    expect(gate.idle).toBe(false);
  });

  it("tells listeners when it asks, holds and lets go", async () => {
    const gate = new PauseGate();
    const seen: string[] = [];
    gate.subscribe(() => seen.push(`${gate.requested ? "asked" : "free"}/${gate.idle ? "idle" : "busy"}`));
    gate.request();
    const held = gate.hold();
    gate.release();
    await held;
    expect(seen).toEqual(["asked/busy", "asked/idle", "free/idle", "free/busy"]);
  });
});

describe("a study that can be paused", () => {
  it("starts no new trial while paused, then goes on, and a pause does not use up the time limit", async () => {
    const gate = new PauseGate();
    const started: number[] = [];
    let release!: () => void;
    const first = new Promise<void>((resolve) => (release = resolve));
    const run = runStudy({
      space: { params: [{ kind: "float", name: "x", label: "x", min: 0, max: 1 }] },
      method: "random",
      direction: "minimize",
      seed: 1,
      maxTrials: 4,
      pause: gate,
      evaluate: async (params, ctx) => {
        started.push(ctx.number);
        if (ctx.number === 0) await first;
        return Number(params.x);
      },
    });
    await tick();
    expect(started).toEqual([0]);
    gate.request();
    release();
    await tick(20);
    // The running trial finished; the next one has not started.
    expect(started).toEqual([0]);
    expect(gate.idle).toBe(true);
    gate.release();
    const result = await run;
    expect(result.trials).toHaveLength(4);
    expect(result.stopped).toBe("finished");
  });

  it("is stopped by cancelling while paused", async () => {
    const gate = new PauseGate();
    const controller = new AbortController();
    gate.request();
    const run = runStudy({
      space: { params: [{ kind: "float", name: "x", label: "x", min: 0, max: 1 }] },
      method: "random",
      direction: "minimize",
      seed: 1,
      maxTrials: 5,
      pause: gate,
      signal: controller.signal,
      evaluate: async (params) => Number(params.x),
    });
    await tick(10);
    expect(gate.idle).toBe(true);
    controller.abort();
    const result = await run;
    expect(result.stopped).toBe("cancelled");
    expect(result.trials).toHaveLength(0);
  });
});

describe("work that lives in the page, in the job centre", () => {
  let stop: (() => void) | null = null;
  beforeEach(() => {
    useJobStore.setState({ jobs: {}, jobOrder: [] });
    resetJobRunnerForTests();
    resetLiveWorkForTests();
    registerLiveJobHandlers();
    stop = startScheduler();
  });
  afterEach(() => {
    stop?.();
    resetJobRunnerForTests();
    resetLiveWorkForTests();
  });

  it("runs the work, reports progress, and records what it returns", async () => {
    const job = enqueueLiveJob({
      projectId: "p1",
      kind: "explain",
      title: "Explain · model",
      input: { modelId: "m1" },
      run: async (ctx) => {
        ctx.report({ unit: "rows", done: 5, total: 10, pct: 50, stage: "Explaining" });
        return { assetId: "explanation-m1" };
      },
    });
    const finished = await awaitJob(job.id);
    expect(finished.state).toBe("done");
    expect(finished.resultRefs).toEqual({ assetId: "explanation-m1" });
    expect(finished.progress).toMatchObject({ done: 5, total: 10, pct: 50, stage: "Explaining" });
    expect(finished.input).toEqual({ modelId: "m1" });
  });

  it("fails with the work's own message", async () => {
    const job = enqueueLiveJob({
      projectId: "p1",
      kind: "tune",
      title: "Tune",
      run: async () => {
        throw new Error("The graph cannot be trained.");
      },
    });
    const finished = await awaitJob(job.id);
    expect(finished.state).toBe("failed");
    expect(finished.error).toMatchObject({ message: "The graph cannot be trained.", retryable: false });
  });

  it("can be paused, shows that it is, resumes, and can be cancelled", async () => {
    let step = 0;
    const job = enqueueLiveJob({
      projectId: "p1",
      kind: "tune",
      title: "Tune",
      pausable: true,
      run: async (ctx) => {
        while (step < 100 && !ctx.signal.aborted) {
          await ctx.pause.hold(ctx.signal);
          if (ctx.signal.aborted) break;
          step++;
          ctx.report({ done: step });
          await tick(2);
        }
      },
    });
    await tick(15);
    expect(useJobStore.getState().jobs[job.id].pausable).toBe(true);
    pauseJob(job.id);
    expect(useJobStore.getState().jobs[job.id].pause).toBe("pausing");
    await tick(15);
    expect(useJobStore.getState().jobs[job.id].pause).toBe("paused");
    const at = step;
    await tick(20);
    expect(step).toBe(at);
    resumeJob(job.id);
    await tick(20);
    expect(useJobStore.getState().jobs[job.id].pause).toBeUndefined();
    expect(step).toBeGreaterThan(at);
    pauseJob(job.id);
    await tick(15);
    cancelJob(job.id);
    const finished = await awaitJob(job.id);
    expect(finished.state).toBe("cancelled");
    expect(finished.pause).toBeUndefined();
  });

  it("says so, and cannot be retried, when the page that started it was reloaded", async () => {
    const orphan = useJobStore.getState().enqueue({ id: "tune-gone", projectId: "p1", kind: "tune", title: "Tune", input: {} });
    const finished = await awaitJob(orphan.id);
    expect(finished.state).toBe("failed");
    expect(finished.error?.message).toMatch(/reloaded/);
    expect(finished.error?.retryable).toBe(false);
    expect(typeof liveJobHandler).toBe("function");
  });

  it("is work worth a warning before leaving, and is not retried from its saved record", () => {
    expect(hasGuardedJobs({ a: { kind: "tune", state: "running" } })).toBe(true);
    expect(hasGuardedJobs({ a: { kind: "explain", state: "queued" } })).toBe(true);
    expect(isRetryableKind("tune")).toBe(false);
    expect(isRetryableKind("explain")).toBe(false);
    expect(isRetryableKind("import")).toBe(true);
  });
});
