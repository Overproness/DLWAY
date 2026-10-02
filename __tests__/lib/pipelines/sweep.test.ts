// A parameter sweep through the real coordinator with a fake step that records the settings it ran with:
// one ordinary run per value, in order, each with its own recorded parameter values.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ExecuteResult, OperationAdapter, PipelineNode, PipelineParameter } from "../../../lib/pipelines/types";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

const caps = { cancellation: true, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false };

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const sweep = await import("../../../lib/pipelines/runtime/sweep");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, registry, revisionStore, sweep, runsStore, runner, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

interface Config {
  projectId: string;
  rate: number;
  depth: number;
  holdMs?: number;
}

const rate: PipelineParameter = { name: "rate", type: "number", default: 0.1, min: 0, max: 1 };
const mode: PipelineParameter = { name: "mode", type: "enum", default: "a", options: ["a", "b", "c"] };
const flag: PipelineParameter = { name: "flag", type: "boolean", default: false };
const depth: PipelineParameter = { name: "depth", type: "number", default: 1, integer: true, min: 1 };

describe("choosing the values of a sweep", () => {
  it("reads a list of numbers, split by commas or spaces, and holds each to the parameter's rules", async () => {
    const { parseSweepValues } = await import("../../../lib/pipelines/runtime/sweep");
    expect(parseSweepValues(rate, "0.1, 0.2 ,0.5")).toEqual({ ok: true, values: [0.1, 0.2, 0.5] });
    expect(parseSweepValues(rate, "0.1 0.2\n0.3")).toEqual({ ok: true, values: [0.1, 0.2, 0.3] });
    expect(parseSweepValues(rate, "0.1, 0.1, 0.2")).toEqual({ ok: true, values: [0.1, 0.2] }); // a repeat is dropped
    const above = parseSweepValues(rate, "0.5, 2");
    expect(above.ok).toBe(false);
    if (!above.ok) expect(above.message).toContain("above the maximum");
    expect(parseSweepValues(rate, "abc").ok).toBe(false);
    expect(parseSweepValues(rate, "  ").ok).toBe(false);
  });

  it("reads choices and true/false", async () => {
    const { parseSweepValues } = await import("../../../lib/pipelines/runtime/sweep");
    expect(parseSweepValues(mode, "a, c")).toEqual({ ok: true, values: ["a", "c"] });
    expect(parseSweepValues(mode, "a, z").ok).toBe(false);
    expect(parseSweepValues(flag, "true, false")).toEqual({ ok: true, values: [true, false] });
    expect(parseSweepValues({ name: "t", type: "string", default: "" }, "hello world, other")).toEqual({ ok: true, values: ["hello world", "other"] });
  });

  it("limits how many runs one sweep can start", async () => {
    const { parseSweepValues, MAX_SWEEP_RUNS } = await import("../../../lib/pipelines/runtime/sweep");
    const ok = parseSweepValues({ name: "n", type: "number", default: 0 }, Array.from({ length: MAX_SWEEP_RUNS }, (_, i) => i).join(","));
    expect(ok.ok).toBe(true);
    const tooMany = parseSweepValues({ name: "n", type: "number", default: 0 }, Array.from({ length: MAX_SWEEP_RUNS + 1 }, (_, i) => i).join(","));
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.message).toContain(`at most ${MAX_SWEEP_RUNS}`);
  });
});

