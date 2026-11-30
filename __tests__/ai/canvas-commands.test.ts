import { describe, expect, it } from "vitest";
import { parseCanvasCommand, type CanvasCommand, type CanvasLayer, type ParseContext } from "@/lib/ai/canvas/commands";
import { canvasVocabulary } from "@/lib/ai/canvas/vocabulary";
import { LAYER_REGISTRY } from "@/components/studio/builder/layerRegistry";

const vocabulary = canvasVocabulary();

/** The Simple CNN as the canvas names it: two conv blocks, a flatten and two dense layers around a dropout. */
const LAYERS: CanvasLayer[] = [
  { id: "in", name: "Input", type: "input" },
  { id: "c1", name: "Conv2D 1", type: "conv2d" },
  { id: "p1", name: "MaxPool2D 1", type: "max_pool2d" },
  { id: "c2", name: "Conv2D 2", type: "conv2d" },
  { id: "p2", name: "MaxPool2D 2", type: "max_pool2d" },
  { id: "fl", name: "Flatten", type: "flatten" },
  { id: "d1", name: "Dense 1", type: "dense" },
  { id: "dr", name: "Dropout", type: "dropout" },
  { id: "d2", name: "Dense 2", type: "dense" },
  { id: "out", name: "Output", type: "output" },
];
const ctx = (over: Partial<ParseContext> = {}): ParseContext => ({ layers: LAYERS, vocabulary, ...over });
const ref = (id: string) => ({ id, name: LAYERS.find((l) => l.id === id)!.name });

const commandsOf = (text: string, over?: Partial<ParseContext>): CanvasCommand[] => {
  const result = parseCanvasCommand(text, ctx(over));
  if (result.status !== "command") throw new Error(`expected a command for "${text}", got ${JSON.stringify(result)}`);
  return result.commands;
};

describe("the vocabulary", () => {
  it("covers every layer the canvas can add, by at least its own name, and takes its field limits from the registry", () => {
    const editable = LAYER_REGISTRY.filter((l) => l.type !== "input" && l.type !== "output" && l.category !== "Annotation");
    expect(vocabulary.kinds.map((k) => k.type)).toEqual(editable.map((l) => l.type));
    for (const kind of vocabulary.kinds) expect(kind.names).toContain(kind.label.toLowerCase());
    const dropout = vocabulary.kinds.find((k) => k.type === "dropout")!;
    expect(dropout.fields.find((f) => f.key === "p")).toMatchObject({ kind: "number" });
    expect(dropout.primaryField).toBe("p");
    const dense = vocabulary.kinds.find((k) => k.type === "dense")!;
    expect(dense.fields.find((f) => f.key === "activation")!.options!.map((o) => o.value)).toContain("relu");
  });
});

