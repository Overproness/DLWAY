// "Apply and compare" (M10): an X-ray fix made on a copy of what a run used, saved as its own design and queued with the same data version and seed; two more seeds of each side on
// request; the open design untouched.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { variantOf } from "../../../lib/ml/applyAndCompare";
import type { ModelGraph, TrainingSettings } from "../../../components/studio/builder/types";

const graph: ModelGraph = {
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "4" } },
    { id: "d", type: "dense", x: 0, y: 0, config: { units: 8, activation: "relu" } },
    { id: "opt", type: "adam", x: 0, y: 0, config: { lr: 0.01 } },
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "y", taskType: "classification" } },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "d", toPort: 0 },
    { id: "c2", fromNode: "d", fromPort: 0, toNode: "out", toPort: 0 },
  ],
};
const training = { modelName: "net", epochs: 3, batchSize: 8 } as unknown as TrainingSettings;

describe("the variant of a design", () => {
  it("changes a copy: a setting on a layer, a learning rate on the optimizer, a training choice", () => {
    const set = variantOf(graph, training, { kind: "set", label: "Use leaky ReLU", nodeId: "d", key: "activation", value: "leaky_relu" })!;
    expect(set.graph.nodes.find((n) => n.id === "d")!.config.activation).toBe("leaky_relu");
    expect(graph.nodes[1].config.activation).toBe("relu");
    expect(variantOf(graph, training, { kind: "training", label: "×0.1", key: "learningRate", value: 0.001 })!.graph.nodes.find((n) => n.id === "opt")!.config.lr).toBe(0.001);
    expect(variantOf(graph, training, { kind: "training", label: "stop early", key: "earlyStoppingEnabled", value: true })!.training.earlyStoppingEnabled).toBe(true);
    expect(variantOf(graph, training, { kind: "training", label: "decay", key: "weightDecay", value: 1e-4 })).toBeNull(); // adam has none
    expect(variantOf(graph, training, { kind: "set", label: "gone", nodeId: "nope", key: "a", value: 1 })).toBeNull();
  });
});

describe("applying and comparing", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function env() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("../../../lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    const queue = await import("../../../lib/studio/trainingQueue");
    queue.resetTrainingQueueForTests(null);
    const compare = await import("../../../lib/ml/applyAndCompare");
    const open = store.upsertAsset({ type: "modelGraph", name: "net", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    store.setActiveAsset("modelGraphId", open.id, "proj-1");
    const run = store.upsertAsset({ type: "trainingRun", name: "net, training", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", engine: "tfjs", modelName: "net", modelGraphId: open.id, datasetAssetId: "ds", dataVersionId: "dsv", datasetVersionNumber: 2, hyperparams: { runSeed: 11 }, design: { nodes: graph.nodes, connections: graph.connections, training }, metrics: { valLoss: 0.5 } } }, "proj-1")!;
    return { store, queue, compare, open, run };
  }

  it("saves the changed design beside the open one and queues it on the same data and seed, then repeats both with more seeds", async () => {
    const { store, queue, compare, open, run } = await env();
    const result = compare.applyAndCompare("proj-1", run.id, { kind: "training", label: "Lower the learning rate by ×0.1", key: "learningRate", value: 0.001 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(store.peekProject("proj-1")!.active.modelGraphId).toBe(open.id);
    expect(store.getAsset(result.designId, "proj-1")!.name).toContain("Lower the learning rate");
    const [entry] = queue.getTrainingQueue();
    expect(entry).toMatchObject({ datasetId: "ds", versionId: "dsv", versionNumber: 2, modelGraphId: result.designId });
    expect(entry.design.training).toMatchObject({ runSeed: 11, compareWith: run.id, compareFix: "Lower the learning rate by ×0.1" });
    expect((entry.design.nodes as ModelGraph["nodes"]).find((n) => n.id === "opt")!.config.lr).toBe(0.001);

    // The variant's run, as it would be kept.
    const variant = store.upsertAsset({ type: "trainingRun", name: "v, training", status: "ready", module: "modelBuilder", inputs: [], metadata: { ...run.metadata, modelGraphId: result.designId, modelName: "net + lower", design: { nodes: entry.design.nodes, connections: entry.design.connections, training: entry.design.training } } }, "proj-1")!;
    const repeated = compare.repeatBoth("proj-1", run.id, variant.id);
    expect(repeated).toEqual({ ok: true, queued: 4 });
    const added = queue.getTrainingQueue().slice(1);
    expect(added.map((e) => (e.design.training as { runSeed: number }).runSeed)).toEqual([12, 13, 12, 13]);
    expect(new Set(added.map((e) => (e.design.training as { group: string }).group)).size).toBe(2);
    expect(added.every((e) => !(e.design.training as { compareWith?: string }).compareWith)).toBe(true);
    expect(store.getAsset(run.id, "proj-1")!.metadata.group).toBe(`compare-${run.id}`);
  });

  it("repeats one run with new seeds, grouped, never repeating a seed the group has", async () => {
    const { store, queue, compare, run } = await env();
    const first = compare.repeatRun("proj-1", run.id, 3);
    expect(first).toEqual({ ok: true, queued: 3, seeds: [12, 13, 14] });
    expect(store.getAsset(run.id, "proj-1")!.metadata.group).toBe(`repeat-${run.id}`);
    const entries = queue.getTrainingQueue();
    expect(entries.every((e) => (e.design.training as { group: string }).group === `repeat-${run.id}`)).toBe(true);
    // one of them, kept as a run: the next repeat counts on from it
    store.upsertAsset({ type: "trainingRun", name: "again", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", hyperparams: { runSeed: 14, group: `repeat-${run.id}` } } }, "proj-1");
    expect(compare.repeatRun("proj-1", run.id, 2)).toMatchObject({ seeds: [15, 16] });
  });

  it("says why it cannot, for a run that did not keep its data", async () => {
    const { store, compare, run } = await env();
    store.upsertAsset({ ...store.getAsset(run.id, "proj-1")!, metadata: { dataVersionId: null } }, "proj-1");
    const result = compare.applyAndCompare("proj-1", run.id, { kind: "training", label: "x", key: "learningRate", value: 1 });
    expect(result.ok).toBe(false);
  });
});
