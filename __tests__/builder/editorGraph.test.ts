import { describe, it, expect } from "vitest";
import { editorReducer, initialEditorState, EMPTY_GRAPH, type EditorState } from "../../components/studio/builder/editorState";
import { autoLayout, canConnect, duplicateNodes, findTail, insertOnConnection, parseGraphJson, pasteNodes, placeBelow, reachableFromInputs, serializeGraph, subgraph } from "../../components/studio/builder/graph";
import { needsTarget, suggestInput, suggestTargets } from "../../components/studio/builder/datasetHints";
import { COLUMN_GAP, NODE_WIDTH, ROW_GAP, layerCode, nodeSummary, nodeTitle } from "../../components/studio/builder/nodeMeta";
import { LAYER_REGISTRY } from "../../components/studio/builder/layerRegistry";
import { matchScore, ranked } from "../../components/studio/builder/search";
import { TEMPLATES, instantiateTemplate } from "../../components/studio/builder/templates";
import { validateGraph } from "../../components/studio/builder/validation";
import type { BuilderNodeData, Connection, ModelGraph, SharedDataset } from "../../components/studio/builder/types";
import { epochsFromLog } from "../../lib/studio/runConsole";

const node = (id: string, type: string, y = 0, config: BuilderNodeData["config"] = {}, x = 0): BuilderNodeData => ({ id, type, x, y, config });
const link = (from: string, to: string, toPort = 0): Connection => ({ id: `${from}->${to}`, fromNode: from, fromPort: 0, toNode: to, toPort });

/** Input → Dense → Dense, the smallest chain with a middle. */
const chain: ModelGraph = {
  nodes: [node("in", "input", 0, { shape: "4" }), node("d1", "dense", ROW_GAP, { units: 8, activation: "relu" }), node("d2", "dense", 2 * ROW_GAP, { units: 3, activation: "softmax" })],
  connections: [link("in", "d1"), link("d1", "d2")],
};

function dataset(headers: string[], rows: (string | number)[][], extra: Partial<SharedDataset> = {}): SharedDataset {
  return { name: "iris", headers, rows, records: rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index]]))), ...extra };
}

const iris = dataset(
  ["sepal_l", "sepal_w", "petal_l", "petal_w", "species"],
  [
    [5.1, 3.5, 1.4, 0.2, "setosa"],
    [7.0, 3.2, 4.7, 1.4, "versicolor"],
    [6.3, 3.3, 6.0, 2.5, "virginica"],
  ],
);

/** Iris with a number where the species is, for a model that predicts one of the measurements: a column of text among its inputs is a problem of its own. */
const measures = dataset([...iris.headers.slice(0, 4), "sample"], iris.rows.map((row, index) => [...row.slice(0, 4), index]));

describe("graph.ts, connection rules", () => {
  it("refuses a self-loop, a duplicate pair and an occupied input port", () => {
    expect(canConnect(chain.connections, "d1", "d1", 0)).toBe(false);
    expect(canConnect(chain.connections, "in", "d1", 1)).toBe(false);
    expect(canConnect(chain.connections, "in", "d2", 0)).toBe(false);
    expect(canConnect(chain.connections, "in", "d2", 1)).toBe(true);
  });

  it("refuses a connection that would close a cycle", () => {
    expect(canConnect(chain.connections, "d2", "in", 0)).toBe(false);
    expect(canConnect(chain.connections, "d2", "d1", 1)).toBe(false);
  });
});

describe("graph.ts, where a new layer goes", () => {
  it("finds the one layer that still has nowhere to send its output", () => {
    expect(findTail(chain)?.id).toBe("d2");
    expect(findTail(EMPTY_GRAPH)).toBeNull();
  });

  it("looks past a loss hanging off the last layer", () => {
    const withLoss: ModelGraph = { nodes: [...chain.nodes, node("loss", "cross_entropy", 3 * ROW_GAP)], connections: [...chain.connections, link("d2", "loss")] };
    expect(findTail(withLoss)?.id).toBe("d2");
  });

  it("reports no tail when the graph has several ends", () => {
    const twoEnds: ModelGraph = { nodes: [...chain.nodes, node("d3", "dense", 2 * ROW_GAP, {}, 300)], connections: [...chain.connections, link("d1", "d3")] };
    expect(findTail(twoEnds)).toBeNull();
  });

  it("places below the anchor and steps right past a taken slot", () => {
    expect(placeBelow(chain.nodes, chain.nodes[2])).toEqual({ x: 0, y: 3 * ROW_GAP });
    expect(placeBelow(chain.nodes, chain.nodes[0])).toEqual({ x: COLUMN_GAP, y: ROW_GAP });
  });
});

