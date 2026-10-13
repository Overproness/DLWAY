import { describe, it, expect } from "vitest";
import { cardinality, fit, gridCombinations, gridValues, isActive } from "../../../lib/ml/tune/space";
import { goodCount, gridSampler, gridSize, randomFor, randomSampler, tpeSampler, TPE_STARTUP_TRIALS } from "../../../lib/ml/tune/samplers";
import { median, shouldPrune } from "../../../lib/ml/tune/pruner";
import { bestTrial, describeStop, runStudy, trialsSinceImprovement, type TrialContext } from "../../../lib/ml/tune/study";
import { bestSoFar, parallelCoordinates, settingImportance } from "../../../lib/ml/tune/analysis";
import type { Params, SearchSpace, Trial } from "../../../lib/ml/tune/types";

const space: SearchSpace = {
  params: [
    { kind: "int", name: "depth", min: 2, max: 20 },
    { kind: "float", name: "rate", min: 1e-4, max: 1, log: true },
    { kind: "categorical", name: "kernel", choices: ["linear", "rbf", "poly"] },
    { kind: "float", name: "gamma", min: 0.001, max: 10, log: true, when: { param: "kernel", in: ["rbf", "poly"] } },
    { kind: "int", name: "degree", min: 2, max: 5, when: { param: "kernel", in: ["poly"] } },
  ],
};

const trial = (number: number, params: Params, value: number | null, state: Trial["state"] = "complete", intermediate: number[] = []): Trial => ({ number, params, value, state, intermediate, durationMs: 1 });

