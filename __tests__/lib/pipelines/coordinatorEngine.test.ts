// Coordinator behaviour that doesn't depend on datasets or DuckDB: admission-time adapter
// validation, failure reporting, missing upstream outputs, cancellation, and project switches.
// Uses fake adapters through the real job runner and pipeline-step handler. The project-store mock
// is the same one coordinator.test.ts explains (native navigator.locks under this Node version).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ExecuteResult, OperationAdapter, PipelineNode, ValidateContext, ValidateResult } from "../../../lib/pipelines/types";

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

interface FakeAdapterOptions {
  operationId: string;
  cancellable?: boolean;
  inputPorts?: OperationAdapter["inputPorts"];
  validate?: (config: unknown, context?: ValidateContext) => Promise<ValidateResult>;
  execute: OperationAdapter["execute"];
}

function fakeAdapter(options: FakeAdapterOptions): OperationAdapter {
  return {
    operationId: options.operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: options.inputPorts ?? [],
    outputPorts: [{ name: "output", kind: "Dataset", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "read-only",
    usesEngine: false,
    capabilities: {
      cancellation: options.cancellable ?? false,
      resume: false,
      batching: false,
      retries: false,
      samplePreview: false,
      deterministicCaching: false,
      fitApplyModes: false,
    },
    validate: options.validate ?? (async () => ({ ok: true, issues: [] })),
    execute: options.execute,
  };
}

const okResult = (outputs: ExecuteResult["outputs"] = {}): ExecuteResult => ({ ok: true, outputs, diagnostics: [] });
const datasetRef = { kind: "Dataset" as const, projectId: "proj-1", assetId: "ds", versionId: "v1" };
const dataPort = [{ name: "data", kind: "Dataset" as const, required: false }];

const fakeNode = (id: string, operationId: string): PipelineNode => ({ id, operationId, operationVersion: 1, config: {}, inputs: [], outputs: ["output"] });
const edge = (from: string, to: string) => ({ sourceNodeId: from, sourcePort: "output", targetNodeId: to, targetPort: "data", kind: "data" as const });

async function setup(adapters: OperationAdapter[]) {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const registry = await import("../../../lib/pipelines/adapters/registry");
  for (const adapter of adapters) registry.registerOperationAdapter(adapter);
  const projectStore = await import("../../../lib/project-store");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");

  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  registerPipelineStepJobHandler();
  const stopScheduler = runner.startScheduler();
  const publish = (nodes: PipelineNode[], edges: ReturnType<typeof edge>[] = []) =>
    revisionStore.publishRevision({ projectId: "proj-1", name: "fake", nodes, edges, requiredCapabilities: ["manualExecution"] });
  const start = async (nodes: PipelineNode[], edges: ReturnType<typeof edge>[] = []) => {
    const revision = await publish(nodes, edges);
    return coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
  };
  return { projectStore, coordinator, runsStore, stopScheduler, start };
}

describe("lib/pipelines/runtime/coordinator.ts, engine behaviour", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("runs each adapter's validate() at admission, and refuses the run with its messages", async () => {
    const seen: (string[] | undefined)[] = [];
    const producer = fakeAdapter({ operationId: "test.produce", execute: async () => okResult({ output: datasetRef }) });
    const strict = fakeAdapter({
      operationId: "test.strict",
      inputPorts: dataPort,
      validate: async (_config, context) => {
        seen.push(context?.connectedInputPorts);
        return { ok: false, issues: [{ severity: "error", message: "bad config" }] };
      },
      execute: async () => okResult(),
    });
    const { runsStore, start, stopScheduler } = await setup([producer, strict]);
    try {
      const started = await start([fakeNode("a", "test.produce"), fakeNode("b", "test.strict")], [edge("a", "b")]);

      expect(started.ok).toBe(false);
      if (started.ok) return;
      expect(started.issues.map((i) => i.message)).toContain('Node "b": bad config');
      expect(seen).toEqual([["data"]]); // the adapter is told which of its input ports are wired
      expect(await runsStore.queryRunsByProject("proj-1")).toHaveLength(0);
    } finally {
      stopScheduler();
    }
  });

  it("records a failed node's message on the node and a summary on the run", async () => {
    const failing = fakeAdapter({ operationId: "test.fail", execute: async () => ({ ok: false, outputs: {}, diagnostics: [], reason: "boom" }) });
    const { coordinator, runsStore, start, stopScheduler } = await setup([failing]);
    try {
      const started = await start([fakeNode("a", "test.fail")]);
      if (!started.ok) throw new Error("run should start");

      const run = await coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("failed");
      expect(run.failureSummary).toBe('Node "a": boom');
      expect((await runsStore.getNodeRuns(started.runId))[0].errorMessage).toBe("boom");
    } finally {
      stopScheduler();
    }
  });

  it("fails a node whose connected upstream produced no output, instead of running it on nothing", async () => {
    let consumed = false;
    const empty = fakeAdapter({ operationId: "test.empty", execute: async () => okResult({}) });
    const consumer = fakeAdapter({
      operationId: "test.consume",
      inputPorts: dataPort,
      execute: async () => {
        consumed = true;
        return okResult();
      },
    });
    const { coordinator, runsStore, start, stopScheduler } = await setup([empty, consumer]);
    try {
      const started = await start([fakeNode("a", "test.empty"), fakeNode("b", "test.consume")], [edge("a", "b")]);
      if (!started.ok) throw new Error("run should start");

      const run = await coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("failed");
      expect(consumed).toBe(false);
      const b = (await runsStore.getNodeRuns(started.runId)).find((n) => n.nodeId === "b");
      expect(b?.status).toBe("failed");
      expect(b?.errorMessage).toMatch(/without producing its "output" output/);
    } finally {
      stopScheduler();
    }
  });

  it("interrupts a running step that supports cancellation, and cancels the rest of the run", async () => {
    let running = false;
    const slow = fakeAdapter({
      operationId: "test.slow",
      cancellable: true,
      execute: async (ctx) => {
        running = true;
        await new Promise<void>((resolve) => ctx.cancellationSignal?.addEventListener("abort", () => resolve()));
        return okResult();
      },
    });
    const after = fakeAdapter({ operationId: "test.after", inputPorts: dataPort, execute: async () => okResult({ output: datasetRef }) });
    const { coordinator, runsStore, start, stopScheduler } = await setup([slow, after]);
    try {
      const started = await start([fakeNode("a", "test.slow"), fakeNode("b", "test.after")], [edge("a", "b")]);
      if (!started.ok) throw new Error("run should start");

      await vi.waitFor(() => expect(running).toBe(true));
      coordinator.cancelRun(started.runId);

      const run = await coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("cancelled");
      const nodeRuns = await runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "a")?.status).toBe("cancelled");
      expect(nodeRuns.find((n) => n.nodeId === "b")?.status).toBe("cancelled");
    } finally {
      stopScheduler();
    }
  });

  it("lets a step that can't be interrupted finish, then stops before the next one", async () => {
    let release: () => void = () => {};
    let running = false;
    const stubborn = fakeAdapter({
      operationId: "test.stubborn",
      execute: async () => {
        running = true;
        await new Promise<void>((resolve) => (release = resolve));
        return okResult({ output: datasetRef });
      },
    });
    let secondRan = false;
    const second = fakeAdapter({
      operationId: "test.second",
      inputPorts: dataPort,
      execute: async () => {
        secondRan = true;
        return okResult();
      },
    });
    const { coordinator, runsStore, start, stopScheduler } = await setup([stubborn, second]);
    try {
      const started = await start([fakeNode("a", "test.stubborn"), fakeNode("b", "test.second")], [edge("a", "b")]);
      if (!started.ok) throw new Error("run should start");

      await vi.waitFor(() => expect(running).toBe(true));
      coordinator.cancelRun(started.runId);
      release();

      const run = await coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("cancelled");
      expect(secondRan).toBe(false);
      const nodeRuns = await runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "a")?.status).toBe("succeeded"); // its output was written, so it isn't reported as cancelled
      expect(nodeRuns.find((n) => n.nodeId === "b")?.status).toBe("cancelled");
    } finally {
      stopScheduler();
    }
  });

  it("stops before the next node when the active project changes mid-run", async () => {
    let secondRan = false;
    let switchProject: () => void = () => {};
    const first = fakeAdapter({
      operationId: "test.first",
      execute: async () => {
        switchProject(); // the user opens another project during this step
        return okResult({ output: datasetRef });
      },
    });
    const second = fakeAdapter({
      operationId: "test.second",
      inputPorts: dataPort,
      execute: async () => {
        secondRan = true;
        return okResult();
      },
    });
    const { projectStore, coordinator, runsStore, start, stopScheduler } = await setup([first, second]);
    switchProject = () => projectStore.setActiveProjectId("proj-other");
    try {
      const started = await start([fakeNode("a", "test.first"), fakeNode("b", "test.second")], [edge("a", "b")]);
      if (!started.ok) throw new Error("run should start");

      const run = await coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("interrupted");
      expect(secondRan).toBe(false);
      const nodeRuns = await runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "a")?.status).toBe("succeeded");
      expect(nodeRuns.find((n) => n.nodeId === "b")?.status).toBe("interrupted");
    } finally {
      stopScheduler();
    }
  });
});
