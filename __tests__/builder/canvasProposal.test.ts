import { describe, expect, it } from "vitest";
import { parseCanvasCommand, type CanvasLayer } from "@/lib/ai/canvas/commands";
import { canvasVocabulary } from "@/lib/ai/canvas/vocabulary";
import { editorReducer, initialEditorState } from "@/components/studio/builder/editorState";
import { isAnnotation, layerNames } from "@/components/studio/builder/nodeMeta";
import { proposeCommands, type ProposalOutcome } from "@/components/studio/builder/canvasProposal";
import { TEMPLATES, instantiateTemplate } from "@/components/studio/builder/templates";
import { validateGraph } from "@/components/studio/builder/validation";
import type { BuilderNodeData, Connection, ModelGraph } from "@/components/studio/builder/types";

const vocabulary = canvasVocabulary();

function counters() {
  let n = 0;
  return { node: () => `new_n${++n}`, connection: () => `new_c${++n}` };
}

const layersOf = (graph: ModelGraph): CanvasLayer[] => {
  const names = layerNames(graph.nodes);
  return graph.nodes.filter((n) => !isAnnotation(n.type)).map((n) => ({ id: n.id, name: names.get(n.id)!, type: n.type }));
};

/** Text in, proposal out: the path the command bar takes, with nothing in between. */
function ask(graph: ModelGraph, text: string, extra: { selectedId?: string; resolved?: Record<string, string>; training?: { epochs: number; batchSize: number } } = {}) {
  const parsed = parseCanvasCommand(text, { layers: layersOf(graph), vocabulary, selectedId: extra.selectedId, resolved: extra.resolved });
  if (parsed.status !== "command") return { parsed, outcome: null as ProposalOutcome | null };
  return { parsed, outcome: proposeCommands(graph, parsed.commands, { ids: counters(), training: extra.training ? { ...extra.training, seed: undefined } : undefined }) };
}

const simpleCnn = (): ModelGraph => instantiateTemplate(TEMPLATES.find((t) => t.name.startsWith("Simple CNN"))!);
const named = (graph: ModelGraph, name: string): BuilderNodeData => {
  const names = layerNames(graph.nodes);
  return graph.nodes.find((n) => names.get(n.id) === name)!;
};
const typesInOrder = (graph: ModelGraph): string[] => {
  // The chain from the Input, following the first connection out of each layer.
  const out: string[] = [];
  let current: BuilderNodeData | undefined = graph.nodes.find((n) => n.type === "input");
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    out.push(current.type);
    const next = graph.connections.find((c) => c.fromNode === current!.id);
    current = next && graph.nodes.find((n) => n.id === next.toNode);
  }
  return out;
};
const accepted = (outcome: ProposalOutcome | null) => {
  if (!outcome || !outcome.ok) throw new Error(`expected a proposal, got ${JSON.stringify(outcome)}`);
  return outcome.proposal;
};

