// What the canvases share when something is pasted: where a group lands, and — for PrepFlow — what
// a copy carries and what setting it down adds. (The Model Builder's own copy and paste is covered
// in __tests__/builder/editorGraph.test.ts.)

import { describe, it, expect } from "vitest";
import type { Edge } from "@xyflow/react";
import { offsetForPaste } from "../../lib/studio/canvasPlacement";
import { copyNodesText, parseClipText, pasteClip, type PasteTarget } from "../../lib/ml/preprocessing/graph/clipboard";
import type { PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";

const box = (x: number, y: number) => ({ x, y, width: 200, height: 100 });

describe("canvasPlacement.ts, where a pasted group lands", () => {
  it("puts the group's middle on the point, keeping its arrangement", () => {
    expect(offsetForPaste([box(0, 0), box(0, 200)], { x: 1000, y: 500 })).toEqual({ dx: 900, dy: 350 });
    expect(offsetForPaste([], { x: 5, y: 5 })).toEqual({ dx: 0, dy: 0 });
  });

  it("keeps the group inside the area on screen, and starts one that is too large at its top left", () => {
    const within = { left: 0, top: 0, right: 600, bottom: 400 };
    // Asked for in the bottom right corner: moved in until it fits.
    expect(offsetForPaste([box(0, 0)], { x: 590, y: 390 }, { within })).toEqual({ dx: 400, dy: 300 });
    // Taller than the area: its top goes to the area's top.
    expect(offsetForPaste([box(50, 50), box(50, 650)], { x: 300, y: 200 }, { within }).dy).toBe(-50);
  });

  it("snaps to the grid, and steps aside from what is already in that place", () => {
    const first = offsetForPaste([box(0, 0)], { x: 103, y: 57 }, { grid: 20 });
    expect([first.dx % 20, first.dy % 20]).toEqual([0, 0]);
    const second = offsetForPaste([box(0, 0)], { x: 103, y: 57 }, { grid: 20, taken: [{ x: first.dx, y: first.dy }] });
    expect([second.dx - first.dx, second.dy - first.dy]).toEqual([40, 40]);
  });
});

const source: PrepFlowNode = { id: "source-ds1", type: "source", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "ds1", datasetName: "iris" } };
const scale: PrepFlowNode = { id: "step-a", type: "step", position: { x: 300, y: 0 }, selected: true, data: { kind: "step", transformId: "z-score", params: { columns: ["x"] }, enabled: true, label: "Scale", status: "executed" } };
const drop: PrepFlowNode = { id: "step-b", type: "step", position: { x: 600, y: 0 }, data: { kind: "step", transformId: "drop-rows", params: {}, enabled: false, status: "not_configured" } };
const nodes = [source, scale, drop];
const edges: Edge[] = [
  { id: "e1", source: "source-ds1", target: "step-a", targetHandle: null },
  { id: "e2", source: "step-a", target: "step-b", sourceHandle: "out", targetHandle: "left" },
];
const all = new Set(nodes.map((n) => n.id));

function target(extra: Partial<PasteTarget> = {}): PasteTarget {
  return { nodes: [], attachedDatasetIds: [], datasetNames: new Map([["ds1", "iris (renamed)"]]), knownTransform: () => true, ...extra };
}
let counter = 0;
const place = () => ({ center: { x: 0, y: 0 }, newId: () => `n${++counter}` });

