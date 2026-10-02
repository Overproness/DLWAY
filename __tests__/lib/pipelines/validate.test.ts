import { describe, it, expect, beforeEach } from "vitest";
import { registerOperationAdapter, resetOperationAdapterRegistryForTests } from "../../../lib/pipelines/adapters/registry";
import { validatePipelineGraph } from "../../../lib/pipelines/graph/validate";
import type { OperationAdapter, PipelineRevision } from "../../../lib/pipelines/types";

function fakeAdapter(operationId: string, opts: Partial<OperationAdapter> = {}): OperationAdapter {
  return {
    operationId,
    operationVersion: 1,
    owningModule: "test",
    inputPorts: [{ name: "in", kind: "Dataset", required: true }],
    outputPorts: [{ name: "out", kind: "Dataset", required: true }],
    requiredCapabilities: ["manualExecution"],
    sideEffects: "writes-artifact",
    capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
    validate: async () => ({ ok: true, issues: [] }),
    execute: async () => ({ ok: true, outputs: {}, diagnostics: [] }),
    ...opts,
  };
}

function baseRevision(overrides: Partial<PipelineRevision> = {}): PipelineRevision {
  return {
    id: "rev-1",
    projectId: "proj-1",
    definitionId: "def-1",
    revisionNumber: 1,
    contentHash: "hash",
    nodes: [],
    edges: [],
    dependencySnapshots: [],
    requiredCapabilities: [],
    createdAt: 0,
    ...overrides,
  };
}

describe("lib/pipelines/graph/validate.ts", () => {
  beforeEach(() => resetOperationAdapterRegistryForTests());

  it("passes a valid 2-node chain and returns a correct topological order", () => {
    registerOperationAdapter(fakeAdapter("op.a", { inputPorts: [] })); // n1 is the DAG's source — no upstream to connect
    registerOperationAdapter(fakeAdapter("op.b"));
    const revision = baseRevision({
      nodes: [
        { id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: ["out"] },
        { id: "n2", operationId: "op.b", operationVersion: 1, config: {}, inputs: ["in"], outputs: ["out"] },
      ],
      edges: [{ sourceNodeId: "n1", sourcePort: "out", targetNodeId: "n2", targetPort: "in", kind: "data" }],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.topoOrder).toEqual(["n1", "n2"]);
  });

  it("rejects a duplicate node id", () => {
    registerOperationAdapter(fakeAdapter("op.a"));
    const revision = baseRevision({
      nodes: [
        { id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: ["out"] },
        { id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: ["out"] },
      ],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("Duplicate node id"))).toBe(true);
  });

  it("rejects a node referencing an unregistered operation", () => {
    const revision = baseRevision({
      nodes: [{ id: "n1", operationId: "op.missing", operationVersion: 1, config: {}, inputs: [], outputs: [] }],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("unknown operation"))).toBe(true);
  });

  it("rejects a node whose declared operationVersion doesn't match the registered adapter", () => {
    registerOperationAdapter(fakeAdapter("op.a")); // registered at v1
    const revision = baseRevision({
      nodes: [{ id: "n1", operationId: "op.a", operationVersion: 2, config: {}, inputs: [], outputs: [] }],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("expects"))).toBe(true);
  });

  it("rejects an edge referencing a nonexistent target node", () => {
    registerOperationAdapter(fakeAdapter("op.a"));
    const revision = baseRevision({
      nodes: [{ id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: ["out"] }],
      edges: [{ sourceNodeId: "n1", sourcePort: "out", targetNodeId: "ghost", targetPort: "in", kind: "data" }],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("unknown target node"))).toBe(true);
  });

  it("rejects an edge whose port ArtifactKinds don't match", () => {
    registerOperationAdapter(fakeAdapter("op.a", { outputPorts: [{ name: "out", kind: "Dataset", required: true }] }));
    registerOperationAdapter(fakeAdapter("op.b", { inputPorts: [{ name: "in", kind: "ModelArtifact", required: true }] }));
    const revision = baseRevision({
      nodes: [
        { id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: [], outputs: ["out"] },
        { id: "n2", operationId: "op.b", operationVersion: 1, config: {}, inputs: ["in"], outputs: [] },
      ],
      edges: [{ sourceNodeId: "n1", sourcePort: "out", targetNodeId: "n2", targetPort: "in", kind: "data" }],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("mismatched artifact kinds"))).toBe(true);
  });

  it("detects a cycle among data edges", () => {
    registerOperationAdapter(fakeAdapter("op.a"));
    registerOperationAdapter(fakeAdapter("op.b"));
    const revision = baseRevision({
      nodes: [
        { id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: ["in"], outputs: ["out"] },
        { id: "n2", operationId: "op.b", operationVersion: 1, config: {}, inputs: ["in"], outputs: ["out"] },
      ],
      edges: [
        { sourceNodeId: "n1", sourcePort: "out", targetNodeId: "n2", targetPort: "in", kind: "data" },
        { sourceNodeId: "n2", sourcePort: "out", targetNodeId: "n1", targetPort: "in", kind: "data" },
      ],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("Cycle"))).toBe(true);
  });

  it("rejects a node with an unconnected required input port and no binding", () => {
    registerOperationAdapter(fakeAdapter("op.a"));
    const revision = baseRevision({
      nodes: [{ id: "n1", operationId: "op.a", operationVersion: 1, config: {}, inputs: ["in"], outputs: [] }],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("missing a required input"))).toBe(true);
  });

  it("accepts a node with an unconnected required input port when it declares its own binding", () => {
    registerOperationAdapter(fakeAdapter("op.a"));
    const revision = baseRevision({
      nodes: [
        {
          id: "n1",
          operationId: "op.a",
          operationVersion: 1,
          config: {},
          inputs: ["in"],
          outputs: [],
          binding: { projectId: "proj-1", assetId: "asset-1", policy: "pinned", expectedType: "dataSource", versionId: "v1" },
        },
      ],
    });
    const result = validatePipelineGraph(revision);
    expect(result.ok).toBe(true);
  });
});
