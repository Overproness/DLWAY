// Pinning: what a step reads from a Model Builder graph or PrepFlow workflow is captured when the
// pipeline is published. Editing the graph later makes the NEXT publish a new revision; a revision
// already published, and the runs of it, keep the graph they captured.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ExecuteResult, OperationAdapter, PipelineNode } from "../../../lib/pipelines/types";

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

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const pinned = await import("../../../lib/pipelines/assets/pinnedContent");
  const snapshots = await import("../../../lib/pipelines/assets/snapshotStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runner = await import("../../../lib/jobs/runner");
  const support = await import("../../../lib/pipelines/ml/preprocessingSupport");
  const { registerPipelineStepJobHandler } = await import("../../../lib/jobs/handlers/pipelineStep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, registry, revisionStore, pinned, snapshots, coordinator, runner, support, registerPipelineStepJobHandler };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const graphV1 = { nodes: [{ id: "a", type: "dense" }], connections: [], training: { epochs: 5 } };
const graphV2 = { nodes: [{ id: "a", type: "dense" }, { id: "b", type: "dense" }], connections: [], training: { epochs: 50 } };

function saveModelGraph(env: Env, graph: unknown, id?: string) {
  return env.projectStore.upsertAsset({ id, type: "modelGraph", name: "my-model", status: "ready", module: "modelBuilder", inputs: [], metadata: { graph } }, "proj-1")!;
}

const trainNode = (modelGraphAssetId: string): PipelineNode => ({
  id: "train", operationId: "ml.trainModelGraph", operationVersion: 1, config: { projectId: "proj-1", modelGraphAssetId }, inputs: [], outputs: ["model"],
});

describe("snapshotPinnedContent", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("captures the graph of every asset the nodes read, once each, and stores it", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const flow = env.projectStore.upsertAsset({ type: "prepFlow", name: "flow", status: "ready", module: "prepFlow", inputs: [], metadata: { graph: { nodes: [], edges: [], outputNodeId: "x" } } }, "proj-1")!;
    const nodes: PipelineNode[] = [
      trainNode(graph.id),
      { ...trainNode(graph.id), id: "train-again" }, // the same graph, read twice
      { id: "fit", operationId: "ml.fitPreprocessing", operationVersion: 1, config: { projectId: "proj-1", prepFlowAssetId: flow.id }, inputs: [], outputs: [] },
      { id: "read", operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId: "d" }, inputs: [], outputs: [] },
    ];
    const snapshots = await env.pinned.snapshotPinnedContent("proj-1", nodes);
    expect(snapshots.map((s) => s.originalAssetId).sort()).toEqual([flow.id, graph.id].sort());
    expect(env.pinned.pinnedContentMap(snapshots)[graph.id]).toEqual(graphV1);
    expect((await env.snapshots.getAssetSnapshot("proj-1", snapshots[0].contentHash))?.serialized).toBeDefined();
  });

  it("skips an asset that is gone or has no saved graph yet", async () => {
    const env = await freshEnv();
    const empty = env.projectStore.upsertAsset({ type: "modelGraph", name: "blank", status: "draft", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    expect(await env.pinned.snapshotPinnedContent("proj-1", [trainNode("missing"), trainNode(empty.id)])).toEqual([]);
  });
});

describe("publishing with pinned content", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("reuses the revision while the graph is unchanged and mints a new one after the graph is edited", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const input = { projectId: "proj-1", name: "p", nodes: [trainNode(graph.id)], edges: [], requiredCapabilities: ["manualExecution" as const] };

    const first = await env.revisionStore.publishRevision(input);
    expect(first.dependencySnapshots).toHaveLength(1);
    const again = await env.revisionStore.publishRevision({ ...input, definitionId: first.definitionId });
    expect(again.id).toBe(first.id);

    saveModelGraph(env, graphV2, graph.id); // edited in Model Builder
    const second = await env.revisionStore.publishRevision({ ...input, definitionId: first.definitionId });
    expect(second.id).not.toBe(first.id);
    expect(second.revisionNumber).toBe(2);
    expect(second.contentHash).not.toBe(first.contentHash);
    expect(env.pinned.pinnedContentMap(second.dependencySnapshots)[graph.id]).toEqual(graphV2);
    // The first revision still holds what it captured.
    const stored = await env.revisionStore.getRevision(first.id);
    expect(env.pinned.pinnedContentMap(stored!.dependencySnapshots)[graph.id]).toEqual(graphV1);
  });

  it("keeps the editor's draft comparison about the graph alone", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const nodes = [trainNode(graph.id)];
    const draft = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "p", nodes, edges: [], layout: {} });
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: draft.id, name: "p", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
    const definition = (await env.revisionStore.getDefinition(draft.id))!;
    expect(definition.publishedContentHash).toBe(definition.draft!.contentHash);
    expect(env.revisionStore.definitionStatus(definition)).toBe("published");
    expect(revision.contentHash).not.toBe(definition.publishedContentHash); // the revision's identity includes the pinned graph
  });

  it("publishes graph-free pipelines exactly as before", async () => {
    const env = await freshEnv();
    const nodes: PipelineNode[] = [{ id: "n", operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId: "d" }, inputs: [], outputs: ["output"] }];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
    expect(revision.dependencySnapshots).toEqual([]);
    expect(revision.contentHash).toBe(await env.revisionStore.computeGraphHash(nodes, []));
  });
});