describe("PrepFlow clipboard, what a copy carries", () => {
  it("takes the chosen nodes with the wires between them, and nothing of how they ran", () => {
    const text = copyNodesText(nodes, edges, new Set(["step-a", "step-b"]))!;
    const clip = JSON.parse(text);
    expect(clip.format).toBe("dlway-prepflow");
    expect(clip.nodes.map((n: { id: string }) => n.id)).toEqual(["step-a", "step-b"]);
    // The wire from the source, which was not copied, is not copied either.
    expect(clip.edges).toEqual([{ source: "step-a", sourceHandle: "out", target: "step-b", targetHandle: "left" }]);
    expect(text).not.toContain("executed");
    expect(text).not.toContain("selected");
    expect(copyNodesText(nodes, edges, new Set())).toBeNull();
  });

  it("refuses text that is not a PrepFlow copy, and reads back only what is well formed", () => {
    expect(parseClipText("hello")).toMatchObject({ ok: false });
    expect(parseClipText('{"version":"1.0","nodes":[],"connections":[]}')).toMatchObject({ ok: false });
    expect(parseClipText(JSON.stringify({ format: "dlway-prepflow", formatVersion: 99, nodes: [{ id: "a", kind: "output" }] }))).toMatchObject({ ok: false });
    const parsed = parseClipText(JSON.stringify({ format: "dlway-prepflow", formatVersion: 1, nodes: [{ id: "a", kind: "step", transformId: "t" }, { id: "a", kind: "output" }, { kind: "step" }, 7], edges: [{ source: "a", target: "gone" }, { source: "a", target: "a" }] }));
    expect(parsed.ok && parsed.clip.nodes).toHaveLength(1);
    expect(parsed.ok && parsed.clip.edges).toEqual([]);
  });
});

describe("PrepFlow clipboard, what a paste adds", () => {
  const parsed = parseClipText(copyNodesText(nodes, edges, all)!);
  if (!parsed.ok) throw new Error(parsed.error);
  const clip = parsed.clip;

  it("makes new steps, wired as they were, and marks what was set up as set up but not run", () => {
    const result = pasteClip(clip, target({ nodes, attachedDatasetIds: ["ds1"] }), place());
    expect(result.nodes.map((n) => n.type)).toEqual(["step", "step"]);
    expect(result.nodes.every((n) => !all.has(n.id))).toBe(true);
    expect(result.nodes.map((n) => n.data.kind === "step" && n.data.status)).toEqual(["configured", "not_configured"]);
    expect(result.nodes[0].data).toMatchObject({ transformId: "z-score", params: { columns: ["x"] }, label: "Scale", enabled: true });
    expect(result.nodes[1].data).toMatchObject({ enabled: false });
    // The source is the same dataset's source already here: nothing is attached, and its wire goes to the new step.
    expect(result.attach).toEqual([]);
    expect(result.edges.map((e) => [e.source, e.target, e.targetHandle ?? null])).toEqual([
      ["source-ds1", result.nodes[0].id, null],
      [result.nodes[0].id, result.nodes[1].id, "left"],
    ]);
    expect(result.placed).toEqual([result.nodes[0].id, result.nodes[1].id, "source-ds1"]);
    // The two keep their arrangement.
    expect(result.nodes[1].position.x - result.nodes[0].position.x).toBe(300);
  });

  it("attaches a dataset the project has and the workflow does not, under the project's name for it", () => {
    const result = pasteClip(clip, target(), place());
    expect(result.attach).toMatchObject([{ datasetId: "ds1", datasetName: "iris (renamed)" }]);
    expect(result.edges).toHaveLength(2);
    expect(result.missingDatasets).toEqual([]);
  });

  it("leaves out a dataset the project does not have, with the wire from it, and says which", () => {
    const result = pasteClip(clip, target({ datasetNames: new Map() }), place());
    expect(result.attach).toEqual([]);
    expect(result.missingDatasets).toEqual(["iris"]);
    expect(result.nodes).toHaveLength(2);
    expect(result.edges.map((e) => e.source)).toEqual([result.nodes[0].id]);
  });

  it("leaves out a step this DLWAY does not have", () => {
    const result = pasteClip(clip, target({ knownTransform: (id) => id !== "drop-rows" }), place());
    expect(result.unknownSteps).toEqual(["drop-rows"]);
    expect(result.nodes).toHaveLength(1);
    expect(result.edges).toHaveLength(1);
  });

  it("copying only a source that is already here adds nothing", () => {
    const only = parseClipText(copyNodesText(nodes, edges, new Set(["source-ds1"]))!);
    if (!only.ok) throw new Error(only.error);
    const result = pasteClip(only.clip, target({ nodes, attachedDatasetIds: ["ds1"] }), place());
    expect([result.nodes.length, result.attach.length, result.edges.length]).toEqual([0, 0, 0]);
  });
});
