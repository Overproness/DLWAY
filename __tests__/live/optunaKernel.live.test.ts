// Opt-in: Optuna running in a connected Jupyter kernel (lib/ml/tune/remoteKernelSession.ts), against real Optuna in a persistent local Python process that
// stands in for the kernel. Skipped unless DLWAY_LIVE_OPTUNA=1 (needs `python` with optuna on PYTHONPATH; a real kernel is likely to have a newer Optuna than
// the 3.6.1 the browser's Python is pinned to, so run it against both, e.g. `pip install --target some_dir optuna`). A real kernel on a real server (the
// WebSocket, the relay) is checked by hand.
import { afterEach, describe, it, expect } from "vitest";
import { createOptunaSampler } from "../../lib/ml/tune/optuna";
import { RemoteKernelSession } from "../../lib/ml/tune/remoteKernelSession";
import { runStudy } from "../../lib/ml/tune/study";
import type { Params, SearchSpace } from "../../lib/ml/tune/types";
import { localKernel, type LocalKernel } from "../helpers/pythonKernel";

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

describe.skipIf(!ENABLED)("Optuna in a connected kernel (real Optuna in a persistent Python process)", () => {
  const kernels: LocalKernel[] = [];
  afterEach(() => {
    kernels.splice(0).forEach((k) => k.close());
  });
  const newKernel = () => {
    const kernel = localKernel();
    kernels.push(kernel);
    return kernel;
  };

  const search = async (seed: number, trials: number, previous?: Parameters<typeof runStudy>[0]["previous"], kernel = newKernel()) => {
    const sampler = await createOptunaSampler({ space, seed, direction: "maximize", previous, session: new RemoteKernelSession(kernel) });
    return { kernel, result: await runStudy({ space, method: "optuna", direction: "maximize", seed, maxTrials: trials, sampler, previous, evaluate: async (p) => objective(p) }) };
  };

  it("checks what is installed instead of installing, and sets the study up on the kernel", async () => {
    const { kernel, result } = await search(1, 3);
    expect(result.trials).toHaveLength(3);
    // start, install check, setup, then an ask and a tell per trial: calls are sent one at a time and nothing was refused as busy.
    expect(kernel.runs).toHaveLength(3 + 3 * 2);
    expect(kernel.runs[1]).toContain("find_spec");
  }, 120_000);

  it("chooses settings inside the ranges, and a conditional setting only where it applies", async () => {
    const { result } = await search(1, 25);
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
    const { result } = await search(2, 60);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(result.trials.slice(40).map((t) => t.value as number))).toBeGreaterThan(mean(result.trials.slice(0, 10).map((t) => t.value as number)));
  }, 180_000);

  it("is repeatable for a seed", async () => {
    const a = await search(3, 20);
    const b = await search(3, 20);
    expect(b.result.trials.map((t) => t.params)).toEqual(a.result.trials.map((t) => t.params));
  }, 180_000);

  it("goes on from earlier trials: they are replayed on a fresh kernel", async () => {
    const first = await search(4, 12);
    const more = await search(4, 18, first.result.trials);
    expect(more.result.trials).toHaveLength(18);
    expect(more.result.trials.slice(0, 12)).toEqual(first.result.trials);
    expect(more.result.trials.slice(12).every((t) => t.state === "complete")).toBe(true);
  }, 180_000);

  it("reports a trial that failed to Optuna as failed, and keeps going", async () => {
    const sampler = await createOptunaSampler({ space, seed: 5, direction: "maximize", session: new RemoteKernelSession(newKernel()) });
    const result = await runStudy({ space, method: "optuna", direction: "maximize", seed: 5, maxTrials: 12, sampler, evaluate: async (p, ctx) => { if (ctx.number === 2) throw new Error("bad"); return objective(p); } });
    expect(result.trials[2].state).toBe("failed");
    expect(result.trials).toHaveLength(12);
  }, 120_000);

  it("shows Python's own error when the kernel's code fails", async () => {
    const session = new RemoteKernelSession(newKernel());
    await session.start();
    await expect(session.run("raise ValueError('boom')")).rejects.toThrow(/ValueError: boom/);
    // The kernel is still usable afterwards, and keeps its variables.
    await session.run("kept = 41 + 1");
    expect(await session.run("pass", { captureVar: "kept" })).toBe(42);
  }, 60_000);

  it("carries awkward data in and out untouched", async () => {
    const session = new RemoteKernelSession(newKernel());
    await session.start();
    const data = { text: 'quote " backslash \\ newline \n tab \t', unicode: "é→日本😀", nested: { list: [1, 2.5, null, true] } };
    expect(await session.run("echo = df", { dataIn: data, captureVar: "echo" })).toEqual(data);
  }, 60_000);
});
