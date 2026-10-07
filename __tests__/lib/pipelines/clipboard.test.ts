// Copy and paste of pipeline steps: a copy is the text Export would write for the chosen steps, and a paste adds such text's steps to
// the pipeline being edited.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PipelineEdge, PipelineNode, PipelineParameter } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  await import("../../../lib/pipelines/adapters/index");
  return import("../../../lib/pipelines/portability/clipboard");
}

const read: PipelineNode = { id: "read", operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId: "ds-1", policy: { policy: "latestReady" } }, inputs: [], outputs: [] };
const split: PipelineNode = {
  id: "split",
  operationId: "ml.splitDataset",
  operationVersion: 1,
  config: { projectId: "proj-1", trainFraction: 0.7, valFraction: 0.15, splitMode: "random", randomSeed: 42, output: { mode: "dedicated" } },
  parameterBindings: { randomSeed: "seed" },
  inputs: [],
  outputs: [],
};
const wire: PipelineEdge = { sourceNodeId: "read", sourcePort: "output", targetNodeId: "split", targetPort: "data", kind: "data" };
const seed: PipelineParameter = { name: "seed", type: "number", default: 42 };
const unused: PipelineParameter = { name: "unused", type: "string", default: "x" };
const working = { name: "Iris flow", nodes: [read, split], edges: [wire], parameters: [seed, unused], layout: { read: { x: 10, y: 20 }, split: { x: 310, y: 20 } } };

let made = 0;
const place = () => ({ center: { x: 1000, y: 500 }, newId: () => `node_new${++made}` });

describe("pipeline steps on the clipboard", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("copies the chosen steps as a pipeline file: their wires, the parameters they are bound to, nothing of this project", async () => {
    const clipboard = await freshEnv();
    const text = clipboard.copyStepsText("proj-1", working, new Set(["read", "split"]))!;
    const file = JSON.parse(text);
    expect(file).toMatchObject({ format: "dlway-pipeline", pipeline: { name: "Iris flow" } });
    expect(file.nodes.map((n: { id: string }) => n.id)).toEqual(["read", "split"]);
    expect(file.edges).toHaveLength(1);
    expect(file.parameters.map((p: { name: string }) => p.name)).toEqual(["seed"]);
    expect(text).not.toContain("proj-1");

    // One step of the two: the wire to the other is left behind.
    const one = JSON.parse(clipboard.copyStepsText("proj-1", working, new Set(["read"]))!);
    expect([one.nodes.length, one.edges.length, one.parameters.length, Object.keys(one.layout)]).toEqual([1, 0, 0, ["read"]]);
    expect(clipboard.copyStepsText("proj-1", working, new Set())).toBeNull();
  });

  it("pastes them as new steps of this project, wired as they were, around the point", async () => {
    const clipboard = await freshEnv();
    const text = clipboard.copyStepsText("proj-1", working, new Set(["read", "split"]))!;
    const pasted = await clipboard.pasteStepsText("proj-2", text, { ...working, parameters: [] }, place());
    expect(pasted.ok).toBe(true);
    if (!pasted.ok) return;
    const [a, b] = pasted.nodes;
    expect([a.id, b.id].some((id) => id === "read" || id === "split")).toBe(false);
    expect((a.config as { projectId: string }).projectId).toBe("proj-2");
    expect(pasted.edges).toEqual([{ ...wire, sourceNodeId: a.id, targetNodeId: b.id }]);
    // The parameter the split is bound to comes with it.
    expect(pasted.parameters).toEqual([seed]);
    expect(b.parameterBindings).toEqual({ randomSeed: "seed" });
    // Side by side as they were, with the pair's middle on the point.
    expect(pasted.layout[b.id].x - pasted.layout[a.id].x).toBe(300);
    expect(pasted.layout[a.id].x).toBeLessThan(1000);
    expect(pasted.layout[b.id].x + 200).toBeGreaterThan(1000);
  });

  it("uses this pipeline's parameter when it already has one by that name, and says so when the type differs", async () => {
    const clipboard = await freshEnv();
    const text = clipboard.copyStepsText("proj-1", working, new Set(["split"]))!;
    const same = await clipboard.pasteStepsText("proj-1", text, working, place());
    expect(same.ok && same.parameters).toEqual([seed, unused]);
    expect(same.ok && same.notes).toEqual([]);
    const other = await clipboard.pasteStepsText("proj-1", text, { ...working, parameters: [{ name: "seed", type: "string", default: "a" }] }, place());
    expect(other.ok && other.parameters).toHaveLength(1);
    expect(other.ok && other.notes.join(" ")).toContain('already has a parameter "seed"');
  });

  it("refuses text that is not a pipeline file, and steps this DLWAY does not have", async () => {
    const clipboard = await freshEnv();
    expect(await clipboard.pasteStepsText("proj-1", "hello", working, place())).toMatchObject({ ok: false });
    expect(await clipboard.pasteStepsText("proj-1", '{"version":"1.0","nodes":[],"connections":[]}', working, place())).toMatchObject({ ok: false });
    const text = clipboard.copyStepsText("proj-1", working, new Set(["read"]))!.replace("dataHub.readDataset", "nowhere.unknownStep");
    const refused = await clipboard.pasteStepsText("proj-1", text, working, place());
    expect(refused).toMatchObject({ ok: false });
    expect(!refused.ok && refused.message).toContain("nowhere.unknownStep");
  });

  it("does not stack a second paste on the first", async () => {
    const clipboard = await freshEnv();
    const text = clipboard.copyStepsText("proj-1", working, new Set(["read"]))!;
    const first = await clipboard.pasteStepsText("proj-1", text, working, place());
    if (!first.ok) throw new Error(first.message);
    const again = await clipboard.pasteStepsText("proj-1", text, { ...working, layout: { ...working.layout, ...first.layout } }, place());
    if (!again.ok) throw new Error(again.message);
    expect(Object.values(again.layout)[0]).not.toEqual(Object.values(first.layout)[0]);
  });
});
