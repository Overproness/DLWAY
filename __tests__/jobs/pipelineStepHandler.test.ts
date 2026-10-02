import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { useJobStore } from "../../lib/jobs/jobStore";
import { startScheduler } from "../../lib/jobs/runner";
import { enqueueJobAndAwait } from "../../lib/jobs/enqueueAndAwait";
import { registerPipelineStepJobHandler, setPipelineStepEngineFactoryForTests, type PipelineStepJobInput } from "../../lib/jobs/handlers/pipelineStep";
import { registerOperationAdapter, resetOperationAdapterRegistryForTests } from "../../lib/pipelines/adapters/registry";
import type { OperationAdapter } from "../../lib/pipelines/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

function fakeEngine(): EngineHandle {
  return {
    query: async () => ({ columns: [], rowCount: 0, rows: [] }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

function fakeAdapter(overrides: Partial<OperationAdapter> = {}): OperationAdapter {
  return {
    operationId: "test.op",
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [],
    outputPorts: [{ name: "out", kind: "Dataset", required: true }],
    requiredCapabilities: [],
    sideEffects: "writes-artifact",
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async (ctx) => ({ ok: true, outputs: { out: { kind: "Dataset", projectId: ctx.projectId } }, diagnostics: [] }),
    ...overrides,
  };
}

describe("lib/jobs/handlers/pipelineStep.ts", () => {
  let stopScheduler: (() => void) | null = null;

  beforeAll(() => {
    // registerPipelineStepJobHandler()/startScheduler() are both idempotent by design (matching
    // every other job handler's own convention) — called once for this file, not per test.
    registerPipelineStepJobHandler();
    setPipelineStepEngineFactoryForTests(async () => fakeEngine());
    stopScheduler = startScheduler();
  });

  afterAll(() => {
    stopScheduler?.();
    setPipelineStepEngineFactoryForTests(null);
  });

  beforeEach(() => {
    useJobStore.setState({ jobs: {}, jobOrder: [] });
    resetOperationAdapterRegistryForTests();
  });

  it("dispatches to the registered adapter, wires runtimeServices.engine, and returns its ExecuteResult as resultRefs", async () => {
    let capturedRuntimeServices: unknown;
    registerOperationAdapter(
      fakeAdapter({
        execute: async (ctx) => {
          capturedRuntimeServices = ctx.runtimeServices;
          return { ok: true, outputs: { out: { kind: "Dataset", projectId: ctx.projectId } }, diagnostics: [] };
        },
      }),
    );

    const input: PipelineStepJobInput = {
      definitionId: "def-1",
      pipelineRunId: "run-1",
      nodeId: "n1",
      attemptId: "run-1:n1:1",
      projectId: "proj-1",
      operationId: "test.op",
      operationVersion: 1,
      config: { foo: "bar" },
      inputs: {},
    };
    const job = await enqueueJobAndAwait({ projectId: "proj-1", kind: "pipelineStep", title: "t", input });

    expect(job.state).toBe("done");
    expect((job.resultRefs as { executeResult: { ok: boolean } } | undefined)?.executeResult.ok).toBe(true);
    expect(capturedRuntimeServices).toHaveProperty("engine");
  });

  it("drops every file an adapter registered on the (shared) engine once the node finishes, even on failure", async () => {
    const dropped: string[] = [];
    setPipelineStepEngineFactoryForTests(async () => ({ ...fakeEngine(), dropFile: async (name: string) => void dropped.push(name) }));
    try {
      registerOperationAdapter(
        fakeAdapter({
          execute: async (ctx) => {
            const engine = (ctx.runtimeServices as { engine: EngineHandle }).engine;
            await engine.registerFile("file-a", new File([""], "a"));
            await engine.registerFile("file-b", new File([""], "b"));
            await engine.dropFile("file-b"); // an adapter that cleans up after itself must not be dropped twice
            dropped.length = 0; // from here on, only the handler's own cleanup is under test
            return { ok: false, outputs: {}, diagnostics: [], reason: "boom" };
          },
        }),
      );
      const input: PipelineStepJobInput = {
        definitionId: "def-1",
        pipelineRunId: "run-1",
        nodeId: "n1",
        attemptId: "run-1:n1:1",
        projectId: "proj-1",
        operationId: "test.op",
        operationVersion: 1,
        config: {},
        inputs: {},
      };
      const job = await enqueueJobAndAwait({ projectId: "proj-1", kind: "pipelineStep", title: "t", input });
      expect(job.state).toBe("failed");
      expect(dropped).toEqual(["file-a"]);
    } finally {
      setPipelineStepEngineFactoryForTests(async () => fakeEngine());
    }
  });

  it("fails the job when no adapter is registered for the operation", async () => {
    const input: PipelineStepJobInput = {
      definitionId: "def-1",
      pipelineRunId: "run-1",
      nodeId: "n1",
      attemptId: "run-1:n1:1",
      projectId: "proj-1",
      operationId: "nope",
      operationVersion: 1,
      config: {},
      inputs: {},
    };
    const job = await enqueueJobAndAwait({ projectId: "proj-1", kind: "pipelineStep", title: "t", input });
    expect(job.state).toBe("failed");
    expect(job.error?.message).toContain("No registered adapter");
  });

  it("fails the job when the adapter's own operationVersion doesn't match what the node expects", async () => {
    registerOperationAdapter(fakeAdapter()); // registered at v1
    const input: PipelineStepJobInput = {
      definitionId: "def-1",
      pipelineRunId: "run-1",
      nodeId: "n1",
      attemptId: "run-1:n1:1",
      projectId: "proj-1",
      operationId: "test.op",
      operationVersion: 2,
      config: {},
      inputs: {},
    };
    const job = await enqueueJobAndAwait({ projectId: "proj-1", kind: "pipelineStep", title: "t", input });
    expect(job.state).toBe("failed");
    expect(job.error?.message).toContain("expected v2");
  });

  it("fails the job when the adapter's execute() returns ok:false", async () => {
    registerOperationAdapter(fakeAdapter({ execute: async () => ({ ok: false, outputs: {}, diagnostics: [], reason: "deliberate failure" }) }));
    const input: PipelineStepJobInput = {
      definitionId: "def-1",
      pipelineRunId: "run-1",
      nodeId: "n1",
      attemptId: "run-1:n1:1",
      projectId: "proj-1",
      operationId: "test.op",
      operationVersion: 1,
      config: {},
      inputs: {},
    };
    const job = await enqueueJobAndAwait({ projectId: "proj-1", kind: "pipelineStep", title: "t", input });
    expect(job.state).toBe("failed");
    expect(job.error?.message).toBe("deliberate failure");
  });
});
