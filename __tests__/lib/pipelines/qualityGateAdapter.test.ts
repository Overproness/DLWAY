// The quality gate through the real coordinator: a fake metrics source feeds the real ml.qualityGate
// adapter, whose decision gates a fake consumer. A rejection must leave the gate itself succeeded,
// withhold (skip) what depends on its decision, and end the run "gated" — not failed.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { classificationMetrics } from "../../../lib/ml/metrics";
import type { GateCondition } from "../../../lib/ml/qualityGate";
import type { ArtifactReference, ExecuteResult, OperationAdapter, PipelineNode } from "../../../lib/pipelines/types";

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

const CLASSES = ["a", "b"];
const cls = (correct: number, total = 10) => {
  const actual = Array.from({ length: total }, (_, i) => i % 2);
  return classificationMetrics(actual, actual.map((v, i) => (i < correct ? v : 1 - v)), CLASSES);
};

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
  return { projectStore, registry, revisionStore, coordinator, runsStore, runner, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const caps = { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false };

/** A source that "evaluated" a model: registers an evaluationRun asset carrying the given metrics. */
function metricsSource(env: Env, id: string, metrics: ReturnType<typeof cls>, extra: Record<string, unknown> = {}): OperationAdapter<{ projectId: string }> {
  return {
    operationId: id,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "metrics", kind: "MetricSet", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      const asset = env.projectStore.upsertAsset(
        { type: "evaluationRun", name: `eval ${id}`, status: "ready", module: "modelBuilder", inputs: [], metadata: { metrics, partition: "test", dataVersionId: "v1", ...extra } },
        ctx.config.projectId,
      )!;
      const ref: ArtifactReference = { kind: "MetricSet", projectId: ctx.config.projectId, assetId: asset.id };
      return { ok: true, outputs: { metrics: ref }, diagnostics: [] };
    },
  };
}

function consumer(calls: string[]): OperationAdapter<{ projectId: string }> {
  return {
    operationId: "test.consumer",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [{ name: "decision", kind: "Decision", required: true }],
    outputPorts: [],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      calls.push(ctx.nodeId);
      return { ok: true, outputs: {}, diagnostics: [] };
    },
  };
}

const node = (id: string, operationId: string, config: unknown, inputs: string[], outputs: string[]): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs, outputs });
const edge = (sourceNodeId: string, sourcePort: string, targetNodeId: string, targetPort: string) => ({ sourceNodeId, sourcePort, targetNodeId, targetPort, kind: "data" as const });
const threshold = (metric: string, op: GateCondition["op"], value: number): GateCondition => ({ metric, op, value, against: "threshold" });

async function runGraph(env: Env, nodes: PipelineNode[], edges: ReturnType<typeof edge>[]) {
  await env.projectStore.initProjectStore();
  env.projectStore.setActiveProjectId("proj-1");
  env.projectStore.ensureProject("proj-1", "proj-1");
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "gate test", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  try {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) return { started, run: null, nodeRuns: [], stop };
    const run = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { started, run, nodeRuns, stop };
  } finally {
    stop();
  }
}

