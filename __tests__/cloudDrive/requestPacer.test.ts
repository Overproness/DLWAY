// The speed limit on calls to a drive: a few at a time, started a little apart, and a call that is stopped while it waits leaves its place to the next.

import { describe, expect, it } from "vitest";
import { createRequestPacer } from "@/lib/cloudDrive/requestPacer";

describe("the request pacer", () => {
  it("never has more calls waiting for an answer than it allows", async () => {
    const pacer = createRequestPacer({ maxConcurrent: 3, minGapMs: 0 });
    let active = 0;
    let peak = 0;
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        pacer.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 3));
          active--;
          return i;
        }),
      ),
    );
    expect(peak).toBe(3);
    expect(results).toEqual(Array.from({ length: 12 }, (_, i) => i));
  });

  it("starts calls at least the gap apart", async () => {
    const waits: number[] = [];
    // a clock that stands still: every call is "now", so the waits show how far apart the starts are put
    const pacer = createRequestPacer({ maxConcurrent: 10, minGapMs: 100, now: () => 0, sleep: async (ms) => void waits.push(ms) });
    await Promise.all(Array.from({ length: 4 }, () => pacer.run(async () => undefined)));
    expect(waits).toEqual([100, 200, 300]);
  });

  it("lets a call that is stopped while it waits go, without using a place", async () => {
    const pacer = createRequestPacer({ maxConcurrent: 1, minGapMs: 0 });
    let release!: () => void;
    const first = pacer.run(() => new Promise<void>((resolve) => (release = resolve)));
    const stop = new AbortController();
    const second = pacer.run(async () => "second", stop.signal);
    const third = pacer.run(async () => "third");
    stop.abort(new Error("stopped"));
    await expect(second).rejects.toThrow("stopped");
    release();
    await first;
    await expect(third).resolves.toBe("third");
  });

  it("gives the place back when the work fails", async () => {
    const pacer = createRequestPacer({ maxConcurrent: 1, minGapMs: 0 });
    await expect(pacer.run(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(pacer.run(async () => "after")).resolves.toBe("after");
  });
});
