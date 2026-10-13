import { describe, it, expect } from "vitest";
import {
  applyMemoryFixes,
  assumedBrowserBudgetBytes,
  estimateTrainingMemory,
  fixesToFit,
  memoryOf,
  memoryWithFixes,
  suggestMemoryFixes,
} from "../../components/studio/builder/memoryEstimate";
import { estimateModelResources } from "../../components/studio/builder/resourceEstimator";
import type { BuilderNodeData, Connection, ModelGraph } from "../../components/studio/builder/types";

const node = (id: string, type: string, config: BuilderNodeData["config"] = {}): BuilderNodeData => ({ id, type, x: 0, y: 0, config });
const chain = (nodes: BuilderNodeData[]): ModelGraph => ({
  nodes,
  connections: nodes.slice(1).map((n, i): Connection => ({ id: `${nodes[i].id}->${n.id}`, fromNode: nodes[i].id, fromPort: 0, toNode: n.id, toPort: 0 })),
});

/** Input(4) → Dense(8) → Dense(3) → loss: 67 parameters. */
const mlp = chain([node("in", "input", { shape: "4" }), node("h", "dense", { units: 8 }), node("out", "dense", { units: 3 }), node("loss", "cross_entropy")]);

/** A small image model whose weight is one wide Dense after a Flatten. */
const cnn = chain([
  node("in", "input", { shape: "32,32,3" }),
  node("conv", "conv2d", { out_channels: 32, kernel_size: 3 }),
  node("flat", "flatten"),
  node("wide", "dense", { units: 4096 }),
  node("out", "dense", { units: 10 }),
  node("loss", "cross_entropy"),
]);

const GIB = 1024 ** 3;
const ids = () => ({ node: "new-pool", connection: "new-link" });

describe("memoryEstimate.ts, what a run needs", () => {
  it("counts each parameter three times and each activation twice per sample in the batch", () => {
    const memory = memoryOf(mlp, 32);
    // (4·8 + 8) + (8·3 + 3) = 67 parameters × 4 bytes × 3.
    expect(memory.parameterBytes).toBe(67 * 12);
    // The input batch once (4 values), then 8 and 3 values kept and sent back: (4 + 2·8 + 2·3) × 32 × 4 bytes.
    expect(memory.activationBytes).toBe((4 + 16 + 6) * 32 * 4);
    expect(memory.totalBytes).toBe(memory.parameterBytes + memory.activationBytes);
    // The loss holds nothing of its own.
    expect(memory.layers.map((layer) => layer.id).sort()).toEqual(["h", "in", "out"]);
  });

  it("grows with the batch in its activations only", () => {
    const small = memoryOf(mlp, 16);
    const large = memoryOf(mlp, 64);
    expect(large.parameterBytes).toBe(small.parameterBytes);
    expect(large.activationBytes).toBe(small.activationBytes * 4);
  });

  it("agrees with the builder's parameter figure, and lists the heaviest layer first", () => {
    const estimate = estimateModelResources(cnn.nodes, cnn.connections);
    const memory = estimateTrainingMemory(cnn, estimate, 64);
    expect(memory.parameterBytes).toBe(estimate.estimatedVRAMBytes);
    expect(memory.layers[0].id).toBe("wide");
    expect(memory.layers[0].bytes).toBeGreaterThan(memory.totalBytes * 0.9);
  });

  it("counts what a recurrent layer keeps for every step, not only what it puts out", () => {
    const sequence = chain([node("in", "input", { shape: "100,16" }), node("rnn", "lstm", { hidden_size: 32, num_layers: 1 })]);
    const rnn = memoryOf(sequence, 1).layers.find((layer) => layer.id === "rnn")!;
    // 100 steps × 32 units × (4 gates + the state), kept and sent back.
    expect(rnn.activationBytes).toBe(100 * 32 * 5 * 4 * 2);
  });

  it("assumes half of what the browser reports for the device, which is 8 GB at most", () => {
    expect(assumedBrowserBudgetBytes(8)).toBe(4 * GIB);
    expect(assumedBrowserBudgetBytes(32)).toBe(4 * GIB);
    expect(assumedBrowserBudgetBytes(2)).toBe(1 * GIB);
    expect(assumedBrowserBudgetBytes(undefined)).toBe(2 * GIB);
  });
});

