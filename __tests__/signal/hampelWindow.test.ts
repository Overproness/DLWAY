// Hampel keeps its window sorted and finds the median absolute deviation without sorting: it must give exactly what sorting every window gives
// (`hampelBySorting`, the definition, kept in the module for a signal with a gap), flags and replaced samples alike, on ties, zeros of both signs, infinities,
// a window wider than the signal and windows of even length.
import { describe, expect, it } from "vitest";
import { hampel, hampelBySorting } from "../../lib/signal/smooth";

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((v, i) => Object.is(v, b[i]));

describe("hampel", () => {
  it("gives the samples and flags sorting every window gives", () => {
    const r = random(11);
    const pools: ((q: () => number) => number)[] = [
      (q) => q() * 100 - 50, // all different
      (q) => (q() < 0.05 ? 1000 * (q() - 0.5) : q()), // a few spikes in noise
      (q) => Math.floor(q() * 4), // many ties, so a deviation of 0 is common
      (q) => [0, -0, 1, -1, 2, 5][Math.floor(q() * 6)], // zeros of both signs
      (q) => [0, 1, -1, Infinity, -Infinity, 3][Math.floor(q() * 6)], // infinities: medians and deviations that are not numbers
    ];
    for (const pool of pools) {
      for (const n of [0, 1, 2, 3, 6, 7, 20, 50, 51, 52, 200, 500]) {
        for (const window of [1, 2, 3, 4, 5, 9, 10, 51, 100, 101]) {
          for (const sigmas of [3, 0.5, 0]) {
            const x = Array.from({ length: n }, () => pool(r));
            const fast = hampel(x, window, sigmas);
            const slow = hampelBySorting(x, window, sigmas);
            expect(same(fast.y, slow.y) && same(fast.flags, slow.flags), `n=${n} window=${window} sigmas=${sigmas}`).toBe(true);
          }
        }
      }
    }
  });

  it("sorts window by window when the signal has a gap", () => {
    const x = [1, 5, NaN, 3, 2, 80, NaN, 4, 4, 0];
    const fast = hampel(x, 5);
    const slow = hampelBySorting(x, 5);
    expect(same(fast.y, slow.y)).toBe(true);
    expect(Array.from(fast.flags)).toEqual(Array.from(slow.flags));
  });

  it("replaces a spike by the median of its window and says so", () => {
    const x = [1, 1.1, 0.9, 1, 50, 1, 1.05, 0.95, 1];
    const { y, flags } = hampel(x, 5);
    expect(Array.from(flags)).toEqual([0, 0, 0, 0, 1, 0, 0, 0, 0]);
    expect(y[4]).toBeCloseTo(1, 5);
  });

  it("takes a million samples in under two seconds", () => {
    const r = random(5);
    const x = Float64Array.from({ length: 1_000_000 }, () => (r() < 0.01 ? 100 * r() : r()));
    const started = performance.now();
    const { flags } = hampel(x, 51);
    const took = performance.now() - started;
    expect(flags.some((f) => f === 1)).toBe(true);
    expect(took).toBeLessThan(2000);
  });
});
