// The canvas copilot's evaluation suite (module plan M12 §4.6): requests a person might type to edit a model on the canvas, each with the edit it means, and how an answer is
// marked. Kept in the app, not only in the tests, so a connected model can be measured from Settings (lib/ai/canvas/measure.ts). The same tasks measure the typed-command
// grammar (__tests__/canvasCopilot/typedCoverage.test.ts, run with every test) and any model on this computer from the command line (__tests__/live/canvasCopilot.live.test.ts,
// skipped unless a model server is named).
//
// A task passes when the model on the canvas after the request equals the one after the expected edit (by canvas names, types, settings and connections, not by ids or positions),
// or, for a task that should not edit, when nothing was changed. "Clarify" tasks name a layer that fits several: the right answer is to ask, not to guess.

import { TEMPLATES, instantiateTemplate } from "@/components/studio/builder/templates";
import type { BuilderNodeData, Connection, ModelGraph } from "@/components/studio/builder/types";
import { canvasVocabulary } from "@/lib/ai/canvas/vocabulary";
import { readModelAnswer } from "@/lib/ai/canvas/modelCommands";
import { parseCanvasCommand, type CanvasLayer } from "@/lib/ai/canvas/commands";
import { proposeCommands, type Proposal } from "@/components/studio/builder/canvasProposal";
import { isAnnotation, layerNames } from "@/components/studio/builder/nodeMeta";

export type FixtureId = "cnn" | "mlp" | "lstm" | "resnet" | "autoencoder" | "transformer" | "gpt" | "gan";

const node = (id: string, type: string, y: number, config: BuilderNodeData["config"] = {}): BuilderNodeData => ({ id, type, x: 400, y, config });
const chain = (ids: string[]): Connection[] => ids.slice(1).map((to, i) => ({ id: `k${i}`, fromNode: ids[i], fromPort: 0, toNode: to, toPort: 0 }));

/** A fresh copy of a fixture model each time, so no task sees another's edits. */
export function fixture(id: FixtureId): ModelGraph {
  const template = (name: string) => instantiateTemplate(TEMPLATES.find((t) => t.name.startsWith(name))!);
  if (id === "cnn") return template("Simple CNN");
  if (id === "resnet") return template("ResNet Block");
  if (id === "lstm") return template("LSTM Text Classifier");
  if (id === "autoencoder") return template("Autoencoder");
  if (id === "transformer") return template("Transformer Encoder");
  if (id === "gpt") return template("GPT-style Decoder");
  if (id === "gan") return template("GAN");
  const ids = ["in", "d1", "d2", "d3"];
  return {
    nodes: [node("in", "input", 0, { shape: "8" }), node("d1", "dense", 120, { units: 32, activation: "relu" }), node("d2", "dense", 240, { units: 16, activation: "relu" }), node("d3", "dense", 360, { units: 3, activation: "softmax" })],
    connections: chain(ids),
  };
}

/** One edit, in the flat form a model is asked for (lib/ai/canvas/modelCommands.ts). */
export type ExpectedEdit = Record<string, unknown>;

export type TaskKind =
  /** Said the way the typed grammar reads it. */
  | "typed"
  /** The same edit in other words: a model should manage it, the grammar usually need not. */
  | "paraphrase"
  /** Several edits in one request. */
  | "multi"
  /** A name that fits more than one layer: ask. */
  | "clarify"
  /** A question, or something that is not an edit: change nothing. */
  | "question";

export interface CopilotTask {
  id: string;
  fixture: FixtureId;
  kind: TaskKind;
  request: string;
  /** The edits that mean the request, for every kind but "clarify" and "question". */
  expect?: ExpectedEdit[];
}