describe("running a sweep", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    const env = await freshEnv();
    const seen: Config[] = [];
    const adapter: OperationAdapter<Config> = {
      operationId: "test.rated",
      operationVersion: 1,
      owningModule: "test",
      inputPorts: [],
      outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
      requiredCapabilities: ["manualExecution"],
      sideEffects: "writes-artifact",
      usesEngine: false,
      capabilities: caps,
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (ctx): Promise<ExecuteResult> => {
        seen.push(structuredClone(ctx.config));
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, ctx.config.holdMs ?? 5);
          ctx.cancellationSignal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new Error("interrupted"));
          }, { once: true });
        });
        const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: `out-${seen.length}`, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
        return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
      },
    };
    env.registry.registerOperationAdapter(adapter as OperationAdapter);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, seen, stop };
  }

  const node = (holdMs?: number): PipelineNode => ({
    id: "t",
    operationId: "test.rated",
    operationVersion: 1,
    config: { projectId: "proj-1", rate: 0.9, depth: 7, ...(holdMs ? { holdMs } : {}) },
    parameterBindings: { rate: "rate", depth: "depth" },
    inputs: [],
    outputs: ["out"],
  });

  async function publish(env: Env, holdMs?: number) {
    return env.revisionStore.publishRevision({ projectId: "proj-1", name: "sweepable", nodes: [node(holdMs)], edges: [], parameterSchema: [rate, depth], requiredCapabilities: ["manualExecution"] });
  }

  it("runs the pipeline once per value, in order, each a recorded run with its own value", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env);
      const progress: number[] = [];
      const outcome = await env.sweep.runSweep({
        projectId: "proj-1",
        revisionId: revision.id,
        axes: [{ parameter: rate, values: [0.2, 0.4, 0.6] }],
        fixed: {},
        onProgress: (_results, active) => {
          if (active !== null) progress.push(active);
        },
      });
      expect(outcome.stopped).toBe(false);
      expect(outcome.results.map((r) => r.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
      expect(seen.map((c) => c.rate)).toEqual([0.2, 0.4, 0.6]);
      expect(progress).toEqual([0, 1, 2]);

      const runs = (await env.runsStore.queryRunsByProject("proj-1")).sort((a, b) => a.createdAt - b.createdAt);
      expect(runs.map((r) => r.parameterValues.rate)).toEqual([0.2, 0.4, 0.6]);
      expect(runs[1].triggerContext).toEqual({ kind: "manual", sweep: { parameters: ["rate"], index: 2, of: 3 } });
      expect(outcome.results.map((r) => r.runId)).toEqual(runs.map((r) => r.id));
    } finally {
      stop();
    }
  });

  it("records a value that can't start and carries on with the rest", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env);
      // 5 is above the parameter's maximum: that run is refused before it exists, the others run.
      const outcome = await env.sweep.runSweep({ projectId: "proj-1", revisionId: revision.id, axes: [{ parameter: rate, values: [0.2, 5, 0.6] }], fixed: {} });
      expect(outcome.results[0].status).toBe("succeeded");
      expect(outcome.results[1].runId).toBeUndefined();
      expect(outcome.results[1].issues!.join(" ")).toContain("above the maximum");
      expect(outcome.results[2].status).toBe("succeeded");
      expect(seen.map((c) => c.rate)).toEqual([0.2, 0.6]);
    } finally {
      stop();
    }
  });

  it("stops when asked: the run in progress is cancelled and no more start", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env, 10_000); // each run would take 10 s
      const controller = new AbortController();
      const outcomePromise = env.sweep.runSweep({ projectId: "proj-1", revisionId: revision.id, axes: [{ parameter: rate, values: [0.2, 0.4, 0.6] }], fixed: {}, signal: controller.signal });
      await vi.waitFor(() => expect(seen).toHaveLength(1));
      controller.abort();
      const outcome = await outcomePromise;
      expect(outcome.stopped).toBe(true);
      expect(outcome.results).toHaveLength(1);
      expect(outcome.results[0].status).toBe("cancelled");
      expect(seen).toHaveLength(1); // the others never started
    } finally {
      stop();
    }
  });

  it("does not start at all when already stopped", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env);
      const controller = new AbortController();
      controller.abort();
      const outcome = await env.sweep.runSweep({ projectId: "proj-1", revisionId: revision.id, axes: [{ parameter: rate, values: [0.2] }], fixed: {}, signal: controller.signal });
      expect(outcome).toEqual({ results: [], stopped: true });
      expect(seen).toHaveLength(0);
    } finally {
      stop();
    }
  });
});

