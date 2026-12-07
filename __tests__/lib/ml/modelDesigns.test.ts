// A project's model designs: saving one without disturbing the others, and the set of them.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { DEFAULT_TRAINING } from "../../../components/studio/builder/types";

const node = (id: string, type: string) => ({ id, type, x: 0, y: 0, config: {} });
const snapshot = (name: string, nodes = [node("a", "input"), node("b", "dense"), node("c", "comment")]) => ({
  graph: { nodes, connections: [] },
  training: { ...DEFAULT_TRAINING, modelName: name },
  gridSnap: true,
});

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "One");
  projectStore.ensureProject("proj-2", "Two");
  projectStore.setActiveProjectId("proj-1");
  const designs = await import("../../../lib/ml/modelDesigns");
  return { projectStore, designs };
}

describe("lib/ml/modelDesigns.ts, saving a design", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("creates a design when there is none and opens it, then updates that same one", async () => {
    const { projectStore, designs } = await freshEnv();
    const first = designs.saveModelGraph("proj-1", null, snapshot("iris-net"), { activate: true })!;
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(first.id);
    const again = designs.saveModelGraph("proj-1", first.id, snapshot("iris-net", [node("a", "input")]), { activate: true })!;
    expect(again.id).toBe(first.id);
    expect(projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "modelGraph")).toHaveLength(1);
  });

  it("does not make the saved design the open one unless asked, so a save for the design being left cannot undo the switch", async () => {
    const { projectStore, designs } = await freshEnv();
    const left = designs.saveModelGraph("proj-1", null, snapshot("left"), { activate: true })!;
    const next = designs.createModelDesign("proj-1", { name: "next" })!;
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(next.id);

    designs.saveModelGraph("proj-1", left.id, snapshot("left", [node("a", "input"), node("b", "dense")]), { activate: false });
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(next.id);
  });

  it("saves into the project it is told to, not the open one", async () => {
    const { projectStore, designs } = await freshEnv();
    projectStore.setActiveProjectId("proj-2");
    const saved = designs.saveModelGraph("proj-1", null, snapshot("late"), { activate: true })!;
    expect(projectStore.getAsset(saved.id, "proj-1")).not.toBeNull();
    expect(projectStore.getProjectAssets("proj-2")).toHaveLength(0);
    expect(projectStore.peekProject("proj-1")!.active.modelGraphId).toBe(saved.id);
    expect(projectStore.peekProject("proj-2")!.active.modelGraphId).toBeUndefined();
  });

  it("does not bring back a design that was deleted while a save was waiting", async () => {
    const { projectStore, designs } = await freshEnv();
    const saved = designs.saveModelGraph("proj-1", null, snapshot("doomed"), { activate: true })!;
    expect(designs.deleteModelDesign("proj-1", saved.id)).toBe(true);
    expect(designs.saveModelGraph("proj-1", saved.id, snapshot("doomed"), { activate: true })).toBeNull();
    expect(projectStore.getAsset(saved.id, "proj-1")).toBeNull();
  });

  it("does not bring back a project that was deleted while a save was waiting", async () => {
    const { projectStore, designs } = await freshEnv();
    await projectStore.deleteProject("proj-2");
    expect(designs.saveModelGraph("proj-2", null, snapshot("orphan"), { activate: true })).toBeNull();
    expect(projectStore.peekProject("proj-2")).toBeNull();
  });

  it("never writes over a Research architecture whose source code is authoritative", async () => {
    const { projectStore, designs } = await freshEnv();
    const pinned = projectStore.upsertAsset(
      { type: "modelGraph", name: "paper", status: "ready", module: "modelBuilder", inputs: [], metadata: { graph: { nodes: [node("a", "input")], connections: [] }, researchAuthority: "code" } },
      "proj-1",
    )!;
    expect(designs.saveModelGraph("proj-1", pinned.id, snapshot("paper"), { activate: true })).toBeNull();
    expect((projectStore.getAsset(pinned.id, "proj-1")!.metadata.graph as { nodes: unknown[] }).nodes).toHaveLength(1);
  });
});