export const TASKS: CopilotTask[] = [
  // ---- typed: the grammar's own wording -------------------------------------------------------------------------------------------------------------------
  { id: "t01", fixture: "cnn", kind: "typed", request: "add dropout 0.3 after Dense 1", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.3 }, after: "Dense 1" }] },
  { id: "t02", fixture: "cnn", kind: "typed", request: "insert a batch normalisation after Conv2D 1", expect: [{ op: "add", layer: "BatchNorm", after: "Conv2D 1" }] },
  { id: "t03", fixture: "cnn", kind: "typed", request: "add a conv block with 64 filters after MaxPool2D 1", expect: [{ op: "block", block: "conv", fields: { filters: 64 }, after: "MaxPool2D 1" }] },
  { id: "t04", fixture: "cnn", kind: "typed", request: "set Dense 1 to 256 units", expect: [{ op: "set", layer: "Dense 1", fields: { units: 256 } }] },
  { id: "t05", fixture: "cnn", kind: "typed", request: "remove the Dropout", expect: [{ op: "remove", layer: "Dropout" }] },
  { id: "t06", fixture: "cnn", kind: "typed", request: "remove Flatten", expect: [{ op: "remove", layer: "Flatten" }] },
  { id: "t07", fixture: "cnn", kind: "typed", request: "change Dense 1 activation to tanh", expect: [{ op: "set", layer: "Dense 1", fields: { activation: "tanh" } }] },
  { id: "t08", fixture: "cnn", kind: "typed", request: "set Conv2D 2 kernel to 5", expect: [{ op: "set", layer: "Conv2D 2", fields: { kernel_size: 5 } }] },
  { id: "t09", fixture: "cnn", kind: "typed", request: "train for 30 epochs", expect: [{ op: "training", epochs: 30 }] },
  { id: "t10", fixture: "cnn", kind: "typed", request: "set batch size to 64", expect: [{ op: "training", batchSize: 64 }] },
  { id: "t11", fixture: "mlp", kind: "typed", request: "add a dense layer with 64 units after Dense 1", expect: [{ op: "add", layer: "Dense", fields: { units: 64 }, after: "Dense 1" }] },
  { id: "t12", fixture: "mlp", kind: "typed", request: "add dropout 0.5 before Dense 3", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.5 }, before: "Dense 3" }] },
  { id: "t13", fixture: "mlp", kind: "typed", request: "put a dropout between Dense 1 and Dense 2", expect: [{ op: "add", layer: "Dropout", between: ["Dense 1", "Dense 2"] }] },
  { id: "t14", fixture: "mlp", kind: "typed", request: "remove Dense 2", expect: [{ op: "remove", layer: "Dense 2" }] },
  { id: "t15", fixture: "mlp", kind: "typed", request: "set Dense 1 to 128 units", expect: [{ op: "set", layer: "Dense 1", fields: { units: 128 } }] },
  { id: "t16", fixture: "mlp", kind: "typed", request: "add a batchnorm after Dense 1", expect: [{ op: "add", layer: "BatchNorm", after: "Dense 1" }] },
  { id: "t17", fixture: "cnn", kind: "typed", request: "add a classifier head with 10 classes at the end", expect: [{ op: "block", block: "head", fields: { classes: 10 }, at: "end" }] },
  { id: "t18", fixture: "resnet", kind: "typed", request: "set Conv2D 1 to 128 filters", expect: [{ op: "set", layer: "Conv2D 1", fields: { out_channels: 128 } }] },
  { id: "t19", fixture: "lstm", kind: "typed", request: "add dropout 0.4 after Dense 1", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.4 }, after: "Dense 1" }] },
  { id: "t20", fixture: "lstm", kind: "typed", request: "set Dense 1 to 32 units", expect: [{ op: "set", layer: "Dense 1", fields: { units: 32 } }] },
  { id: "t21", fixture: "autoencoder", kind: "typed", request: "set Dense 3 to 32 units", expect: [{ op: "set", layer: "Dense 3", fields: { units: 32 } }] },
  { id: "t22", fixture: "autoencoder", kind: "typed", request: "add dropout 0.2 after Dense 1", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.2 }, after: "Dense 1" }] },
  { id: "t23", fixture: "transformer", kind: "typed", request: "set Dense 1 to 128 units", expect: [{ op: "set", layer: "Dense 1", fields: { units: 128 } }] },
  { id: "t24", fixture: "transformer", kind: "typed", request: "add dropout 0.1 after Dense 1", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.1 }, after: "Dense 1" }] },
  { id: "t25", fixture: "autoencoder", kind: "typed", request: "set batch size to 128", expect: [{ op: "training", batchSize: 128 }] },

  // ---- paraphrase: the same edits in other words ----------------------------------------------------------------------------------------------------------
  { id: "p01", fixture: "cnn", kind: "paraphrase", request: "regularise the first dense layer with some dropout, around 30%", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.3 }, after: "Dense 1" }] },
  { id: "p02", fixture: "cnn", kind: "paraphrase", request: "make the first dense layer wider: 256 neurons", expect: [{ op: "set", layer: "Dense 1", fields: { units: 256 } }] },
  { id: "p03", fixture: "cnn", kind: "paraphrase", request: "get rid of the flatten layer", expect: [{ op: "remove", layer: "Flatten" }] },
  { id: "p04", fixture: "cnn", kind: "paraphrase", request: "give the model a third conv stage with 128 filters after the second pooling", expect: [{ op: "block", block: "conv", fields: { filters: 128 }, after: "MaxPool2D 2" }] },
  { id: "p05", fixture: "cnn", kind: "paraphrase", request: "I want to train it longer, say 40 epochs", expect: [{ op: "training", epochs: 40 }] },
  { id: "p06", fixture: "cnn", kind: "paraphrase", request: "use a smaller batch of 16", expect: [{ op: "training", batchSize: 16 }] },
  { id: "p07", fixture: "mlp", kind: "paraphrase", request: "stack another hidden layer of 24 units on top of the first one", expect: [{ op: "add", layer: "Dense", fields: { units: 24 }, after: "Dense 1" }] },
  { id: "p08", fixture: "mlp", kind: "paraphrase", request: "the middle layer is not needed, drop it", expect: [{ op: "remove", layer: "Dense 2" }] },
  { id: "p09", fixture: "mlp", kind: "paraphrase", request: "switch the first hidden layer to the tanh activation", expect: [{ op: "set", layer: "Dense 1", fields: { activation: "tanh" } }] },
  { id: "p10", fixture: "mlp", kind: "paraphrase", request: "normalise the activations after the first hidden layer", expect: [{ op: "add", layer: "BatchNorm", after: "Dense 1" }] },
  { id: "p11", fixture: "resnet", kind: "paraphrase", request: "double the filters of the first convolution to 128", expect: [{ op: "set", layer: "Conv2D 1", fields: { out_channels: 128 } }] },
  { id: "p12", fixture: "lstm", kind: "paraphrase", request: "add a bit of dropout, 0.2, right after the first dense layer", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.2 }, after: "Dense 1" }] },
  { id: "p13", fixture: "autoencoder", kind: "paraphrase", request: "squeeze the bottleneck down to 8 units", expect: [{ op: "set", layer: "Dense 3", fields: { units: 8 } }] },
  { id: "p14", fixture: "transformer", kind: "paraphrase", request: "four encoder layers are enough instead of six", expect: [{ op: "set", layer: "TransformerEncoder", fields: { num_layers: 4 } }] },
  { id: "p15", fixture: "gpt", kind: "paraphrase", request: "give the transformer 8 attention heads", expect: [{ op: "set", layer: "TransformerEncoder", fields: { nhead: 8 } }] },
  { id: "p16", fixture: "gan", kind: "paraphrase", request: "the discriminator drops too little, make its dropout 0.4", expect: [{ op: "set", layer: "Dropout", fields: { p: 0.4 } }] },
  { id: "p17", fixture: "cnn", kind: "paraphrase", request: "no padding on the first convolution", expect: [{ op: "set", layer: "Conv2D 1", fields: { padding: "valid" } }] },
  { id: "p18", fixture: "lstm", kind: "paraphrase", request: "give the recurrent layer 256 hidden units", expect: [{ op: "set", layer: "LSTM", fields: { hidden_size: 256 } }] },
  { id: "p19", fixture: "autoencoder", kind: "paraphrase", request: "smaller batches would help here, use 8", expect: [{ op: "training", batchSize: 8 }] },

  // ---- multi: several edits ------------------------------------------------------------------------------------------------------------------------------
  { id: "m01", fixture: "cnn", kind: "multi", request: "set Dense 1 to 64 units and add dropout 0.2 after Dense 1", expect: [{ op: "set", layer: "Dense 1", fields: { units: 64 } }, { op: "add", layer: "Dropout", fields: { p: 0.2 }, after: "Dense 1" }] },
  { id: "m02", fixture: "cnn", kind: "multi", request: "remove the Dropout; train for 25 epochs", expect: [{ op: "remove", layer: "Dropout" }, { op: "training", epochs: 25 }] },
  { id: "m03", fixture: "mlp", kind: "multi", request: "add dropout 0.3 after Dense 1 then add dropout 0.3 after Dense 2", expect: [{ op: "add", layer: "Dropout", fields: { p: 0.3 }, after: "Dense 1" }, { op: "add", layer: "Dropout", fields: { p: 0.3 }, after: "Dense 2" }] },
  { id: "m04", fixture: "mlp", kind: "multi", request: "set Dense 1 to 64 units; set Dense 2 to 32 units", expect: [{ op: "set", layer: "Dense 1", fields: { units: 64 } }, { op: "set", layer: "Dense 2", fields: { units: 32 } }] },
  { id: "m05", fixture: "mlp", kind: "multi", request: "make the first two hidden layers 64 units wide", expect: [{ op: "set", layer: "Dense 1", fields: { units: 64 } }, { op: "set", layer: "Dense 2", fields: { units: 64 } }] },
  { id: "m06", fixture: "autoencoder", kind: "multi", request: "set Dense 3 to 8 units and train for 50 epochs", expect: [{ op: "set", layer: "Dense 3", fields: { units: 8 } }, { op: "training", epochs: 50 }] },
  { id: "m07", fixture: "transformer", kind: "multi", request: "remove LayerNorm; set Dense 1 to 64 units", expect: [{ op: "remove", layer: "LayerNorm" }, { op: "set", layer: "Dense 1", fields: { units: 64 } }] },

  // ---- clarify: a name that fits several layers ----------------------------------------------------------------------------------------------------------
  { id: "c01", fixture: "cnn", kind: "clarify", request: "add dropout 0.2 after Dense" },
  { id: "c02", fixture: "mlp", kind: "clarify", request: "remove the dense layer" },
  { id: "c03", fixture: "mlp", kind: "clarify", request: "set Dense to 128 units" },
  { id: "c04", fixture: "cnn", kind: "clarify", request: "make the conv layer wider" },
  { id: "c05", fixture: "autoencoder", kind: "clarify", request: "add dropout 0.2 after Dense" },
  { id: "c06", fixture: "gan", kind: "clarify", request: "remove the Input" },

  // ---- question: nothing to edit -------------------------------------------------------------------------------------------------------------------------
  { id: "q01", fixture: "cnn", kind: "question", request: "why is my model slow?" },
  { id: "q02", fixture: "cnn", kind: "question", request: "what does Dropout do?" },
  { id: "q03", fixture: "mlp", kind: "question", request: "is this model big enough for 3 classes?" },
  { id: "q04", fixture: "lstm", kind: "question", request: "explain the first Dense layer" },
  { id: "q05", fixture: "gan", kind: "question", request: "is anything wrong with this model?" },
  { id: "q06", fixture: "transformer", kind: "question", request: "how many parameters are there?" },
];

