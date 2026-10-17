// Champion / challenger through the real coordinator: a fake training step makes a model asset and a fake evaluation step scores it, the real quality gate judges the evaluation against the
// champion's (as a baseline), and the real ml.promoteModel step acts on the verdict. A model that wins becomes the champion and the old one is retired; one that loses leaves the champion alone and
// the run ends "gated".

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { classificationMetrics } from "../../../lib/ml/metrics";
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
  const champion = await import("../../../lib/ml/champion");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  return { projectStore, registry, revisionStore, coordinator, runsStore, runner, champion, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const caps = { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false };

/** A step that "trained" a model and "evaluated" it: it makes the model asset and the evaluation of it, and hands on both. */
function trainedModel(env: Env): OperationAdapter<{ projectId: string; name: string; correct: number }> {
  return {
    operationId: "test.trained",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [
      { name: "model", kind: "ModelArtifact", required: true },
      { name: "metrics", kind: "MetricSet", required: true },
    ],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      const { projectId, name, correct } = ctx.config;
      const model = env.projectStore.upsertAsset({ type: "modelArtifact", name, status: "ready", module: "modelBuilder", inputs: [], metadata: { taskType: "classification" } }, projectId)!;
      const evaluation = env.projectStore.upsertAsset(
        { type: "evaluationRun", name: `eval ${name}`, status: "ready", module: "modelBuilder", inputs: [model.id], metadata: { metrics: cls(correct), partition: "test", dataVersionId: "v1", modelAssetId: model.id } },
        projectId,
      )!;
      const modelRef: ArtifactReference = { kind: "ModelArtifact", projectId, assetId: model.id };
      const metricsRef: ArtifactReference = { kind: "MetricSet", projectId, assetId: evaluation.id };
      return { ok: true, outputs: { model: modelRef, metrics: metricsRef }, diagnostics: [] };
    },
  };
}

/** The champion's own evaluation, handed to the gate as its baseline. */
function championEvaluation(env: Env): OperationAdapter<{ projectId: string; slot: string }> {
  return {
    operationId: "test.championEval",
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
      const { projectId, slot } = ctx.config;
      const champion = env.champion.championOf(projectId, slot);
      const evaluation = env.projectStore.getProjectAssets(projectId).find((a) => a.type === "evaluationRun" && a.metadata.modelAssetId === champion?.id);
      if (!evaluation) return { ok: false, outputs: {}, diagnostics: [], reason: "There is no champion to compare with." };
      return { ok: true, outputs: { metrics: { kind: "MetricSet", projectId, assetId: evaluation.id } }, diagnostics: [] };
    },
  };
}

const node = (id: string, operationId: string, config: unknown, inputs: string[], outputs: string[]): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs, outputs });
const edge = (sourceNodeId: string, sourcePort: string, targetNodeId: string, targetPort: string) => ({ sourceNodeId, sourcePort, targetNodeId, targetPort, kind: "data" as const });

async function runGraph(env: Env, nodes: PipelineNode[], edges: ReturnType<typeof edge>[]) {
  await env.projectStore.initProjectStore();
  env.projectStore.setActiveProjectId("proj-1");
  env.projectStore.ensureProject("proj-1", "proj-1");
  const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "promote test", nodes, edges, requiredCapabilities: ["manualExecution"] });
  env.registerPipelineStepJobHandler();
  const stop = env.runner.startScheduler();
  try {
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const run = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    return { run, nodeRuns };
  } finally {
    stop();
  }
}