describe("sweeping several parameters at once", () => {
  const axis = (parameter: PipelineParameter, values: (string | number | boolean)[]) => ({ parameter, values });

  it("makes every combination, the first parameter changing slowest", async () => {
    const { combinations, countCombinations } = await import("../../../lib/pipelines/runtime/sweep");
    const axes = [axis(rate, [0.1, 0.2]), axis(depth, [1, 2, 3])];
    expect(countCombinations(axes)).toBe(6);
    expect(combinations(axes)).toEqual([
      { rate: 0.1, depth: 1 },
      { rate: 0.1, depth: 2 },
      { rate: 0.1, depth: 3 },
      { rate: 0.2, depth: 1 },
      { rate: 0.2, depth: 2 },
      { rate: 0.2, depth: 3 },
    ]);
    expect(combinations([axis(rate, [0.5])])).toEqual([{ rate: 0.5 }]);
    expect(combinations([])).toEqual([]);
    expect(countCombinations([])).toBe(0);
  });

  it("refuses axes that can't be run", async () => {
    const { checkAxes, MAX_SWEEP_RUNS } = await import("../../../lib/pipelines/runtime/sweep");
    expect(checkAxes([axis(rate, [0.1]), axis(depth, [1, 2])])).toBeNull();
    expect(checkAxes([])).toContain("at least one parameter");
    expect(checkAxes([axis(rate, [0.1]), axis(rate, [0.2])])).toContain("only appear once");
    expect(checkAxes([axis(rate, [])])).toContain("at least one value");
    const tooMany = checkAxes([axis(rate, [0.1, 0.2, 0.3, 0.4]), axis(depth, [1, 2, 3, 4])]);
    expect(tooMany).toContain("16 runs");
    expect(tooMany).toContain(String(MAX_SWEEP_RUNS));
  });

  it("runs the pipeline once per combination, each recorded with both values", async () => {
    const env = await freshEnv();
    const seen: Config[] = [];
    const adapter: OperationAdapter<Config> = {
      operationId: "test.rated", operationVersion: 1, owningModule: "test", inputPorts: [],
      outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }], requiredCapabilities: ["manualExecution"], sideEffects: "writes-artifact", usesEngine: false, capabilities: caps,
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (ctx): Promise<ExecuteResult> => {
        seen.push(structuredClone(ctx.config));
        const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "out-" + seen.length, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
        return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
      },
    };
    env.registry.registerOperationAdapter(adapter as OperationAdapter);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    try {
      const revision = await env.revisionStore.publishRevision({
        projectId: "proj-1", name: "grid", nodes: [{ id: "t", operationId: "test.rated", operationVersion: 1, config: { projectId: "proj-1", rate: 0.9, depth: 7 }, parameterBindings: { rate: "rate", depth: "depth" }, inputs: [], outputs: ["out"] }],
        edges: [], parameterSchema: [rate, depth], requiredCapabilities: ["manualExecution"],
      });
      const outcome = await env.sweep.runSweep({ projectId: "proj-1", revisionId: revision.id, axes: [axis(rate, [0.1, 0.2]), axis(depth, [1, 2, 3])], fixed: {} });
      expect(outcome.results).toHaveLength(6);
      expect(outcome.results.every((r) => r.status === "succeeded")).toBe(true);
      expect(seen.map((c) => [c.rate, c.depth])).toEqual([[0.1, 1], [0.1, 2], [0.1, 3], [0.2, 1], [0.2, 2], [0.2, 3]]);
      const runs = (await env.runsStore.queryRunsByProject("proj-1")).sort((a, b) => a.createdAt - b.createdAt);
      expect(runs.map((r) => r.parameterValues)).toEqual(seen.map((c) => ({ rate: c.rate, depth: c.depth })));
      expect(runs[4].triggerContext).toEqual({ kind: "manual", sweep: { parameters: ["rate", "depth"], index: 5, of: 6 } });
    } finally {
      stop();
    }
  });

  it("refuses to start a sweep with bad axes, before any run", async () => {
    const env = await freshEnv();
    await expect(env.sweep.runSweep({ projectId: "proj-1", revisionId: "r", axes: [], fixed: {} })).rejects.toThrow("at least one parameter");
  });

  it("keeps the other parameters as typed, and the swept ones win over a typed value of their own", async () => {
    const env = await freshEnv();
    const captured: Record<string, unknown>[] = [];
    const revisionStore = env.revisionStore;
    void revisionStore;
    const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
    const spy = vi.spyOn(coordinator, "startRun").mockImplementation(async (input) => {
      captured.push(input.parameterValues ?? {});
      return { ok: false, issues: [{ severity: "error", message: "stub" }] };
    });
    try {
      await env.sweep.runSweep({ projectId: "proj-1", revisionId: "r", axes: [axis(rate, [0.3])], fixed: { depth: 4, rate: 0.9 } });
    } finally {
      spy.mockRestore();
    }
    expect(captured).toEqual([{ depth: 4, rate: 0.3 }]);
  });
});

