// Hill climbing, simulated annealing and the genetic search choose settings the way TPE and random search do (from a seed and the trials so far), and find the best of a smooth function
// at least as well as random search does with the same number of trials.
import { describe, expect, it } from "vitest";
import { annealingSampler, geneticSampler, hillClimbSampler, makeSampler } from "../../../lib/ml/tune/samplers";
import { runStudy } from "../../../lib/ml/tune/study";
import type { Params, SearchSpace, TuneMethod } from "../../../lib/ml/tune/types";

const space: SearchSpace = {
  params: [
    { kind: "int", name: "depth", min: 2, max: 20 },
    { kind: "float", name: "rate", min: 1e-4, max: 1, log: true },
    { kind: "categorical", name: "kernel", choices: ["linear", "rbf", "poly"] },
    { kind: "float", name: "gamma", min: 0.001, max: 10, log: true, when: { param: "kernel", in: ["rbf", "poly"] } },
  ],
};

// Best at depth 8, rate 0.01, kernel rbf, gamma 0.1; higher is better.
const objective = (p: Params): number => {
  const depth = (((p.depth as number) - 8) / 10) ** 2;
  const rate = ((Math.log10(p.rate as number) + 2) / 2) ** 2;
  const gamma = p.kernel === "linear" ? 0 : ((Math.log10(p.gamma as number) + 1) / 3) ** 2 * 0.5;
  return -depth - rate + (p.kernel === "rbf" ? 0 : -0.3) - gamma;
};

async function best(method: TuneMethod, seed: number, trials: number): Promise<number> {
  const r = await runStudy({ space, method, direction: "maximize", seed, maxTrials: trials, evaluate: async (p) => objective(p) });
  return r.best!.value as number;
}

describe("local and population searches", () => {
  for (const method of ["hill-climb", "annealing", "genetic"] as const) {
    it(`${method}: reproducible, settings inside the ranges, conditional settings only where they apply`, async () => {
      const run = () => runStudy({ space, method, direction: "maximize", seed: 5, maxTrials: 40, evaluate: async (p) => objective(p) });
      const a = await run();
      const b = await run();
      expect(a.trials.map((t) => t.params)).toEqual(b.trials.map((t) => t.params));
      for (const t of a.trials) {
        expect(t.params.depth as number).toBeGreaterThanOrEqual(2);
        expect(t.params.depth as number).toBeLessThanOrEqual(20);
        expect(Number.isInteger(t.params.depth)).toBe(true);
        expect(t.params.rate as number).toBeGreaterThanOrEqual(1e-4);
        expect(t.params.rate as number).toBeLessThanOrEqual(1);
        expect("gamma" in t.params).toBe(t.params.kernel !== "linear");
      }
    });

    it(`${method}: with 60 trials it gets closer to the best of a smooth function than random search does`, async () => {
      const mean = async (m: TuneMethod): Promise<number> => {
        let total = 0;
        for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) total += await best(m, seed, 60);
        return total / 8;
      };
      const found = await mean(method);
      expect(found).toBeGreaterThan(-0.07);
      expect(found).toBeGreaterThan((await mean("random")) + 0.03);
    });
  }

  it("the three are chosen by makeSampler, and they are not the random search in disguise", () => {
    for (const method of ["hill-climb", "annealing", "genetic"] as const) expect(makeSampler(method, space, 1, "maximize").name).toBe(method);
    const history = Array.from({ length: 12 }, (_, n) => ({ number: n, params: { depth: 2 + n, rate: 0.01, kernel: "rbf", gamma: 0.1 } as Params, value: n, state: "complete" as const, intermediate: [], durationMs: 1 }));
    const climb = hillClimbSampler(space, 3, { direction: "maximize" }).suggest(12, history)!;
    // It moves from the best (depth 13): only one setting differs.
    const differences = Object.keys(climb).filter((k) => climb[k] !== history[11].params[k]);
    expect(differences.length).toBe(1);
    expect(annealingSampler(space, 3, { direction: "maximize" }).suggest(12, history)).not.toBeNull();
    const child = geneticSampler(space, 3, { direction: "maximize" }).suggest(12, history)!;
    // A child is a new set of settings (not a copy of the parent's) that still obeys the space.
    expect(JSON.stringify(child)).not.toBe(JSON.stringify(history[11].params));
    expect("gamma" in child).toBe(child.kernel !== "linear");
  });

  it("minimizing works the other way round", async () => {
    const r = await runStudy({ space, method: "hill-climb", direction: "minimize", seed: 2, maxTrials: 50, evaluate: async (p) => -objective(p) });
    expect(r.best!.value as number).toBeLessThan(0.08);
  });
});