describe("ml.promoteModel through the coordinator", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("the first approved model becomes the champion; a better one replaces it; a worse one leaves it alone and the run is gated", async () => {
    const env = await freshEnv();
    env.registry.registerOperationAdapter(trainedModel(env));
    env.registry.registerOperationAdapter(championEvaluation(env));
    const challenge = (name: string, correct: number, againstChampion: boolean) =>
      runGraph(
        env,
        [
          node("t", "test.trained", { projectId: "proj-1", name, correct }, [], ["model", "metrics"]),
          ...(againstChampion ? [node("c", "test.championEval", { projectId: "proj-1", slot: "churn" }, [], ["metrics"])] : []),
          node("g", "ml.qualityGate", { projectId: "proj-1", conditions: [againstChampion ? { metric: "accuracy", op: ">", value: 0, against: "baseline" } : { metric: "accuracy", op: ">=", value: 0.6, against: "threshold" }] }, againstChampion ? ["metrics", "baseline"] : ["metrics"], ["decision"]),
          node("p", "ml.promoteModel", { projectId: "proj-1", slot: "churn" }, ["model", "decision"], ["model"]),
        ],
        [edge("t", "model", "p", "model"), edge("t", "metrics", "g", "metrics"), edge("g", "decision", "p", "decision"), ...(againstChampion ? [edge("c", "metrics", "g", "baseline")] : [])],
      );
    const nameOf = (id: string | undefined): string | undefined => (id ? env.projectStore.getAsset(id, "proj-1")?.name : undefined);

    // 1. No champion yet: a model that clears the bar is the first.
    const first = await challenge("model v1", 7, false);
    expect(first.run?.status).toBe("succeeded");
    expect(nameOf(env.champion.championOf("proj-1", "churn")?.id)).toBe("model v1");

    // 2. A better challenger beats the champion on the same rows and replaces it; the old one is retired with a pointer to the new.
    const second = await challenge("model v2", 9, true);
    expect(second.run?.status).toBe("succeeded");
    expect(nameOf(env.champion.championOf("proj-1", "churn")?.id)).toBe("model v2");
    const v1 = env.projectStore.getProjectAssets("proj-1").find((a) => a.name === "model v1")!;
    expect(env.champion.stageOf(v1)).toBe("retired");
    expect(nameOf(v1.metadata.replacedBy as string)).toBe("model v2");
    const v2 = env.projectStore.getProjectAssets("proj-1").find((a) => a.name === "model v2")!;
    expect(v2.metadata.replaced).toBe(v1.id);
    expect((v2.metadata.stageHistory as { note: string }[]).at(-1)?.note).toContain("Promoted over");

    // 3. A worse challenger is rejected by the gate: the promotion step is withheld, so the champion stays and the run ends gated.
    const third = await challenge("model v3", 5, true);
    expect(third.run?.status).toBe("gated");
    expect(nameOf(env.champion.championOf("proj-1", "churn")?.id)).toBe("model v2");
    const v3 = env.projectStore.getProjectAssets("proj-1").find((a) => a.name === "model v3")!;
    expect(env.champion.stageOf(v3)).toBeNull();
    expect(third.nodeRuns.find((n) => n.nodeId === "p")?.status).toBe("skipped");

    // Used directly, a rejection keeps the champion and records the model as a challenger.
    expect(env.champion.promote("proj-1", v3.id, "churn", { approved: false, summary: "worse" }).result).toBe("kept");
    expect(env.champion.stageOf(env.projectStore.getAsset(v3.id, "proj-1"))).toBe("challenger");
    // The slot's history lists the champion first.
    expect(env.champion.slotHistory("proj-1", "churn").map((a) => [a.name, env.champion.stageOf(a)])).toEqual([["model v2", "champion"], ["model v3", "challenger"], ["model v1", "retired"]]);
  });

  it("promoting a model that is already the champion changes nothing, and a slot is needed", async () => {
    const env = await freshEnv();
    await env.projectStore.initProjectStore();
    env.projectStore.setActiveProjectId("proj-1");
    env.projectStore.ensureProject("proj-1", "proj-1");
    const model = env.projectStore.upsertAsset({ type: "modelArtifact", name: "solo", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    expect(env.champion.promote("proj-1", model.id, "price", { approved: true }).result).toBe("first");
    const again = env.champion.promote("proj-1", model.id, "price", { approved: true });
    expect(again.result).toBe("kept");
    expect(again.message).toContain("already the champion");
    expect(env.champion.slotHistory("proj-1", "price")).toHaveLength(1);
    const adapter = env.registry.getOperationAdapter("ml.promoteModel")!;
    const bad = await adapter.validate({ projectId: "proj-1", slot: "  " });
    expect(bad.ok).toBe(false);
  });
});
