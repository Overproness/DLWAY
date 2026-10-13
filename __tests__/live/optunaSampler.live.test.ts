// Opt-in: the Python the Optuna sampler runs must work against the real Optuna library. Runs it in a local Python process that speaks the Pyodide
// worker's messages. Skipped unless DLWAY_LIVE_OPTUNA=1 (needs `python` with optuna==3.6.1 and alembic==1.13.3 on PYTHONPATH, the versions the app
// installs into Pyodide). The in-browser path (the real worker, the real downloads) is checked by the browser smoke script, not here.
import { describe, it, expect } from "vitest";
import { createOptunaSampler } from "../../lib/ml/tune/optuna";
import { runStudy } from "../../lib/ml/tune/study";
import type { Params, SearchSpace } from "../../lib/ml/tune/types";
import { pythonWorkerFactory } from "../helpers/pythonProcessWorker";

const ENABLED = process.env.DLWAY_LIVE_OPTUNA === "1";

const space: SearchSpace = {
  params: [
    { kind: "int", name: "depth", min: 2, max: 20 },
    { kind: "float", name: "rate", min: 1e-4, max: 1, log: true },
    { kind: "int", name: "trees", min: 10, max: 200, step: 10 },
    { kind: "categorical", name: "kernel", choices: ["linear", "rbf", "poly"] },
    { kind: "float", name: "gamma", min: 0.001, max: 10, log: true, when: { param: "kernel", in: ["rbf", "poly"] } },
    { kind: "int", name: "degree", min: 2, max: 5, when: { param: "kernel", in: ["poly"] } },
  ],
};

const objective = (p: Params): number => {
  const depthTerm = -((((p.depth as number) - 8) / 10) ** 2);
  const rateTerm = -(((Math.log10(p.rate as number) + 2) / 2) ** 2);
  return depthTerm + rateTerm + (p.kernel === "rbf" ? 0 : -0.3);
};

describe.skipIf(!ENABLED)("Optuna as the sampler (real Optuna in a Python process)", () => {
  const search = async (seed: number, trials: number, previous?: Parameters<typeof runStudy>[0]["previous"]) => {
    const sampler = await createOptunaSampler({ space, seed, direction: "maximize", previous, workerFactory: pythonWorkerFactory() });
    return runStudy({ space, method: "optuna", direction: "maximize", seed, maxTrials: trials, sampler, previous, evaluate: async (p) => objective(p) });
  };

  it("chooses settings inside the ranges, and a conditional setting only where it applies", async () => {
    const result = await search(1, 25);
    expect(result.trials).toHaveLength(25);
    expect(result.trials.every((t) => t.state === "complete")).toBe(true);
    for (const t of result.trials) {
      const p = t.params;
      expect(p.depth as number).toBeGreaterThanOrEqual(2);
      expect(p.depth as number).toBeLessThanOrEqual(20);
      expect(Number.isInteger(p.depth)).toBe(true);
      expect(p.rate as number).toBeGreaterThanOrEqual(1e-4);
      expect(p.rate as number).toBeLessThanOrEqual(1);
      expect(((p.trees as number) - 10) % 10).toBe(0);
      expect(["linear", "rbf", "poly"]).toContain(p.kernel);
      expect("gamma" in p).toBe(p.kernel !== "linear");
      expect("degree" in p).toBe(p.kernel === "poly");
    }
  }, 120_000);

  it("learns: later trials are better than the first random ones", async () => {
    const result = await search(2, 60);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const early = mean(result.trials.slice(0, 10).map((t) => t.value as number));
    const late = mean(result.trials.slice(40).map((t) => t.value as number));
    expect(late).toBeGreaterThan(early);
    expect(result.best!.value as number).toBeGreaterThan(-0.15);
  }, 180_000);

  it("is repeatable for a seed", async () => {
    const a = await search(3, 20);
    const b = await search(3, 20);
    expect(b.trials.map((t) => t.params)).toEqual(a.trials.map((t) => t.params));
  }, 180_000);

  it("goes on from earlier trials: they are replayed, and the new trials are numbered after them", async () => {
    const first = await search(4, 12);
    const more = await search(4, 18, first.trials);
    expect(more.trials).toHaveLength(18);
    expect(more.trials.slice(0, 12)).toEqual(first.trials);
    expect(more.trials.slice(12).every((t) => t.state === "complete")).toBe(true);
  }, 180_000);

  it("reports a trial that failed to Optuna as failed, and keeps going", async () => {
    const sampler = await createOptunaSampler({ space, seed: 5, direction: "maximize", workerFactory: pythonWorkerFactory() });
    const result = await runStudy({
      space,
      method: "optuna",
      direction: "maximize",
      seed: 5,
      maxTrials: 12,
      sampler,
      evaluate: async (p, ctx) => {
        if (ctx.number === 2) throw new Error("bad");
        return objective(p);
      },
    });
    expect(result.trials[2].state).toBe("failed");
    expect(result.trials).toHaveLength(12);
  }, 120_000);
});
