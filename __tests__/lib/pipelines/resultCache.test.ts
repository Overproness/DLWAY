// Step result caching, through the real coordinator with fake steps that count how often they run.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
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
  const cache = await import("../../../lib/pipelines/runtime/resultCache");
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, registry, revisionStore, coordinator, runsStore, cache, runner, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

interface Counters { source: number; step: number; plain: number }

/** A source that hands out whatever "version" the test says it currently is, and three steps: one that
 *  opts in to caching, one that doesn't, and one that always fails. */
function registerFakes(env: Env, counters: Counters, state: { version: string }) {
  const source: OperationAdapter<{ projectId: string }> = {
    operationId: "test.source", operationVersion: 1, owningModule: "test", inputPorts: [], outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false, capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      counters.source++;
      const asset = env.projectStore.getAsset(`src-${state.version}`, "proj-1") ?? env.projectStore.upsertAsset({ id: `src-${state.version}`, type: "modelArtifact", name: state.version, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
    },
  };
  const stepBase = {
    operationVersion: 1, owningModule: "test", inputPorts: [{ name: "in", kind: "ModelArtifact" as const, required: true }], outputPorts: [{ name: "out", kind: "ModelArtifact" as const, required: true }],
    requiredCapabilities: ["manualExecution" as const], sideEffects: "writes-artifact" as const, usesEngine: false, capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
  };
  const make = (counter: keyof Counters): OperationAdapter<{ projectId: string; label?: string }> => ({
    ...stepBase, operationId: counter === "step" ? "test.step" : "test.plain", cacheResult: counter === "step",
    execute: async (ctx): Promise<ExecuteResult> => {
      counters[counter]++;
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: `out-${counters[counter]}`, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } as ArtifactReference }, diagnostics: [] };
    },
  });
  env.registry.registerOperationAdapter(source);
  env.registry.registerOperationAdapter(make("step"));
  env.registry.registerOperationAdapter(make("plain"));
  env.registry.registerOperationAdapter({ ...stepBase, operationId: "test.fail", cacheResult: true, execute: async () => ({ ok: false, outputs: {}, diagnostics: [], reason: "boom" }) } as OperationAdapter<{ projectId: string }>);
}

const node = (id: string, operationId: string, config: Record<string, unknown> = {}, inputs: string[] = []): PipelineNode => ({ id, operationId, operationVersion: 1, config: { projectId: "proj-1", ...config }, inputs, outputs: ["out"] });
const edge = (s: string, t: string) => ({ sourceNodeId: s, sourcePort: "out", targetNodeId: t, targetPort: "in", kind: "data" as const });

async function publish(env: Env, nodes: PipelineNode[], edges: ReturnType<typeof edge>[], definitionId?: string) {
  return env.revisionStore.publishRevision({ projectId: "proj-1", definitionId, name: "cache test", nodes, edges, requiredCapabilities: ["manualExecution"] });
}

async function run(env: Env, revisionId: string, reuseResults?: boolean) {
  const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId, reuseResults });
  if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
  const finished = await env.coordinator.awaitRunTerminal(started.runId);
  const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
  return { run: finished, status: (id: string) => nodeRuns.find((n) => n.nodeId === id)?.status, nodeRun: (id: string) => nodeRuns.find((n) => n.nodeId === id)! };
}

