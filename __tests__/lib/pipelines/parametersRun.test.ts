// Parameters through the real revision store and run coordinator, with a fake step that records the
// settings it actually received. What matters: a run gets its own values, the published revision is
// never changed, bad values stop the run before anything starts, and parameters are part of a
// pipeline's identity (a change is a new revision).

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

interface TunedConfig {
  projectId: string;
  threshold: number;
  label: string;
  nested: { limit: number };
}

/** A step with no inputs that records the settings it ran with, and how many times it ran. */
function registerTuned(env: Env, seen: TunedConfig[], options: { cache?: boolean } = {}) {
  const adapter: OperationAdapter<TunedConfig> = {
    operationId: "test.tuned",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "out", kind: "ModelArtifact", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    cacheResult: options.cache,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      seen.push(structuredClone(ctx.config));
      const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: `out-${seen.length}`, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
      return { ok: true, outputs: { out: { kind: "ModelArtifact", projectId: ctx.projectId, assetId: asset.id } }, diagnostics: [] };
    },
  };
  env.registry.registerOperationAdapter(adapter as OperationAdapter);
}

const tuned = (bindings?: Record<string, string>): PipelineNode => ({
  id: "t",
  operationId: "test.tuned",
  operationVersion: 1,
  config: { projectId: "proj-1", threshold: 0.1, label: "base", nested: { limit: 5 } },
  inputs: [],
  outputs: ["out"],
  ...(bindings ? { parameterBindings: bindings } : {}),
});

const threshold: PipelineParameter = { name: "threshold", type: "number", default: 0.5, min: 0, max: 1 };
const label: PipelineParameter = { name: "label", type: "string", default: "from-default" };
const limit: PipelineParameter = { name: "limit", type: "number", default: 10, integer: true, min: 1 };
const BINDINGS = { threshold: "threshold", label: "label", "nested.limit": "limit" };

/** `bindings` null = a step with none (undefined would take the default). */
function publish(env: Env, parameterSchema: PipelineParameter[] | undefined, bindings: Record<string, string> | null = BINDINGS, definitionId?: string) {
  return env.revisionStore.publishRevision({ projectId: "proj-1", definitionId, name: "param test", nodes: [tuned(bindings ?? undefined)], edges: [], parameterSchema, requiredCapabilities: ["manualExecution"] });
}

async function start(env: Env, revisionId: string, parameterValues?: Record<string, unknown>) {
  const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId, parameterValues });
  if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message) };
  const run = await env.coordinator.awaitRunTerminal(started.runId);
  return { ok: true as const, run };
}

describe("running a pipeline with parameters", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(options: { cache?: boolean } = {}) {
    const env = await freshEnv();
    const seen: TunedConfig[] = [];
    registerTuned(env, seen, options);
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, seen, stop };
  }

  it("uses each parameter's default when the run says nothing, and records the values it used", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env, [threshold, label, limit]);
      const result = await start(env, revision.id);
      expect(result.ok && result.run.status).toBe("succeeded");
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ threshold: 0.5, label: "from-default", nested: { limit: 10 } });
      expect(result.ok && result.run.parameterValues).toEqual({ label: "from-default", limit: 10, threshold: 0.5 });
    } finally {
      stop();
    }
  });

  it("gives a run its own values, and never changes the published revision", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env, [threshold, label, limit]);
      const result = await start(env, revision.id, { threshold: "0.9", limit: 3 });
      expect(seen[0]).toMatchObject({ threshold: 0.9, label: "from-default", nested: { limit: 3 } });
      expect(result.ok && result.run.parameterValues).toEqual({ label: "from-default", limit: 3, threshold: 0.9 });

      // The revision still holds the settings it was published with, and the next run starts from defaults again.
      const stored = await env.revisionStore.getRevision(revision.id);
      expect(stored!.nodes[0].config).toMatchObject({ threshold: 0.1, label: "base", nested: { limit: 5 } });
      await start(env, revision.id);
      expect(seen[1]).toMatchObject({ threshold: 0.5, nested: { limit: 10 } });
    } finally {
      stop();
    }
  });

  it("refuses bad values before anything starts. No run is created", async () => {
    const { env, seen, stop } = await setup();
    try {
      const revision = await publish(env, [threshold, label, limit]);
      const cases: [Record<string, unknown>, string][] = [
        [{ threshold: 5 }, "above the maximum"],
        [{ limit: 2.5 }, "whole number"],
        [{ threshold: "abc" }, "give a number"],
        [{ nope: 1 }, 'Unknown parameter "nope"'],
      ];
      for (const [values, message] of cases) {
        const result = await start(env, revision.id, values);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.join(" ")).toContain(message);
      }
      expect(seen).toHaveLength(0);
      expect(await env.runsStore.queryRunsByProject("proj-1")).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it("refuses to run when a binding points at a setting the step doesn't have, or a parameter that was removed", async () => {
    const { env, stop } = await setup();
    try {
      const typo = await publish(env, [threshold], { thresold: "threshold" });
      const a = await start(env, typo.id);
      expect(!a.ok && a.issues.join(" ")).toContain('"thresold" isn\'t a setting of this step');

      const removed = await publish(env, [threshold], { threshold: "threshold", label: "label" });
      const b = await start(env, removed.id);
      expect(!b.ok && b.issues.join(" ")).toContain('parameter "label"');
    } finally {
      stop();
    }
  });

  it("a run with overrides but a pipeline with no parameters is refused, not ignored", async () => {
    const { env, stop } = await setup();
    try {
      const revision = await publish(env, undefined, null);
      const result = await start(env, revision.id, { threshold: 1 });
      expect(!result.ok && result.issues.join(" ")).toContain("has no parameters");
    } finally {
      stop();
    }
  });

  it("caches a step per parameter value: the same value reuses the result, a different one runs again", async () => {
    const { env, seen, stop } = await setup({ cache: true });
    try {
      const revision = await publish(env, [threshold, label, limit]);
      await start(env, revision.id, { threshold: 0.2 });
      await start(env, revision.id, { threshold: 0.2 });
      expect(seen).toHaveLength(1);
      await start(env, revision.id, { threshold: 0.3 });
      expect(seen).toHaveLength(2);
      expect(seen[1].threshold).toBe(0.3);
    } finally {
      stop();
    }
  });

  it("stops a run before it starts when the host's gate says the pipeline is running elsewhere, and a gate that fails stops nothing", async () => {
    const { env, seen, stop } = await setup();
    try {
      const gate = await import("../../../lib/pipelines/runtime/runGate");
      const revision = await publish(env, [threshold, label, limit]);
      gate.setRunGate(async (projectId, definitionId) => (projectId === "proj-1" && definitionId === revision.definitionId ? "This pipeline is running without the Studio (since 14:02)." : null));
      const stopped = await start(env, revision.id);
      expect(!stopped.ok && stopped.issues).toEqual(["This pipeline is running without the Studio (since 14:02)."]);
      expect(seen).toHaveLength(0);
      expect(await env.runsStore.queryRunsByProject("proj-1")).toHaveLength(0);
      // Another pipeline is not held by it, and once the gate lets go the run starts.
      gate.setRunGate(async () => {
        throw new Error("the gate broke");
      });
      expect((await start(env, revision.id)).ok).toBe(true);
      gate.setRunGate(null);
      expect((await start(env, revision.id)).ok).toBe(true);
      expect(seen).toHaveLength(2);
    } finally {
      stop();
    }
  });
});

