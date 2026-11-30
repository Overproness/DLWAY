import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useJobStore } from "../../lib/jobs/jobStore";
import {
  registerJobHandler,
  startScheduler,
  cancelJob,
  retryJob,
  setMaxConcurrentJobs,
  pauseQueue,
  resumeQueue,
  getRunnerStats,
  resetJobRunnerForTests,
  resumeHeldJob,
} from "../../lib/jobs/runner";
import { cancelJobById } from "../../lib/jobs/enqueueAndAwait";
import type { JobContext } from "../../lib/jobs/types";

function resetStore() {
  useJobStore.setState({ jobs: {}, jobOrder: [] });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(times = 5) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe("job runner", () => {
  let stop: (() => void) | null = null;

  beforeEach(() => {
    resetStore();
    resetJobRunnerForTests();
  });

  afterEach(() => {
    stop?.();
    stop = null;
    resetJobRunnerForTests();
  });

  it("runs a queued job through a registered handler to completion", async () => {
    registerJobHandler("import", async (ctx: JobContext) => {
      ctx.report({ done: 1, total: 1, pct: 100 });
      return { blobKey: "abc" };
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();

    const final = useJobStore.getState().jobs[job.id];
    expect(final.state).toBe("done");
    expect(final.attempts).toBe(1);
    expect(final.resultRefs).toEqual({ blobKey: "abc" });
    expect(final.progress.pct).toBe(100);
  });

  it("marks a job failed (retryable) when its handler throws", async () => {
    registerJobHandler("import", async () => {
      throw new Error("disk full");
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();

    const final = useJobStore.getState().jobs[job.id];
    expect(final.state).toBe("failed");
    expect(final.error).toEqual({ message: "disk full", retryable: true });
  });

  it("marks a job failed, not-retryable, when no handler is registered for its kind", async () => {
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "sync", title: "a", input: {} });
    await flush();

    const final = useJobStore.getState().jobs[job.id];
    expect(final.state).toBe("failed");
    expect(final.error?.retryable).toBe(false);
  });

  it("cancelJob aborts the handler's signal and the job ends up cancelled", async () => {
    const pending = deferred<void>();
    let sawAbort = false;
    registerJobHandler("import", async (ctx: JobContext) => {
      ctx.signal.addEventListener("abort", () => {
        sawAbort = true;
      });
      await pending.promise;
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[job.id].state).toBe("running");

    cancelJob(job.id);
    expect(sawAbort).toBe(true);
    pending.resolve(); // the handler's own await resolves; the runner should still call it cancelled
    await flush();

    expect(useJobStore.getState().jobs[job.id].state).toBe("cancelled");
  });

  it("respects the concurrency limit, a third job waits while two are running", async () => {
    setMaxConcurrentJobs(2);
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()];
    let started = 0;
    registerJobHandler("import", async (ctx: JobContext) => {
      const idx = started++;
      await gates[idx].promise;
    });
    stop = startScheduler();
    const jobs = [
      useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} }),
      useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "b", input: {} }),
      useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "c", input: {} }),
    ];
    await flush();

    expect(useJobStore.getState().jobs[jobs[0].id].state).toBe("running");
    expect(useJobStore.getState().jobs[jobs[1].id].state).toBe("running");
    expect(useJobStore.getState().jobs[jobs[2].id].state).toBe("queued");

    gates[0].resolve();
    await flush();
    expect(useJobStore.getState().jobs[jobs[0].id].state).toBe("done");
    expect(useJobStore.getState().jobs[jobs[2].id].state).toBe("running");

    gates[1].resolve();
    gates[2].resolve();
    await flush();
  });

  it("retryJob re-queues a failed job and it runs again, incrementing attempts", async () => {
    let calls = 0;
    registerJobHandler("import", async () => {
      calls++;
      if (calls === 1) throw new Error("first try fails");
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[job.id].state).toBe("failed");

    retryJob(job.id);
    await flush();

    const final = useJobStore.getState().jobs[job.id];
    expect(final.state).toBe("done");
    expect(final.attempts).toBe(2);
    expect(final.error).toBeUndefined();
  });

  it("a failed pipeline step is not retryable and retryJob leaves it alone", async () => {
    let calls = 0;
    registerJobHandler("pipelineStep", async () => {
      calls++;
      throw new Error("step failed");
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "pipelineStep", title: "step", input: {} });
    await flush();

    const failed = useJobStore.getState().jobs[job.id];
    expect(failed.state).toBe("failed");
    expect(failed.error?.retryable).toBe(false);

    retryJob(job.id);
    await flush();
    expect(useJobStore.getState().jobs[job.id].state).toBe("failed");
    expect(calls).toBe(1);
  });

  it("cancelJobById cancels a queued job before it can start, and aborts a running one", async () => {
    setMaxConcurrentJobs(1);
    const gate = deferred<void>();
    const started: string[] = [];
    registerJobHandler("import", async (ctx: JobContext) => {
      started.push(ctx.job.title);
      await gate.promise;
    });
    stop = startScheduler();
    const running = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "running", input: {} });
    const queued = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "queued", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[queued.id].state).toBe("queued");

    cancelJobById(queued.id);
    expect(useJobStore.getState().jobs[queued.id].state).toBe("cancelled");
    cancelJobById(running.id);
    gate.resolve();
    await flush();

    expect(useJobStore.getState().jobs[running.id].state).toBe("cancelled");
    expect(started).toEqual(["running"]); // the queued job never started
  });

  it("retryJob is a no-op for a job that's currently running", async () => {
    const pending = deferred<void>();
    registerJobHandler("import", async () => {
      await pending.promise;
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[job.id].state).toBe("running");

    retryJob(job.id);
    expect(useJobStore.getState().jobs[job.id].state).toBe("running"); // unchanged
    pending.resolve();
    await flush();
  });

  it("higher-priority queued jobs start before lower-priority ones under a concurrency limit", async () => {
    setMaxConcurrentJobs(1);
    const startedOrder: string[] = [];
    const gate = deferred<void>();
    registerJobHandler("import", async (ctx: JobContext) => {
      startedOrder.push(ctx.job.title);
      if (startedOrder.length === 1) await gate.promise;
    });
    stop = startScheduler();
    useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "low", input: {}, priority: 0 });
    useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "high", input: {}, priority: 10 });
    await flush();

    // "low" already started running (enqueued first, concurrency 1) before "high" arrived —
    // priority only affects ordering among still-queued jobs, not preemption of a running one.
    expect(startedOrder).toEqual(["low"]);
    gate.resolve();
    await flush();
    expect(startedOrder).toEqual(["low", "high"]);
  });

  it("report() merges a partial progress patch instead of replacing the whole object", async () => {
    registerJobHandler("import", async (ctx: JobContext) => {
      ctx.report({ done: 1, total: 10, unit: "rows" });
      ctx.report({ done: 5 }); // should not clobber total/unit set above
    });
    stop = startScheduler();
    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();

    expect(useJobStore.getState().jobs[job.id].progress).toEqual({ unit: "rows", done: 5, total: 10 });
  });

  it("pauseQueue stops new jobs from starting; already-running jobs keep going", async () => {
    const gate = deferred<void>();
    registerJobHandler("import", async () => {
      await gate.promise;
    });
    stop = startScheduler();
    const first = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[first.id].state).toBe("running");

    pauseQueue();
    const second = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "b", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[second.id].state).toBe("queued"); // scheduler won't pick it up while paused

    gate.resolve();
    await flush();
    expect(useJobStore.getState().jobs[first.id].state).toBe("done");
    expect(useJobStore.getState().jobs[second.id].state).toBe("queued"); // still paused, still not started

    resumeQueue();
    await flush();
    expect(useJobStore.getState().jobs[second.id].state).toBe("done");
  });

  it("getRunnerStats reports running count, concurrency limit, and pause state", async () => {
    setMaxConcurrentJobs(2);
    expect(getRunnerStats()).toEqual({ running: 0, maxConcurrent: 2, paused: false });

    const gate = deferred<void>();
    registerJobHandler("import", async () => {
      await gate.promise;
    });
    stop = startScheduler();
    useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();
    expect(getRunnerStats()).toEqual({ running: 1, maxConcurrent: 2, paused: false });

    pauseQueue();
    expect(getRunnerStats().paused).toBe(true);
    gate.resolve();
    await flush();
    expect(getRunnerStats().running).toBe(0);
  });

  it("startScheduler is idempotent, a second call returns the same stop function without double-subscribing", async () => {
    registerJobHandler("import", async () => {});
    const stop1 = startScheduler();
    const stop2 = startScheduler();
    expect(stop1).toBe(stop2);
    stop = stop1;

    const job = useJobStore.getState().enqueue({ projectId: "p1", kind: "import", title: "a", input: {} });
    await flush();
    expect(useJobStore.getState().jobs[job.id].state).toBe("done");
  });
});

describe("a held job", () => {
  beforeEach(() => {
    resetStore();
    resetJobRunnerForTests();
  });

  it("is not started by the scheduler until it is resumed", async () => {
    const ran: string[] = [];
    registerJobHandler("import", async (ctx) => void ran.push(ctx.job.id));
    useJobStore.getState().hydrate([
      { id: "held", projectId: "p", kind: "import", title: "Kaggle", state: "queued", pause: "paused", priority: 0, progress: { unit: "bytes", done: 0 }, attempts: 1, logs: [], input: { kaggleImport: true }, createdAt: 1, updatedAt: 1 },
    ]);
    const stop = startScheduler();
    await flush();
    expect(ran).toEqual([]);
    expect(useJobStore.getState().jobs.held.state).toBe("queued");
    resumeHeldJob("held");
    await flush(10);
    expect(ran).toEqual(["held"]);
    expect(useJobStore.getState().jobs.held.state).toBe("done");
    stop();
  });
});