describe("backfilling over date windows", () => {
  const from: PipelineParameter = { name: "from_date", type: "string", default: "2000-01-01" };
  const to: PipelineParameter = { name: "to_date", type: "string", default: "2000-01-02" };
  const axis = (parameter: PipelineParameter, values: (string | number | boolean)[]) => ({ parameter, values });
  const windowAxes = [axis(from, ["2026-01-01", "2026-02-01", "2026-03-01"]), axis(to, ["2026-02-01", "2026-03-01", "2026-04-01"])];

  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("takes the values position by position, not every combination", async () => {
    const { pairedCombinations, planRuns } = await import("../../../lib/pipelines/runtime/sweep");
    expect(pairedCombinations(windowAxes)).toEqual([
      { from_date: "2026-01-01", to_date: "2026-02-01" },
      { from_date: "2026-02-01", to_date: "2026-03-01" },
      { from_date: "2026-03-01", to_date: "2026-04-01" },
    ]);
    expect(planRuns(windowAxes, true)).toHaveLength(3);
    expect(planRuns(windowAxes, false)).toHaveLength(9); // as a grid they would be nine
    expect(pairedCombinations([])).toEqual([]);
  });

  it("holds paired values to the same length, and allows up to the backfill limit rather than the sweep limit", async () => {
    const { checkAxes, MAX_SWEEP_RUNS } = await import("../../../lib/pipelines/runtime/sweep");
    const { MAX_BACKFILL_WINDOWS } = await import("../../../lib/pipelines/runtime/backfill");
    expect(checkAxes(windowAxes, true)).toBeNull();
    expect(checkAxes([axis(from, ["2026-01-01"]), axis(to, ["2026-02-01", "2026-03-01"])], true)).toContain("same number of values");
    const many = (n: number) => Array.from({ length: n }, (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, "0")}`);
    expect(MAX_BACKFILL_WINDOWS).toBeGreaterThan(MAX_SWEEP_RUNS);
    expect(checkAxes([axis(from, many(MAX_BACKFILL_WINDOWS)), axis(to, many(MAX_BACKFILL_WINDOWS))], true)).toBeNull();
    expect(checkAxes([axis(from, many(MAX_BACKFILL_WINDOWS + 1)), axis(to, many(MAX_BACKFILL_WINDOWS + 1))], true)).toContain("a backfill can start at most");
  });

  it("runs the pipeline once per window, oldest first, each recorded as a backfill window with both dates", async () => {
    const env = await freshEnv();
    const seen: { from: string; to: string }[] = [];
    const adapter: OperationAdapter<{ projectId: string; from: string; to: string }> = {
      operationId: "test.windowed", operationVersion: 1, owningModule: "test", inputPorts: [],
      outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }], requiredCapabilities: ["manualExecution"], sideEffects: "writes-artifact", usesEngine: false, capabilities: caps,
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (ctx): Promise<ExecuteResult> => {
        seen.push({ from: ctx.config.from, to: ctx.config.to });
        const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "out-" + seen.length, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
        return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
      },
    };
    env.registry.registerOperationAdapter(adapter as OperationAdapter);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    try {
      const revision = await env.revisionStore.publishRevision({
        projectId: "proj-1", name: "windowed", nodes: [{ id: "t", operationId: "test.windowed", operationVersion: 1, config: { projectId: "proj-1", from: "x", to: "y" }, parameterBindings: { from: "from_date", to: "to_date" }, inputs: [], outputs: ["out"] }],
        edges: [], parameterSchema: [from, to], requiredCapabilities: ["manualExecution"],
      });
      const outcome = await env.sweep.runSweep({ projectId: "proj-1", revisionId: revision.id, axes: windowAxes, paired: true, fixed: {} });
      expect(outcome.results).toHaveLength(3);
      expect(outcome.results.every((r) => r.status === "succeeded")).toBe(true);
      expect(seen).toEqual([{ from: "2026-01-01", to: "2026-02-01" }, { from: "2026-02-01", to: "2026-03-01" }, { from: "2026-03-01", to: "2026-04-01" }]);
      const runs = (await env.runsStore.queryRunsByProject("proj-1")).sort((a, b) => a.createdAt - b.createdAt);
      expect(runs[1].parameterValues).toEqual({ from_date: "2026-02-01", to_date: "2026-03-01" });
      expect(runs[1].triggerContext).toEqual({ kind: "manual", sweep: { parameters: ["from_date", "to_date"], index: 2, of: 3, backfill: true } });
    } finally {
      stop();
    }
  });

  it("refuses paired axes of different lengths before any run", async () => {
    const env = await freshEnv();
    await expect(env.sweep.runSweep({ projectId: "proj-1", revisionId: "r", axes: [axis(from, ["2026-01-01"]), axis(to, ["2026-02-01", "2026-03-01"])], paired: true, fixed: {} })).rejects.toThrow("same number of values");
  });
});