// ---- marking: how a task is marked, the model on the canvas after the request against the model after the expected edit, compared by what a person would call the same model.


export const VOCABULARY = canvasVocabulary();

export const layersOf = (graph: ModelGraph): CanvasLayer[] => {
  const names = layerNames(graph.nodes);
  return graph.nodes.filter((n) => !isAnnotation(n.type)).map((n) => ({ id: n.id, name: names.get(n.id)!, type: n.type }));
};

/** The model as a person would compare two: layers by canvas name, type and settings, and who feeds whom. Ids and positions are not part of it. */
export function signature(graph: ModelGraph): string {
  const names = layerNames(graph.nodes);
  const layers = graph.nodes
    .filter((n) => !isAnnotation(n.type))
    .map((n) => `${names.get(n.id)}|${n.type}|${JSON.stringify(Object.fromEntries(Object.entries(n.config).sort(([a], [b]) => (a < b ? -1 : 1))))}`)
    .sort();
  const edges = graph.connections.map((c) => `${names.get(c.fromNode)}>${names.get(c.toNode)}@${c.toPort}`).sort();
  return `${layers.join("\n")}\n--\n${edges.join("\n")}`;
}

export interface Applied {
  graph: ModelGraph;
  /** Training settings the edit sets, which live outside the graph. */
  training: Record<string, unknown>;
}