describe("graph.ts, auto-layout", () => {
  it("puts a chain in one column, a row per layer", () => {
    const scattered: ModelGraph = { nodes: [node("in", "input", 500, {}, 40), node("d1", "dense", 10, {}, 900), node("d2", "dense", 300, {}, 300)], connections: chain.connections };
    const laid = autoLayout(scattered);
    expect(laid.nodes.map((n) => [n.x, n.y])).toEqual([
      [40, 10],
      [40, 10 + ROW_GAP],
      [40, 10 + 2 * ROW_GAP],
    ]);
  });

  it("places a merge one row below its deepest input", () => {
    const skip: ModelGraph = {
      nodes: [node("in", "input"), node("c1", "conv2d"), node("c2", "conv2d"), node("add", "add")],
      connections: [link("in", "c1"), link("c1", "c2"), link("c2", "add", 0), link("in", "add", 1)],
    };
    const rows = new Map(autoLayout(skip).nodes.map((n) => [n.id, n.y / ROW_GAP]));
    expect(rows.get("add")).toBe(3);
  });

  it("gives each separate network its own column and leaves annotations where they are", () => {
    const two: ModelGraph = {
      nodes: [node("a", "input", 0, {}, 600), node("a2", "dense", 0, {}, 600), node("b", "input", 0, {}, 100), node("b2", "dense", 0, {}, 100), node("note", "comment", 777, {}, 555)],
      connections: [link("a", "a2"), link("b", "b2")],
    };
    const laid = new Map(autoLayout(two).nodes.map((n) => [n.id, n]));
    expect(laid.get("b")!.x).toBe(100);
    expect(laid.get("a")!.x).toBe(100 + COLUMN_GAP);
    expect(laid.get("a2")!.x).toBe(laid.get("a")!.x);
    expect([laid.get("note")!.x, laid.get("note")!.y]).toEqual([555, 777]);
  });

  it("returns the same graph when nothing moves", () => {
    expect(autoLayout(chain)).toBe(chain);
  });
});