describe("parameters in a pipeline's saved form", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("are part of its identity: unchanged ones reuse the revision (in any order), a change makes a new one", async () => {
    const env = await freshEnv();
    const first = await publish(env, [threshold, label, limit]);
    const sameReordered = await publish(env, [limit, threshold, label], BINDINGS, first.definitionId);
    expect(sameReordered.id).toBe(first.id);

    const changed = await publish(env, [{ ...threshold, default: 0.6 }, label, limit], BINDINGS, first.definitionId);
    expect(changed.id).not.toBe(first.id);
    expect(changed.revisionNumber).toBe(2);
    expect(changed.parameterSchema!.map((p) => p.name)).toEqual(["label", "limit", "threshold"]);
  });

  it("a pipeline without parameters hashes as it always did", async () => {
    const env = await freshEnv();
    const a = await env.revisionStore.computeGraphHash([tuned()], []);
    const b = await env.revisionStore.computeGraphHash([tuned()], [], undefined);
    expect(a).toBe(b);
    const revision = await publish(env, undefined, null);
    expect(revision.parameterSchema).toBeUndefined();
    expect(revision.contentHash).toBe(a);
  });

  it("refuses to publish parameters that are wrong, and says which", async () => {
    const env = await freshEnv();
    await expect(publish(env, [{ name: "bad name", type: "string", default: "x" }])).rejects.toThrow(/Can't publish: .*bad name/);
    await expect(publish(env, [threshold, threshold])).rejects.toThrow(/Two parameters are named "threshold"/);
  });

  it("are saved with the draft (even half-finished ones), change its 'unpublished' status, and survive a duplicate", async () => {
    const env = await freshEnv();
    const revision = await publish(env, [threshold]);
    const saved = await env.revisionStore.saveDraft({ projectId: "proj-1", definitionId: revision.definitionId, name: "param test", nodes: [tuned(BINDINGS)], edges: [], parameters: [threshold], layout: {} });
    expect(saved.draft!.parameters).toEqual([threshold]);
    expect(env.revisionStore.definitionStatus(saved)).toBe("published");

    const edited = await env.revisionStore.saveDraft({ projectId: "proj-1", definitionId: revision.definitionId, name: "param test", nodes: [tuned(BINDINGS)], edges: [], parameters: [threshold, { name: "", type: "string", default: "" }], layout: {} });
    expect(env.revisionStore.definitionStatus(edited)).toBe("unpublished-changes");

    const copy = await env.revisionStore.duplicateDefinition(revision.definitionId, "copy");
    expect(copy!.draft!.parameters).toHaveLength(2);
  });
});