describe("memoryEstimate.ts, what would lower it", () => {
  const total = memoryOf(cnn, 64).totalBytes;
  const budget = total / 4;
  const fixes = suggestMemoryFixes(cnn, 64, budget);
  const byKind = (kind: string) => fixes.find((fix) => fix.kind === kind);

  it("suggests a narrower hidden Dense, pooling before the Flatten, and never the output layer", () => {
    expect(byKind("units")).toMatchObject({ nodeId: "wide", from: 4096 });
    expect(byKind("pool")).toMatchObject({ flattenId: "flat" });
    expect(fixes.some((fix) => fix.kind === "units" && fix.nodeId === "out")).toBe(false);
    // Largest saving first.
    expect(fixes.map((fix) => fix.savingBytes)).toEqual([...fixes.map((fix) => fix.savingBytes)].sort((a, b) => b - a));
  });

  it("shows the saving the model would really get", () => {
    for (const fix of fixes) {
      expect(fix.savingBytes).toBe(total - memoryWithFixes(cnn, 64, [fix]).totalBytes);
      expect(fix.savingBytes).toBeGreaterThan(0);
    }
  });

  it("sizes a fix to bring the run inside the budget on its own when it can", () => {
    const units = byKind("units")!;
    expect(memoryWithFixes(cnn, 64, [units]).totalBytes).toBeLessThanOrEqual(budget);
    // Halving would not have been enough; it took the mildest width that is.
    expect(units.kind === "units" && units.to).toBe(512);
  });

  it("leaves the batch alone when it is not where the memory goes", () => {
    // Here nearly everything is parameters: a smaller batch saves well under the 3% that earns a suggestion.
    expect(byKind("batch")).toBeUndefined();
    const activationHeavy = chain([node("in", "input", { shape: "64,64,3" }), node("c1", "conv2d", { out_channels: 64 }), node("c2", "conv2d", { out_channels: 64 }), node("pool", "global_avg_pool2d"), node("out", "dense", { units: 10 })]);
    const needed = memoryOf(activationHeavy, 64).totalBytes;
    const smaller = suggestMemoryFixes(activationHeavy, 64, needed / 3).find((fix) => fix.kind === "batch");
    expect(smaller).toMatchObject({ from: 64, to: 16 });
  });

  it("suggests a moderate size when no size of a fix is enough on its own", () => {
    // A budget nothing reaches alone: a quarter of the units and half the batch, to be combined.
    const tight = suggestMemoryFixes(cnn, 64, 1024);
    expect(tight.find((fix) => fix.kind === "units")).toMatchObject({ from: 4096, to: 1024 });
    const activationHeavy = chain([node("in", "input", { shape: "64,64,3" }), node("c1", "conv2d", { out_channels: 64 }), node("pool", "global_avg_pool2d"), node("out", "dense", { units: 10 })]);
    expect(suggestMemoryFixes(activationHeavy, 64, 1024).find((fix) => fix.kind === "batch")).toMatchObject({ from: 64, to: 32 });
  });

  it("ticks fixes from the largest down until the run fits", () => {
    expect(fixesToFit(cnn, 64, fixes, budget)).toEqual([fixes[0].id]);
    expect(fixesToFit(cnn, 64, fixes, total * 2)).toEqual([]);
    expect(fixesToFit(cnn, 64, fixes, null)).toEqual([]);
  });

  it("applies them: the Dense is narrowed, a pooling layer goes in before the Flatten, the batch is set", () => {
    const applied = applyMemoryFixes(cnn, 64, [byKind("units")!, byKind("pool")!, { id: "batch", kind: "batch", from: 64, to: 16, savingBytes: 0 }], ids);
    expect(applied.batchSize).toBe(16);
    expect(applied.graph.nodes.find((n) => n.id === "wide")!.config.units).toBe(512);
    expect(applied.graph.nodes.find((n) => n.id === "new-pool")?.type).toBe("max_pool2d");
    expect(applied.graph.connections.map((c) => `${c.fromNode}>${c.toNode}`)).toEqual(expect.arrayContaining(["conv>new-pool", "new-pool>flat"]));
    // The graph it was given is untouched.
    expect(cnn.nodes.find((n) => n.id === "wide")!.config.units).toBe(4096);
    expect(cnn.nodes).toHaveLength(6);
  });

  it("has nothing to suggest for a model with nothing in it to give up", () => {
    expect(suggestMemoryFixes({ nodes: [], connections: [] }, 32, 1)).toEqual([]);
    // One layer, which is the output: its width is not ours to change, and the batch is already 1.
    expect(suggestMemoryFixes(chain([node("in", "input", { shape: "4" }), node("out", "dense", { units: 3 })]), 1, 1)).toEqual([]);
  });
});