describe("a run uses the graph its revision captured", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("hands the steps the pinned graph even after the live one was edited", async () => {
    const env = await freshEnv();
    const seen: unknown[] = [];
    const probe: OperationAdapter<{ projectId: string; modelGraphAssetId: string }> = {
      operationId: "test.probe", operationVersion: 1, owningModule: "test", inputPorts: [], outputPorts: [], requiredCapabilities: ["manualExecution"], sideEffects: "read-only", usesEngine: false,
      capabilities: { cancellation: false, resume: false, batching: false, retries: false, samplePreview: false, deterministicCaching: false, fitApplyModes: false },
      validate: async () => ({ ok: true, issues: [] }),
      execute: async (ctx): Promise<ExecuteResult> => {
        seen.push(ctx.pinnedAssets?.[ctx.config.modelGraphAssetId]);
        return { ok: true, outputs: {}, diagnostics: [] };
      },
    };
    env.registry.registerOperationAdapter(probe);
    const graph = saveModelGraph(env, graphV1);
    const node: PipelineNode = { id: "probe", operationId: "test.probe", operationVersion: 1, config: { projectId: "proj-1", modelGraphAssetId: graph.id }, inputs: [], outputs: [] };
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: [node], edges: [], requiredCapabilities: ["manualExecution"] });

    saveModelGraph(env, graphV2, graph.id); // edited after publishing, before the run
    env.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    try {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      const run = await env.coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("succeeded");
    } finally {
      stop();
    }
    expect(seen).toEqual([graphV1]);
  });
});

describe("loadLinearPipeline with a pinned graph", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("reads the pinned workflow instead of the live one, and still needs the asset to exist", async () => {
    const env = await freshEnv();
    await import("../../../lib/ml/preprocessing/transforms/index");
    const flow = env.projectStore.upsertAsset({ type: "prepFlow", name: "flow", status: "ready", module: "prepFlow", inputs: [], metadata: { graph: { nodes: [], edges: [] } } }, "proj-1")!;
    // Live graph is unusable (no output node); a pinned one with none either — both refuse, but the message comes from the graph read.
    const live = env.support.loadLinearPipeline("proj-1", flow.id);
    expect(live.ok).toBe(false);
    const withPinned = env.support.loadLinearPipeline("proj-1", flow.id, { [flow.id]: { nodes: [], edges: [], outputNodeId: "nope" } });
    expect(withPinned.ok).toBe(false);
    if (!live.ok && !withPinned.ok) expect(withPinned.message).not.toBe(live.message);
    expect(env.support.loadLinearPipeline("proj-1", "gone", { gone: { nodes: [] } }).ok).toBe(false);
  });
});

