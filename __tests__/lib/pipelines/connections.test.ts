// Wiring steps together without drawing.

import { describe, it, expect, beforeAll } from "vitest";
import { currentWire, wireChoices, withWire, type WireEdge, type WireNode } from "../../../lib/pipelines/graph/connections";

beforeAll(async () => {
  await import("../../../lib/pipelines/adapters/index"); // registers the operations whose ports these tests read
});

const step = (id: string, operationId: string, config: unknown = {}): WireNode => ({ id, operationId, config });
const wire = (source: string, sourceHandle: string, target: string, targetHandle: string): WireEdge => ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle });

describe("wireChoices", () => {
  const read = step("read", "dataHub.readDataset");
  const split = step("split", "ml.splitDataset");
  const train = step("train", "ml.trainModelGraph");
  const evaluate = step("evaluate", "ml.evaluateModel");

  it("offers only outputs of a compatible kind: a dataset can feed a split, a model can't", () => {
    const nodes = [read, split, train];
    const choices = wireChoices(nodes, [], "split", "data");
    expect(choices).toEqual([{ nodeId: "read", port: "output", kind: "Dataset" }]);
  });

  it("offers every output that fits, from every other step, and never the step's own", () => {
    const nodes = [read, split, train, evaluate];
    // an evaluator's "data" input takes partitions; a split makes them
    expect(wireChoices(nodes, [], "evaluate", "data")).toEqual([{ nodeId: "split", port: "partitions", kind: "DatasetPartitions" }]);
    // its "model" input takes a model; training makes one
    expect(wireChoices(nodes, [], "evaluate", "model")).toEqual([{ nodeId: "train", port: "model", kind: "ModelArtifact" }]);
    expect(wireChoices(nodes, [], "split", "data").some((c) => c.nodeId === "split")).toBe(false);
  });

  it("does not offer an output that would close a loop", () => {
    const nodes = [read, step("a", "dataHub.applyRecipe"), step("b", "dataHub.applyRecipe")];
    const edges = [wire("read", "output", "a", "primary"), wire("a", "output", "b", "primary")];
    // feeding `a` from `b` would make a -> b -> a
    const choices = wireChoices(nodes, edges, "a", "primary").map((c) => c.nodeId);
    expect(choices).toContain("read");
    expect(choices).not.toContain("b");
    expect(choices).not.toContain("a");
  });

  it("is empty for a step or a port that doesn't exist", () => {
    const nodes = [read, split];
    expect(wireChoices(nodes, [], "no-such-step", "data")).toEqual([]);
    expect(wireChoices(nodes, [], "split", "no-such-port")).toEqual([]);
    expect(wireChoices(nodes, [], "read", "data")).toEqual([]); // a read step has no inputs
  });

  it("follows what passes through a control step: a dataset through a branch can still feed a dataset input", () => {
    const branch = step("branch", "control.branch", { condition: { kind: "switch", takeThen: true } });
    const nodes = [read, branch, split];
    const edges = [wire("read", "output", "branch", "value")];
    const into = wireChoices(nodes, edges, "split", "data").map((c) => `${c.nodeId}.${c.port}`);
    expect(into).toEqual(expect.arrayContaining(["read.output"]));
  });
});

describe("withWire and currentWire", () => {
  it("replaces whatever fed an input, an input takes one wire, and leaves other inputs and outputs alone", () => {
    const edges = [wire("a", "output", "t", "model"), wire("b", "partitions", "t", "data"), wire("a", "output", "other", "primary")];
    const next = withWire(edges, "t", "model", { nodeId: "c", port: "model" });
    expect(next.filter((e) => e.target === "t" && e.targetHandle === "model")).toHaveLength(1);
    expect(currentWire(next, "t", "model")).toMatchObject({ source: "c", sourceHandle: "model" });
    expect(currentWire(next, "t", "data")).toMatchObject({ source: "b" });
    expect(next.some((e) => e.target === "other")).toBe(true);
    expect(next).toHaveLength(3);
  });

  it("disconnects with null, and does nothing to an input that had no wire", () => {
    const edges = [wire("a", "output", "t", "model")];
    expect(withWire(edges, "t", "model", null)).toEqual([]);
    expect(withWire(edges, "t", "data", null)).toEqual(edges);
  });

  it("treats a missing handle as the default port, as the canvas does, and gives each new wire its own id", () => {
    const edges: WireEdge[] = [{ id: "x", source: "a", target: "t" }]; // no handles: "output" -> "primary"
    expect(currentWire(edges, "t", "primary")?.id).toBe("x");
    const one = withWire([], "t", "primary", { nodeId: "a", port: "output" });
    const two = withWire(one, "u", "primary", { nodeId: "a", port: "output" });
    expect(new Set(two.map((e) => e.id)).size).toBe(2);
    expect(withWire(edges, "t", "primary", null)).toEqual([]);
  });
});