describe("a proposal from the Simple CNN", () => {
  it("adds a BatchNorm that follows its input, so it fits after a layer of any width", () => {
    const proposal = accepted(ask(simpleCnn(), "insert a batch normalisation after Conv2D 1").outcome);
    expect(proposal.graph.nodes.find((n) => n.id === proposal.added[0])!.config.num_features).toBe(0);
    expect(proposal.warnings).toEqual([]);
  });

  it("adds a conv block with 64 filters after MaxPool2D 1 and says what now flows where", () => {
    const graph = simpleCnn();
    const before = JSON.stringify(graph);
    const { outcome } = ask(graph, "add a conv block with 64 filters after MaxPool2D 1");
    const proposal = accepted(outcome);

    expect(JSON.stringify(graph)).toBe(before); // the canvas is never changed by asking
    expect(typesInOrder(proposal.graph).slice(0, 8)).toEqual(["input", "conv2d", "max_pool2d", "conv2d", "batch_norm", "relu", "conv2d", "max_pool2d"]);
    const block = proposal.graph.nodes.find((n) => n.id === proposal.added[0])!;
    expect(block.config).toMatchObject({ out_channels: 64, kernel_size: 3, padding: "same", activation: "none" });
    expect(proposal.graph.nodes.find((n) => n.id === proposal.added[1])!.config.num_features).toBe(0); // follows its input wherever it is put
    expect(proposal.added).toHaveLength(3);
    expect(proposal.lines[0]).toMatch(/^Adds Conv2D \d, BatchNorm and ReLU\.$/);
    // The connection MaxPool2D 1 → Conv2D was not cut, a block was put on it.
    expect(proposal.lines.join("\n")).not.toMatch(/Disconnects/);
    // The next convolution used to take 14 × 14 × 32 and now takes the block's 64 channels.
    expect(proposal.lines.join("\n")).toMatch(/now receives 14 × 14 × 64 instead of 14 × 14 × 32/);
    expect(validateGraph(proposal.graph).filter((p) => p.severity === "error")).toEqual(validateGraph(graph).filter((p) => p.severity === "error"));
  });

  it("applies as one undoable edit and undoes back to the very same graph", () => {
    const graph = simpleCnn();
    const proposal = accepted(ask(graph, "insert dropout 0.3 after Dense 1").outcome);
    let state = initialEditorState(graph);
    state = editorReducer(state, { type: "edit", graph: proposal.graph });
    expect(state.graph).toBe(proposal.graph);
    expect(state.past).toHaveLength(1);
    state = editorReducer(state, { type: "undo" });
    expect(state.graph).toBe(graph);
  });

  it("puts a layer on the connection it is asked to go on, with the other layers kept in order", () => {
    const graph = simpleCnn();
    const proposal = accepted(ask(graph, "insert dropout 0.3 after Dense 1").outcome);
    const d1 = named(proposal.graph, "Dense 1");
    const added = proposal.graph.nodes.find((n) => n.id === proposal.added[0])!;
    expect(added.type).toBe("dropout");
    expect(added.config.p).toBe(0.3);
    expect(proposal.graph.connections.some((c) => c.fromNode === d1.id && c.toNode === added.id)).toBe(true);
    // Dense 1 no longer feeds the old Dropout directly: the new one sits between them.
    expect(proposal.graph.connections.filter((c) => c.fromNode === d1.id)).toHaveLength(1);
    expect(proposal.graph.connections).toHaveLength(graph.connections.length + 1);
  });

  it("sets a field and tells what changes downstream", () => {
    const graph = simpleCnn();
    const proposal = accepted(ask(graph, "set Dense 1 to 256 units").outcome);
    expect(proposal.lines).toContain("Dense 1: units 128 → 256.");
    expect(proposal.lines).toContain("Dense 2 now receives 256 instead of 128.");
    expect(proposal.added).toEqual([]);
  });

  it("says so when the canvas is already how it was asked to be", () => {
    const { outcome } = ask(simpleCnn(), "set Dense 1 to 128 units");
    expect(outcome).toEqual({ ok: false, reason: "That is already how the canvas is, so there is nothing to change." });
  });

  it("asks which layer rather than guessing, and takes the answer", () => {
    const graph = simpleCnn();
    const { parsed } = ask(graph, "add dropout 0.2 after Dense");
    expect(parsed).toMatchObject({ status: "ask", kind: "dense", candidates: ["Dense 1", "Dense 2"] });
    const d2 = named(graph, "Dense 2");
    const answered = ask(graph, "add dropout 0.2 after Dense", { resolved: { dense: d2.id } });
    const proposal = accepted(answered.outcome);
    expect(proposal.graph.connections.some((c) => c.fromNode === d2.id && c.toNode === proposal.added[0])).toBe(true);
  });

  it("does not propose an edit that would break the model, and shows the engine's own message", () => {
    const graph = simpleCnn();
    const { outcome } = ask(graph, "disconnect Flatten from Dense 1");
    expect(outcome).toMatchObject({ ok: false });
    expect((outcome as { reason: string }).reason).toMatch(/^That would break the model: .*(has no input|connect)/);
  });

  it("refuses a connection that would make a loop, or one that is already there, in words", () => {
    // Add has a second input free, and everything after it leads back to the layer that would feed it.
    const graph: ModelGraph = {
      nodes: [
        { id: "in", type: "input", x: 0, y: 0, config: { shape: "28,28,1" } },
        { id: "m", type: "add", x: 0, y: 160, config: {} },
        { id: "c", type: "conv2d", x: 0, y: 320, config: { out_channels: 1, kernel_size: 3, stride: 1, padding: "same", activation: "relu" } },
      ],
      connections: [
        { id: "k1", fromNode: "in", fromPort: 0, toNode: "m", toPort: 0 },
        { id: "k2", fromNode: "m", fromPort: 0, toNode: "c", toPort: 0 },
      ],
    };
    const loop = ask(graph, "connect Conv2D to Add").outcome;
    expect(loop).toMatchObject({ ok: false });
    expect((loop as { reason: string }).reason).toMatch(/would make a loop/);
    expect((ask(graph, "connect Input to Add").outcome as { reason: string }).reason).toMatch(/is connected to Add already/);
    expect((ask(simpleCnn(), "connect Dense 2 to Conv2D 1").outcome as { reason: string }).reason).toMatch(/no free input/);
  });

  it("refuses a place that is not a single connection", () => {
    const graph = simpleCnn();
    // Give MaxPool2D 1 a second consumer, so "after MaxPool2D 1" no longer names one place.
    const extra: Connection = { id: "extra", fromNode: named(graph, "MaxPool2D 1").id, fromPort: 0, toNode: named(graph, "Flatten").id, toPort: 0 };
    const { outcome } = ask({ nodes: graph.nodes, connections: [...graph.connections, extra] }, "add a dropout after MaxPool2D 1");
    expect(outcome).toMatchObject({ ok: false });
    expect((outcome as { reason: string }).reason).toMatch(/feeds 2 layers .*Say which connection/);
  });

  it("refuses between two layers that are not joined", () => {
    const { outcome } = ask(simpleCnn(), "add a dropout between Conv2D 1 and Dense 1");
    expect(outcome).toEqual({ ok: false, reason: "Conv2D 1 does not feed Dense 1 directly." });
  });

  it("will not remove an end of the model", () => {
    const { outcome } = ask(simpleCnn(), "remove Input");
    expect(outcome).toMatchObject({ ok: false });
    expect((outcome as { reason: string }).reason).toMatch(/an end of the model/);
  });

  it("removes a layer and joins its neighbours, or says why it would break", () => {
    const graph = simpleCnn();
    const { outcome } = ask(graph, "remove Dropout");
    const proposal = accepted(outcome);
    expect(proposal.lines[0]).toBe("Removes Dropout.");
    const d1 = named(proposal.graph, "Dense 1");
    const d2 = named(proposal.graph, "Dense 2");
    expect(proposal.graph.connections.some((c) => c.fromNode === d1.id && c.toNode === d2.id)).toBe(true);
  });

  it("carries out several clauses as one proposal", () => {
    const graph = simpleCnn();
    const { outcome } = ask(graph, "set Dense 1 to 256 units; insert dropout 0.3 after Dense 1; train for 20 epochs", { training: { epochs: 10, batchSize: 32 } });
    const proposal = accepted(outcome);
    expect(proposal.added).toHaveLength(1);
    expect(proposal.training).toEqual({ epochs: 20 });
    expect(proposal.lines.join("\n")).toMatch(/Epochs: 10 → 20/);
  });
});

