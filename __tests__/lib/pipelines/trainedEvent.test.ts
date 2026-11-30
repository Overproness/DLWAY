// A model trained by a pipeline step is counted as "model trained", once, through the real revision store, run coordinator and job runner. The training steps are stood in for by tiny fakes under
// the real operation ids: what is checked is when the coordinator counts, not the training. A step that kept no model, a step that failed, a step that is not a training step and a run that
// reused an earlier result are not counted.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ExecuteResult, OperationAdapter, PipelineNode } from "../../../lib/pipelines/types";

const tracked: { name: string; props: Record<string, unknown> }[] = [];
vi.mock("@/lib/analytics/track", () => ({ ANALYTICS_EVENT: "dlway:analytics", track: (name: string, props: Record<string, unknown> = {}) => void tracked.push({ name, props }) }));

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
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, registry, revisionStore, coordinator, runner, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** A stand-in for a step: it hands back a model unless `keepsModel` is off, or fails. */
function step(env: Env, operationId: string, options: { keepsModel?: boolean; fails?: boolean; cached?: boolean } = {}): OperationAdapter {
  const { keepsModel = true, fails = false, cached = false } = options;
  return {
    operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "model", kind: "ModelArtifact", required: false }, { name: "metrics", kind: "MetricSet", required: false }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: caps,
    ...(cached ? { cacheResult: true } : {}),
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      if (fails) return { ok: false, outputs: {}, diagnostics: [], reason: "no" };
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact" as never, name: ctx.nodeId, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      const kind = keepsModel ? "ModelArtifact" : "MetricSet";
      return { ok: true, outputs: { [keepsModel ? "model" : "metrics"]: { kind, projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
    },
  };
}

const node = (id: string, operationId: string): PipelineNode => ({ id, operationId, operationVersion: 1, config: { projectId: "proj-1" }, inputs: [], outputs: [] });

describe("pipeline training steps and the model_trained count", { timeout: 60_000 }, () => {
  let stop: () => void = () => {};
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    tracked.length = 0;
  });
  afterEach(() => {
    stop();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    const env = await freshEnv();
    env.registerPipelineStepJobHandler();
    stop = env.runner.startScheduler();
    return env;
  }

  async function run(env: Env, nodes: PipelineNode[], definitionId?: string, reuseResults = false) {
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId, name: "count", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id, reuseResults });
    if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    return { finished, definitionId: revision.definitionId };
  }

  const trained = () => tracked.filter((e) => e.name === "model_trained").map((e) => e.props);

  it("counts each kind of training step once, under the pipelines module", async () => {
    const env = await setup();
    const ids = ["ml.trainModelGraph", "ml.trainClassical", "ml.trainHead", "ml.fineTuneModel"];
    for (const id of ids) env.registry.registerOperationAdapter(step(env, id));
    const { finished } = await run(env, ids.map((id, i) => node(`n${i}`, id)));
    expect(finished.status).toBe("succeeded");
    expect(trained().map((p) => p.kind).sort()).toEqual(["classical", "fine-tune", "head", "neural"]);
    expect(trained().every((p) => p.module === "pipelines")).toBe(true);
  });

  it("does not count a step that kept no model, one that failed, or one that is not training", async () => {
    const env = await setup();
    env.registry.registerOperationAdapter(step(env, "ml.trainClassical", { keepsModel: false }));
    env.registry.registerOperationAdapter(step(env, "ml.trainHead", { fails: true }));
    env.registry.registerOperationAdapter(step(env, "test.model"));
    await run(env, [node("a", "ml.trainClassical"), node("b", "ml.trainHead"), node("c", "test.model")]);
    expect(trained()).toEqual([]);
  });

  it("does not count a result reused from an earlier run", async () => {
    const env = await setup();
    env.registry.registerOperationAdapter(step(env, "ml.trainModelGraph", { cached: true }));
    const first = await run(env, [node("n", "ml.trainModelGraph")], undefined, true);
    expect(trained()).toHaveLength(1);
    // The same definition again: the step's earlier result is used and nothing is trained.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await run(env, [node("n", "ml.trainModelGraph")], first.definitionId, true);
    expect(second.finished.status).toBe("succeeded");
    expect(trained()).toHaveLength(1);
  });
});