describe("ml.qualityGate through the coordinator", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("approves: the decision is recorded, the dependant runs, and the run succeeds", async () => {
    const env = await freshEnv();
    const calls: string[] = [];
    env.registry.registerOperationAdapter(metricsSource(env, "test.metrics", cls(9)));
    env.registry.registerOperationAdapter(consumer(calls));
    const { run, nodeRuns } = await runGraph(
      env,
      [
        node("m", "test.metrics", { projectId: "proj-1" }, [], ["metrics"]),
        node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [threshold("accuracy", ">=", 0.8)] }, ["metrics"], ["decision"]),
        node("c", "test.consumer", { projectId: "proj-1" }, ["decision"], []),
      ],
      [edge("m", "metrics", "g", "metrics"), edge("g", "decision", "c", "decision")],
    );
    expect(run?.status).toBe("succeeded");
    expect(calls).toEqual(["c"]);
    expect(nodeRuns.find((n) => n.nodeId === "c")?.status).toBe("succeeded");

    const decision = env.projectStore.getProjectAssets("proj-1").find((a) => a.type === "gateDecision");
    expect(decision?.metadata.approved).toBe(true);
    expect(decision?.name).toContain("approved");
    expect(decision?.inputs.length).toBe(1); // the evaluation it judged
  });

  it("rejects: the gate succeeds, what depends on its decision is skipped, and the run ends gated", async () => {
    const env = await freshEnv();
    const calls: string[] = [];
    env.registry.registerOperationAdapter(metricsSource(env, "test.metrics", cls(5)));
    env.registry.registerOperationAdapter(consumer(calls));
    const { run, nodeRuns } = await runGraph(
      env,
      [
        node("m", "test.metrics", { projectId: "proj-1" }, [], ["metrics"]),
        node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [threshold("accuracy", ">=", 0.8)] }, ["metrics"], ["decision"]),
        node("c", "test.consumer", { projectId: "proj-1" }, ["decision"], []),
      ],
      [edge("m", "metrics", "g", "metrics"), edge("g", "decision", "c", "decision")],
    );
    expect(run?.status).toBe("gated");
    expect(run?.failureSummary).toContain("Quality gate rejected");
    expect(calls).toEqual([]); // withheld — never executed
    expect(nodeRuns.find((n) => n.nodeId === "g")?.status).toBe("succeeded");
    const withheld = nodeRuns.find((n) => n.nodeId === "c");
    expect(withheld?.status).toBe("skipped");
    expect(withheld?.errorMessage).toContain("Withheld");

    const decision = env.projectStore.getProjectAssets("proj-1").find((a) => a.type === "gateDecision");
    expect(decision?.metadata.approved).toBe(false);
    expect((decision?.metadata.results as { passed: boolean }[])[0].passed).toBe(false);
  });

  it("propagates a skip through every step downstream of the withheld one, but not to unrelated branches", async () => {
    const env = await freshEnv();
    const calls: string[] = [];
    env.registry.registerOperationAdapter(metricsSource(env, "test.metrics", cls(5)));
    env.registry.registerOperationAdapter(consumer(calls));
    env.registry.registerOperationAdapter({ ...consumer(calls), operationId: "test.consumer2", inputPorts: [{ name: "decision", kind: "Decision", required: true }] });
    // "free" has no dependency on the gate at all.
    env.registry.registerOperationAdapter({ ...metricsSource(env, "test.free", cls(10)), outputPorts: [{ name: "metrics", kind: "MetricSet", required: true }] });
    const { run, nodeRuns } = await runGraph(
      env,
      [
        node("m", "test.metrics", { projectId: "proj-1" }, [], ["metrics"]),
        node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [threshold("accuracy", ">=", 0.8)] }, ["metrics"], ["decision"]),
        node("c", "test.consumer", { projectId: "proj-1" }, ["decision"], []),
        node("free", "test.free", { projectId: "proj-1" }, [], ["metrics"]),
      ],
      [edge("m", "metrics", "g", "metrics"), edge("g", "decision", "c", "decision")],
    );
    expect(run?.status).toBe("gated");
    expect(nodeRuns.find((n) => n.nodeId === "free")?.status).toBe("succeeded");
    expect(nodeRuns.find((n) => n.nodeId === "c")?.status).toBe("skipped");
  });

  it("refuses a baseline condition when no baseline is connected, before anything runs", async () => {
    const env = await freshEnv();
    env.registry.registerOperationAdapter(metricsSource(env, "test.metrics", cls(9)));
    const { started, nodeRuns } = await runGraph(
      env,
      [
        node("m", "test.metrics", { projectId: "proj-1" }, [], ["metrics"]),
        node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [{ metric: "accuracy", op: ">=", value: 0, against: "baseline" }] }, ["metrics"], ["decision"]),
      ],
      [edge("m", "metrics", "g", "metrics")],
    );
    expect(started.ok).toBe(false);
    if (started.ok) return;
    expect(started.issues.some((i) => i.message.includes("baseline"))).toBe(true);
    expect(nodeRuns).toEqual([]);
  });

  it("compares with a connected baseline evaluation", async () => {
    const env = await freshEnv();
    env.registry.registerOperationAdapter(metricsSource(env, "test.metrics", cls(9)));
    env.registry.registerOperationAdapter(metricsSource(env, "test.baseline", cls(6)));
    const { run } = await runGraph(
      env,
      [
        node("m", "test.metrics", { projectId: "proj-1" }, [], ["metrics"]),
        node("b", "test.baseline", { projectId: "proj-1" }, [], ["metrics"]),
        node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [{ metric: "accuracy", op: ">=", value: 0.2, against: "baseline" }] }, ["metrics", "baseline"], ["decision"]),
      ],
      [edge("m", "metrics", "g", "metrics"), edge("b", "metrics", "g", "baseline")],
    );
    expect(run?.status).toBe("succeeded");
    const decision = env.projectStore.getProjectAssets("proj-1").find((a) => a.type === "gateDecision");
    expect(decision?.metadata.approved).toBe(true);
    expect(decision?.inputs.length).toBe(2);
  });

  it("a rejected gate whose evaluation has no metrics fails the step instead of approving", async () => {
    const env = await freshEnv();
    env.registry.registerOperationAdapter({
      ...metricsSource(env, "test.empty", cls(9)),
      execute: async (ctx): Promise<ExecuteResult> => {
        const projectId = (ctx.config as { projectId: string }).projectId;
        const asset = env.projectStore.upsertAsset({ type: "evaluationRun", name: "empty", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, projectId)!;
        return { ok: true, outputs: { metrics: { kind: "MetricSet", projectId, assetId: asset.id } }, diagnostics: [] };
      },
    });
    // The mocked project store shares state across this file's tests, so count rather than assume none.
    const decisionsBefore = env.projectStore.getProjectAssets("proj-1").filter((a) => a.type === "gateDecision").length;
    const { run, nodeRuns } = await runGraph(
      env,
      [
        node("m", "test.empty", { projectId: "proj-1" }, [], ["metrics"]),
        node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [threshold("accuracy", ">=", 0)] }, ["metrics"], ["decision"]),
      ],
      [edge("m", "metrics", "g", "metrics")],
    );
    expect(run?.status).toBe("failed");
    expect(nodeRuns.find((n) => n.nodeId === "g")?.errorMessage).toContain("no metrics");
    expect(env.projectStore.getProjectAssets("proj-1").filter((a) => a.type === "gateDecision").length).toBe(decisionsBefore);
  });
});
