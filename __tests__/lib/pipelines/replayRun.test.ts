// Replaying a finished run on the data it read: the source steps hand over what they produced then, everything else runs
// again. Through the real coordinator, with fake steps that count how often they run and record what they were handed.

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
  inputAsset: Record<string, string | undefined>;
  producedAsset: Record<string, string>;
  failing: Set<string>;
  seenParameters: unknown[];
}

function registerFakes(env: Env, trace: Trace) {
  const make = (operationId: string, inputs: boolean): OperationAdapter<{ projectId: string }> => ({
    operationId, operationVersion: 1, owningModule: "test",
    inputPorts: inputs ? [{ name: "in", kind: "ModelArtifact", required: true }] : [],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"], sideEffects: "writes-artifact", usesEngine: false, capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      trace.runs[ctx.nodeId] = (trace.runs[ctx.nodeId] ?? 0) + 1;
      trace.inputAsset[ctx.nodeId] = ctx.inputs.in?.assetId;
      trace.seenParameters.push(ctx.parameters);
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
  id, operationId, operationVersion: 1, config: { projectId: "proj-1", ...config }, inputs: operationId === "test.link" ? ["in"] : [], outputs: ["out"], ...(bindings ? { parameterBindings: bindings } : {}),
});
const edge = (s: string, t: string) => ({ sourceNodeId: s, sourcePort: "out", targetNodeId: t, targetPort: "in", kind: "data" as const });
/** a -> b -> c, and an unrelated x -> y: two sources (a and x). */
const chain = (bound = false) => ({ nodes: [node("a", "test.origin", { label: "a" }, bound ? { label: "tag" } : undefined), node("b", "test.link"), node("c", "test.link"), node("x", "test.origin"), node("y", "test.link")], edges: [edge("a", "b"), edge("b", "c"), edge("x", "y")] });
const tagParam: PipelineParameter[] = [{ name: "tag", type: "string", default: "first" }];

async function publish(env: Env, graph: ReturnType<typeof chain>, parameterSchema?: PipelineParameter[]) {
  return env.revisionStore.publishRevision({ projectId: "proj-1", name: "replay test", nodes: graph.nodes, edges: graph.edges, parameterSchema, requiredCapabilities: ["manualExecution"] });
}

async function start(env: Env, input: Parameters<Env["coordinator"]["startRun"]>[0]) {
  const started = await env.coordinator.startRun(input);
  if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message) };
  const run = await env.coordinator.awaitRunTerminal(started.runId);
  const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
  return { ok: true as const, run, nodeRun: (id: string) => nodeRuns.find((n) => n.nodeId === id)! };
}

