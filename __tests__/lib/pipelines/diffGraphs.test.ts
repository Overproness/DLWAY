// What changed between two versions of a pipeline, and inside a pinned graph.

import { describe, expect, it } from "vitest";
import { diffPipelineGraphs, diffValues, shortValue, summarizeGraphChange, type GraphSide } from "../../../lib/pipelines/definitions/diffGraphs";
import type { AssetSnapshot, PipelineEdge, PipelineNode, PipelineParameter } from "../../../lib/pipelines/types";

const node = (id: string, config: Record<string, unknown> = {}, extra: Partial<PipelineNode> = {}): PipelineNode => ({ id, operationId: `op.${id}`, operationVersion: 1, config, inputs: [], outputs: ["output"], ...extra });
const edge = (a: string, b: string): PipelineEdge => ({ sourceNodeId: a, sourcePort: "output", targetNodeId: b, targetPort: "data", kind: "data" });
const side = (nodes: PipelineNode[], edges: PipelineEdge[] = [], extra: Partial<GraphSide> = {}): GraphSide => ({ nodes, edges, ...extra });
const param = (name: string, def: string | number | boolean = "x"): PipelineParameter => ({ name, type: typeof def === "number" ? "number" : typeof def === "boolean" ? "boolean" : "string", default: def });
const snap = (assetId: string, hash: string): AssetSnapshot => ({ projectId: "p", contentHash: hash, originalAssetId: assetId, originalAssetVersion: 1, serialized: {}, schemaVersion: 1, adapterVersion: 1 });