describe("blocks and training", () => {
  /** Input 28×28×16 → Conv2D → MaxPool2D → Output, with no loss: the smallest picture model. */
  function small(): ModelGraph {
    const nodes: BuilderNodeData[] = [
      { id: "in", type: "input", x: 400, y: 40, config: { shape: "28,28,1" } },
      { id: "c1", type: "conv2d", x: 400, y: 200, config: { out_channels: 16, kernel_size: 3, stride: 1, padding: "same", activation: "relu" } },
      { id: "p1", type: "max_pool2d", x: 400, y: 360, config: { kernel_size: 2, stride: 2 } },
    ];
    const connections: Connection[] = [
      { id: "k1", fromNode: "in", fromPort: 0, toNode: "c1", toPort: 0 },
      { id: "k2", fromNode: "c1", fromPort: 0, toNode: "p1", toPort: 0 },
    ];
    return { nodes, connections };
  }

  it("adds a residual block whose skip needs no projection when the channels already match", () => {
    const graph = small();
    const proposal = accepted(ask(graph, "add a residual block after MaxPool2D").outcome);
    const add = proposal.graph.nodes.find((n) => n.type === "add")!;
    const into = proposal.graph.connections.filter((c) => c.toNode === add.id).sort((a, b) => a.toPort - b.toPort);
    expect(into.map((c) => c.toPort)).toEqual([0, 1]);
    expect(into[1].fromNode).toBe("p1"); // the skip comes straight from the layer the block follows
    expect(proposal.graph.nodes.filter((n) => n.type === "conv2d")).toHaveLength(3); // the existing one and the block's two
    expect(validateGraph(proposal.graph).filter((p) => p.severity === "error")).toEqual([]);
  });

  it("projects the skip with a 1 × 1 convolution when the block changes the number of channels", () => {
    const proposal = accepted(ask(small(), "add a residual block with 32 filters after MaxPool2D").outcome);
    const projection = proposal.graph.nodes.filter((n) => n.type === "conv2d" && n.config.kernel_size === 1);
    expect(projection).toHaveLength(1);
    const add = proposal.graph.nodes.find((n) => n.type === "add")!;
    expect(proposal.graph.connections.find((c) => c.toNode === add.id && c.toPort === 1)!.fromNode).toBe(projection[0].id);
    expect(proposal.graph.connections.some((c) => c.fromNode === "p1" && c.toNode === projection[0].id)).toBe(true);
    expect(validateGraph(proposal.graph).filter((p) => p.severity === "error")).toEqual([]);
  });

  it("refuses a residual block where there is no picture to add the skip to", () => {
    const graph: ModelGraph = {
      nodes: [
        { id: "in", type: "input", x: 0, y: 0, config: { shape: "8" } },
        { id: "d", type: "dense", x: 0, y: 160, config: { units: 4, activation: "relu" } },
      ],
      connections: [{ id: "k", fromNode: "in", fromPort: 0, toNode: "d", toPort: 0 }],
    };
    const { outcome } = ask(graph, "add a residual block after Dense");
    expect(outcome).toMatchObject({ ok: false });
    expect((outcome as { reason: string }).reason).toMatch(/works on pictures/);
  });

  it("adds a classifier head that brings the picture down to a row and ends in one unit per class", () => {
    const proposal = accepted(ask(small(), "add a classifier head with 5 classes at the end").outcome);
    expect(typesInOrder(proposal.graph)).toEqual(["input", "conv2d", "max_pool2d", "global_avg_pool2d", "dense", "dropout", "dense"]);
    const last = proposal.graph.nodes.filter((n) => n.type === "dense").pop()!;
    expect(proposal.graph.nodes.find((n) => n.id === proposal.added[proposal.added.length - 1])).toBe(last);
    expect(last.config).toMatchObject({ units: 5, activation: "softmax" });
  });

  it("asks how many classes when nothing says", () => {
    const { outcome } = ask(small(), "add a classifier head at the end");
    expect(outcome).toMatchObject({ ok: false });
    expect((outcome as { reason: string }).reason).toMatch(/How many classes/);
  });

  it("changes training settings without touching the graph", () => {
    const graph = small();
    const proposal = accepted(ask(graph, "train for 20 epochs with batch size 64", { training: { epochs: 10, batchSize: 32 } }).outcome);
    expect(proposal.graph).toBe(graph);
    expect(proposal.training).toEqual({ epochs: 20, batchSize: 64 });
    expect(proposal.lines).toEqual([
      "Epochs: 10 → 20. (Training settings are not part of Undo; change them back in Training.)",
      "Batch size: 32 → 64. (Training settings are not part of Undo; change them back in Training.)",
    ]);
  });

  it("sets the learning rate on the optimizer, or says there is none", () => {
    const graph = small();
    expect(ask(graph, "set learning rate to 0.0003").outcome).toMatchObject({ ok: false, reason: expect.stringMatching(/no optimizer layer/) });
    const withAdam: ModelGraph = { nodes: [...graph.nodes, { id: "opt", type: "adam", x: 0, y: 600, config: { lr: 0.001 } }], connections: graph.connections };
    const proposal = accepted(ask(withAdam, "set learning rate to 0.0003").outcome);
    expect(proposal.graph.nodes.find((n) => n.id === "opt")!.config.lr).toBe(0.0003);
    expect(proposal.lines).toContain("Adam: learning rate 0.001 → 0.0003.");
  });

  it("renames only what has a name of its own", () => {
    const graph = small();
    expect(ask(graph, "rename Conv2D to features").outcome).toMatchObject({ ok: false, reason: expect.stringMatching(/named for their kind/) });
  });
});