describe("replaying a finished run", () => {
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
    const trace: Trace = { runs: {}, inputAsset: {}, producedAsset: {}, failing: new Set(), seenParameters: [] };
    registerFakes(env, trace);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, trace, stop };
  }

  it("runs everything but the sources again, on exactly what the sources produced the first time", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const first = await start(env, { projectId: "proj-1", revisionId: revision.id, reuseResults: false });
      if (!first.ok) throw new Error("first run");
      const firstA = trace.producedAsset.a;
      const firstX = trace.producedAsset.x;

      const replay = await start(env, { projectId: "proj-1", revisionId: revision.id, replayOfRunId: first.run.id });
      if (!replay.ok) throw new Error(replay.issues.join(" "));
      expect(replay.run.status).toBe("succeeded");
      // sources: not executed again, their original output handed on
      expect(trace.runs.a).toBe(1);
      expect(trace.runs.x).toBe(1);
      expect(replay.nodeRun("a").status).toBe("cached");
      expect(replay.nodeRun("a").errorMessage).toContain("a replay keeps its source data");
      // everything else: executed again, on the ORIGINAL source data
      expect([trace.runs.b, trace.runs.c, trace.runs.y]).toEqual([2, 2, 2]);
      expect(trace.inputAsset.b).toBe(firstA);
      expect(trace.inputAsset.y).toBe(firstX);
      expect(replay.nodeRun("b").status).toBe("succeeded");
      expect(trace.producedAsset.a).toBe(firstA); // nothing new was made by a source
      expect(replay.run.triggerContext).toMatchObject({ kind: "manual", replayOfRunId: first.run.id });

      // a plain run, by contrast, reads the sources afresh
      const plain = await start(env, { projectId: "proj-1", revisionId: revision.id, reuseResults: false });
      if (!plain.ok) throw new Error("plain run");
      expect(trace.runs.a).toBe(2);
      expect(trace.inputAsset.b).not.toBe(firstA);
    } finally {
      stop();
    }
  });

  it("uses the original run's parameter values, not whatever is asked for now", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain(true), tagParam);
      const first = await start(env, { projectId: "proj-1", revisionId: revision.id, parameterValues: { tag: "original" } });
      if (!first.ok) throw new Error("first run");
      trace.seenParameters.length = 0;
      const replay = await start(env, { projectId: "proj-1", revisionId: revision.id, replayOfRunId: first.run.id, parameterValues: { tag: "different" } });
      if (!replay.ok) throw new Error(replay.issues.join(" "));
      expect(replay.run.parameterValues).toEqual({ tag: "original" });
      expect(trace.seenParameters.length).toBeGreaterThan(0);
      expect(trace.seenParameters.every((p) => (p as { tag?: string }).tag === "original")).toBe(true);
    } finally {
      stop();
    }
  });

  it("is refused, naming the step, when what a source read has since been removed", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const first = await start(env, { projectId: "proj-1", revisionId: revision.id });
      if (!first.ok) throw new Error("first run");
      env.projectStore.removeAsset(trace.producedAsset.a, "proj-1");
      const runsBefore = (await env.runsStore.queryRunsByProject("proj-1")).length;
      const replay = await start(env, { projectId: "proj-1", revisionId: revision.id, replayOfRunId: first.run.id });
      expect(replay.ok).toBe(false);
      if (replay.ok) return;
      expect(replay.issues.join(" ")).toContain('What step "a" read in that run no longer exists');
      expect((await env.runsStore.queryRunsByProject("proj-1")).length).toBe(runsBefore); // no run row was created
      expect(trace.runs.b).toBe(1); // and nothing ran
    } finally {
      stop();
    }
  });

  it("is refused when a source produced nothing in that run, e.g. because it failed", async () => {
    const { env, trace, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      trace.failing.add("a");
      const failed = await start(env, { projectId: "proj-1", revisionId: revision.id });
      if (!failed.ok) throw new Error("first run");
      expect(failed.run.status).toBe("failed");
      const replay = await start(env, { projectId: "proj-1", revisionId: revision.id, replayOfRunId: failed.run.id });
      expect(replay.ok).toBe(false);
      if (!replay.ok) expect(replay.issues.join(" ")).toContain(`Step "a" didn't produce anything in that run`);
    } finally {
      stop();
    }
  });

  it("is refused for a run that is unknown, of another revision, can't be combined with a start step, or has no processing to replay", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const first = await start(env, { projectId: "proj-1", revisionId: revision.id });
      if (!first.ok) throw new Error("first run");
      const message = async (extra: Record<string, unknown>, revisionId = revision.id) => {
        const r = await start(env, { projectId: "proj-1", revisionId, ...extra } as never);
        return r.ok ? "(started)" : r.issues.join(" ");
      };
      expect(await message({ replayOfRunId: "no-such-run" })).toContain("wasn't found");
      expect(await message({ replayOfRunId: first.run.id, fromNodeId: "b" })).toContain("can't also start from a step");

      const other = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: revision.definitionId, name: "replay test", nodes: [...chain().nodes, node("z", "test.origin")], edges: chain().edges, requiredCapabilities: ["manualExecution"] });
      expect(await message({ replayOfRunId: first.run.id }, other.id)).toContain("different revision");

      const sourcesOnly = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "sources only", nodes: [node("a", "test.origin")], edges: [], requiredCapabilities: ["manualExecution"] });
      const only = await start(env, { projectId: "proj-1", revisionId: sourcesOnly.id });
      if (!only.ok) throw new Error("sources-only run");
      expect(await message({ replayOfRunId: only.run.id }, sourcesOnly.id)).toContain("nothing reads from another step");
    } finally {
      stop();
    }
  });

  it("is refused for a run that has not finished", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, chain());
      const first = await start(env, { projectId: "proj-1", revisionId: revision.id });
      if (!first.ok) throw new Error("first run");
      await env.runsStore.commitRunResult(first.run.id, first.run.fencingToken!, { status: "running" });
      const replay = await start(env, { projectId: "proj-1", revisionId: revision.id, replayOfRunId: first.run.id });
      expect(replay.ok).toBe(false);
      if (!replay.ok) expect(replay.issues.join(" ")).toContain("hasn't finished");
    } finally {
      stop();
    }
  });
});
