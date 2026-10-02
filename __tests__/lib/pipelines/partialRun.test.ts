// Re-running from one step, through the real coordinator with fake steps that count how often they run
// and record what they were handed. The promises: the chosen step and what follows run again, the
// steps feeding them reuse their earlier results — only while those results are still valid — and a run
// that can't reuse what it needs is refused instead of quietly re-running a step it should skip.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ArtifactReference, ExecuteResult, OperationAdapter, PipelineNode, PipelineParameter } from "../../../lib/pipelines/types";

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

const caps = { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false };

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, registry, revisionStore, coordinator, runsStore, runner, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

interface Trace {
  runs: Record<string, number>;
  /** What each step was handed on its last execution: the asset id of its input. */
  inputAsset: Record<string, string | undefined>;
  /** The asset each step produced on its latest execution. */
  producedAsset: Record<string, string>;
  failing: Set<string>;
}

/** Two fake steps: an origin with no inputs, and a link with one input and one output. Both record what happened. */
function registerFakes(env: Env, trace: Trace) {
  const make = (operationId: string, inputs: boolean): OperationAdapter<{ projectId: string }> => ({
    operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: inputs ? [{ name: "in", kind: "ModelArtifact", required: true }] : [],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      trace.runs[ctx.nodeId] = (trace.runs[ctx.nodeId] ?? 0) + 1;
      trace.inputAsset[ctx.nodeId] = ctx.inputs.in?.assetId;
      if (trace.failing.has(ctx.nodeId)) return { ok: false, outputs: {}, diagnostics: [], reason: "boom" };
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: `${ctx.nodeId}-${trace.runs[ctx.nodeId]}`, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      trace.producedAsset[ctx.nodeId] = asset.id;
      return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } as ArtifactReference }, diagnostics: [] };
    },
  });
  env.registry.registerOperationAdapter(make("test.origin", false) as OperationAdapter);
  env.registry.registerOperationAdapter(make("test.link", true) as OperationAdapter);
}

const node = (id: string, operationId: string, config: Record<string, unknown> = {}, bindings?: Record<string, string>): PipelineNode => ({
  id,
  operationId,
  operationVersion: 1,
  config: { projectId: "proj-1", ...config },
  inputs: operationId === "test.link" ? ["in"] : [],
  outputs: ["out"],
  ...(bindings ? { parameterBindings: bindings } : {}),
});
const edge = (s: string, t: string) => ({ sourceNodeId: s, sourcePort: "out", targetNodeId: t, targetPort: "in", kind: "data" as const });

/** a -> b -> c, plus an unrelated x -> y. */
const chain = (over: { a?: Record<string, unknown>; c?: Record<string, unknown>; aBindings?: Record<string, string> } = {}) => ({
  nodes: [node("a", "test.origin", { label: "a", ...over.a }, over.aBindings), node("b", "test.link"), node("c", "test.link", over.c ?? {}), node("x", "test.origin"), node("y", "test.link")],
  edges: [edge("a", "b"), edge("b", "c"), edge("x", "y")],
});

async function publish(env: Env, graph: ReturnType<typeof chain>, definitionId?: string, parameterSchema?: PipelineParameter[]) {
  return env.revisionStore.publishRevision({ projectId: "proj-1", definitionId, name: "partial test", nodes: graph.nodes, edges: graph.edges, parameterSchema, requiredCapabilities: ["manualExecution"] });
}

async function run(env: Env, revisionId: string, extra: { fromNodeId?: string; parameterValues?: Record<string, unknown> } = {}) {
  const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId, reuseResults: false, ...extra });
  if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message) };
  const finished = await env.coordinator.awaitRunTerminal(started.runId);
  const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
  return {
    ok: true as const,
    run: finished,
    status: (id: string) => nodeRuns.find((n) => n.nodeId === id)?.status,
    message: (id: string) => nodeRuns.find((n) => n.nodeId === id)?.errorMessage,
    nodeRun: (id: string) => nodeRuns.find((n) => n.nodeId === id)!,
  };
}