describe("diffValues", () => {
  it("lists the leaves that differ, by dotted path, in a stable order", () => {
    const changes = diffValues({ b: 2, a: { x: 1, y: [1, 2, 3] }, same: "s" }, { b: 3, a: { x: 1, y: [1, 9] }, same: "s", added: true });
    expect(changes).toEqual([
      { path: "a.y.1", before: "2", after: "9" },
      { path: "a.y.2", before: "3", after: undefined },
      { path: "added", before: undefined, after: "true" },
      { path: "b", before: "2", after: "3" },
    ]);
  });

  it("finds nothing when the values are equal, and describes long text instead of printing it", () => {
    expect(diffValues({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toEqual([]);
    const code = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
    expect(shortValue(code)).toBe(`text of ${code.length} characters, 12 lines`);
    expect(diffValues({ code }, { code: `${code}\nmore` })).toEqual([{ path: "code", before: shortValue(code), after: shortValue(`${code}\nmore`) }]);
    expect(shortValue("short")).toBe('"short"');
    expect(shortValue(undefined)).toBe("(not set)");
    expect(shortValue([1, 2])).toBe("2 items");
  });
});

describe("diffPipelineGraphs", () => {
  it("is identical for the same graph, whatever order the steps are in", () => {
    const a = side([node("a", { n: 1 }), node("b")], [edge("a", "b")]);
    const b = side([node("b"), node("a", { n: 1 })], [edge("a", "b")]);
    expect(diffPipelineGraphs(a, b)).toMatchObject({ identical: true, steps: [], wires: [], parameters: [], pinned: [] });
  });

  it("reports steps added and removed, and settings that changed on one that stayed", () => {
    const before = side([node("keep", { rows: 10, out: { name: "a" } }), node("gone")]);
    const after = side([node("keep", { rows: 20, out: { name: "a" } }, { timeoutMs: 5000 }), node("new")]);
    const diff = diffPipelineGraphs(before, after);
    expect(diff.identical).toBe(false);
    expect(diff.steps.map((s) => [s.nodeId, s.kind])).toEqual([["keep", "changed"], ["new", "added"], ["gone", "removed"]]);
    expect(diff.steps[0].settings).toEqual([
      { path: "config.rows", before: "10", after: "20" },
      { path: "timeoutMs", before: undefined, after: "5000" },
    ]);
  });

  it("reports a step whose operation changed, and caps a long list of setting changes", () => {
    const big = (n: number) => Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String(i).padStart(2, "0")}`, n]));
    const diff = diffPipelineGraphs(side([node("a", big(1))]), side([{ ...node("a", big(2)), operationId: "op.other" }]));
    expect(diff.steps[0].settings[0]).toEqual({ path: "operation", before: "op.a", after: "op.other" });
    expect(diff.steps[0].settings).toHaveLength(12);
    expect(diff.steps[0].moreSettings).toBe(31 - 12);
  });

  it("reports wires added and removed", () => {
    const nodes = [node("a"), node("b"), node("c")];
    const diff = diffPipelineGraphs(side(nodes, [edge("a", "b")]), side(nodes, [edge("a", "c")]));
    expect(diff.wires).toEqual([
      { kind: "added", from: "a", fromPort: "output", to: "c", toPort: "data" },
      { kind: "removed", from: "a", fromPort: "output", to: "b", toPort: "data" },
    ]);
  });

  it("reports parameters added, removed and changed", () => {
    const diff = diffPipelineGraphs(side([], [], { parameterSchema: [param("seed", 1), param("old")] }), side([], [], { parameterSchema: [param("seed", 2), param("fresh", true)] }));
    expect(diff.parameters).toEqual([
      { name: "seed", kind: "changed", detail: "number, default 1 → number, default 2" },
      { name: "fresh", kind: "added", detail: "boolean, default true" },
      { name: "old", kind: "removed" },
    ]);
  });

  it("compares pinned graphs only when both sides were published", () => {
    const published = (snapshots: AssetSnapshot[]) => side([node("a")], [], { dependencySnapshots: snapshots });
    const diff = diffPipelineGraphs(published([snap("graph-1", "h1"), snap("flow-1", "f1"), snap("gone", "g")]), published([snap("graph-1", "h2"), snap("flow-1", "f1"), snap("new", "n")]));
    expect(diff.pinned).toEqual([{ assetId: "graph-1", kind: "changed", lines: [] }, { assetId: "new", kind: "added", lines: [] }, { assetId: "gone", kind: "removed", lines: [] }]);
    // with the graphs themselves to hand, a changed pin says what changed inside
    const withGraph = (hash: string, epochs: number) => ({ ...snap("graph-1", hash), serialized: { nodes: [], training: { epochs } } });
    expect(diffPipelineGraphs(published([withGraph("h1", 5)]), published([withGraph("h2", 50)])).pinned).toEqual([{ assetId: "graph-1", kind: "changed", lines: ["training.epochs: 5 → 50"] }]);
    // a draft has no snapshots: nothing to say about pinned content
    expect(diffPipelineGraphs(side([node("a")]), published([snap("graph-1", "h")])).pinned).toEqual([]);
  });
});

describe("summarizeGraphChange", () => {
  const layer = (id: string, type: string, units = 8) => ({ id, type, data: { label: type, units } });

  it("says which nodes were added, removed and changed, in plain words", () => {
    const before = { nodes: [layer("1", "Input"), layer("2", "Dense"), layer("3", "Output")], connections: [{}, {}] };
    const after = { nodes: [layer("1", "Input"), layer("2", "Dense", 16), layer("4", "Dropout"), layer("5", "Dropout")], connections: [{}, {}, {}] };
    expect(summarizeGraphChange(before, after)).toEqual(["2 (Dropout) added", "1 (Output) removed", "1 (Dense) changed", "connections 2 → 3"]);
  });

  it("includes settings outside the nodes (training), but not where things sit on the canvas", () => {
    const before = { nodes: [], training: { epochs: 10, batchSize: 32 }, viewport: { zoom: 1 } };
    const after = { nodes: [], training: { epochs: 20, batchSize: 32 }, viewport: { zoom: 2 } };
    expect(summarizeGraphChange(before, after)).toEqual(["training.epochs: 10 → 20"]);
  });

  it("is empty when nothing differs, and copes with graphs it doesn't understand", () => {
    const graph = { nodes: [layer("1", "Input")], connections: [] };
    expect(summarizeGraphChange(graph, JSON.parse(JSON.stringify(graph)))).toEqual([]);
    expect(summarizeGraphChange(null, undefined)).toEqual([]);
    expect(summarizeGraphChange("text", 5)).toEqual([]);
  });

  it("says when wires were moved but not added or removed", () => {
    const nodes = [layer("1", "a"), layer("2", "b")];
    expect(summarizeGraphChange({ nodes, connections: [{ from: "1", to: "2" }] }, { nodes, connections: [{ from: "2", to: "1" }] })).toEqual(["connections rewired"]);
  });
});