describe("adding layers", () => {
  it("inserts a dropout with its rate after a named layer", () => {
    expect(commandsOf("insert dropout 0.3 after Dense 1")).toEqual([{ op: "add", type: "dropout", fields: { p: 0.3 }, position: { at: "after", ref: ref("d1") } }]);
    expect(commandsOf("Add a Dropout layer of 30% after Dense 1.")).toEqual([{ op: "add", type: "dropout", fields: { p: 0.3 }, position: { at: "after", ref: ref("d1") } }]);
  });

  it("reads units, filters, kernel sizes and activations in either order", () => {
    expect(commandsOf("add a dense layer with 64 units after Flatten")).toEqual([{ op: "add", type: "dense", fields: { units: 64 }, position: { at: "after", ref: ref("fl") } }]);
    expect(commandsOf("add dense with units 128 and relu activation before Dense 2")).toEqual([{ op: "add", type: "dense", fields: { units: 128, activation: "relu" }, position: { at: "before", ref: ref("d2") } }]);
    expect(commandsOf("add a conv2d with 32 filters and a 3x3 kernel after MaxPool2D 2")).toEqual([{ op: "add", type: "conv2d", fields: { out_channels: 32, kernel_size: 3 }, position: { at: "after", ref: ref("p2") } }]);
    expect(commandsOf("add a conv layer kernel 5 at the end")).toEqual([{ op: "add", type: "conv2d", fields: { kernel_size: 5 }, position: { at: "end" } }]);
  });

  it("puts a layer between two others, at the start or at the end", () => {
    expect(commandsOf("insert batch norm between Conv2D 1 and MaxPool2D 1")[0]).toEqual({ op: "add", type: "batch_norm", fields: {}, position: { at: "between", from: ref("c1"), to: ref("p1") } });
    expect(commandsOf("add flatten at the start")[0]).toMatchObject({ position: { at: "start" } });
    expect(commandsOf("add a dense layer")[0]).toMatchObject({ position: { at: "end" } });
  });

  it("recognises the named blocks", () => {
    expect(commandsOf("add a conv block with 64 filters after MaxPool2D 1")).toEqual([{ op: "block", block: "conv", fields: { filters: 64 }, position: { at: "after", ref: ref("p1") } }]);
    expect(commandsOf("add a conv block with 64 filters and max pooling after MaxPool2D 1")[0]).toMatchObject({ block: "conv", fields: { filters: 64, pool: 1 } });
    expect(commandsOf("insert a residual block after Conv2D 2")[0]).toMatchObject({ op: "block", block: "residual" });
    expect(commandsOf("add a classifier head with 10 classes")[0]).toEqual({ op: "block", block: "head", fields: { classes: 10 }, position: { at: "end" } });
  });
});

describe("changing the canvas", () => {
  it("removes a layer by its canvas name", () => {
    expect(commandsOf("remove Flatten")).toEqual([{ op: "remove", refs: [ref("fl")] }]);
    expect(commandsOf("delete the Dropout layer")).toEqual([{ op: "remove", refs: [ref("dr")] }]);
    expect(commandsOf("get rid of dense 2")).toEqual([{ op: "remove", refs: [ref("d2")] }]);
  });

  it("sets fields on a layer", () => {
    expect(commandsOf("set Dense 2 to 128 units")).toEqual([{ op: "set", ref: ref("d2"), fields: { units: 128 } }]);
    expect(commandsOf("change Dense 1 activation to tanh")).toEqual([{ op: "set", ref: ref("d1"), fields: { activation: "tanh" } }]);
    expect(commandsOf("make the dropout 0.4")).toEqual([{ op: "set", ref: ref("dr"), fields: { p: 0.4 } }]);
    expect(commandsOf("set Conv2D 1 kernel size to 5 and filters to 16")).toEqual([{ op: "set", ref: ref("c1"), fields: { kernel_size: 5, out_channels: 16 } }]);
  });

  it("connects, disconnects and renames", () => {
    expect(commandsOf("connect Conv2D 1 to Dense 1")).toEqual([{ op: "connect", from: ref("c1"), to: ref("d1") }]);
    expect(commandsOf("connect from Flatten to Dense 1")).toEqual([{ op: "connect", from: ref("fl"), to: ref("d1") }]);
    expect(commandsOf("disconnect Flatten from Dense 1")).toEqual([{ op: "disconnect", from: ref("fl"), to: ref("d1") }]);
    expect(commandsOf('rename Dense 1 to "Hidden layer"')).toEqual([{ op: "rename", ref: ref("d1"), name: "Hidden layer" }]);
  });

  it("sets training options", () => {
    expect(commandsOf("train for 20 epochs")).toEqual([{ op: "training", settings: { epochs: 20 } }]);
    expect(commandsOf("set the learning rate to 1e-4 and batch size 64")).toEqual([{ op: "training", settings: { batchSize: 64, learningRate: 1e-4 } }]);
    expect(commandsOf("use seed 7")).toEqual([{ op: "training", settings: { seed: 7 } }]);
  });

  it("does several edits in order, and nothing if any part is not understood", () => {
    const result = parseCanvasCommand("remove Dropout then add a dropout 0.5 after Dense 1", ctx());
    expect(result).toMatchObject({ status: "command", summary: "Remove Dropout; then Add Dropout (p 0.5) after Dense 1" });
    expect(result.status === "command" && result.commands.map((c) => c.op)).toEqual(["remove", "add"]);
    expect(parseCanvasCommand("remove Dropout then make it work better", ctx()).status).toBe("none");
  });
});

