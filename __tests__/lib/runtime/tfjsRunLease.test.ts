// A pipeline step's TF.js run holds the lease for as long as its worker lives, waits its turn behind
// other runs, and lets go however it ends.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTransientTfjsFailure, runInTfjsWorker, TfjsRunCancelled } from "../../../lib/pipelines/ml/tfjsRun";
import { currentHolders, resetTfjsLeaseForTests, tryAcquireTfjs } from "../../../lib/runtime/tfjsLease";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";

beforeEach(() => resetTfjsLeaseForTests());
afterEach(() => resetTfjsLeaseForTests());

interface FakeWorker extends TfjsWorkerLike {
  posted: Record<string, unknown>[];
  finish(): void;
  terminated: boolean;
}

/** A worker that says it is ready, and finishes a run only when the test says so. */
function makeWorkerFactory(log: string[], name: string, behaviour: "ok" | "init-error" = "ok") {
  const workers: FakeWorker[] = [];
  const factory = () => {
    log.push(`${name}:spawn`);
    const worker: FakeWorker = {
      posted: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(message) {
        const m = message as Record<string, unknown>;
        this.posted.push(m);
        if (m.type === "run") log.push(`${name}:run`);
      },
      terminate() {
        this.terminated = true;
        log.push(`${name}:terminate`);
      },
      finish() {
        const run = this.posted.find((m) => m.type === "run");
        this.onmessage?.({ data: { type: "done", id: run?.id } });
      },
    };
    workers.push(worker);
    setTimeout(() => worker.onmessage?.({ data: { type: behaviour === "ok" ? "ready" : "init-error" } }), 0);
    return worker;
  };
  return { factory, workers };
}

describe("a pipeline step's TF.js run and the lease", () => {
  it("holds it while its worker runs and gives it back when the run ends", async () => {
    const log: string[] = [];
    const { factory, workers } = makeWorkerFactory(log, "a");
    const run = runInTfjsWorker({ code: "", workerFactory: factory, label: "step a" });
    await vi.waitFor(() => expect(log).toContain("a:run"));
    expect(currentHolders()).toEqual([{ user: "pipeline", label: "step a" }]);
    workers[0].finish();
    await run;
    expect(currentHolders()).toEqual([]);
  });

  it("gives it back when the run fails, too", async () => {
    const log: string[] = [];
    const { factory } = makeWorkerFactory(log, "a", "init-error");
    const failed = await runInTfjsWorker({ code: "", workerFactory: factory }).catch((e) => e);
    expect(isTransientTfjsFailure(failed)).toBe(true);
    expect(currentHolders()).toEqual([]);
  });

  it("waits behind an interactive run, no worker is even started, then goes when it ends", async () => {
    const holder = tryAcquireTfjs("interactive", "Code editor");
    if (!holder.ok) throw new Error("expected a lease");
    const log: string[] = [];
    const { factory, workers } = makeWorkerFactory(log, "a");
    const messages: string[] = [];
    const run = runInTfjsWorker({ code: "", workerFactory: factory, onWaiting: (m) => messages.push(m) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual([]); // nothing spawned while waiting
    expect(messages).toEqual(["Waiting for a run in the Code editor or Fine-Tune to finish with TensorFlow.js…"]);

    holder.release();
    await vi.waitFor(() => expect(log).toContain("a:run"));
    workers[0].finish();
    await run;
    expect(log).toEqual(["a:spawn", "a:run", "a:terminate"]);
  });

  it("two pipeline steps never run their workers at the same time", async () => {
    const log: string[] = [];
    const a = makeWorkerFactory(log, "a");
    const b = makeWorkerFactory(log, "b");
    const runA = runInTfjsWorker({ code: "", workerFactory: a.factory, label: "a" });
    const runB = runInTfjsWorker({ code: "", workerFactory: b.factory, label: "b" });
    await vi.waitFor(() => expect(log).toContain("a:run"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log.filter((l) => l.startsWith("b:"))).toEqual([]); // b is still waiting
    a.workers[0].finish();
    await runA;
    await vi.waitFor(() => expect(log).toContain("b:run"));
    expect(log.indexOf("a:terminate")).toBeLessThan(log.indexOf("b:spawn")); // a was completely done first
    b.workers[0].finish();
    await runB;
    expect(currentHolders()).toEqual([]);
  });

  it("stops waiting when the step is cancelled, as a cancellation", async () => {
    const holder = tryAcquireTfjs("interactive", "Code editor");
    if (!holder.ok) throw new Error("expected a lease");
    const log: string[] = [];
    const { factory } = makeWorkerFactory(log, "a");
    const controller = new AbortController();
    const run = runInTfjsWorker({ code: "", workerFactory: factory, signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(TfjsRunCancelled);
    holder.release();
    expect(log).toEqual([]);
    expect(currentHolders()).toEqual([]);
  });

  it("fails with a reason, not a retry, when its turn never comes", async () => {
    const holder = tryAcquireTfjs("interactive", "Code editor");
    if (!holder.ok) throw new Error("expected a lease");
    const failed = await runInTfjsWorker({ code: "", workerFactory: makeWorkerFactory([], "a").factory, leaseTimeoutMs: 30 }).catch((e) => e);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toContain("stayed busy");
    expect(isTransientTfjsFailure(failed)).toBe(false);
    holder.release();
  });
});