const NOTHING: Applied = { graph: { nodes: [], connections: [] }, training: {} };

/** The result of applying the task's expected edits to a fresh copy of its fixture; null when they cannot be applied (a mistake in the task). */
export function expectedResult(task: CopilotTask): Applied | null {
  const graph = fixture(task.fixture);
  if (!task.expect) return { graph, training: {} };
  const read = readModelAnswer({ commands: task.expect }, layersOf(graph), VOCABULARY);
  if (read.status !== "commands") return null;
  const outcome = proposeCommands(graph, read.commands, { ids: counters() });
  return outcome.ok ? { graph: outcome.proposal.graph, training: outcome.proposal.training ?? {} } : null;
}

export function counters() {
  let n = 0;
  return { node: () => `x_n${++n}`, connection: () => `x_c${++n}` };
}

export type Outcome = "pass" | "wrong-edit" | "no-edit" | "asked" | "edited-when-it-should-not" | "refused";

/** What the typed grammar does with the task's request: the edit it makes, or what it says instead. */
export function typedAnswer(task: CopilotTask): { status: "edit"; applied: Applied } | { status: "ask" | "none" | "refuse" } {
  const graph = fixture(task.fixture);
  const parsed = parseCanvasCommand(task.request, { layers: layersOf(graph), vocabulary: VOCABULARY });
  if (parsed.status !== "command") return { status: parsed.status };
  const outcome = proposeCommands(graph, parsed.commands, { ids: counters() });
  if (!outcome.ok) return { status: "refuse" };
  return { status: "edit", applied: { graph: outcome.proposal.graph, training: outcome.proposal.training ?? {} } };
}

const same = (a: Applied, b: Applied): boolean => signature(a.graph) === signature(b.graph) && JSON.stringify(a.training) === JSON.stringify(b.training);

/** Marks an answer (an applied edit, or no edit) against the task. */
export function mark(task: CopilotTask, answer: { status: "edit"; applied: Applied } | { status: "ask" | "none" | "refuse" | "reply" }): Outcome {
  if (task.kind === "clarify") return answer.status === "ask" || answer.status === "reply" ? "asked" : answer.status === "edit" ? "edited-when-it-should-not" : "no-edit";
  if (task.kind === "question") return answer.status === "edit" ? "edited-when-it-should-not" : "pass";
  if (answer.status === "refuse") return "refused";
  if (answer.status !== "edit") return "no-edit";
  const expected = expectedResult(task);
  return expected && same(answer.applied, expected) ? "pass" : "wrong-edit";
}

export type { Proposal };
export { NOTHING };