describe("graph.ts, editing", () => {
  it("duplicates layers with the connections between them", () => {
    const { graph, copies } = duplicateNodes(chain, new Set(["d1", "d2"]), "seed");
    expect(copies).toEqual(["seed_0", "seed_1"]);
    expect(graph.nodes).toHaveLength(5);
    // Beside the originals, row for row.
    expect(graph.nodes.slice(-2).map((n) => [n.x, n.y])).toEqual([
      [COLUMN_GAP, ROW_GAP],
      [COLUMN_GAP, 2 * ROW_GAP],
    ]);
    expect(graph.connections.filter((c) => c.fromNode === "seed_0" && c.toNode === "seed_1")).toHaveLength(1);
    // The connection from the Input, which was not copied, is not copied either.
    expect(graph.connections.some((c) => c.fromNode === "in" && c.toNode === "seed_0")).toBe(false);
  });

  it("takes layers with the connections that run between them", () => {
    const part = subgraph(chain, new Set(["d1", "d2"]));
    expect(part.nodes.map((n) => n.id)).toEqual(["d1", "d2"]);
    expect(part.connections.map((c) => c.id)).toEqual(["d1->d2"]);
  });

  it("pastes a copy around a point, under new ids, wired as it was", () => {
    const { graph, copies } = pasteNodes(chain, subgraph(chain, new Set(["d1", "d2"])), { x: 1000, y: 500 }, "p");
    expect(copies).toEqual(["p_0", "p_1"]);
    // The pair keeps its arrangement, with its middle on the point: a card is NODE_WIDTH wide.
    const [first, second] = graph.nodes.slice(-2);
    expect(first.x + NODE_WIDTH / 2).toBe(1000);
    expect([second.x - first.x, second.y - first.y]).toEqual([0, ROW_GAP]);
    expect(first.y).toBeLessThan(500);
    expect(second.y).toBeGreaterThan(500 - ROW_GAP);
    expect(graph.connections.at(-1)).toMatchObject({ id: "conn_p_0", fromNode: "p_0", toNode: "p_1" });
    // What was there is as it was, and a copy's settings are its own.
    expect(graph.nodes.slice(0, 3)).toEqual(chain.nodes);
    expect(first.config).toEqual(chain.nodes[1].config);
    expect(first.config).not.toBe(chain.nodes[1].config);
  });

  it("puts a paste on the grid, and steps aside from a copy already in that place", () => {
    const copy = subgraph(chain, new Set(["d1"]));
    const once = pasteNodes(chain, copy, { x: 1003, y: 507 }, "a", 20);
    const first = once.graph.nodes.at(-1)!;
    expect([first.x % 20, first.y % 20]).toEqual([0, 0]);
    const second = pasteNodes(once.graph, copy, { x: 1003, y: 507 }, "b", 20).graph.nodes.at(-1)!;
    expect([second.x - first.x, second.y - first.y]).toEqual([40, 40]);
  });

  it("keeps a paste inside the part of the canvas that is on screen", () => {
    const area = { left: 0, top: 0, right: 1000, bottom: 600 };
    // Asked for in the bottom right corner: moved in until the pair fits.
    const pair = pasteNodes(EMPTY_GRAPH, subgraph(chain, new Set(["d1", "d2"])), { x: 990, y: 590 }, "p", null, area).graph.nodes;
    expect(pair[0].x + NODE_WIDTH).toBe(1000);
    expect(pair[1].y).toBeLessThan(600);
    expect(pair[1].y - pair[0].y).toBe(ROW_GAP);
    // A model taller than the area starts at its top.
    const tall = pasteNodes(EMPTY_GRAPH, chain, { x: 500, y: 300 }, "q", null, { ...area, bottom: 100 }).graph.nodes;
    expect(Math.min(...tall.map((n) => n.y))).toBe(0);
  });

  it("inserts on a connection and moves what is downstream one row down", () => {
    const next = insertOnConnection(chain, "in->d1", node("bn", "batch_norm"), "bn-link")!;
    const at = new Map(next.nodes.map((n) => [n.id, n.y]));
    expect(at.get("bn")).toBe(ROW_GAP);
    expect(at.get("d1")).toBe(2 * ROW_GAP);
    expect(at.get("d2")).toBe(3 * ROW_GAP);
    expect(next.connections.map((c) => `${c.fromNode}>${c.toNode}`).sort()).toEqual(["bn>d1", "d1>d2", "in>bn"]);
  });

  it("knows which layers an Input reaches", () => {
    const withStray: ModelGraph = { nodes: [...chain.nodes, node("stray", "dense")], connections: chain.connections };
    expect([...reachableFromInputs(withStray)].sort()).toEqual(["d1", "d2", "in"]);
  });
});

describe("graph.ts: JSON", () => {
  it("round-trips an exported model", () => {
    const parsed = parseGraphJson(serializeGraph(chain));
    expect(parsed.ok && parsed.graph).toEqual(chain);
  });

  it("says what is wrong with text that is not a model", () => {
    expect(parseGraphJson("{")).toMatchObject({ ok: false });
    expect(parseGraphJson('{"nodes": []}')).toMatchObject({ ok: false });
    expect(parseGraphJson('{"nodes": [{"type": "dense"}], "connections": []}')).toMatchObject({ ok: false, error: "Node 1 has no id or no type." });
    expect(parseGraphJson('{"nodes": [{"id": "a", "type": "dense"}, {"id": "a", "type": "dense"}], "connections": []}')).toMatchObject({ ok: false });
  });

  it("leaves out a connection to a layer the file does not hold, and names unknown layer types", () => {
    const parsed = parseGraphJson(JSON.stringify({ nodes: [{ id: "a", type: "input" }, { id: "b", type: "teleport", config: { n: 1, bad: null } }], connections: [link("a", "b"), link("a", "gone")] }));
    expect(parsed).toMatchObject({ ok: true, droppedConnections: 1, unknownTypes: ["teleport"] });
    if (parsed.ok) expect(parsed.graph.nodes[1].config).toEqual({ n: 1 });
  });
});

