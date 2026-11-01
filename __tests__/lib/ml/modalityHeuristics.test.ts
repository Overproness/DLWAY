// The guess at what a model reads and answers with, from its layers. The optimizer and loss on the canvas are not layers: drawing an Adam node beside a
// network must not change what kind of model it is.

import { describe, expect, it } from "vitest";
import { inferModality } from "../../../lib/ml/modalityHeuristics";
import type { BuilderNodeData, Connection } from "../../../components/studio/builder/types";

const node = (id: string, type: string, config: Record<string, string | number> = {}): BuilderNodeData => ({ id, type, x: 0, y: 0, config });
const edge = (from: string, to: string): Connection => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

const table = [node("i", "input", { shape: "6" }), node("d1", "dense", { units: 8 }), node("d2", "dense", { units: 3, activation: "softmax" })];
const tableEdges = [edge("i", "d1"), edge("d1", "d2")];
const pictures = [node("i", "input", { shape: "8,8,1" }), node("c", "conv2d", { out_channels: 4 }), node("f", "flatten"), node("d", "dense", { units: 3, activation: "softmax" })];
const pictureEdges = [edge("i", "c"), edge("c", "f"), edge("f", "d")];

describe("lib/ml/modalityHeuristics.ts", () => {
  it("reads a table model from its dense layers and a picture model from its convolution", () => {
    expect(inferModality(table, tableEdges)).toEqual({ input: "tabular", output: "classification" });
    expect(inferModality(pictures, pictureEdges)).toEqual({ input: "image", output: "classification" });
  });

  it("is not changed by an optimizer, a loss, an Output node or a note drawn on the canvas", () => {
    const extra = [node("o", "output", { targetColumn: "label" }), node("a", "adam", { lr: 0.01 }), node("l", "cross_entropy"), node("n", "comment")];
    const edges = [edge("d2", "o"), edge("d2", "a")];
    expect(inferModality([...table, ...extra], [...tableEdges, ...edges])).toEqual(inferModality(table, tableEdges));
    expect(inferModality([...pictures, node("s", "sgd", { lr: 0.1 })], [...pictureEdges, edge("d", "s")])).toEqual(inferModality(pictures, pictureEdges));
  });

  it("calls a graph with only an input and an optimizer unknown", () => {
    expect(inferModality([node("i", "input", { shape: "4" }), node("a", "adam")], [edge("i", "a")]).input).toBe("unknown");
  });
});