describe("never guessing", () => {
  it("asks which layer when a name fits several, listing them", () => {
    const r = parseCanvasCommand("add a dropout after Dense", ctx());
    expect(r).toEqual({ status: "ask", question: "Which Dense? Dense 1, Dense 2.", candidates: ["Dense 1", "Dense 2"], kind: "dense" });
    expect(parseCanvasCommand("remove conv", ctx())).toMatchObject({ status: "ask", candidates: ["Conv2D 1", "Conv2D 2"] });
  });

  it("uses a bare kind when only one layer of it is on the canvas, and says when there is none", () => {
    expect(commandsOf("remove the flatten layer")).toEqual([{ op: "remove", refs: [ref("fl")] }]);
    expect(parseCanvasCommand("add a dropout after LSTM", ctx())).toMatchObject({ status: "ask", question: "There is no LSTM on the canvas." });
  });

  it("refuses a value outside what the canvas accepts, naming the limit", () => {
    const r = parseCanvasCommand("add dropout 1.5 after Dense 1", ctx());
    expect(r.status).toBe("refuse");
    expect(r.status === "refuse" && r.reason).toMatch(/Dropout: .*above/);
    expect(parseCanvasCommand("train for 0 epochs", ctx())).toEqual({ status: "refuse", reason: "Epochs must be between 1 and 10,000." });
    expect(parseCanvasCommand("set learning rate to 50", ctx()).status).toBe("refuse");
  });

  it("uses the selected layer for it, this and the selected layer, and asks when nothing is selected", () => {
    expect(commandsOf("remove it", { selectedId: "fl" })).toEqual([{ op: "remove", refs: [ref("fl")] }]);
    expect(commandsOf("set the selected layer to 32 units", { selectedId: "d1" })).toEqual([{ op: "set", ref: ref("d1"), fields: { units: 32 } }]);
    expect(parseCanvasCommand("remove this layer", ctx())).toMatchObject({ status: "ask", question: expect.stringMatching(/Select a layer/) });
  });

  it("asks for the second layer when a connection names only one, and refuses a layer joined to itself", () => {
    expect(parseCanvasCommand("connect Flatten", ctx())).toMatchObject({ status: "ask", question: "Connect Flatten and which layer?" });
    expect(parseCanvasCommand("connect Flatten to Flatten", ctx())).toEqual({ status: "refuse", reason: "A layer cannot be connected to itself." });
  });
});

describe("leaving the rest to the model", () => {
  it("does not parse questions, explanations or open-ended requests", () => {
    for (const text of [
      "why is Dense 2 dead?",
      "what does Dropout do?",
      "how many parameters does Dense 1 have?",
      "explain the red connection",
      "is Conv2D 1 too wide?",
      "suggest a better architecture",
      "make Dense 2 narrower",
      "make the model more accurate",
      "add some regularisation",
      "improve this network",
      "hello",
      "",
    ]) {
      expect(parseCanvasCommand(text, ctx()).status, text).toBe("none");
    }
  });

  it("does not parse a request with words it cannot place", () => {
    expect(parseCanvasCommand("add a dropout after Dense 1 because the model overfits a lot", ctx()).status).toBe("none");
    expect(parseCanvasCommand("set Dense 2 to 128 units and make it wider somehow", ctx()).status).toBe("none");
  });

  it("reads a polite request as the command it is, even with a question mark", () => {
    expect(commandsOf("Could you please add a dropout 0.2 after Dense 1?")).toEqual([{ op: "add", type: "dropout", fields: { p: 0.2 }, position: { at: "after", ref: ref("d1") } }]);
  });
});