describe("what the canvas draws while a proposal waits", () => {
  it("draws the graph the edit would leave, with new layers as ghosts and edited layers marked", async () => {
    const { proposalNodeViews } = await import("@/components/studio/builder/proposalPreview");
    const graph = simpleCnn();
    const added = accepted(ask(graph, "insert dropout 0.3 after Dense 1").outcome);
    const views = proposalNodeViews(added);
    expect(views).toHaveLength(graph.nodes.length + 1);
    expect(views.filter((v) => v.data.ghost).map((v) => v.id)).toEqual(added.added);
    expect(views.find((v) => v.id === added.added[0])!.data).toMatchObject({ nodeType: "dropout", title: "Dropout", ghost: true });
    expect(views.filter((v) => v.data.changed)).toEqual([]);

    const edited = accepted(ask(graph, "set Dense 1 to 256 units").outcome);
    const changed = proposalNodeViews(edited).filter((v) => v.data.changed);
    expect(changed.map((v) => v.id)).toEqual([named(graph, "Dense 1").id]);
    expect(proposalNodeViews(edited).some((v) => v.data.ghost)).toBe(false);
  });

  it("never changes the proposal it draws", async () => {
    const { proposalNodeViews } = await import("@/components/studio/builder/proposalPreview");
    const proposal = accepted(ask(simpleCnn(), "add a conv block with 64 filters after MaxPool2D 1").outcome);
    const before = JSON.stringify(proposal.graph);
    proposalNodeViews(proposal);
    expect(JSON.stringify(proposal.graph)).toBe(before);
  });
});