describe("search space", () => {
  it("keeps values inside the range and on the step", () => {
    expect(fit({ kind: "int", name: "n", min: 10, max: 100, step: 10 }, 47)).toBe(50);
    expect(fit({ kind: "int", name: "n", min: 10, max: 100, step: 10 }, 400)).toBe(100);
    expect(fit({ kind: "int", name: "n", min: 1, max: 5 }, 2.6)).toBe(3);
    expect(fit({ kind: "float", name: "x", min: 0, max: 1 }, -3)).toBe(0);
  });

  it("knows which settings are active", () => {
    const gamma = space.params[3];
    expect(isActive(gamma, { kernel: "rbf" })).toBe(true);
    expect(isActive(gamma, { kernel: "linear" })).toBe(false);
    expect(isActive(gamma, {})).toBe(false);
    expect(isActive(space.params[0], {})).toBe(true);
  });

  it("lists grid values: all choices, evenly spread numbers, a log scale by ratio, no repeats for a short integer range", () => {
    expect(gridValues(space.params[2])).toEqual(["linear", "rbf", "poly"]);
    expect(gridValues({ kind: "float", name: "x", min: 0, max: 1 }, 5)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(gridValues({ kind: "float", name: "x", min: 1e-3, max: 10, log: true }, 5)).toEqual([0.001, 0.01, 0.1, 1, 10]);
    expect(gridValues({ kind: "int", name: "n", min: 2, max: 4 }, 5)).toEqual([2, 3, 4]);
    expect(cardinality({ kind: "int", name: "n", min: 2, max: 10, step: 2 })).toBe(5);
  });

  it("enumerates a grid with conditions: a setting appears only where it applies", () => {
    const small: SearchSpace = { params: [space.params[2], space.params[3], space.params[4]] };
    const combos = gridCombinations(small, 2);
    // linear: 1. rbf: 2 gammas. poly: 2 gammas x 2 degrees.
    expect(combos).toHaveLength(1 + 2 + 4);
    expect(combos.filter((c) => c.kernel === "linear").every((c) => !("gamma" in c) && !("degree" in c))).toBe(true);
    expect(combos.filter((c) => c.kernel === "rbf").every((c) => "gamma" in c && !("degree" in c))).toBe(true);
    expect(gridSize(small, 2)).toBe(7);
  });
});

describe("samplers", () => {
  it("draws from the range, in the same way for the same seed and trial number", () => {
    const sampler = randomSampler(space, 7);
    for (let n = 0; n < 200; n++) {
      const p = sampler.suggest(n, [])!;
      expect(p.depth).toBeGreaterThanOrEqual(2);
      expect(p.depth).toBeLessThanOrEqual(20);
      expect(Number.isInteger(p.depth)).toBe(true);
      expect(p.rate as number).toBeGreaterThanOrEqual(1e-4);
      expect(p.rate as number).toBeLessThanOrEqual(1);
      expect(["linear", "rbf", "poly"]).toContain(p.kernel);
      expect("gamma" in p).toBe(p.kernel !== "linear");
      expect("degree" in p).toBe(p.kernel === "poly");
    }
    expect(sampler.suggest(5, [])).toEqual(randomSampler(space, 7).suggest(5, []));
    expect(sampler.suggest(5, [])).not.toEqual(sampler.suggest(6, []));
    expect(sampler.suggest(5, [])).not.toEqual(randomSampler(space, 8).suggest(5, []));
  });

  it("covers a log range evenly in its logarithm", () => {
    const sampler = randomSampler({ params: [{ kind: "float", name: "x", min: 1e-4, max: 1, log: true }] }, 3);
    const xs = Array.from({ length: 2000 }, (_, n) => sampler.suggest(n, [])!.x as number);
    const lower = xs.filter((x) => x < 1e-2).length / xs.length;
    expect(lower).toBeGreaterThan(0.45);
    expect(lower).toBeLessThan(0.55);
  });

  it("reaches both ends of a whole-number range", () => {
    const sampler = randomSampler({ params: [{ kind: "int", name: "k", min: 1, max: 5 }] }, 1);
    const seen = new Set(Array.from({ length: 300 }, (_, n) => sampler.suggest(n, [])!.k));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("runs a grid in a seeded order, each combination once, and says when it is done", () => {
    const small: SearchSpace = { params: [{ kind: "categorical", name: "a", choices: ["x", "y", "z"] }, { kind: "int", name: "b", min: 1, max: 2 }] };
    const sampler = gridSampler(small, 5);
    const all = Array.from({ length: 6 }, (_, n) => sampler.suggest(n, []));
    expect(all.every((p) => p !== null)).toBe(true);
    expect(new Set(all.map((p) => JSON.stringify(p))).size).toBe(6);
    expect(sampler.suggest(6, [])).toBeNull();
    expect(Array.from({ length: 6 }, (_, n) => gridSampler(small, 5).suggest(n, []))).toEqual(all);
    expect(Array.from({ length: 6 }, (_, n) => gridSampler(small, 6).suggest(n, []))).not.toEqual(all);
  });

  it("gives each trial its own generator", () => {
    expect(randomFor(1, 0)()).not.toBe(randomFor(1, 1)());
    expect(randomFor(1, 0)()).toBe(randomFor(1, 0)());
    expect(randomFor(1, 0, 0)()).not.toBe(randomFor(1, 0, 1)());
  });

  it("calls a tenth of the trials good, between one and twenty-five", () => {
    expect([1, 10, 11, 100, 1000].map(goodCount)).toEqual([1, 1, 2, 10, 25]);
  });
});

// A smooth function with its best at depth 8, rate 0.01, kernel rbf; higher is better.
const objective = (p: Params): number => {
  const depthTerm = -((((p.depth as number) - 8) / 10) ** 2);
  const rateTerm = -(((Math.log10(p.rate as number) + 2) / 2) ** 2);
  const kernelTerm = p.kernel === "rbf" ? 0 : -0.3;
  return depthTerm + rateTerm + kernelTerm;
};

describe("TPE", () => {
  async function bestAfter(method: "random" | "tpe", seed: number, trials: number): Promise<number> {
    const result = await runStudy({ space, method, direction: "maximize", seed, maxTrials: trials, evaluate: async (p) => objective(p) });
    return result.best!.value as number;
  }

  it("does random trials first, then models the good ones", () => {
    const sampler = tpeSampler(space, 4, { direction: "maximize" });
    const history = Array.from({ length: TPE_STARTUP_TRIALS - 1 }, (_, n) => trial(n, randomSampler(space, 4).suggest(n, [])!, objective(randomSampler(space, 4).suggest(n, [])!)));
    // Before enough trials: identical to random.
    expect(sampler.suggest(history.length, history)).toEqual(randomSampler(space, 4).suggest(history.length, []));
  });

  it("is reproducible: the same seed and history choose the same settings", async () => {
    const run = () => runStudy({ space, method: "tpe", direction: "maximize", seed: 11, maxTrials: 30, evaluate: async (p) => objective(p) });
    const a = await run();
    const b = await run();
    expect(b.trials.map((t) => t.params)).toEqual(a.trials.map((t) => t.params));
  });

  it("finds better settings than random search with the same number of trials, on average over many seeds", async () => {
    let tpe = 0;
    let random = 0;
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    for (const seed of seeds) {
      tpe += await bestAfter("tpe", seed, 40);
      random += await bestAfter("random", seed, 40);
    }
    expect(tpe / seeds.length).toBeGreaterThan(random / seeds.length);
  });

  it("concentrates later trials near the good region", async () => {
    const result = await runStudy({ space, method: "tpe", direction: "maximize", seed: 2, maxTrials: 60, evaluate: async (p) => objective(p) });
    const late = result.trials.slice(40);
    const meanDepthError = late.reduce((s, t) => s + Math.abs((t.params.depth as number) - 8), 0) / late.length;
    // Random depth is uniform on 2..20: its mean distance from 8 is about 5.
    expect(meanDepthError).toBeLessThan(4);
    expect(late.filter((t) => t.params.kernel === "rbf").length).toBeGreaterThan(late.length / 2);
  });

  it("minimises when asked", async () => {
    const result = await runStudy({ space, method: "tpe", direction: "minimize", seed: 3, maxTrials: 40, evaluate: async (p) => -objective(p) });
    expect(result.best!.value as number).toBeLessThan(0.3);
  });

  it("only uses a conditional setting in trials where it was active", async () => {
    const result = await runStudy({ space, method: "tpe", direction: "maximize", seed: 5, maxTrials: 30, evaluate: async (p) => objective(p) });
    for (const t of result.trials) {
      expect("gamma" in t.params).toBe(t.params.kernel !== "linear");
      expect("degree" in t.params).toBe(t.params.kernel === "poly");
    }
  });
});

describe("pruner", () => {
  const finished = [10, 20, 30, 40, 50].map((v, i) => trial(i, {}, v, "complete", [v / 2, v]));

  it("takes the median", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it("stops a trial behind the median at the same step, in either direction", () => {
    expect(shouldPrune(1, 15, finished, { direction: "maximize" })).toBe(true);
    expect(shouldPrune(1, 35, finished, { direction: "maximize" })).toBe(false);
    expect(shouldPrune(1, 45, finished, { direction: "minimize" })).toBe(true);
    expect(shouldPrune(1, 25, finished, { direction: "minimize" })).toBe(false);
  });

  it("leaves a trial alone during warm-up, with too few finished trials, or with nothing to compare at that step", () => {
    expect(shouldPrune(0, 1, finished, { direction: "maximize", warmupSteps: 1 })).toBe(false);
    expect(shouldPrune(1, 1, finished.slice(0, 3), { direction: "maximize" })).toBe(false);
    expect(shouldPrune(7, 1, finished, { direction: "maximize" })).toBe(false);
  });
});

describe("the study", () => {
  it("runs the trials it is asked for, numbered in order, and finds the best", async () => {
    const seen: number[] = [];
    const result = await runStudy({ space, method: "random", direction: "maximize", seed: 1, maxTrials: 12, evaluate: async (p, ctx) => (seen.push(ctx.number), objective(p)) });
    expect(result.trials.map((t) => t.number)).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(result.stopped).toBe("finished");
    expect(result.best).toBe(bestTrial(result.trials, "maximize"));
    expect(Math.max(...result.trials.map((t) => t.value as number))).toBe(result.best!.value);
    expect(seen).toHaveLength(12);
  });

  it("makes the same choices at any concurrency", async () => {
    const run = (concurrency: number) => runStudy({ space, method: "tpe", direction: "maximize", seed: 9, maxTrials: 24, concurrency, evaluate: async (p, ctx) => (await new Promise((r) => setTimeout(r, (24 - ctx.number) % 5)), objective(p)) });
    const one = await run(1);
    const four = await run(4);
    // Round boundaries differ, so TPE's choices after the first round may differ; the first ten (random) and a random study are identical.
    expect(four.trials.slice(0, 8).map((t) => t.params)).toEqual(one.trials.slice(0, 8).map((t) => t.params));
    const randomOne = await runStudy({ space, method: "random", direction: "maximize", seed: 9, maxTrials: 20, concurrency: 1, evaluate: async (p) => objective(p) });
    const randomFour = await runStudy({ space, method: "random", direction: "maximize", seed: 9, maxTrials: 20, concurrency: 4, evaluate: async (p, ctx) => (await new Promise((r) => setTimeout(r, (20 - ctx.number) % 4)), objective(p)) });
    expect(randomFour.trials.map((t) => t.params)).toEqual(randomOne.trials.map((t) => t.params));
    expect(randomFour.trials.map((t) => t.value)).toEqual(randomOne.trials.map((t) => t.value));
  });

  it("runs a round side by side", async () => {
    let running = 0;
    let peak = 0;
    await runStudy({
      space,
      method: "random",
      direction: "maximize",
      seed: 1,
      maxTrials: 8,
      concurrency: 4,
      evaluate: async (p) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return objective(p);
      },
    });
    expect(peak).toBe(4);
  });

  it("stops a grid when every combination has been tried", async () => {
    const small: SearchSpace = { params: [{ kind: "categorical", name: "a", choices: [1, 2, 3] }] };
    const result = await runStudy({ space: small, method: "grid", direction: "maximize", seed: 1, maxTrials: 50, evaluate: async (p) => p.a as number });
    expect(result.trials).toHaveLength(3);
    expect(result.stopped).toBe("grid-done");
    expect(result.best!.params.a).toBe(3);
  });

  it("stops at the time budget, and after trials without improvement", async () => {
    let clock = 0;
    const timed = await runStudy({ space, method: "random", direction: "maximize", seed: 1, maxTrials: 100, timeBudgetMs: 50, now: () => clock, evaluate: async (p) => ((clock += 10), objective(p)) });
    expect(timed.stopped).toBe("time");
    expect(timed.trials).toHaveLength(5);

    const flat = await runStudy({ space, method: "random", direction: "maximize", seed: 1, maxTrials: 100, patience: 6, evaluate: async () => 0.5 });
    expect(flat.stopped).toBe("no-improvement");
    expect(flat.trials).toHaveLength(7);
  });

  it("records a failed trial with its reason, and gives up when several fail in a row", async () => {
    const result = await runStudy({
      space,
      method: "random",
      direction: "maximize",
      seed: 1,
      maxTrials: 30,
      evaluate: async (p, ctx) => {
        if (ctx.number === 1) throw new Error("bad settings");
        return objective(p);
      },
    });
    expect(result.trials[1]).toMatchObject({ state: "failed", value: null, error: "bad settings" });
    expect(result.trials).toHaveLength(30);
    const broken = await runStudy({ space, method: "random", direction: "maximize", seed: 1, maxTrials: 30, evaluate: async () => { throw new Error("no data"); } });
    expect(broken.stopped).toBe("failing");
    expect(broken.trials).toHaveLength(4);
    expect(broken.best).toBeNull();
  });

  it("treats a score that is not a number as a failure", async () => {
    const result = await runStudy({ space, method: "random", direction: "maximize", seed: 1, maxTrials: 2, evaluate: async () => Number.NaN });
    expect(result.trials.map((t) => t.state)).toEqual(["failed", "failed"]);
  });

  it("prunes a trial that falls behind and keeps its last score", async () => {
    const reports: boolean[] = [];
    const result = await runStudy({
      space: { params: [{ kind: "float", name: "q", min: 0, max: 1 }] },
      method: "random",
      direction: "maximize",
      seed: 1,
      maxTrials: 14,
      prune: true,
      evaluate: async (p, ctx: TrialContext) => {
        const q = p.q as number;
        let last = 0;
        for (let epoch = 0; epoch < 4; epoch++) {
          last = q * (epoch + 1);
          if (ctx.report(epoch, last)) {
            reports.push(true);
            return { value: last, pruned: true };
          }
        }
        return last;
      },
    });
    expect(result.trials.some((t) => t.state === "pruned")).toBe(true);
    const pruned = result.trials.filter((t) => t.state === "pruned");
    for (const t of pruned) expect(t.value).toBe(t.intermediate[t.intermediate.length - 1]);
    // The best trial is never a pruned one.
    expect(result.best!.state).toBe("complete");
    // A pruned trial is a trial: it counts toward the budget.
    expect(result.trials).toHaveLength(14);
  });

  it("does not prune when pruning is off", async () => {
    const result = await runStudy({ space: { params: [{ kind: "float", name: "q", min: 0, max: 1 }] }, method: "random", direction: "maximize", seed: 1, maxTrials: 10, evaluate: async (p, ctx) => (ctx.report(2, 0) ? { value: 0, pruned: true } : (p.q as number)) });
    expect(result.trials.every((t) => t.state === "complete")).toBe(true);
  });

  it("goes on from earlier trials, numbering the new ones after them", async () => {
    const first = await runStudy({ space, method: "random", direction: "maximize", seed: 3, maxTrials: 5, evaluate: async (p) => objective(p) });
    const second = await runStudy({ space, method: "random", direction: "maximize", seed: 3, maxTrials: 9, previous: first.trials, evaluate: async (p) => objective(p) });
    expect(second.trials.map((t) => t.number)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(second.trials.slice(0, 5)).toEqual(first.trials);
    // Identical to a study that ran nine trials straight through.
    const straight = await runStudy({ space, method: "random", direction: "maximize", seed: 3, maxTrials: 9, evaluate: async (p) => objective(p) });
    expect(second.trials.map((t) => t.params)).toEqual(straight.trials.map((t) => t.params));
  });

  it("can be cancelled: finished trials are kept and unfinished ones are dropped", async () => {
    const controller = new AbortController();
    const result = await runStudy({
      space,
      method: "random",
      direction: "maximize",
      seed: 1,
      maxTrials: 50,
      signal: controller.signal,
      evaluate: async (p, ctx) => {
        if (ctx.number === 3) {
          controller.abort();
          await new Promise((r) => setTimeout(r, 5));
        }
        return objective(p);
      },
    });
    expect(result.stopped).toBe("cancelled");
    expect(result.trials.map((t) => t.number)).toEqual([0, 1, 2]);
  });

  it("tells the progress of each finished trial", async () => {
    const seen: number[] = [];
    await runStudy({ space, method: "random", direction: "maximize", seed: 1, maxTrials: 5, onTrial: (t, all) => seen.push(all.length + t.number * 100), evaluate: async (p) => objective(p) });
    expect(seen).toEqual([1, 102, 203, 304, 405]);
  });

  it("counts trials since the last improvement and describes why a search stopped", () => {
    const trials = [trial(0, {}, 1), trial(1, {}, 3), trial(2, {}, 2), trial(3, {}, null, "failed"), trial(4, {}, 2.5)];
    expect(trialsSinceImprovement(trials, "maximize")).toBe(3);
    expect(trialsSinceImprovement(trials, "minimize")).toBe(4);
    expect(describeStop("time", 7)).toMatch(/time limit after 7/);
    expect(describeStop("failing", 4)).toMatch(/failed/);
  });
});

describe("what a search says", () => {
  const trials = [
    trial(0, { depth: 4, rate: 0.1, kernel: "linear" }, 0.6),
    trial(1, { depth: 8, rate: 0.01, kernel: "rbf", gamma: 1 }, 0.9),
    trial(2, { depth: 12, rate: 0.5, kernel: "linear" }, 0.55),
    trial(3, { depth: 8, rate: 0.02, kernel: "rbf", gamma: 0.1 }, 0.88),
    trial(4, { depth: 16, rate: 0.001, kernel: "poly", gamma: 2, degree: 3 }, 0.5),
    trial(5, { depth: 6, rate: 0.3, kernel: "linear" }, null, "failed"),
    trial(6, { depth: 9, rate: 0.05, kernel: "rbf", gamma: 0.5 }, 0.4, "pruned", [0.3, 0.4]),
  ];

  it("says which setting the score depends on, with shares that add up to one", async () => {
    // The kernel decides the score; depth nudges it a little; the learning rate does nothing.
    const result = await runStudy({
      space,
      method: "random",
      direction: "maximize",
      seed: 21,
      maxTrials: 120,
      evaluate: async (p, ctx) => {
        const noise = (randomFor(21, ctx.number, 9)() - 0.5) * 0.05;
        return (p.kernel === "rbf" ? 1 : p.kernel === "poly" ? 0.5 : 0) + (p.depth as number) * 0.004 + noise;
      },
    });
    const importance = settingImportance(result.trials, space);
    expect(importance[0].param).toBe("kernel");
    expect(importance[0].importance).toBeGreaterThan(0.8);
    expect(importance.find((i) => i.param === "rate")!.importance).toBeLessThan(0.05);
    expect(importance.reduce((s, i) => s + i.importance, 0)).toBeCloseTo(1, 10);
    expect(importance.every((i) => i.importance >= 0)).toBe(true);
  });

  it("does not credit a setting that appears in too few trials to tell", () => {
    expect(settingImportance(trials, space).find((i) => i.param === "gamma")!.importance).toBe(0);
  });

  it("gives every setting zero importance when the score never varies", () => {
    const flat = trials.map((t) => ({ ...t, value: t.state === "failed" ? null : 0.5 }));
    expect(settingImportance(flat, space).every((i) => i.importance === 0)).toBe(true);
  });

  it("lays trials out for a parallel-coordinates plot: a position per setting, empty where a setting does not apply", () => {
    const data = parallelCoordinates(trials, space, "maximize");
    expect(data.axes.map((a) => a.param)).toEqual(["depth", "rate", "kernel", "gamma", "degree"]);
    // The failed trial has no score and is not drawn; the pruned one is, marked so.
    expect(data.lines.map((l) => l.number)).toEqual([0, 1, 2, 3, 4, 6]);
    const linear = data.lines.find((l) => l.number === 0)!;
    expect(linear.positions[3]).toBeNull();
    expect(linear.positions[2]).toBe(0);
    expect(data.lines.find((l) => l.number === 1)!.positions[2]).toBe(0.5);
    expect(data.lines.filter((l) => l.best).map((l) => l.number)).toEqual([1]);
    expect(Math.max(...data.lines.map((l) => l.score))).toBe(1);
    expect(Math.min(...data.lines.map((l) => l.score))).toBe(0);
    // A logarithmic setting is placed by its logarithm: 0.01 is halfway between 1e-4 and 1.
    expect(data.lines.find((l) => l.number === 1)!.positions[1]).toBeCloseTo(0.5, 6);
  });

  it("follows the best score trial by trial", () => {
    expect(bestSoFar(trials, "maximize").map((p) => p.best)).toEqual([0.6, 0.9, 0.9, 0.9, 0.9]);
    expect(bestSoFar(trials, "minimize").map((p) => p.best)).toEqual([0.6, 0.6, 0.55, 0.55, 0.5]);
  });
});
