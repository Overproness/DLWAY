// @vitest-environment jsdom
// The open design is changed from outside the canvas (the Studio Agent's builder.edit writes a new version of the same design asset). The canvas takes that in as one
// undoable edit when it has nothing unsaved, and leaves it alone when it has, so its own autosave can never write the old graph over the new one.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { DEFAULT_TRAINING, type ModelGraph } from "../../../components/studio/builder/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Object.assign(globalThis, { Blob: NodeBlob, File: NodeFile });
class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;

let root: Root;
let container: HTMLDivElement;

const node = (id: string, type: string, y: number, config: Record<string, string | number> = {}) => ({ id, type, x: 0, y, config });
const chain = (units: number): ModelGraph => ({
  nodes: [node("in", "input", 0, { shape: "4" }), node("d1", "dense", 120, { units, activation: "relu" }), node("d2", "dense", 240, { units: 3, activation: "softmax" })],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "d1", toPort: 0 },
    { id: "c2", fromNode: "d1", fromPort: 0, toNode: "d2", toPort: 0 },
  ],
});

async function setup() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("p1", "One");
  projectStore.setActiveProjectId("p1");
  const designs = await import("../../../lib/ml/modelDesigns");
  const saved = designs.saveModelGraph("p1", null, { graph: chain(8), training: { ...DEFAULT_TRAINING, modelName: "m", epochs: 10 }, gridSnap: true }, { activate: true })!;
  const { useBuilderGraph } = await import("../../../components/studio/builder/useBuilderGraph");
  let latest: ReturnType<typeof useBuilderGraph> | null = null;
  function Probe() {
    latest = useBuilderGraph({ dataset: null, runtimeTarget: "browser", runLocked: false, canvas: null });
    return null;
  }
  await act(async () => {
    root.render(createElement(ReactFlowProvider, null, createElement(Probe)));
  });
  return { designs, saved, hook: () => latest! };
}

const unitsOf = (graph: ModelGraph) => graph.nodes.find((n) => n.id === "d1")!.config.units;

beforeEach(() => {
  installOpfsShim();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  uninstallOpfsShim();
});

describe("the open design edited from outside the canvas", () => {
  it("takes the new version in as one undoable edit, with the training settings that came with it", async () => {
    const { designs, saved, hook } = await setup();
    expect(unitsOf(hook().graph)).toBe(8);
    await act(async () => {
      designs.saveModelGraph("p1", saved.id, { graph: chain(64), training: { ...DEFAULT_TRAINING, modelName: "m", epochs: 30 }, gridSnap: true }, { activate: false });
    });
    expect(unitsOf(hook().graph)).toBe(64);
    expect(hook().training.epochs).toBe(30);
    expect(hook().canUndo).toBe(true);
    await act(async () => hook().undo());
    expect(unitsOf(hook().graph)).toBe(8);
  });

  it("leaves a canvas with unsaved edits alone", async () => {
    const { designs, saved, hook } = await setup();
    // A change on the canvas that the autosave has not written yet.
    await act(async () => hook().updateConfig("d1", { units: 99 }));
    expect(unitsOf(hook().graph)).toBe(99);
    await act(async () => {
      designs.saveModelGraph("p1", saved.id, { graph: chain(64), training: { ...DEFAULT_TRAINING, modelName: "m" }, gridSnap: true }, { activate: false });
    });
    expect(unitsOf(hook().graph)).toBe(99);
  });

  it("does nothing when the canvas saves its own edit", async () => {
    const { hook } = await setup();
    await act(async () => hook().updateConfig("d1", { units: 12 }));
    await act(async () => {
      hook().persist();
    });
    expect(unitsOf(hook().graph)).toBe(12);
    expect(hook().canUndo).toBe(true);
  });
});