describe("editorState.ts, the reducer", () => {
  const start = initialEditorState(chain);
  const add = (state: EditorState, id: string, layer = "dense", extra: object = {}) =>
    editorReducer(state, { type: "add", items: [{ layer, id, connectionId: `c-${id}`, ...extra }], center: { x: 900, y: 900 } });

  it("attaches a new layer after the model's last one, and selects it", () => {
    const next = add(start, "new");
    expect(next.graph.connections.at(-1)).toMatchObject({ fromNode: "d2", toNode: "new" });
    expect(next.graph.nodes.at(-1)).toMatchObject({ x: 0, y: 3 * ROW_GAP });
    expect(next.selected).toEqual(["new"]);
  });

  it("keeps the heads at the model's end when a layer is appended", () => {
    const loss = node("loss", "cross_entropy", 3 * ROW_GAP);
    const withLoss = initialEditorState({ nodes: [...chain.nodes, loss], connections: [...chain.connections, link("d2", "loss")] });
    const next = add(withLoss, "drop", "dropout");
    expect(next.graph.connections.map((c) => `${c.fromNode}>${c.toNode}`).sort()).toEqual(["d1>d2", "d2>drop", "drop>loss", "in>d1"]);
    const at = new Map(next.graph.nodes.map((n) => [n.id, n.y / ROW_GAP]));
    expect([at.get("drop"), at.get("loss")]).toEqual([3, 4]);
    // One step back restores the model as it was.
    expect(editorReducer(next, { type: "undo" }).graph).toBe(withLoss.graph);
  });

  it("leaves the heads where they are when another head is added", () => {
    const loss = node("loss", "cross_entropy", 3 * ROW_GAP);
    const withLoss = initialEditorState({ nodes: [...chain.nodes, loss], connections: [...chain.connections, link("d2", "loss")] });
    const next = add(withLoss, "opt", "adam");
    expect(next.graph.connections.filter((c) => c.fromNode === "d2").map((c) => c.toNode)).toEqual(["loss", "opt"]);
  });

  it("hangs an Output that had no input off the model once it has an end", () => {
    const lone = initialEditorState({ nodes: [node("out", "output", 400, { targetColumn: "species" }, 400)], connections: [] });
    const withInput = add(lone, "in", "input");
    expect(withInput.graph.connections).toMatchObject([{ fromNode: "in", toNode: "out" }]);
    // The next layer goes in between.
    const withDense = add(withInput, "d1");
    expect(withDense.graph.connections.map((c) => `${c.fromNode}>${c.toNode}`).sort()).toEqual(["d1>out", "in>d1"]);
    const rows = withDense.graph.nodes.map((n) => [n.id, n.y]).sort((a, b) => Number(a[1]) - Number(b[1])).map((entry) => entry[0]);
    expect(rows).toEqual(["in", "d1", "out"]);
  });

  it("attaches after the selected layer when one is selected", () => {
    const next = add(editorReducer(start, { type: "select", ids: ["d1"] }), "branch");
    expect(next.graph.connections.at(-1)).toMatchObject({ fromNode: "d1", toNode: "branch" });
  });

  it("places a dropped layer where it was dropped, connected to nothing", () => {
    const next = add(start, "dropped", "dense", { position: { x: 400, y: 50 } });
    expect(next.graph.nodes.at(-1)).toMatchObject({ x: 400, y: 50 });
    expect(next.graph.connections).toHaveLength(2);
  });

  it("hangs several Output heads off the same layer, side by side", () => {
    const next = editorReducer(start, {
      type: "add",
      items: [
        { layer: "output", id: "o1", connectionId: "c1" },
        { layer: "output", id: "o2", connectionId: "c2" },
      ],
      center: { x: 0, y: 0 },
    });
    expect(next.graph.connections.filter((c) => c.fromNode === "d2").map((c) => c.toNode)).toEqual(["o1", "o2"]);
    const [first, second] = next.graph.nodes.slice(-2);
    expect(second.x - first.x).toBe(COLUMN_GAP);
    expect(next.past).toHaveLength(1);
  });

  it("undoes and redoes, and a new edit clears what could be redone", () => {
    const added = add(start, "new");
    const undone = editorReducer(added, { type: "undo" });
    expect(undone.graph).toBe(chain);
    expect(undone.selected).toEqual([]);
    expect(editorReducer(undone, { type: "redo" }).graph).toBe(added.graph);
    expect(add(undone, "other").future).toEqual([]);
  });

  it("makes typing into one field a single undo step", () => {
    let state = editorReducer(start, { type: "config", id: "d1", patch: { units: 1 }, at: 1000 });
    state = editorReducer(state, { type: "config", id: "d1", patch: { units: 12 }, at: 1200 });
    state = editorReducer(state, { type: "config", id: "d1", patch: { units: 128 }, at: 1400 });
    expect(state.past).toHaveLength(1);
    expect(editorReducer(state, { type: "undo" }).graph.nodes[1].config.units).toBe(8);
    // Another field, or the same one later, is its own step.
    expect(editorReducer(state, { type: "config", id: "d1", patch: { activation: "gelu" }, at: 1500 }).past).toHaveLength(2);
    expect(editorReducer(state, { type: "config", id: "d1", patch: { units: 64 }, at: 9000 }).past).toHaveLength(2);
  });

  it("ignores an edit that changes nothing", () => {
    expect(editorReducer(start, { type: "config", id: "d1", patch: { units: 8 }, at: 1 })).toBe(start);
    expect(editorReducer(start, { type: "move", positions: { d1: { x: 0, y: ROW_GAP } } })).toBe(start);
    expect(editorReducer(start, { type: "connect", id: "x", from: "d2", fromPort: 0, to: "in", toPort: 0 })).toBe(start);
  });

  it("deletes layers and loose connections as one step", () => {
    const next = editorReducer(editorReducer(start, { type: "select", ids: ["d2"] }), { type: "remove", ids: ["d2"], connections: ["in->d1"] });
    expect(next.graph.nodes.map((n) => n.id)).toEqual(["in", "d1"]);
    expect(next.graph.connections).toEqual([]);
    expect(next.selected).toEqual([]);
    expect(editorReducer(next, { type: "undo" }).graph).toBe(chain);
  });

  it("pastes copied layers as one step, and selects them", () => {
    const copy = subgraph(chain, new Set(["d1", "d2"]));
    const pasted = editorReducer(start, { type: "paste", graph: copy, center: { x: 1000, y: 500 }, seed: "p", grid: null });
    expect(pasted.graph.nodes).toHaveLength(5);
    expect(pasted.selected).toEqual(["p_0", "p_1"]);
    // Added to a model that is already in view: the view stays where it is.
    expect(pasted.revision).toBe(start.revision);
    expect(editorReducer(pasted, { type: "undo" }).graph).toBe(chain);
    expect(editorReducer(start, { type: "paste", graph: EMPTY_GRAPH, center: { x: 0, y: 0 }, seed: "p", grid: null })).toBe(start);
  });

  it("creates a model from copied JSON on an empty canvas, and brings it into view", () => {
    const parsed = parseGraphJson(serializeGraph(chain));
    if (!parsed.ok) throw new Error(parsed.error);
    const empty = initialEditorState(EMPTY_GRAPH);
    const pasted = editorReducer(empty, { type: "paste", graph: parsed.graph, center: { x: 0, y: 0 }, seed: "p", grid: null });
    expect(pasted.graph.nodes.map((n) => [n.type, n.config])).toEqual(chain.nodes.map((n) => [n.type, n.config]));
    expect(pasted.graph.connections.map((c) => `${c.fromNode}>${c.toNode}`)).toEqual(["p_0>p_1", "p_1>p_2"]);
    expect(pasted.revision).toBe(empty.revision + 1);
  });

  it("tells a selection it decided from one the canvas reported", () => {
    const reported = editorReducer(start, { type: "select", ids: ["d1"], fromCanvas: true });
    expect(reported.selected).toEqual(["d1"]);
    // The canvas already shows what it reported; it is not told to take it.
    expect(reported.selectionRevision).toBe(start.selectionRevision);
    expect(editorReducer(reported, { type: "select", ids: ["d1"], fromCanvas: true })).toBe(reported);
    // Asked for from anywhere else, the canvas is told — even when the editor already has it.
    const asked = editorReducer(reported, { type: "select", ids: ["d1"] });
    expect(asked.selectionRevision).toBe(reported.selectionRevision + 1);
    expect(asked.selected).toBe(reported.selected);
    // So is it by every edit that moves the selection.
    expect(add(reported, "new").selectionRevision).toBeGreaterThan(reported.selectionRevision);
    expect(editorReducer(reported, { type: "duplicate", seed: "s" }).selectionRevision).toBeGreaterThan(reported.selectionRevision);
    expect(editorReducer(reported, { type: "replace", graph: chain }).selectionRevision).toBeGreaterThan(reported.selectionRevision);
    // Undo only drops what is gone from the selection, which the canvas sees for itself.
    expect(editorReducer(add(reported, "new"), { type: "undo" }).selectionRevision).toBe(add(reported, "new").selectionRevision);
  });

  it("starts history again when another graph takes over", () => {
    const next = editorReducer(add(start, "new"), { type: "reset", graph: EMPTY_GRAPH, fit: false });
    expect(next).toMatchObject({ graph: EMPTY_GRAPH, past: [], future: [], selected: [] });
  });
});

