// Control flow (plan §7: "Conditional branch; merge compatible selected branches; stop/fail with message"), through the
// real revision store, graph validator, run coordinator and job runner, with tiny fake steps that record when they ran.
// The promises: a branch sends its value down ONE path and the other path's steps are skipped (not failed); a merge
// carries on with whichever path was taken; a stop ends the run there, as a success or a failure, and skips whatever
// has not started; wires through a control step are still checked for kind; and a re-run from a step copes with a branch.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ArtifactKind, ExecuteResult, OperationAdapter, PipelineEdge, PipelineNode, PipelineParameter } from "../../../lib/pipelines/types";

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

/** What each fake step did, in order. */
interface Log {
  ran: string[];
}

function producer(env: Env, log: Log, operationId: string, kind: ArtifactKind, assetType: string, metadata: Record<string, unknown> = {}): OperationAdapter {
  return {
    operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "out", kind, required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      log.ran.push(ctx.nodeId);
      const cfg = ctx.config as { accuracy?: number };
      const meta = cfg.accuracy === undefined ? metadata : { ...metadata, metrics: metricsWith(cfg.accuracy), partition: "test", taskType: "classification" };
      const asset = env.projectStore.upsertAsset({ type: assetType as never, name: `${ctx.nodeId}`, status: "ready", module: "modelBuilder", inputs: [], metadata: meta }, "proj-1")!;
      return { ok: true, outputs: { out: { kind, projectId: ctx.projectId, assetId: asset.id, versionId: kind === "Dataset" ? "v1" : undefined } }, diagnostics: [] };
    },
  };
}

function metricsWith(accuracy: number) {
  const scores = { precision: accuracy, recall: accuracy, f1: accuracy };
  return { kind: "classification", total: 10, accuracy, macro: scores, weighted: scores, perClass: [], confusion: [], excluded: 0 };
}