describe("step result caching", () => {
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
    const counters: Counters = { source: 0, step: 0, plain: 0 };
    const state = { version: "v1" };
    registerFakes(env, counters, state);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, counters, state, stop };
  }

  it("reuses an unchanged step's result on the next run and does not run it again", async () => {
    const { env, counters, stop } = await setup();
    try {
      const revision = await publish(env, [node("s", "test.source"), node("c", "test.step", {}, ["in"])], [edge("s", "c")]);
      const first = await run(env, revision.id);
      expect(first.run.status).toBe("succeeded");
      expect(first.status("c")).toBe("succeeded");
      expect(counters).toMatchObject({ source: 1, step: 1 });
      await new Promise((r) => setTimeout(r, 30)); // the cache write is fire-and-forget

      const second = await run(env, revision.id);
      expect(second.run.status).toBe("succeeded");
      expect(second.status("c")).toBe("cached");
      expect(second.nodeRun("c").errorMessage).toContain("Reused the result");
      expect(second.nodeRun("c").outputCommitRefs).toEqual(first.nodeRun("c").outputCommitRefs);
      expect(counters).toMatchObject({ source: 2, step: 1 }); // the source still runs (it decides the input); the step doesn't
    } finally {
      stop();
    }
  });

  it("runs the step again when its settings change", async () => {
    const { env, counters, stop } = await setup();
    try {
      const nodesA = [node("s", "test.source"), node("c", "test.step", { label: "a" }, ["in"])];
      const revA = await publish(env, nodesA, [edge("s", "c")]);
      await run(env, revA.id);
      await new Promise((r) => setTimeout(r, 30));
      const nodesB = [node("s", "test.source"), node("c", "test.step", { label: "b" }, ["in"])];
      const revB = await publish(env, nodesB, [edge("s", "c")], revA.definitionId);
      const second = await run(env, revB.id);
      expect(second.status("c")).toBe("succeeded");
      expect(counters.step).toBe(2);
    } finally {
      stop();
    }
  });

  it("runs the step again when its input changed", async () => {
    const { env, counters, state, stop } = await setup();
    try {
      const revision = await publish(env, [node("s", "test.source"), node("c", "test.step", {}, ["in"])], [edge("s", "c")]);
      await run(env, revision.id);
      await new Promise((r) => setTimeout(r, 30));
      state.version = "v2"; // the source now produces a different artifact
      const second = await run(env, revision.id);
      expect(second.status("c")).toBe("succeeded");
      expect(counters.step).toBe(2);
    } finally {
      stop();
    }
  });

  it("runs every step when asked not to reuse results, and remembers the new result", async () => {
    const { env, counters, stop } = await setup();
    try {
      const revision = await publish(env, [node("s", "test.source"), node("c", "test.step", {}, ["in"])], [edge("s", "c")]);
      await run(env, revision.id);
      await new Promise((r) => setTimeout(r, 30));
      const forced = await run(env, revision.id, false);
      expect(forced.status("c")).toBe("succeeded");
      expect(counters.step).toBe(2);
      await new Promise((r) => setTimeout(r, 30));
      const after = await run(env, revision.id);
      expect(after.status("c")).toBe("cached");
      expect(after.nodeRun("c").outputCommitRefs).toEqual(forced.nodeRun("c").outputCommitRefs);
    } finally {
      stop();
    }
  });

  it("ignores a cached result whose output no longer exists", async () => {
    const { env, counters, stop } = await setup();
    try {
      const revision = await publish(env, [node("s", "test.source"), node("c", "test.step", {}, ["in"])], [edge("s", "c")]);
      const first = await run(env, revision.id);
      await new Promise((r) => setTimeout(r, 30));
      env.projectStore.removeAsset(first.nodeRun("c").outputCommitRefs[0].assetId!, "proj-1");
      const second = await run(env, revision.id);
      expect(second.status("c")).toBe("succeeded");
      expect(counters.step).toBe(2);
    } finally {
      stop();
    }
  });

  it("never caches a step that didn't opt in, or one that failed", async () => {
    const { env, counters, stop } = await setup();
    try {
      const revision = await publish(env, [node("s", "test.source"), node("p", "test.plain", {}, ["in"])], [edge("s", "p")]);
      await run(env, revision.id);
      await new Promise((r) => setTimeout(r, 30));
      const second = await run(env, revision.id);
      expect(second.status("p")).toBe("succeeded");
      expect(counters.plain).toBe(2);

      const failing = await publish(env, [node("s", "test.source"), node("f", "test.fail", {}, ["in"])], [edge("s", "f")]);
      const bad = await run(env, failing.id);
      expect(bad.status("f")).toBe("failed");
      expect(await env.cache.lookupCachedResult("proj-1", failing.definitionId, "f", "anything")).toBeNull();
    } finally {
      stop();
    }
  });

  it("keeps a copy of a pipeline from reusing the original's result", async () => {
    const { env, counters, stop } = await setup();
    try {
      const nodes = [node("s", "test.source"), node("c", "test.step", {}, ["in"])];
      const original = await publish(env, nodes, [edge("s", "c")]);
      await run(env, original.id);
      await new Promise((r) => setTimeout(r, 30));
      const copy = await publish(env, nodes, [edge("s", "c")], "pipelinedef_copy");
      expect(copy.definitionId).not.toBe(original.definitionId);
      const result = await run(env, copy.id);
      expect(result.status("c")).toBe("succeeded");
      expect(counters.step).toBe(2);
    } finally {
      stop();
    }
  });

  it("forgets a deleted pipeline's cached results", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, [node("s", "test.source"), node("c", "test.step", {}, ["in"])], [edge("s", "c")]);
      await run(env, revision.id);
      await new Promise((r) => setTimeout(r, 30));
      const { openStudioDb } = await import("../../../lib/idb/schema");
      const { getAll } = await import("../../../lib/idb/db");
      const cachedRows = async () => (await getAll<{ key: string }>(await openStudioDb(), "kv")).filter((r) => r.key.startsWith(`pipelineCache:proj-1:${revision.definitionId}:`));
      expect(await cachedRows()).toHaveLength(1);
      await env.revisionStore.deleteDefinition(revision.definitionId);
      expect(await cachedRows()).toEqual([]);
    } finally {
      stop();
    }
  });
});

describe("computeCacheKey", () => {
  const base = { definitionId: "d", node: node("c", "test.step", { a: 1, b: 2 }, ["in"]), inputs: { in: { kind: "ModelArtifact" as const, projectId: "proj-1", assetId: "x", versionId: "v1" } }, pinned: {}, pinnedIds: [] as string[] };

  it("is stable across key order, and changes with any input, setting, step or pinned graph", async () => {
    const { computeCacheKey } = await import("../../../lib/pipelines/runtime/resultCache");
    const key = await computeCacheKey(base);
    expect(await computeCacheKey({ ...base, node: node("c", "test.step", { b: 2, a: 1 }, ["in"]) })).toBe(key);
    expect(await computeCacheKey({ ...base, node: node("c", "test.step", { a: 1, b: 3 }, ["in"]) })).not.toBe(key);
    expect(await computeCacheKey({ ...base, inputs: { in: { ...base.inputs.in, versionId: "v2" } } })).not.toBe(key);
    expect(await computeCacheKey({ ...base, definitionId: "other" })).not.toBe(key);
    expect(await computeCacheKey({ ...base, node: node("other", "test.step", { a: 1, b: 2 }, ["in"]) })).not.toBe(key);
    const withGraph = await computeCacheKey({ ...base, pinned: { g1: { v: 1 } }, pinnedIds: ["g1"] });
    expect(withGraph).not.toBe(key);
    expect(await computeCacheKey({ ...base, pinned: { g1: { v: 2 } }, pinnedIds: ["g1"] })).not.toBe(withGraph);
    // A pinned graph this step doesn't read doesn't matter.
    expect(await computeCacheKey({ ...base, pinned: { unrelated: { v: 1 } }, pinnedIds: [] })).toBe(key);
  });
});