describe("validation.ts", () => {
  const ids = (graph: ModelGraph, data?: SharedDataset | null) => validateGraph(graph, data).map((problem) => problem.id);

  it("finds nothing wrong with an empty canvas or a connected chain", () => {
    expect(validateGraph(EMPTY_GRAPH)).toEqual([]);
    expect(validateGraph(chain)).toEqual([]);
  });

  it("reports a missing Input, a layer with no input and a merge short of inputs", () => {
    expect(ids({ nodes: [node("d1", "dense")], connections: [] })).toEqual(["no-input", "unconnected:d1"]);
    const merge: ModelGraph = { nodes: [node("in", "input"), node("add", "add")], connections: [link("in", "add")] };
    expect(validateGraph(merge)).toMatchObject([{ id: "partial:add", severity: "warning" }]);
  });

  it("reports a loop and a layer type it does not know", () => {
    const loop: ModelGraph = { nodes: [node("in", "input"), node("a", "dense"), node("b", "dense")], connections: [link("in", "a"), link("a", "b"), link("b", "a", 1)] };
    expect(ids(loop)).toContain("cycle");
    expect(ids({ nodes: [node("in", "input"), node("x", "teleport")], connections: [] })).toEqual(["unknown:x"]);
  });

  it("checks the Input shape against the columns the code will feed", () => {
    // No Output head: the last column is the target, so iris feeds 4 features.
    expect(ids(chain, iris)).not.toContain("input-shape:in");
    const wide: ModelGraph = { nodes: [node("in", "input", 0, { shape: "5" }), ...chain.nodes.slice(1)], connections: chain.connections };
    const problem = validateGraph(wide, iris).find((p) => p.id === "input-shape:in");
    expect(problem?.fix).toMatchObject({ nodeId: "in", key: "shape", value: "4" });
  });

  it("checks the final layer against the single Output head", () => {
    const head = node("out", "output", 3 * ROW_GAP, { name: "species", targetColumn: "species", taskType: "classification", lossFn: "categorical_crossentropy" });
    const good: ModelGraph = { nodes: [...chain.nodes, head], connections: [...chain.connections, link("d2", "out")] };
    expect(validateGraph(good, iris)).toEqual([]);

    const wrong: ModelGraph = { nodes: [chain.nodes[0], chain.nodes[1], node("d2", "dense", 2 * ROW_GAP, { units: 10, activation: "relu" }), head], connections: good.connections };
    expect(validateGraph(wrong, iris).map((p) => [p.id, p.fix?.value])).toEqual([
      ["units:d2", 3],
      ["activation:d2", "softmax"],
    ]);
  });

  it("asks before training a classifier that does not end in probabilities, not a regressor's activation", () => {
    const head = (taskType: string, target: string) => node("out", "output", 3 * ROW_GAP, { name: target, targetColumn: target, taskType, lossFn: "x" });
    const graph = (last: BuilderNodeData, out: BuilderNodeData): ModelGraph => ({ nodes: [chain.nodes[0], chain.nodes[1], last, out], connections: [...chain.connections, link("d2", "out")] });
    const classifier = validateGraph(graph(node("d2", "dense", 2 * ROW_GAP, { units: 3, activation: "relu" }), head("classification", "species")), iris);
    expect(classifier).toMatchObject([{ id: "activation:d2", fails: true }]);
    const regressor = validateGraph(graph(node("d2", "dense", 2 * ROW_GAP, { units: 1, activation: "relu" }), head("regression", "petal_w")), measures);
    expect(regressor).toMatchObject([{ id: "activation:d2", fails: false }]);
  });

  it("accepts the registry's linear activation for a regression head", () => {
    const head = node("out", "output", 360, { name: "petal_w", targetColumn: "petal_w", taskType: "regression", lossFn: "mse" });
    const graph: ModelGraph = { nodes: [node("in", "input", 0, { shape: "4" }), node("d1", "dense", 120, { units: 1, activation: "none" }), head], connections: [link("in", "d1"), link("d1", "out")] };
    expect(validateGraph(graph, measures)).toEqual([]);
  });

  it("asks for a target when the last column is the split column", () => {
    const split = dataset(["a", "b", "label", "split"], [[1, 2, "x", "train"], [3, 4, "y", "val"]]);
    const flat: ModelGraph = { nodes: [node("in", "input", 0, { shape: "2" }), ...chain.nodes.slice(1)], connections: chain.connections };
    expect(needsTarget(split, flat.nodes)).toBe(true);
    // The feature columns are not settled yet, so the Input is not second-guessed.
    expect(validateGraph(flat, split)).toMatchObject([{ id: "split-target", fails: true }]);

    const head = node("out", "output", 3 * ROW_GAP, { name: "label", targetColumn: "label", taskType: "binary", lossFn: "binary_crossentropy" });
    const named: ModelGraph = { nodes: [...flat.nodes, head], connections: [...flat.connections, link("d2", "out")] };
    expect(needsTarget(split, named.nodes)).toBe(false);
    expect(ids(named, split)).not.toContain("split-target");
    expect(ids(named, split)).not.toContain("input-shape:in");
  });

  it("marks the problems a run would trip over", () => {
    const wide: ModelGraph = { nodes: [node("in", "input", 0, { shape: "5" }), ...chain.nodes.slice(1)], connections: chain.connections };
    expect(validateGraph(wide, iris).find((p) => p.id === "input-shape:in")?.fails).toBe(true);
    const merge: ModelGraph = { nodes: [node("in", "input"), node("add", "add")], connections: [link("in", "add")] };
    expect(validateGraph(merge).every((p) => !p.fails)).toBe(true);
  });

  it("reports an Output head whose target is not in the dataset, or not set", () => {
    const graph = (config: BuilderNodeData["config"]): ModelGraph => ({ nodes: [...chain.nodes, node("out", "output", 360, config)], connections: [...chain.connections, link("d2", "out")] });
    expect(ids(graph({ targetColumn: "price" }), iris)).toContain("target-missing:out");
    expect(ids(graph({ targetColumn: "" }), iris)).toContain("no-target:out");
    // Without a dataset there is nothing to check a target against.
    expect(validateGraph(graph({ targetColumn: "price" }))).toEqual([]);
  });
});