describe("lib/ml/modelDesigns.ts, the set of designs", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("starts a new design empty, named so as not to clash, and opens it", async () => {
    const { projectStore, designs } = await freshEnv();
    const first = designs.createModelDesign("proj-1")!;
    const second = designs.createModelDesign("proj-1")!;
    expect([first.name, second.name]).toEqual(["Untitled model", "Untitled model 2"]);
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(second.id);
    const stored = second.metadata.graph as { nodes: unknown[]; connections: unknown[]; training: { modelName: string } };
    expect(stored.nodes).toEqual([]);
    expect(stored.connections).toEqual([]);
    expect(stored.training.modelName).toBe("Untitled model 2");
  });

  it("lists the open design first, counts layers without comments, and counts each design's runs", async () => {
    const { projectStore, designs } = await freshEnv();
    const a = designs.saveModelGraph("proj-1", null, snapshot("alpha"), { activate: true, newId: "g-alpha" })!;
    const b = designs.createModelDesign("proj-1", { name: "beta" })!;
    projectStore.upsertAsset({ type: "trainingRun", name: "alpha, training", status: "ready", module: "modelBuilder", inputs: [a.id], metadata: { modelGraphId: a.id } }, "proj-1");
    projectStore.upsertAsset({ type: "trainingRun", name: "alpha, training 2", status: "ready", module: "modelBuilder", inputs: [a.id], metadata: { modelGraphId: a.id } }, "proj-1");

    const listed = designs.listModelDesigns("proj-1");
    expect(listed.map((design) => design.name)).toEqual(["beta", "alpha"]);
    expect(listed[0]).toMatchObject({ id: b.id, active: true, layers: 0, runs: 0 });
    expect(listed[1]).toMatchObject({ id: a.id, active: false, layers: 2, runs: 2 }); // input + dense; the comment is not a layer
  });

  it("copies a design under a new name without touching the original", async () => {
    const { designs } = await freshEnv();
    const original = designs.saveModelGraph("proj-1", null, snapshot("alpha"), { activate: true })!;
    const copy = designs.duplicateModelDesign("proj-1", original.id)!;
    expect(copy.id).not.toBe(original.id);
    expect(copy.name).toBe("alpha copy");
    const copied = copy.metadata.graph as { nodes: { id: string }[]; training: { modelName: string } };
    expect(copied.nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect(copied.training.modelName).toBe("alpha copy");
    expect((designs.listModelDesigns("proj-1").find((d) => d.id === original.id))!.name).toBe("alpha");
    // A copy has its own layers: editing it later does not edit the original.
    expect(copied.nodes).not.toBe((original.metadata.graph as { nodes: unknown[] }).nodes);
  });

  it("opens another design", async () => {
    const { projectStore, designs } = await freshEnv();
    const a = designs.createModelDesign("proj-1", { name: "alpha" })!;
    designs.createModelDesign("proj-1", { name: "beta" });
    expect(designs.openModelDesignById("proj-1", a.id)).toBe(true);
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(a.id);
    expect(designs.openModelDesignById("proj-1", "nope")).toBe(false);
  });

  it("deletes a design, opens the most recent other one, and leaves its models and runs alone", async () => {
    const { projectStore, designs } = await freshEnv();
    const a = designs.createModelDesign("proj-1", { name: "alpha" })!;
    const b = designs.createModelDesign("proj-1", { name: "beta" })!;
    const model = projectStore.upsertAsset({ type: "modelArtifact", name: "beta-model", status: "ready", module: "modelBuilder", inputs: [], metadata: { modelGraphId: b.id } }, "proj-1")!;
    const run = projectStore.upsertAsset({ type: "trainingRun", name: "beta, training", status: "ready", module: "modelBuilder", inputs: [b.id], metadata: { modelGraphId: b.id } }, "proj-1")!;

    expect(designs.deleteModelDesign("proj-1", b.id)).toBe(true);
    expect(projectStore.getAsset(b.id, "proj-1")).toBeNull();
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(a.id);
    expect(projectStore.getAsset(model.id, "proj-1")).not.toBeNull();
    expect(projectStore.getAsset(run.id, "proj-1")).not.toBeNull();
  });

  it("deleting the open design never leaves the project with no design open while another exists (the Builder would save its stale layers over that other design)", async () => {
    const { projectStore, designs } = await freshEnv();
    const a = designs.createModelDesign("proj-1", { name: "alpha" })!;
    const b = designs.createModelDesign("proj-1", { name: "beta" })!;
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBe(b.id);
    const seen: (string | undefined)[] = [];
    const stop = projectStore.subscribeProject((project) => seen.push(project?.active.modelGraphId));
    expect(designs.deleteModelDesign("proj-1", b.id)).toBe(true);
    stop();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((open) => open === a.id)).toBe(true);
    expect(projectStore.getAsset(b.id, "proj-1")).toBeNull();
  });

  it("deleting the only design leaves the project with none open", async () => {
    const { projectStore, designs } = await freshEnv();
    const only = designs.createModelDesign("proj-1")!;
    expect(designs.deleteModelDesign("proj-1", only.id)).toBe(true);
    expect(projectStore.getActiveProject()!.active.modelGraphId).toBeUndefined();
    expect(designs.deleteModelDesign("proj-1", only.id)).toBe(false);
  });

  it("will not delete something that is not a design", async () => {
    const { projectStore, designs } = await freshEnv();
    const model = projectStore.upsertAsset({ type: "modelArtifact", name: "m", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    expect(designs.deleteModelDesign("proj-1", model.id)).toBe(false);
    expect(projectStore.getAsset(model.id, "proj-1")).not.toBeNull();
  });
});