/** A step that takes one input and records that it ran. */
function consumer(log: Log, operationId: string, kind: ArtifactKind): OperationAdapter {
  return {
    operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [{ name: "in", kind, required: true }],
    outputPorts: [{ name: "out", kind, required: false }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "read-only",
    usesEngine: false,
    capabilities: caps,
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx): Promise<ExecuteResult> => {
      log.ran.push(ctx.nodeId);
      return { ok: true, outputs: { out: ctx.inputs.in }, diagnostics: [] };
    },
  };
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

const branchOn = (takeThen: boolean, extra: Partial<PipelineNode> = {}) => node("branch", "control.branch", { condition: { kind: "switch", takeThen } }, extra);

describe("control flow", () => {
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
    const log: Log = { ran: [] };
    env.registry.registerOperationAdapter(producer(env, log, "test.data", "Dataset", "dataSource"));
    env.registry.registerOperationAdapter(producer(env, log, "test.metrics", "MetricSet", "evaluationRun"));
    env.registry.registerOperationAdapter(producer(env, log, "test.model", "ModelArtifact", "modelArtifact"));
    env.registry.registerOperationAdapter(consumer(log, "test.dataStep", "Dataset"));
    env.registry.registerOperationAdapter(consumer(log, "test.modelStep", "ModelArtifact"));
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    return { env, log, stop };
  }

  async function run(env: Env, nodes: PipelineNode[], edges: PipelineEdge[], options: { parameters?: PipelineParameter[]; parameterValues?: Record<string, unknown>; fromNodeId?: string; definitionId?: string } = {}) {
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: options.definitionId, name: "control", nodes, edges, parameterSchema: options.parameters, requiredCapabilities: ["manualExecution"] });
    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id, reuseResults: false, parameterValues: options.parameterValues, fromNodeId: options.fromNodeId });
    if (!started.ok) return { ok: false as const, issues: started.issues.map((i) => i.message), revision };
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    const of = (id: string) => nodeRuns.find((n) => n.nodeId === id)!;
    return { ok: true as const, run: finished, of, revision };
  }

  // src → branch → then: onThen, else: onElse
  const forkNodes = (takeThen: boolean) => [node("src", "test.data"), branchOn(takeThen), node("onThen", "test.dataStep"), node("onElse", "test.dataStep")];
  const forkEdges = [edge("src", "out", "branch", "value"), edge("branch", "then", "onThen", "in"), edge("branch", "else", "onElse", "in")];

  describe("a branch", () => {
    it("sends its value down the then path and skips the else path", async () => {
      const { env, log, stop } = await setup();
      try {
        const result = await run(env, forkNodes(true), forkEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("succeeded"); // a path not taken is not a failure
        expect(log.ran).toEqual(["src", "onThen"]);
        expect(result.of("onThen").status).toBe("succeeded");
        expect(result.of("onElse").status).toBe("skipped");
        expect(result.of("onElse").errorMessage).toBe('Skipped: "branch" did not take its "else" path.');
        expect(result.of("branch").note).toContain('Took the "then" path');
        expect(Object.keys(result.of("branch").outputsByPort ?? {})).toEqual(["then"]); // only the taken path produced anything
      } finally {
        stop();
      }
    });

    it("sends it down the else path when the condition says so", async () => {
      const { env, log, stop } = await setup();
      try {
        const result = await run(env, forkNodes(false), forkEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(log.ran).toEqual(["src", "onElse"]);
        expect(result.of("onThen").status).toBe("skipped");
        expect(result.of("onThen").errorMessage).toBe('Skipped: "branch" did not take its "then" path.');
      } finally {
        stop();
      }
    });

    it("hands the SAME artifact down the path, whatever its kind", async () => {
      const { env, stop } = await setup();
      try {
        const result = await run(env, forkNodes(true), forkEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        const routed = result.of("branch").outputsByPort!.then;
        expect(routed).toEqual(result.of("src").outputsByPort!.out);
      } finally {
        stop();
      }
    });

    it("skips everything that depends on the path not taken, however far down", async () => {
      const { env, log, stop } = await setup();
      try {
        const nodes = [...forkNodes(true), node("afterElse", "test.dataStep"), node("afterThen", "test.dataStep")];
        const edges = [...forkEdges, edge("onElse", "out", "afterElse", "in"), edge("onThen", "out", "afterThen", "in")];
        const result = await run(env, nodes, edges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(log.ran).toEqual(["src", "onThen", "afterThen"]);
        expect(result.of("afterElse").status).toBe("skipped");
      } finally {
        stop();
      }
    });

    it("chooses by an evaluation's metrics: a good enough model goes one way, otherwise the other", async () => {
      const { env, log, stop } = await setup();
      try {
        const nodes = (accuracy: number) => [
          node("src", "test.data"),
          node("eval", "test.metrics", { accuracy }),
          node("branch", "control.branch", { condition: { kind: "metric", conditions: [{ metric: "accuracy", op: ">=", value: 0.9, against: "threshold" }] } }),
          node("onThen", "test.dataStep"),
          node("onElse", "test.dataStep"),
        ];
        const edges = [edge("src", "out", "branch", "value"), edge("eval", "out", "branch", "check"), edge("branch", "then", "onThen", "in"), edge("branch", "else", "onElse", "in")];

        const good = await run(env, nodes(0.95), edges);
        if (!good.ok) throw new Error(good.issues.join("; "));
        expect(log.ran).toContain("onThen");
        expect(log.ran).not.toContain("onElse");
        expect(good.of("branch").note).toContain("Accuracy 95.0%");

        log.ran.length = 0;
        const poor = await run(env, nodes(0.8), edges, { definitionId: good.revision.definitionId });
        if (!poor.ok) throw new Error(poor.issues.join("; "));
        expect(log.ran).toContain("onElse");
        expect(log.ran).not.toContain("onThen");
        expect(poor.of("branch").note).toContain("not met");
      } finally {
        stop();
      }
    });

    it("fails, saying why, when a metric condition is not given an evaluation to test", async () => {
      const { env, stop } = await setup();
      try {
        const nodes = [
          node("src", "test.data"),
          node("branch", "control.branch", { condition: { kind: "metric", conditions: [{ metric: "accuracy", op: ">=", value: 0.9, against: "threshold" }] } }),
          node("onThen", "test.dataStep"),
        ];
        const result = await run(env, nodes, [edge("src", "out", "branch", "value"), edge("branch", "then", "onThen", "in")]);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("failed");
        expect(result.of("branch").errorMessage).toContain('needs an evaluation to test, but the routed value is a Dataset');
        expect(result.of("onThen").status).toBe("blocked");
      } finally {
        stop();
      }
    });

    it("can be steered by a yes/no pipeline parameter, a run decides the path", async () => {
      const { env, log, stop } = await setup();
      try {
        const parameters: PipelineParameter[] = [{ name: "retrain", type: "boolean", default: true }];
        const nodes = [node("src", "test.data"), branchOn(false, { parameterBindings: { "condition.takeThen": "retrain" } }), node("onThen", "test.dataStep"), node("onElse", "test.dataStep")];
        const first = await run(env, nodes, forkEdges, { parameters });
        if (!first.ok) throw new Error(first.issues.join("; "));
        expect(log.ran).toEqual(["src", "onThen"]); // the parameter's default (true) overrides the stored false

        log.ran.length = 0;
        const second = await run(env, nodes, forkEdges, { parameters, parameterValues: { retrain: false }, definitionId: first.revision.definitionId });
        if (!second.ok) throw new Error(second.issues.join("; "));
        expect(log.ran).toEqual(["src", "onElse"]);
      } finally {
        stop();
      }
    });
  });

  describe("a merge", () => {
    // src → branch → then: stepA / else: stepB → merge → after
    const mergeNodes = (takeThen: boolean) => [node("src", "test.data"), branchOn(takeThen), node("stepA", "test.dataStep"), node("stepB", "test.dataStep"), node("merge", "control.merge"), node("after", "test.dataStep")];
    const mergeEdges = [
      edge("src", "out", "branch", "value"),
      edge("branch", "then", "stepA", "in"),
      edge("branch", "else", "stepB", "in"),
      edge("stepA", "out", "merge", "a"),
      edge("stepB", "out", "merge", "b"),
      edge("merge", "value", "after", "in"),
    ];

    it("carries on with whichever path was taken", async () => {
      const { env, log, stop } = await setup();
      try {
        for (const takeThen of [true, false]) {
          log.ran.length = 0;
          const result = await run(env, mergeNodes(takeThen), mergeEdges, { definitionId: undefined });
          if (!result.ok) throw new Error(result.issues.join("; "));
          expect(result.run.status).toBe("succeeded");
          expect(log.ran).toEqual(["src", takeThen ? "stepA" : "stepB", "after"]);
          expect(result.of("merge").status).toBe("succeeded");
          expect(result.of("merge").note).toContain(takeThen ? 'Continued with "a"' : 'Continued with "b"');
          expect(result.of(takeThen ? "stepB" : "stepA").status).toBe("skipped");
        }
      } finally {
        stop();
      }
    });

    it("is skipped, with what follows it, when none of its paths was taken", async () => {
      const { env, log, stop } = await setup();
      try {
        // A second branch sits on the first one's then path; the first branch takes else, so it never runs.
        const nodes = [
          node("src", "test.data"),
          branchOn(false),
          node("inner", "control.branch", { condition: { kind: "switch", takeThen: true } }),
          node("stepA", "test.dataStep"),
          node("stepB", "test.dataStep"),
          node("merge", "control.merge"),
          node("after", "test.dataStep"),
          node("elsewhere", "test.dataStep"),
        ];
        const edges = [
          edge("src", "out", "branch", "value"),
          edge("branch", "then", "inner", "value"),
          edge("inner", "then", "stepA", "in"),
          edge("inner", "else", "stepB", "in"),
          edge("stepA", "out", "merge", "a"),
          edge("stepB", "out", "merge", "b"),
          edge("merge", "value", "after", "in"),
          edge("branch", "else", "elsewhere", "in"),
        ];
        const result = await run(env, nodes, edges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("succeeded");
        expect(log.ran).toEqual(["src", "elsewhere"]);
        expect(result.of("merge").status).toBe("skipped");
        expect(result.of("merge").errorMessage).toContain("none of the paths it merges were taken");
        expect(result.of("after").status).toBe("skipped");
      } finally {
        stop();
      }
    });

    it("still fails when a path it was waiting for failed", async () => {
      const { env, stop } = await setup();
      try {
        const bad = { ...consumer({ ran: [] }, "test.failing", "Dataset"), execute: async (): Promise<ExecuteResult> => ({ ok: false, outputs: {}, diagnostics: [], reason: "boom" }) };
        env.registry.registerOperationAdapter(bad);
        const nodes = mergeNodes(true).map((n) => (n.id === "stepA" ? { ...n, operationId: "test.failing" } : n));
        const result = await run(env, nodes, mergeEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("failed");
        expect(result.of("stepA").status).toBe("failed");
        expect(result.of("merge").status).toBe("blocked"); // a failure is not the same as a path not taken
      } finally {
        stop();
      }
    });
  });

  describe("a stop", () => {
    // src → branch → then: work / else: stop.  `late` is a chain that only comes after the stop in running order.
    const stopNodes = (takeThen: boolean, outcome: "succeeded" | "failed") => [
      node("src", "test.data"),
      branchOn(takeThen),
      node("work", "test.dataStep"),
      node("halt", "control.stop", { outcome, message: "No new rows to process." }),
      node("a1", "test.dataStep"),
      node("a2", "test.dataStep"),
      node("late", "test.dataStep"),
    ];
    const stopEdges = [
      edge("src", "out", "branch", "value"),
      edge("src", "out", "a1", "in"),
      edge("branch", "then", "work", "in"),
      edge("branch", "else", "halt", "after"),
      edge("a1", "out", "a2", "in"),
      edge("a2", "out", "late", "in"),
    ];

    it("ends the run early as a success when reached, and skips what has not started", async () => {
      const { env, log, stop } = await setup();
      try {
        const result = await run(env, stopNodes(false, "succeeded"), stopEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("succeeded");
        expect(result.run.failureSummary).toBe('Stopped early: No new rows to process.');
        expect(result.of("halt").status).toBe("succeeded");
        expect(result.of("halt").note).toBe("Stopped the run here: No new rows to process.");
        expect(result.of("late").status).toBe("skipped");
        expect(result.of("late").errorMessage).toBe('Not run: "halt" stopped the run.');
        expect(log.ran).not.toContain("late");
      } finally {
        stop();
      }
    });

    it("does nothing when its path was not taken. The pipeline runs to the end", async () => {
      const { env, log, stop } = await setup();
      try {
        const result = await run(env, stopNodes(true, "succeeded"), stopEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("succeeded");
        expect(result.run.failureSummary).toBeUndefined();
        expect(result.of("halt").status).toBe("skipped");
        expect(log.ran).toContain("late");
        expect(log.ran).toContain("work");
      } finally {
        stop();
      }
    });

    it("ends the run as a failure with its message when set to fail", async () => {
      const { env, log, stop } = await setup();
      try {
        const result = await run(env, stopNodes(false, "failed"), stopEdges);
        if (!result.ok) throw new Error(result.issues.join("; "));
        expect(result.run.status).toBe("failed");
        expect(result.run.failureSummary).toContain("No new rows to process.");
        expect(result.of("halt").status).toBe("failed");
        expect(result.of("late").status).toBe("skipped");
        expect(log.ran).not.toContain("late");
      } finally {
        stop();
      }
    });
  });

  describe("checks made before a run", () => {
    it("refuses a wire that would hand the wrong kind of artifact through a branch", async () => {
      const { env, stop } = await setup();
      try {
        const nodes = [node("src", "test.data"), branchOn(true), node("wrong", "test.modelStep")];
        const result = await run(env, nodes, [edge("src", "out", "branch", "value"), edge("branch", "then", "wrong", "in")]);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.join(" ")).toContain('"branch.then" (Dataset) -> "wrong.in" (ModelArtifact) has mismatched artifact kinds');
      } finally {
        stop();
      }
    });

    it("accepts the same wire when the kinds agree, whichever control steps sit between", async () => {
      const { env, stop } = await setup();
      try {
        const nodes = [node("src", "test.data"), branchOn(true), node("merge", "control.merge"), node("ok", "test.dataStep")];
        const result = await run(env, nodes, [edge("src", "out", "branch", "value"), edge("branch", "then", "merge", "a"), edge("merge", "value", "ok", "in")]);
        expect(result.ok).toBe(true);
      } finally {
        stop();
      }
    });

    it("refuses a merge with nothing connected", async () => {
      const { env, stop } = await setup();
      try {
        const result = await run(env, [node("src", "test.data"), node("merge", "control.merge")], []);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.join(" ")).toContain("Connect at least one input to merge.");
      } finally {
        stop();
      }
    });

    it("refuses a merge of two different kinds of artifact", async () => {
      const { env, stop } = await setup();
      try {
        const nodes = [node("d", "test.data"), node("m", "test.model"), node("merge", "control.merge")];
        const result = await run(env, nodes, [edge("d", "out", "merge", "a"), edge("m", "out", "merge", "b")]);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.join(" ")).toContain("merges inputs of different kinds (Dataset and ModelArtifact)");
      } finally {
        stop();
      }
    });

    it("refuses a stop with nothing leading to it, and a stop without a reason", async () => {
      const { env, stop } = await setup();
      try {
        const lonely = await run(env, [node("halt", "control.stop", { outcome: "succeeded", message: "why" })], []);
        expect(lonely.ok).toBe(false);
        const mute = await run(env, [node("src", "test.data"), node("halt", "control.stop", { outcome: "succeeded", message: "  " })], [edge("src", "out", "halt", "after")]);
        expect(mute.ok).toBe(false);
        if (!mute.ok) expect(mute.issues.join(" ")).toContain("Say why the run stops here.");
      } finally {
        stop();
      }
    });
  });

  describe("starting from a step", () => {
    // Model artifacts stand in for datasets here: reusing an earlier result checks that what it made still exists.
    const modelFork = () => [node("src", "test.model"), branchOn(true), node("onThen", "test.modelStep"), node("onElse", "test.modelStep")];

    it("reuses the branch's earlier decision, and the step on the path taken runs again", async () => {
      const { env, log, stop } = await setup();
      try {
        const first = await run(env, modelFork(), forkEdges);
        if (!first.ok) throw new Error(first.issues.join("; "));
        log.ran.length = 0;

        const again = await run(env, modelFork(), forkEdges, { definitionId: first.revision.definitionId, fromNodeId: "onThen" });
        if (!again.ok) throw new Error(again.issues.join("; "));
        expect(again.run.status).toBe("succeeded");
        expect(log.ran).toEqual(["onThen"]); // the source and the branch were not run again
        expect(again.of("branch").status).toBe("cached");
        expect(again.of("onThen").status).toBe("succeeded");
      } finally {
        stop();
      }
    });

    it("skips a step on the path the earlier decision did not take", async () => {
      const { env, log, stop } = await setup();
      try {
        const first = await run(env, modelFork(), forkEdges);
        if (!first.ok) throw new Error(first.issues.join("; "));
        log.ran.length = 0;

        const again = await run(env, modelFork(), forkEdges, { definitionId: first.revision.definitionId, fromNodeId: "onElse" });
        if (!again.ok) throw new Error(again.issues.join("; "));
        expect(again.run.status).toBe("succeeded");
        expect(log.ran).toEqual([]);
        expect(again.of("onElse").status).toBe("skipped");
      } finally {
        stop();
      }
    });
  });
});