describe("datasetHints.ts", () => {
  it("holds the last column back as the target when nothing marks one", () => {
    expect(suggestTargets(iris)).toBeNull();
    expect(suggestInput(iris, [])).toMatchObject({ shape: [4], image: false, targets: ["species"] });
  });

  it("uses the target PrepFlow marked, wherever it sits, and leaves out a split column", () => {
    const marked = dataset(["price", "rooms", "area", "split"], [[100, 3, 70, "train"]], { modelMeta: { targetColumns: ["price"] } });
    expect(suggestTargets(marked)).toEqual({ columns: ["price"], source: "PrepFlow" });
    expect(suggestInput(marked, [])).toMatchObject({ shape: [2], features: ["rooms", "area"], targets: ["price"] });
  });

  it("uses a recorded image shape for an image manifest", () => {
    const images = dataset(["sample_id", "media_ref", "width", "height", "label"], [["a", "k", 640, 480, "cat"]], { modelMeta: { imageShape: [32, 32, 3] } });
    expect(suggestInput(images, [])).toMatchObject({ shape: [32, 32, 3], image: true });
  });
});

describe("nodeMeta.ts", () => {
  it("gives every layer type a badge code and a summary", () => {
    for (const layer of LAYER_REGISTRY) {
      expect(layerCode(layer.type), layer.type).toMatch(/^.{2,3}$/);
      expect(nodeSummary(layer.type, {}), layer.type).not.toBe("");
    }
  });

  it("summarises a layer the way it is read", () => {
    expect(nodeSummary("conv2d", { out_channels: 64, kernel_size: 3, stride: 1, activation: "relu" })).toBe("64 · 3×3 · relu");
    expect(nodeSummary("conv2d", { out_channels: 64, kernel_size: 3, stride: 2, activation: "none" })).toBe("64 · 3×3 · stride 2 · linear");
    expect(nodeSummary("input", { shape: "28,28,1" })).toBe("28×28×1");
    expect(nodeSummary("max_pool2d", { kernel_size: 2, stride: 2 })).toBe("2×2");
    expect(nodeSummary("output", { targetColumn: "" })).toBe("no target column");
    expect(nodeTitle({ type: "output", config: { name: "species" } })).toBe("Output · species");
  });
});