describe("running from one step", () => {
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
    const trace: Trace = { runs: {}, inputAsset: {}, producedAsset: {}, failing: new Set() };
    registerFakes(env, trace);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, trace, stop };
  }

  it("re-runs the chosen step and what follows, and hands it the earlier result of the step feeding it", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const full = await run(env, revision.id);
      expect(full.ok && full.run.status).toBe("succeeded");
      const bOutput = trace.producedAsset.b;
      expect(trace.runs).toMatchObject({ a: 1, b: 1, c: 1, x: 1, y: 1 });

      const partial = await run(env, revision.id, { fromNodeId: "c" });
      expect(partial.ok).toBe(true);
      if (!partial.ok) return;
      expect(partial.run.status).toBe("succeeded");
      expect(trace.runs).toMatchObject({ a: 1, b: 1, c: 2, x: 1, y: 1 }); // only c ran again
      expect(trace.inputAsset.c).toBe(bOutput); // c was handed b's earlier result
      expect(partial.status("b")).toBe("cached");
      expect(partial.message("b")).toContain("Reused from the run on");
      expect(partial.status("c")).toBe("succeeded");
      // Nothing that isn't needed runs, and it says so.
      for (const id of ["a", "x", "y"]) expect(partial.status(id)).toBe("skipped");
      expect(partial.message("a")).toContain("Not needed");
      expect(partial.run.triggerContext).toEqual({ kind: "manual", fromNodeId: "c" });
    } finally {
      stop();
    }
  });

  it("from a middle step re-runs it and the step after it, reusing the one before", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      await run(env, revision.id);
      const aOutput = trace.producedAsset.a;
      const partial = await run(env, revision.id, { fromNodeId: "b" });
      expect(trace.runs).toMatchObject({ a: 1, b: 2, c: 2 });
      expect(trace.inputAsset.b).toBe(aOutput);
      expect(partial.ok && partial.status("a")).toBe("cached");
    } finally {
      stop();
    }
  });

  it("from the first step needs nothing to reuse and runs that branch again", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const first = await run(env, revision.id, { fromNodeId: "a" }); // never run before — fine, nothing is reused
      expect(first.ok && first.run.status).toBe("succeeded");
      expect(trace.runs).toMatchObject({ a: 1, b: 1, c: 1 });
      expect(trace.runs.x).toBeUndefined();
    } finally {
      stop();
    }
  });

  it("lets a later partial run reuse what an earlier partial run reused", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      await run(env, revision.id);
      await run(env, revision.id, { fromNodeId: "c" });
      const again = await run(env, revision.id, { fromNodeId: "c" });
      expect(again.ok && again.status("b")).toBe("cached");
      expect(trace.runs).toMatchObject({ b: 1, c: 3 });
    } finally {
      stop();
    }
  });

  it("works after editing only the re-run part: a new revision, the same upstream results", async () => {
    const { env, trace, stop } = await setup();
    try {
      const first = await publish(env, chain());
      await run(env, first.id);
      // Change c's settings and publish again — this is the reason to run from a step.
      const second = await publish(env, chain({ c: { tweak: 2 } }), first.definitionId);
      expect(second.id).not.toBe(first.id);
      const partial = await run(env, second.id, { fromNodeId: "c" });
      expect(partial.ok && partial.run.status).toBe("succeeded");
      expect(trace.runs).toMatchObject({ a: 1, b: 1, c: 2 });
    } finally {
      stop();
    }
  });

  it("refuses when something upstream changed, saying which step has nothing to reuse", async () => {
    const { env, trace, stop } = await setup();
    try {
      const first = await publish(env, chain());
      await run(env, first.id);
      const changedUpstream = await publish(env, chain({ a: { label: "different" } }), first.definitionId);
      const refused = await run(env, changedUpstream.id, { fromNodeId: "c" });
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.issues[0]).toContain('Step "b" has no earlier result to reuse');
        expect(refused.issues[0]).toContain("Run the whole pipeline first");
      }
      expect(trace.runs).toMatchObject({ a: 1, b: 1, c: 1 }); // nothing ran
      expect(await env.runsStore.queryRunsByProject("proj-1")).toHaveLength(1); // and no run was created
    } finally {
      stop();
    }
  });

  it("refuses when there is no earlier run at all, or the step isn't in the pipeline", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const none = await run(env, revision.id, { fromNodeId: "c" });
      expect(!none.ok && none.issues[0]).toContain('Step "b" has no earlier result');
      const unknown = await run(env, revision.id, { fromNodeId: "ghost" });
      expect(!unknown.ok && unknown.issues[0]).toContain("isn't in this pipeline");
    } finally {
      stop();
    }
  });

  it("refuses when the earlier result's outputs were removed", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      await run(env, revision.id);
      env.projectStore.removeAsset(trace.producedAsset.b, "proj-1");
      const refused = await run(env, revision.id, { fromNodeId: "c" });
      expect(!refused.ok && refused.issues[0]).toContain('Step "b" has no earlier result');
    } finally {
      stop();
    }
  });

  it("never reuses a step that failed last time", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      trace.failing.add("b");
      const failed = await run(env, revision.id);
      expect(failed.ok && failed.run.status).toBe("failed");
      trace.failing.clear();
      const refused = await run(env, revision.id, { fromNodeId: "c" });
      expect(!refused.ok && refused.issues[0]).toContain('Step "b" has no earlier result');
    } finally {
      stop();
    }
  });

  it("treats a different parameter value upstream as a change, and the same value as reusable", async () => {
    const { env, stop } = await setup();
    try {
      const threshold: PipelineParameter = { name: "label", type: "string", default: "one" };
      const graph = chain({ aBindings: { label: "label" } });
      const revision = await publish(env, graph, undefined, [threshold]);
      await run(env, revision.id, { parameterValues: { label: "two" } });

      const same = await run(env, revision.id, { fromNodeId: "c", parameterValues: { label: "two" } });
      expect(same.ok && same.run.status).toBe("succeeded");

      const different = await run(env, revision.id, { fromNodeId: "c", parameterValues: { label: "three" } });
      expect(!different.ok && different.issues[0]).toContain('Step "b" has no earlier result');
      const byDefault = await run(env, revision.id, { fromNodeId: "c" }); // default "one" was never run
      expect(byDefault.ok).toBe(false);
    } finally {
      stop();
    }
  });
});
