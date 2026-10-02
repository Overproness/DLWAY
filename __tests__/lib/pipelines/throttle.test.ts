import { afterEach, describe, expect, it, vi } from "vitest";
import { createThrottle } from "../../../lib/pipelines/ml/throttle";

describe("lib/pipelines/ml/throttle.ts", () => {
  afterEach(() => vi.useRealTimers());

  it("lets the first call through, drops the rest of the interval, then lets the next interval's first through", () => {
    vi.useFakeTimers();
    const allow = createThrottle(250);
    expect(allow()).toBe(true);
    vi.advanceTimersByTime(100);
    expect(allow()).toBe(false);
    vi.advanceTimersByTime(149);
    expect(allow()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(allow()).toBe(true);
  });

  it("force always gets through, and restarts the interval", () => {
    vi.useFakeTimers();
    const allow = createThrottle(1000);
    expect(allow()).toBe(true);
    expect(allow(true)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(allow()).toBe(false);
  });
});