describe("search.ts, quick add's ranking", () => {
  const order = (query: string) => ranked(LAYER_REGISTRY, (layer) => matchScore(query, layer.label, layer.type, [layer.category, layer.description])).map((layer) => layer.type);

  it("puts the layer whose name was typed first, whichever category it is in", () => {
    expect(order("comment")[0]).toBe("comment");
    expect(order("group")[0]).toBe("group_box");
    expect(order("batchnorm")[0]).toBe("batch_norm");
    expect(order("conv 2d")[0]).toBe("conv2d");
    expect(order("dropout")[0]).toBe("dropout");
  });

  it("matches a word inside a name, an identifier, and a category", () => {
    expect(order("norm")).toEqual(expect.arrayContaining(["batch_norm", "layer_norm", "group_norm", "instance_norm", "rms_norm"]));
    expect(order("max_pool")).toEqual(["max_pool1d", "max_pool2d", "global_max_pool2d"]);
    expect(order("transpose")).toEqual(["conv2d_transpose", "conv1d_transpose"]);
    expect(order("recurrent").slice(0, 5)).toEqual(["lstm", "gru", "simple_rnn", "bidirectional", "time_distributed"]);
  });

  it("lists everything for an empty search and nothing for a miss", () => {
    expect(order("  ")).toHaveLength(LAYER_REGISTRY.length);
    expect(order("zzz")).toEqual([]);
  });
});

