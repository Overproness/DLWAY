// A pipeline that runs another pipeline (plan §7: "Nested pipelines"), through the real revision store, coordinator and
// job runner with tiny fake steps. The promises: the nested pipeline's published version runs as an ordinary run of its own;
// the values given become its parameters and one of its results can be handed on; its failure, gate and cancellation carry
// up; a pipeline can't run itself; waiting for it never holds a job slot (no deadlock even with a single slot); and a
// re-run from a later step never reuses a result that came from another pipeline.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ExecuteResult, OperationAdapter, PipelineEdge, PipelineNode, PipelineParameter, PipelineRun } from "../../../lib/pipelines/types";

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

interface Log {
  /** The `label` each work step ran with, in order. */
  labels: string[];
}

/** A step with no inputs that records the label it ran with, and can fail, be gated, or hang until cancelled. */
function registerWork(env: Env, log: Log) {
  const adapter: OperationAdapter<{ projectId: string; label: string; mode?: "ok" | "fail" | "gate" | "hang" }> = {
    operationId: "test.work",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: { ...caps, cancellation: true },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      const { label, mode } = ctx.config;
      log.labels.push(label);
      if (mode === "hang") {
        await new Promise<void>((resolve) => ctx.cancellationSignal?.addEventListener("abort", () => resolve(), { once: true }));
        return { ok: false, outputs: {}, diagnostics: [], reason: "stopped" };
      }
      if (mode === "fail") return { ok: false, outputs: {}, diagnostics: [], reason: "the work failed" };
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: label, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      const out = { kind: "ModelArtifact" as const, projectId: ctx.projectId, assetId: asset.id, label };
      return mode === "gate" ? { ok: true, outputs: { out }, diagnostics: [], gate: { approved: false, message: "not good enough" } } : { ok: true, outputs: { out }, diagnostics: [] };
    },
  };
  env.registry.registerOperationAdapter(adapter as OperationAdapter);

  const use: OperationAdapter = {
    operationId: "test.use",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [{ name: "in", kind: "ModelArtifact", required: true }],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: false }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "read-only",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      log.labels.push(`use:${ctx.inputs.in.label ?? "?"}`);
      return { ok: true, outputs: { out: ctx.inputs.in }, diagnostics: [] };
    },
  };
  env.registry.registerOperationAdapter(use);
}

const node = (id: string, operationId: string, config: Record<string, unknown> = {}, extra: Partial<PipelineNode> = {}): PipelineNode => ({
  id,
  operationId,
  operationVersion: 1,
  config: { projectId: "proj-1", ...config },
  inputs: [],
  outputs: [],
  ...extra,
});
const edge = (from: string, fromPort: string, to: string, toPort: string): PipelineEdge => ({ sourceNodeId: from, sourcePort: fromPort, targetNodeId: to, targetPort: toPort, kind: "data" });
const labelParam: PipelineParameter = { name: "label", type: "string", default: "child-default" };

