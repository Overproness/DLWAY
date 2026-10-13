import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acquireTfjsForPipeline,
  currentHolders,
  describeHolder,
  resetTfjsLeaseForTests,
  subscribeTfjsLease,
  TfjsLeaseAborted,
  TfjsLeaseTimeout,
  tryAcquireTfjs,
} from "../../../lib/runtime/tfjsLease";

beforeEach(() => resetTfjsLeaseForTests());
afterEach(() => {
  resetTfjsLeaseForTests();
  vi.useRealTimers();
});

describe("who may use TensorFlow.js at once", () => {
  it("lets one interactive run take it, and other interactive runs share it", () => {
    const a = tryAcquireTfjs("interactive", "Code editor");
    const b = tryAcquireTfjs("interactive", "Fine-Tune");
    expect(a.ok && b.ok).toBe(true);
    expect(currentHolders()).toHaveLength(2);
  });

  it("gives a pipeline step the GPU only when nothing else has it", () => {
    const interactive = tryAcquireTfjs("interactive", "Code editor");
    const blocked = tryAcquireTfjs("pipeline", "step a");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.heldBy).toEqual({ user: "interactive", label: "Code editor" });
    if (interactive.ok) interactive.release();

    const pipeline = tryAcquireTfjs("pipeline", "step a");
    expect(pipeline.ok).toBe(true);
    // A second pipeline step waits for the first.
    const second = tryAcquireTfjs("pipeline", "step b");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.heldBy.user).toBe("pipeline");
  });

  it("refuses an interactive run while a pipeline step has the GPU, and says whose it is", () => {
    const pipeline = tryAcquireTfjs("pipeline", "step a");
    const refused = tryAcquireTfjs("interactive", "Code editor");
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(describeHolder(refused.heldBy)).toBe("a pipeline (step a)");
    if (pipeline.ok) pipeline.release();
    expect(tryAcquireTfjs("interactive", "Code editor").ok).toBe(true);
  });

  it("releasing gives it back, once, a second release does nothing", () => {
    const first = tryAcquireTfjs("pipeline", "a");
    if (!first.ok) throw new Error("expected a lease");
    first.release();
    const second = tryAcquireTfjs("pipeline", "b");
    expect(second.ok).toBe(true);
    first.release(); // must not free the lease that now belongs to b
    expect(tryAcquireTfjs("pipeline", "c").ok).toBe(false);
    expect(currentHolders()).toEqual([{ user: "pipeline", label: "b" }]);
  });

  it("tells listeners when a lease is released", () => {
    const listener = vi.fn();
    const stop = subscribeTfjsLease(listener);
    const lease = tryAcquireTfjs("interactive", "x");
    expect(listener).not.toHaveBeenCalled();
    if (lease.ok) lease.release();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    const again = tryAcquireTfjs("interactive", "y");
    if (again.ok) again.release();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("names what is in the way in words", () => {
    expect(describeHolder({ user: "interactive", label: "whatever" })).toBe("a run in the Code editor or Fine-Tune");
    expect(describeHolder({ user: "pipeline", label: "step 3" })).toBe("a pipeline (step 3)");
  });
});

describe("a pipeline step waiting for its turn", () => {
  it("takes it at once when it is free", async () => {
    const onWaiting = vi.fn();
    const lease = await acquireTfjsForPipeline({ label: "a", onWaiting });
    expect(currentHolders()).toEqual([{ user: "pipeline", label: "a" }]);
    expect(onWaiting).not.toHaveBeenCalled();
    lease.release();
  });

  it("waits while another run has it, says who, and gets it the moment it is released", async () => {
    const holder = tryAcquireTfjs("interactive", "Code editor");
    if (!holder.ok) throw new Error("expected a lease");
    const waiting: string[] = [];
    let got = false;
    const pending = acquireTfjsForPipeline({ label: "step", onWaiting: (h) => waiting.push(describeHolder(h)) }).then((lease) => {
      got = true;
      return lease;
    });
    await Promise.resolve();
    expect(got).toBe(false);
    expect(waiting).toEqual(["a run in the Code editor or Fine-Tune"]);
    holder.release();
    const lease = await pending;
    expect(got).toBe(true);
    expect(currentHolders()).toEqual([{ user: "pipeline", label: "step" }]);
    lease.release();
  });

  it("serves waiting steps one at a time, in the order they asked", async () => {
    const first = await acquireTfjsForPipeline({ label: "first" });
    const order: string[] = [];
    const second = acquireTfjsForPipeline({ label: "second" }).then((l) => {
      order.push("second");
      return l;
    });
    const third = acquireTfjsForPipeline({ label: "third" }).then((l) => {
      order.push("third");
      return l;
    });
    first.release();
    const secondLease = await second;
    expect(order).toEqual(["second"]); // third still waits: second has it now
    secondLease.release();
    (await third).release();
    expect(order).toEqual(["second", "third"]);
    expect(currentHolders()).toEqual([]);
  });

  it("stops waiting when cancelled, and never takes the lease afterwards", async () => {
    const holder = tryAcquireTfjs("interactive", "x");
    if (!holder.ok) throw new Error("expected a lease");
    const controller = new AbortController();
    const pending = acquireTfjsForPipeline({ label: "step", signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(TfjsLeaseAborted);
    holder.release();
    expect(currentHolders()).toEqual([]); // the cancelled step did not pick it up
  });

  it("does not even wait if it was cancelled already", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(acquireTfjsForPipeline({ label: "step", signal: controller.signal })).rejects.toBeInstanceOf(TfjsLeaseAborted);
    expect(currentHolders()).toEqual([]);
  });

  it("gives up after its limit with a reason that names what kept it waiting", async () => {
    vi.useFakeTimers();
    const holder = tryAcquireTfjs("pipeline", "another run");
    if (!holder.ok) throw new Error("expected a lease");
    const pending = acquireTfjsForPipeline({ label: "step", timeoutMs: 5 * 60_000 });
    const assertion = expect(pending).rejects.toBeInstanceOf(TfjsLeaseTimeout);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await assertion;
    await expect(pending).rejects.toThrow(/busy with a pipeline \(another run\) for 5 minute/);
    holder.release();
  });
});