describe("templates.ts", () => {
  it("gives every template a graph the builder finds nothing wrong with", () => {
    for (const template of TEMPLATES) {
      const graph = autoLayout(instantiateTemplate(template));
      // The templates that draw layers TF.js has no counterpart for (the transformer blocks) say so, as E8 errors and nothing else: the canvas is honest about what trains.
      const errors = validateGraph(graph).filter((problem) => problem.severity === "error");
      expect(errors.filter((problem) => problem.code !== "E8"), template.name).toEqual([]);
      if (!["Transformer Encoder", "GPT-style Decoder"].includes(template.name)) expect(errors, template.name).toEqual([]);
      // No two layers land on the same spot.
      const spots = new Set(graph.nodes.map((n) => `${n.x},${n.y}`));
      expect(spots.size, template.name).toBe(graph.nodes.length);
    }
  });

  it("puts a merge layer's two inputs on two ports", () => {
    const resnet = instantiateTemplate(TEMPLATES.find((template) => template.name === "ResNet Block")!);
    const add = resnet.nodes.find((n) => n.type === "add")!;
    expect(resnet.connections.filter((c) => c.toNode === add.id).map((c) => c.toPort)).toEqual([0, 1]);
  });
});

describe("runConsole.ts, epochs read out of a log", () => {
  it("reads what Keras prints, a header line and then the values", () => {
    expect(epochsFromLog(["Epoch 1/3", "12/12 - 1s - loss: 1.0986 - accuracy: 0.3300 - val_loss: 1.05 - val_accuracy: 0.4", "Epoch 2/3\n12/12 - 0s - loss: 0.9 - accuracy: 0.5"])).toEqual([
      { epoch: 1, totalEpochs: 3, loss: 1.0986, accuracy: 0.33, valLoss: 1.05, valAccuracy: 0.4 },
      { epoch: 2, totalEpochs: 3, loss: 0.9, accuracy: 0.5, valLoss: undefined, valAccuracy: undefined },
    ]);
  });

  it("reads the generated TF.js loops, with accuracy printed as a percentage", () => {
    expect(epochsFromLog(["Epoch 1: loss=0.6931 acc=52.4%", "Epoch 2: loss=0.5 val_loss=0.61"])).toEqual([
      { epoch: 1, loss: 0.6931, accuracy: 0.524, valLoss: undefined, valAccuracy: undefined },
      { epoch: 2, loss: 0.5, valLoss: 0.61, accuracy: undefined, valAccuracy: undefined },
    ]);
  });

  it("does not attach a later line to an epoch it does not belong to", () => {
    expect(epochsFromLog(["Epoch 5: early stopping", "Test loss: 0.3"])).toEqual([]);
  });
});
