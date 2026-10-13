import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";

async function freshStores() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../lib/project-store");
  const lineageGraph = await import("../../lib/dataHub/lineageGraph");
  return { projectStore, lineageGraph };
}

describe("lib/dataHub/lineageGraph.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
  });

  it("returns null for an unknown asset id", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    expect(lineageGraph.buildLineageGraph("nope")).toBeNull();
  });

  it("a lone asset with no lineage has no ancestors, no descendants, and no impact", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({ id: "ds1", kind: "target", depth: 0 });
    expect(graph.edges).toEqual([]);
    expect(graph.impact).toEqual([]);
    expect(graph.staleDescendantNames).toEqual([]);
  });

  it("finds a real ancestor via recordLineage (dataSource -> datasetVersion)", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    const v1 = projectStore.upsertAsset({ id: "dsv1", type: "datasetVersion", name: "orders, v1", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.recordLineage([ds.id], v1.id);

    const graph = lineageGraph.buildLineageGraph(v1.id)!;
    const ancestor = graph.nodes.find((n) => n.id === "ds1");
    expect(ancestor).toMatchObject({ kind: "ancestor", type: "dataSource", depth: -1 });
    expect(graph.edges).toContainEqual({ id: "ds1->dsv1", from: "ds1", to: "dsv1" });
  });

  it("finds real descendants across multiple real consumer types and groups impact by type", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.upsertAsset({ id: "flow1", type: "prepFlow", name: "clean-orders", module: "prepFlow", status: "ready", metadata: {}, inputs: [ds.id] });
    projectStore.upsertAsset({ id: "graph1", type: "modelGraph", name: "fraud-detector", module: "modelBuilder", status: "ready", metadata: {}, inputs: [ds.id] });
    projectStore.upsertAsset({ id: "run1", type: "trainingRun", name: "run-3", module: "fineTune", status: "ready", metadata: {}, inputs: [ds.id] });

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    expect(graph.nodes.filter((n) => n.kind === "descendant").map((n) => n.id).sort()).toEqual(["flow1", "graph1", "run1"]);
    expect(graph.impact.find((g) => g.type === "prepFlow")).toMatchObject({ label: "PrepFlow flow", count: 1, names: ["clean-orders"] });
    expect(graph.impact.find((g) => g.type === "modelGraph")).toMatchObject({ label: "Model graph", count: 1, names: ["fraud-detector"] });
    expect(graph.impact.find((g) => g.type === "trainingRun")).toMatchObject({ label: "Training run", count: 1, names: ["run-3"] });
  });

  it("follows a real multi-hop chain (trainingRun -> modelArtifact) at the correct depth", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.upsertAsset({ id: "run1", type: "trainingRun", name: "run-3", module: "fineTune", status: "ready", metadata: {}, inputs: [ds.id] });
    projectStore.upsertAsset({ id: "artifact1", type: "modelArtifact", name: "run-3.onnx", module: "fineTune", status: "ready", metadata: {}, inputs: ["run1"] });

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    const run = graph.nodes.find((n) => n.id === "run1")!;
    const artifact = graph.nodes.find((n) => n.id === "artifact1")!;
    expect(run.depth).toBe(1);
    expect(artifact.depth).toBe(2);
    expect(graph.impact.map((g) => g.type).sort()).toEqual(["modelArtifact", "trainingRun"]);
  });

  it("multiple assets of the same type are grouped into one impact entry with multiple names", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.upsertAsset({ id: "run1", type: "trainingRun", name: "run-1", module: "fineTune", status: "ready", metadata: {}, inputs: [ds.id] });
    projectStore.upsertAsset({ id: "run2", type: "trainingRun", name: "run-2", module: "fineTune", status: "ready", metadata: {}, inputs: [ds.id] });

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    expect(graph.impact).toEqual([{ type: "trainingRun", label: "Training run", count: 2, names: ["run-1", "run-2"] }]);
  });

  it("excludes an archived descendant from both the node list and impact, matching markDependentsStale's own convention", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.upsertAsset({ id: "flow1", type: "prepFlow", name: "old-flow", module: "prepFlow", status: "archived", metadata: {}, inputs: [ds.id] });

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    expect(graph.nodes.find((n) => n.id === "flow1")).toBeUndefined();
    expect(graph.impact).toEqual([]);
  });

  it("surfaces a genuinely stale descendant's name, not a fabricated staleness prediction", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.upsertAsset({ id: "flow1", type: "prepFlow", name: "clean-orders", module: "prepFlow", status: "stale", metadata: {}, inputs: [ds.id] });
    projectStore.upsertAsset({ id: "flow2", type: "prepFlow", name: "fresh-flow", module: "prepFlow", status: "ready", metadata: {}, inputs: [ds.id] });

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    expect(graph.staleDescendantNames).toEqual(["clean-orders"]);
  });

  it("reconstructs a real edge between two nodes already in the set, not just tree-walk edges", async () => {
    const { projectStore, lineageGraph } = await freshStores();
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const ds = projectStore.upsertAsset({ id: "ds1", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} })!;
    projectStore.upsertAsset({ id: "graph1", type: "modelGraph", name: "fraud-detector", module: "modelBuilder", status: "ready", metadata: {}, inputs: [ds.id] });
    // generatedCode depends on BOTH the modelGraph and the dataset directly, matching
    // BuilderCanvas.tsx's own real `inputs: [graphAsset.id, ...datasetId]` shape.
    projectStore.upsertAsset({ id: "code1", type: "generatedCode", name: "train.py", module: "modelBuilder", status: "ready", metadata: {}, inputs: ["graph1", ds.id] });

    const graph = lineageGraph.buildLineageGraph(ds.id)!;
    expect(graph.edges).toContainEqual({ id: "ds1->code1", from: "ds1", to: "code1" });
    expect(graph.edges).toContainEqual({ id: "graph1->code1", from: "graph1", to: "code1" });
  });
});