describe("a published pipeline whose model graph changed since", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function published(env: Env, graphId: string) {
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: [trainNode(graphId)], edges: [], requiredCapabilities: ["manualExecution"] });
    return (await env.revisionStore.getDefinition(revision.definitionId))!;
  }

  it("is not flagged while the graph is as it was, and is once the graph is edited or removed", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const definition = await published(env, graph.id);
    expect(await env.revisionStore.hasPinnedDrift(definition)).toBe(false);

    saveModelGraph(env, graphV2, graph.id); // edited in Model Builder
    expect(await env.revisionStore.hasPinnedDrift(definition)).toBe(true);

    // Publishing again picks the change up, and it is no longer flagged.
    const republished = await env.revisionStore.publishRevision({ projectId: "proj-1", definitionId: definition.id, name: "p", nodes: [trainNode(graph.id)], edges: [], requiredCapabilities: ["manualExecution"] });
    expect(await env.revisionStore.hasPinnedDrift((await env.revisionStore.getDefinition(republished.definitionId))!)).toBe(false);

    env.projectStore.removeAsset(graph.id, "proj-1");
    expect(await env.revisionStore.hasPinnedDrift((await env.revisionStore.getDefinition(definition.id))!)).toBe(true);
  });

  it("is never flagged for a pipeline that reads no graph, or one that was never published", async () => {
    const env = await freshEnv();
    const readOnly: PipelineNode[] = [{ id: "n", operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId: "d" }, inputs: [], outputs: ["output"] }];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: readOnly, edges: [], requiredCapabilities: ["manualExecution"] });
    expect(await env.revisionStore.hasPinnedDrift((await env.revisionStore.getDefinition(revision.definitionId))!)).toBe(false);

    const draft = await env.revisionStore.saveDraft({ projectId: "proj-1", name: "d", nodes: [trainNode("whatever")], edges: [], layout: {} });
    expect(await env.revisionStore.hasPinnedDrift(draft)).toBe(false);
  });

  it("flags a graph that had nothing saved when published and has one now", async () => {
    const env = await freshEnv();
    const empty = env.projectStore.upsertAsset({ type: "modelGraph", name: "blank", status: "draft", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    const definition = await published(env, empty.id);
    expect(await env.revisionStore.hasPinnedDrift(definition)).toBe(false);
    saveModelGraph(env, graphV1, empty.id);
    expect(await env.revisionStore.hasPinnedDrift(definition)).toBe(true);
  });
});

describe("listPinnedDrift", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function revisionFor(env: Env, assetId: string) {
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "p", nodes: [trainNode(assetId)], edges: [], requiredCapabilities: ["manualExecution"] });
    return revision;
  }

  it("names the asset that changed, with the graph as pinned and as it is now, and the steps that read it", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const revision = await revisionFor(env, graph.id);
    expect(await env.pinned.listPinnedDrift("proj-1", revision.nodes, revision.dependencySnapshots)).toEqual([]);

    saveModelGraph(env, graphV2, graph.id);
    const drift = await env.pinned.listPinnedDrift("proj-1", revision.nodes, revision.dependencySnapshots);
    expect(drift).toEqual([{ assetId: graph.id, assetName: "my-model", nodeIds: ["train"], state: "changed", pinned: graphV1, current: graphV2 }]);
  });

  it("says when the asset is gone, and when one that had nothing saved gets a graph", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const revision = await revisionFor(env, graph.id);
    env.projectStore.removeAsset(graph.id, "proj-1");
    const gone = await env.pinned.listPinnedDrift("proj-1", revision.nodes, revision.dependencySnapshots);
    expect(gone).toEqual([{ assetId: graph.id, assetName: graph.id, nodeIds: ["train"], state: "removed", pinned: graphV1 }]);

    const blank = env.projectStore.upsertAsset({ type: "modelGraph", name: "blank", status: "draft", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    const second = await revisionFor(env, blank.id);
    expect(await env.pinned.listPinnedDrift("proj-1", second.nodes, second.dependencySnapshots)).toEqual([]);
    saveModelGraph(env, graphV1, blank.id);
    expect(await env.pinned.listPinnedDrift("proj-1", second.nodes, second.dependencySnapshots)).toEqual([expect.objectContaining({ assetId: blank.id, state: "added", current: graphV1 })]);
  });

  it("agrees with the yes/no check publishing uses, and lists a graph once however many steps read it", async () => {
    const env = await freshEnv();
    const graph = saveModelGraph(env, graphV1);
    const nodes: PipelineNode[] = [trainNode(graph.id), { ...trainNode(graph.id), id: "train-2" }];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "two", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
    saveModelGraph(env, graphV2, graph.id);
    const drift = await env.pinned.listPinnedDrift("proj-1", revision.nodes, revision.dependencySnapshots);
    expect(drift).toHaveLength(1);
    expect(drift[0].nodeIds).toEqual(["train", "train-2"]);
    expect(await env.pinned.pinnedContentDrifted("proj-1", revision.nodes, revision.dependencySnapshots)).toBe(drift.length > 0);
  });
});