describe("how much of real phrasing it covers", () => {
  // Phrasings of the kind the evaluation suite uses, with what each should come to. The share handled is reported, not asserted to be high: it is a measurement.
  const phrasings: [string, string][] = [
    ["add dropout 0.5 after Dense 1", "add"],
    ["add a Dense layer with 256 units after Flatten", "add"],
    ["put a batchnorm after Conv2D 1", "add"],
    ["insert max pooling after Conv2D 2", "add"],
    ["append a dense layer with 10 units", "add"],
    ["add a 3x3 conv with 64 filters after MaxPool2D 1", "add"],
    ["remove the Dropout", "remove"],
    ["delete Flatten", "remove"],
    ["set Dense 1 to 512 units", "set"],
    ["change Dense 2 activation to sigmoid", "set"],
    ["set dropout to 0.25", "set"],
    ["connect Dense 1 to Dense 2", "connect"],
    ["train for 50 epochs with batch size 32", "training"],
    ["set learning rate 0.001", "training"],
    ["add a conv block with 128 filters after MaxPool2D 2", "block"],
  ];
  for (const [text, op] of phrasings) {
    it(`"${text}" is ${op}`, () => {
      const result = parseCanvasCommand(text, ctx());
      expect(result.status).toBe("command");
      expect(result.status === "command" && result.commands[0].op).toBe(op);
    });
  }
});

// The eight tasks scripts/webllm-spike.mjs asked a model in the browser to do (docs/measurements/m12-webllm-spike-rtx3050.json), on the canvas the spike described. The command layer is
// the plan's first line of defence ("it parses perhaps half of real edit requests on its own"): how many of those eight does it parse by itself, with no model, and what does it do with the
// one that is ambiguous?
describe("the command layer on the tasks a model in the browser was given", () => {
  const spike: CanvasLayer[] = [
    { id: "in", name: "Input", type: "input" },
    { id: "c1", name: "Conv2D 1", type: "conv2d" },
    { id: "p1", name: "MaxPool2D 1", type: "max_pool2d" },
    { id: "c2", name: "Conv2D 2", type: "conv2d" },
    { id: "p2", name: "MaxPool2D 2", type: "max_pool2d" },
    { id: "fl", name: "Flatten 1", type: "flatten" },
    { id: "d1", name: "Dense 1", type: "dense" },
    { id: "dr", name: "Dropout 1", type: "dropout" },
    { id: "d2", name: "Dense 2", type: "dense" },
    { id: "out", name: "Output 1", type: "output" },
  ];
  const tasks = [
    "add a conv block with 64 filters after MaxPool2D 1",
    "make Dense 1 narrower, 64 units",
    "remove Dropout 1",
    "set the dropout rate to 0.3",
    "put a dropout after Dense 1",
    "train for 20 epochs with batch size 64",
    "change Conv2D 2 to 128 filters",
    "make the Dense narrower",
  ];

  it("parses six of the eight by itself (every edit that names its layer and its number, and the training settings), claims nothing for the ambiguous one, and leaves \"make Dense 1 narrower\" (no verb it knows for narrower) for a model or a person", () => {
    const outcomes = tasks.map((task) => ({ task, result: parseCanvasCommand(task, { layers: spike, vocabulary }) }));
    const parsed = outcomes.filter((o) => o.result.status === "command").map((o) => o.task);
    // measured on 26 November 2026; a change in the grammar changes this, and the plan's claim (about half) is to be re-read against it
    expect(parsed).toEqual(["add a conv block with 64 filters after MaxPool2D 1", "remove Dropout 1", "set the dropout rate to 0.3", "put a dropout after Dense 1", "train for 20 epochs with batch size 64", "change Conv2D 2 to 128 filters"]);
    // "make the Dense narrower": two layers are called Dense, and no number is given. The layer does not guess a layer or a size: it claims nothing ("none"), so the request goes on to a
    // model (which, in the spike, asked a question) or to the person.
    const ambiguous = outcomes.find((o) => o.task === "make the Dense narrower")!.result;
    expect(ambiguous.status).toBe("none");
  });
});

