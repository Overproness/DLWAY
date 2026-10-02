import { describe, it, expect } from "vitest";
import { listPrepFlowSources, traceLinearChain } from "@/lib/pipelines/assets/prepFlowSources";

const source = (id: string, datasetId = `ds-${id}`) => ({ id, data: { kind: "source", datasetId, datasetName: `${datasetId}.csv` } });
const step = (id: string) => ({ id, data: { kind: "step" } });
const join = (id: string) => ({ id, data: { kind: "join" } });
const edge = (s: string, t: string) => ({ source: s, target: t });

describe("traceLinearChain", () => {
  it("follows the output node back to its single source and counts the steps", () => {
    const graph = { nodes: [source("a"), step("s1"), step("s2")], edges: [edge("a", "s1"), edge("s1", "s2")], outputNodeId: "s2" };
    expect(traceLinearChain(graph)).toEqual({ ok: true, sourceDatasetId: "ds-a", sourceDatasetName: "ds-a.csv", stepCount: 2 });
  });

  it("ignores other sources the output does not depend on", () => {
    const graph = { nodes: [source("a"), source("b"), step("s1")], edges: [edge("a", "s1")], outputNodeId: "s1" };
    expect(traceLinearChain(graph)).toMatchObject({ ok: true, sourceDatasetId: "ds-a", stepCount: 1 });
  });

  it("accepts an output that is the source itself (no steps)", () => {
    const graph = { nodes: [source("a")], edges: [], outputNodeId: "a" };
    expect(traceLinearChain(graph)).toMatchObject({ ok: true, stepCount: 0 });
  });

  it("refuses a chain that combines two datasets", () => {
    const graph = { nodes: [source("a"), source("b"), join("j")], edges: [edge("a", "j"), edge("b", "j")], outputNodeId: "j" };
    expect(traceLinearChain(graph)).toEqual({ ok: false, reason: "combines two datasets" });
  });

  it("refuses a step that is not connected to a source", () => {
    const graph = { nodes: [source("a"), step("s1")], edges: [], outputNodeId: "s1" };
    expect(traceLinearChain(graph)).toEqual({ ok: false, reason: "has a step that isn't connected to a source" });
  });

  it("refuses a cycle instead of looping", () => {
    const graph = { nodes: [step("s1"), step("s2")], edges: [edge("s1", "s2"), edge("s2", "s1")], outputNodeId: "s2" };
    expect(traceLinearChain(graph)).toEqual({ ok: false, reason: "contains a cycle" });
  });

  it("refuses a graph that was saved without an output node or edges", () => {
    expect(traceLinearChain(undefined)).toMatchObject({ ok: false });
    expect(traceLinearChain({ nodes: [source("a")], edges: [] })).toMatchObject({ ok: false });
    expect(traceLinearChain({ nodes: [source("a")], outputNodeId: "a" })).toMatchObject({ ok: false });
  });

  it("refuses an output node that is missing from the graph", () => {
    expect(traceLinearChain({ nodes: [source("a")], edges: [], outputNodeId: "zzz" })).toEqual({ ok: false, reason: "is missing a node its output depends on" });
  });
});

describe("listPrepFlowSources", () => {
  it("lists every source node with its dataset", () => {
    const graph = { nodes: [source("a"), source("b"), step("s")], outputNodeId: "s" };
    expect(listPrepFlowSources(graph)?.map((s) => s.nodeId)).toEqual(["a", "b"]);
  });

  it("returns null when there is no output node or no source", () => {
    expect(listPrepFlowSources({ nodes: [source("a")] })).toBeNull();
    expect(listPrepFlowSources({ nodes: [step("s")], outputNodeId: "s" })).toBeNull();
  });
});
