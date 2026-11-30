// The seed helpers (lib/repro/seed.ts) and the copy of the generator that public/tfjs-worker.js holds: both must give the same numbers, or a run in the browser could not be
// repeated by a test, and a capsule's seed would mean different things in different places.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { asSeed, freshSeed, mulberry32, SEED_MAX, seededRandom, slotSeed } from "../../lib/repro/seed";

describe("mulberry32", () => {
  it("gives the same numbers from the same seed, and other numbers from another", () => {
    const a = mulberry32(5);
    const b = mulberry32(5);
    const c = mulberry32(6);
    const first = Array.from({ length: 8 }, () => a());
    expect(Array.from({ length: 8 }, () => b())).toEqual(first);
    expect(Array.from({ length: 8 }, () => c())).not.toEqual(first);
    for (const value of first) expect(value >= 0 && value < 1).toBe(true);
  });

  it("is spread across 0 to 1, and its first numbers are fixed (they are the contract between every place a run is written)", () => {
    const draw = mulberry32(1);
    const first = [draw(), draw(), draw()];
    // pinned: a change here is a change to what every recorded seed means
    expect(first.map((v) => v.toFixed(6))).toEqual(["0.627074", "0.002736", "0.527447"]);
    const many = mulberry32(99);
    const mean = Array.from({ length: 5000 }, () => many()).reduce((s, v) => s + v, 0) / 5000;
    expect(mean).toBeGreaterThan(0.47);
    expect(mean).toBeLessThan(0.53);
  });
});

describe("the worker's copy", () => {
  it("draws the same numbers as lib/repro/seed.ts", () => {
    const worker = readFileSync(join(process.cwd(), "public/tfjs-worker.js"), "utf8").replace(/\r\n/g, "\n");
    const start = worker.indexOf("// @@seed-random begin");
    const end = worker.indexOf("// @@seed-random end");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // The worker's part, run against a stand-in Math, so the real one is left alone.
    const body = worker.slice(start, end);
    const run = new Function("Math", `${body}\nseedMathRandom(12345);\nconst out = [];\nfor (let i = 0; i < 6; i++) out.push(Math.random());\nrestoreMathRandom();\nreturn { out, restored: Math.random };`);
    const stand = Object.create(Math, {});
    stand.random = () => 0.5;
    const result = run(stand) as { out: number[]; restored: () => number };
    const ours = mulberry32(12345);
    expect(result.out).toEqual(Array.from({ length: 6 }, () => ours()));
    expect(result.restored()).toBe(0.5);
  });
});

describe("slotSeed and the others", () => {
  it("is stable, positive and different for each place", () => {
    expect(slotSeed(1, "a", "kernel")).toBe(slotSeed(1, "a", "kernel"));
    expect(new Set([slotSeed(1, "a", "kernel"), slotSeed(1, "b", "kernel"), slotSeed(1, "a", "bias"), slotSeed(2, "a", "kernel")]).size).toBe(4);
    for (let i = 0; i < 200; i++) {
      const seed = slotSeed(i, `node_${i}`, "kernelInitializer");
      expect(seed).toBeGreaterThanOrEqual(1);
      expect(seed).toBeLessThanOrEqual(SEED_MAX);
    }
  });

  it("makes a fresh seed in range, from the random function it is given", () => {
    expect(freshSeed(() => 0)).toBe(1);
    expect(freshSeed(() => 0.999999999)).toBeLessThanOrEqual(SEED_MAX);
    expect(freshSeed()).toBeGreaterThanOrEqual(1);
  });

  it("reads a seed as a whole number from 0 up, and nothing else as one", () => {
    expect(asSeed(42)).toBe(42);
    expect(asSeed(42.9)).toBe(42);
    expect(asSeed(-1)).toBe(4294967295);
    expect(asSeed("7")).toBeUndefined();
    expect(asSeed(Number.NaN)).toBeUndefined();
    expect(asSeed(undefined)).toBeUndefined();
  });

  it("replaces Math.random for as long as asked, and puts it back", () => {
    const real = Math.random;
    const restore = seededRandom(3);
    const a = [Math.random(), Math.random()];
    restore();
    expect(Math.random).toBe(real);
    const again = seededRandom(3);
    expect([Math.random(), Math.random()]).toEqual(a);
    again();
  });
});
