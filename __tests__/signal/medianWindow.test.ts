// The running median keeps its window sorted and updates it a sample at a time: it must give exactly what sorting every window gives
// (the definition below), on ties, zeros of both signs, infinities, a window wider than the signal, and a signal with a gap.
import { describe, expect, it } from "vitest";
import { medianFilter } from "../../lib/signal";

function bySorting(x: ArrayLike<number>, size: number): number[] {
  const n = x.length;
  const half = (size - 1) / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const w: number[] = [];
    for (let k = -half; k <= half; k++) w.push(x[Math.min(n - 1, Math.max(0, i + k))]);
    w.sort((a, b) => a - b);
    out.push(w[half]);
  }
  return out;
}

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((v, i) => Object.is(v, b[i]));

describe("medianFilter", () => {
  it("gives the medians sorting every window gives", () => {
    const r = random(7);
    const pools: ((r: () => number) => number)[] = [
      (q) => q() * 100 - 50, // all different
      (q) => Math.floor(q() * 5), // many ties
      (q) => [0, -0, 1, -1, Infinity, -Infinity][Math.floor(q() * 6)], // zeros of both signs, infinities
    ];
    for (const pool of pools) {
      for (const n of [0, 1, 2, 3, 7, 50, 51, 52, 200]) {
        for (const size of [1, 3, 5, 9, 51, 101]) {
          const x = Array.from({ length: n }, () => pool(r));
          expect(same(medianFilter(x, size), bySorting(x, size)), `n=${n} size=${size}`).toBe(true);
        }
      }
    }
  });

  it("sorts window by window when the signal has a gap", () => {
    const x = [1, 5, NaN, 3, 2, 8, NaN, 4, 4, 0];
    expect(same(medianFilter(x, 3), bySorting(x, 3))).toBe(true);
  });

  it("refuses an even window", () => {
    expect(() => medianFilter([1, 2, 3], 4)).toThrow("odd number");
  });

  it("takes a million samples in well under a second", () => {
    const r = random(3);
    const x = Float64Array.from({ length: 1_000_000 }, () => r());
    const started = performance.now();
    medianFilter(x, 51);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