describe("nested pipelines", () => {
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
    const log: Log = { labels: [] };
    registerWork(env, log);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, log, stop };
  }

  /** Publishes a one-step pipeline whose step's label is its "label" parameter. */
  async function publishChild(env: Env, name: string, mode: "ok" | "fail" | "gate" | "hang" = "ok", definitionId?: string) {
    return env.revisionStore.publishRevision({
      projectId: "proj-1",
      definitionId,
      name,
      nodes: [node("work", "test.work", { label: "unset", mode }, { parameterBindings: { label: "label" } })],
      edges: [],
      parameterSchema: [labelParam],
      requiredCapabilities: ["manualExecution"],
    });
  }

  const runNode = (pipelineId: string, extra: Record<string, unknown> = {}) => node("nest", "pipeline.run", { pipelineId, ...extra });

  async function runParent(env: Env, nodes: PipelineNode[], edges: PipelineEdge[] = [], definitionId?: string, options: { fromNodeId?: string } = {}) {
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId, name: "Parent", nodes, edges, requiredCapabilities: ["manualExecution"] });
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id, reuseResults: false, fromNodeId: options.fromNodeId });
    if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message), revision };
    const run = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { ok: true as const, run, of: (id: string) => nodeRuns.find((n) => n.nodeId === id)!, revision };
  }

  const runsOf = async (env: Env, definitionId: string) => (await env.runsStore.queryRunsByProject("proj-1")).filter((r) => r.definitionId === definitionId);

  it("runs the published version of another pipeline as an ordinary run of its own", async () => {
    const { env, log, stop } = await setup();
    try {
      const child = await publishChild(env, "Child");
      const parent = await runParent(env, [runNode(child.definitionId)]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      expect(parent.run.status).toBe("succeeded");
      expect(log.labels).toEqual(["child-default"]); // the child's own default for its parameter
      expect(parent.of("nest").note).toBe('Ran "Child": succeeded.');

      const childRuns = await runsOf(env, child.definitionId);
      expect(childRuns).toHaveLength(1);
      expect(childRuns[0].status).toBe("succeeded");
      expect(childRuns[0].triggerContext).toMatchObject({ kind: "nested", parentRunId: parent.run.id, parentNodeId: "nest", parentName: "Parent", ancestors: [parent.run.definitionId] });
    } finally {
      stop();
    }
  });

  it("gives the nested pipeline the parameter values set on the step", async () => {
    const { env, log, stop } = await setup();
    try {
      const child = await publishChild(env, "Child");
      const parent = await runParent(env, [runNode(child.definitionId, { parameterValues: { label: "from the parent" } })]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      expect(log.labels).toEqual(["from the parent"]);
      expect((await runsOf(env, child.definitionId))[0].parameterValues).toEqual({ label: "from the parent" });
    } finally {
      stop();
    }
  });

  it("can take a value from the parent's own parameter", async () => {
    const { env, log, stop } = await setup();
    try {
      const child = await publishChild(env, "Child");
      const revision = await env.revisionStore.publishRevision({
        projectId: "proj-1",
        name: "Parent",
        nodes: [{ ...runNode(child.definitionId, { parameterValues: { label: "unset" } }), parameterBindings: { "parameterValues.label": "which" } }],
        edges: [],
        parameterSchema: [{ name: "which", type: "string", default: "the-default" }],
        requiredCapabilities: ["manualExecution"],
      });
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id, parameterValues: { which: "chosen at run time" } });
      if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
      await env.coordinator.awaitRunTerminal(started.runId);
      expect(log.labels).toEqual(["chosen at run time"]);
    } finally {
      stop();
    }
  });

  it("hands one of the nested pipeline's results on to the next step", async () => {
    const { env, log, stop } = await setup();
    try {
      const child = await publishChild(env, "Child");
      const nodes = [runNode(child.definitionId, { parameterValues: { label: "result-x" }, resultStepId: "work", resultPort: "out" }), node("use", "test.use")];
      const parent = await runParent(env, nodes, [edge("nest", "result", "use", "in")]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      expect(parent.run.status).toBe("succeeded");
      expect(log.labels).toEqual(["result-x", "use:result-x"]);
      expect(parent.of("nest").outputsByPort?.result).toMatchObject({ kind: "ModelArtifact", label: "result-x" });
    } finally {
      stop();
    }
  });

  it("fails, with the nested pipeline's reason, when the nested run fails", async () => {
    const { env, stop } = await setup();
    try {
      const child = await publishChild(env, "Broken", "fail");
      const parent = await runParent(env, [runNode(child.definitionId)]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      expect(parent.run.status).toBe("failed");
      expect(parent.of("nest").status).toBe("failed");
      expect(parent.of("nest").errorMessage).toContain('"Broken" failed');
      expect(parent.of("nest").errorMessage).toContain("the work failed");
      expect((await runsOf(env, child.definitionId))[0].status).toBe("failed");
    } finally {
      stop();
    }
  });

  it("carries a nested quality gate up: the parent is gated and what depends on the step is withheld", async () => {
    const { env, log, stop } = await setup();
    try {
      const child = await publishChild(env, "Gated", "gate");
      const nodes = [runNode(child.definitionId, { resultStepId: "work", resultPort: "out" }), node("use", "test.use")];
      const parent = await runParent(env, nodes, [edge("nest", "result", "use", "in")]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      expect(parent.run.status).toBe("gated");
      expect(parent.of("nest").status).toBe("succeeded");
      expect(parent.of("nest").note).toContain('"Gated" was gated');
      expect(parent.of("use").status).toBe("skipped");
      expect(log.labels).not.toContain("use:child-default");
    } finally {
      stop();
    }
  });

  it("refuses to start when the pipeline has no published version, doesn't exist, or the values don't fit", async () => {
    const { env, stop } = await setup();
    try {
      const draftOnly = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "Unpublished", nodes: [], edges: [], layout: {} });
      const unpublished = await runParent(env, [runNode(draftOnly.id)]);
      expect(unpublished.ok).toBe(false);
      if (!unpublished.ok) expect(unpublished.issues.join(" ")).toContain('"Unpublished" has no published version');

      const missing = await runParent(env, [runNode("pipelinedef_nowhere")]);
      expect(missing.ok).toBe(false);
      if (!missing.ok) expect(missing.issues.join(" ")).toContain("isn't in this project");

      const child = await publishChild(env, "Strict");
      const wrong = await runParent(env, [runNode(child.definitionId, { parameterValues: { nope: 1 } })]);
      expect(wrong.ok).toBe(false);
      if (!wrong.ok) expect(wrong.issues.join(" ")).toContain('"Strict"');

      const noStep = await runParent(env, [runNode(child.definitionId, { resultStepId: "ghost", resultPort: "out" })]);
      expect(noStep.ok).toBe(false);
      if (!noStep.ok) expect(noStep.issues.join(" ")).toContain('has no step "ghost"');
      const noPort = await runParent(env, [runNode(child.definitionId, { resultStepId: "work", resultPort: "nope" })]);
      expect(noPort.ok).toBe(false);
      if (!noPort.ok) expect(noPort.issues.join(" ")).toContain('has no output "nope"');
    } finally {
      stop();
    }
  });

  it("won't run itself, directly, or through another pipeline", async () => {
    const { env, stop } = await setup();
    try {
      // A pipeline that runs itself: publish it, then republish with a step pointing at its own id.
      const selfDraft = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "Self", nodes: [node("w", "test.work", { label: "x", mode: "ok" })], edges: [], requiredCapabilities: ["manualExecution"] });
      const self = await runParent(env, [runNode(selfDraft.definitionId)], [], selfDraft.definitionId);
      if (!self.ok) throw new Error(self.issues.join("; "));
      expect(self.run.status).toBe("failed");
      expect(self.of("nest").errorMessage).toContain("can't run itself");

      // A runs B and B runs A.
      const a = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "A", nodes: [node("w", "test.work", { label: "a", mode: "ok" })], edges: [], requiredCapabilities: ["manualExecution"] });
      const b = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "B", nodes: [runNode(a.definitionId)], edges: [], requiredCapabilities: ["manualExecution"] });
      const looped = await runParent(env, [runNode(b.definitionId)], [], a.definitionId);
      if (!looped.ok) throw new Error(looped.issues.join("; "));
      expect(looped.run.status).toBe("failed");
      expect(looped.of("nest").errorMessage).toContain('"B" failed');
      expect(looped.of("nest").errorMessage).toContain("can't run itself, directly or through others");
    } finally {
      stop();
    }
  });

  it("stops at three levels: a pipeline that runs one that runs one that runs one is refused", async () => {
    const { env, log, stop } = await setup();
    try {
      const p4 = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "P4", nodes: [node("w", "test.work", { label: "p4", mode: "ok" })], edges: [], requiredCapabilities: ["manualExecution"] });
      const p3 = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "P3", nodes: [runNode(p4.definitionId)], edges: [], requiredCapabilities: ["manualExecution"] });
      const p2 = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "P2", nodes: [runNode(p3.definitionId)], edges: [], requiredCapabilities: ["manualExecution"] });
      const p1 = await runParent(env, [runNode(p2.definitionId)]);
      if (!p1.ok) throw new Error(p1.issues.join("; "));
      expect(p1.run.status).toBe("failed");
      expect(p1.of("nest").errorMessage).toContain("nested at most 3 deep");
      expect(log.labels).not.toContain("p4"); // the fourth level never ran
    } finally {
      stop();
    }
  });

  it("does not hold a job slot while it waits. The nested run completes even with a single slot", async () => {
    const { env, log, stop } = await setup();
    try {
      env.runner.setMaxConcurrentJobs(1);
      const child = await publishChild(env, "Child");
      const parent = await runParent(env, [runNode(child.definitionId, { parameterValues: { label: "one slot" } })]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      expect(parent.run.status).toBe("succeeded");
      expect(log.labels).toEqual(["one slot"]);
    } finally {
      stop();
    }
  });

  it("cancelling the parent cancels the nested run too", async () => {
    const { env, stop } = await setup();
    try {
      const child = await publishChild(env, "Slow", "hang");
      const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "Parent", nodes: [runNode(child.definitionId)], edges: [], requiredCapabilities: ["manualExecution"] });
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error("did not start");
      await vi.waitFor(async () => expect((await runsOf(env, child.definitionId))[0]?.status).toBe("running"));
      env.coordinator.cancelRun(started.runId);
      const parent = await env.coordinator.awaitRunTerminal(started.runId);
      expect(parent.status).toBe("cancelled");
      const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "nest")!.status).toBe("cancelled");
      await vi.waitFor(async () => expect((await runsOf(env, child.definitionId))[0].status).toBe("cancelled"));
    } finally {
      stop();
    }
  });

  it("never reuses, in a re-run from a later step, a result that came from another pipeline", async () => {
    const { env, stop } = await setup();
    try {
      const child = await publishChild(env, "Child");
      const nodes = [runNode(child.definitionId, { resultStepId: "work", resultPort: "out" }), node("use", "test.use")];
      const edges = [edge("nest", "result", "use", "in")];
      const first = await runParent(env, nodes, edges);
      if (!first.ok) throw new Error(first.issues.join("; "));
      expect(first.run.status).toBe("succeeded");

      const again = await runParent(env, nodes, edges, first.revision.definitionId, { fromNodeId: "use" });
      expect(again.ok).toBe(false);
      if (!again.ok) expect(again.issues.join(" ")).toContain("runs another pipeline");
    } finally {
      stop();
    }
  });

  it("is refused before it runs when nothing is chosen", async () => {
    const { env, stop } = await setup();
    try {
      const result = await runParent(env, [runNode("")]);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues.join(" ")).toContain("Pick the pipeline to run");
    } finally {
      stop();
    }
  });

  it("marks the nested run as run by another pipeline, in its own record", async () => {
    const { env, stop } = await setup();
    try {
      const child = await publishChild(env, "Child");
      const parent = await runParent(env, [runNode(child.definitionId)]);
      if (!parent.ok) throw new Error(parent.issues.join("; "));
      const { nestedTriggerOf } = await import("../../../lib/pipelines/adapters/runPipelineAdapter");
      const nested = nestedTriggerOf((await runsOf(env, child.definitionId))[0] as PipelineRun);
      expect(nested).toMatchObject({ parentName: "Parent", parentNodeId: "nest" });
      expect(nestedTriggerOf(parent.run)).toBeNull(); // a manual run isn't nested
    } finally {
      stop();
    }
  });
});
