// A Hugging Face fine-tune as a graph: which blocks connect, what is wrong with a graph of them, the
// script it is written as, and the size of what it trains.

import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { editorReducer, initialEditorState } from "../../components/studio/builder/editorState";
import { generateHFFineTuneScript } from "../../components/studio/builder/hfFineTuneCodeGenerator";
import { connectionRefusal, hubClassNames, hubGraphFromSettings, hubGraphProblems, hubScriptFromGraph, isHubGraph, type HubSettings } from "../../components/studio/builder/hubGraph";
import { hubFigures } from "../../components/studio/builder/hubParams";
import { getDefaultConfig } from "../../components/studio/builder/layerRegistry";
import type { BuilderNodeData, ModelGraph, SharedDataset } from "../../components/studio/builder/types";
import { validateGraph } from "../../components/studio/builder/validation";

const settings: HubSettings = { modelId: "distilbert/distilbert-base-uncased", task: "text-classification", textColumn: "review", labelColumn: "sentiment", learningRate: 0.0002, loraR: 8, loraAlpha: 16, loraDropout: 0.05 };

function dataset(): SharedDataset {
  const headers = ["review", "sentiment"];
  const records = Array.from({ length: 20 }, (_, index) => ({ review: `a short review number ${index} of the thing`, sentiment: index % 2 ? "positive" : "negative" }));
  return { name: "reviews.csv", headers, rows: records.map((record) => [record.review, record.sentiment]), records };
}

const withConfig = (graph: ModelGraph, id: string, patch: BuilderNodeData["config"]): ModelGraph => ({ nodes: graph.nodes.map((node) => (node.id === id ? { ...node, config: { ...node.config, ...patch } } : node)), connections: graph.connections });
const without = (graph: ModelGraph, id: string): ModelGraph => ({ nodes: graph.nodes.filter((node) => node.id !== id), connections: graph.connections.filter((link) => link.fromNode !== id && link.toNode !== id) });
const run = { epochs: 3, batchSize: 8, outputDir: "out" };

describe("which blocks connect", () => {
  const nodes = [
    { id: "t", type: "hf_text" }, { id: "m", type: "hf_pretrained" }, { id: "l", type: "hf_lora" }, { id: "h", type: "hf_head" },
    { id: "o", type: "output" }, { id: "d", type: "dense" }, { id: "i", type: "input" }, { id: "x", type: "cross_entropy" },
  ];
  const refused = (from: string, to: string) => connectionRefusal(nodes, from, to);

  it("allows the chain text → model → adapter → head → output, and the head straight off the model", () => {
    for (const [from, to] of [["t", "m"], ["m", "l"], ["l", "h"], ["m", "h"], ["h", "o"]]) expect(refused(from, to)).toBeNull();
  });

  it("refuses to skip a step, or go backwards", () => {
    expect(refused("t", "l")).toMatch(/LoRA adapter takes a Pretrained model, not a Text input/);
    expect(refused("t", "h")).toMatch(/Task head takes a Pretrained model or a LoRA adapter/);
    expect(refused("l", "m")).toMatch(/Pretrained model takes a Text input/);
    expect(refused("h", "t")).toMatch(/starts a Hugging Face model; it takes no input/);
  });

  it("keeps the two families apart, and says why", () => {
    expect(refused("i", "m")).toMatch(/Pretrained model takes a Text input or a Picture input, not Input, an ordinary layer/);
    expect(refused("d", "h")).toMatch(/Task head takes/);
    // With an adapter or a Task head in the graph, ordinary layers may not follow the model (a graph is a LoRA fine-tune or a head on the encoder).
    expect(refused("m", "d")).toMatch(/Dense cannot follow the Pretrained model while the graph has a LoRA adapter or a Task head/);
    expect(refused("l", "x")).toMatch(/cannot follow a LoRA adapter/);
    expect(refused("l", "o")).toMatch(/Output follows a Task head/);
  });

  it("leaves connections between ordinary layers alone", () => {
    expect(refused("i", "d")).toBeNull();
    expect(refused("d", "o")).toBeNull();
    expect(refused("d", "x")).toBeNull();
    expect(refused("missing", "d")).toBeNull();
  });

  it("is applied when the editor connects, attaches and inserts", () => {
    const base = hubGraphFromSettings(settings);
    // A connection the rules refuse is not drawn.
    const stranger: BuilderNodeData = { id: "dense1", type: "dense", x: 0, y: 0, config: getDefaultConfig("dense") };
    const state = initialEditorState({ nodes: [...base.nodes, stranger], connections: base.connections });
    expect(editorReducer(state, { type: "connect", id: "c", from: "hf_head", fromPort: 0, to: "dense1", toPort: 0 })).toBe(state);
    // A layer added after a block it may not follow is added unconnected.
    const added = editorReducer(initialEditorState(base), { type: "add", items: [{ layer: "dense", id: "dense2", connectionId: "link" }], center: { x: 0, y: 0 } });
    expect(added.graph.nodes.some((node) => node.id === "dense2")).toBe(true);
    expect(added.graph.connections.some((link) => link.toNode === "dense2")).toBe(false);
    // Put between two blocks, an ordinary layer would be connected to both: that is refused.
    const link = base.connections[1];
    const inserted = editorReducer(initialEditorState(base), { type: "insert", connectionId: link.id, item: { layer: "dense", id: "dense3", connectionId: "ins" } });
    expect(inserted.graph.nodes.some((node) => node.id === "dense3")).toBe(false);
  });
});

describe("what is wrong with a graph of the blocks", () => {
  const complete = hubGraphFromSettings(settings);
  const errors = (graph: ModelGraph, data: SharedDataset | null = dataset()) => hubGraphProblems(graph, data).filter((problem) => problem.severity === "error").map((problem) => problem.message);

  it("finds nothing wrong with a whole one", () => {
    expect(errors(complete)).toEqual([]);
    expect(isHubGraph(complete.nodes)).toBe(true);
  });

  it("asks for each missing block, naming it", () => {
    expect(errors(without(complete, "hf_text"))).toEqual(expect.arrayContaining([expect.stringMatching(/no Text input/)]));
    expect(errors(without(complete, "hf_model"))).toEqual(expect.arrayContaining([expect.stringMatching(/no Pretrained model/)]));
    expect(errors(without(complete, "hf_adapter"))).toEqual(expect.arrayContaining([expect.stringMatching(/no LoRA adapter.*through an adapter/)]));
    expect(errors(without(complete, "hf_head"))).toEqual(expect.arrayContaining([expect.stringMatching(/no Task head/)]));
    expect(errors(without(complete, "hf_output"))).toEqual(expect.arrayContaining([expect.stringMatching(/needs an Output layer naming the column/)]));
  });

  it("asks for a model, a text column and a label column", () => {
    expect(errors(withConfig(complete, "hf_model", { modelId: "" }))).toEqual(expect.arrayContaining([expect.stringMatching(/No Hub model is chosen/)]));
    expect(errors(withConfig(complete, "hf_text", { column: "" }))).toEqual(expect.arrayContaining([expect.stringMatching(/No text column/)]));
    expect(errors(withConfig(complete, "hf_output", { targetColumn: "" }))).toEqual(expect.arrayContaining([expect.stringMatching(/no target column/)]));
  });

  it("checks the columns against the dataset, and the labels against the text", () => {
    expect(errors(withConfig(complete, "hf_text", { column: "body" }))).toEqual([expect.stringMatching(/reviews.csv has no column “body”/)]);
    expect(errors(withConfig(complete, "hf_output", { targetColumn: "stars" }))).toEqual([expect.stringMatching(/no column “stars”/)]);
    expect(errors(withConfig(complete, "hf_output", { targetColumn: "review" }))).toEqual([expect.stringMatching(/labels cannot be the text column/)]);
  });

  it("needs no labels for a task without them", () => {
    const generate = withConfig(without(complete, "hf_output"), "hf_head", { task: "text-generation" });
    expect(errors(generate)).toEqual([]);
  });

  it("refuses an ordinary layer among the blocks, and a connection that crosses", () => {
    const mixed: ModelGraph = { nodes: [...complete.nodes, { id: "d", type: "dense", x: 0, y: 0, config: getDefaultConfig("dense") }], connections: [...complete.connections, { id: "bad", fromNode: "hf_model", fromPort: 0, toNode: "d", toPort: 0 }] };
    const found = errors(mixed);
    expect(found).toEqual(expect.arrayContaining([expect.stringMatching(/Dense is an ordinary layer, and cannot be part of a Hugging Face model/), expect.stringMatching(/Dense cannot follow the Pretrained model while the graph has a LoRA adapter or a Task head/)]));
  });

  it("takes the place of the ordinary checks in the Problems tab: the Text input is the Input", () => {
    const problems = validateGraph(complete, dataset());
    expect(problems.some((problem) => problem.id === "no-input")).toBe(false);
    expect(problems.filter((problem) => problem.severity === "error")).toEqual([]);
    expect(validateGraph(without(complete, "hf_adapter"), dataset()).some((problem) => /no LoRA adapter/.test(problem.message))).toBe(true);
  });
});

describe("the script a graph is written as", () => {
  const data = dataset();

  it("is the script the Fine-Tune form writes for the same settings, one path, not two", () => {
    const fromGraph = hubScriptFromGraph(hubGraphFromSettings(settings), run, data, { modelType: "distilbert" });
    expect(fromGraph.ok).toBe(true);
    const direct = generateHFFineTuneScript(
      { modelId: settings.modelId, task: settings.task },
      {
        epochs: run.epochs, batchSize: run.batchSize, learningRate: settings.learningRate, loraR: settings.loraR, loraAlpha: settings.loraAlpha, loraDropout: settings.loraDropout,
        datasetFileName: "dataset.csv", textColumn: "review", labelColumn: "sentiment", classNames: ["negative", "positive"], outputDir: "out", modelType: "distilbert", maxLength: 32, splitColumn: undefined,
      },
    );
    if (fromGraph.ok) expect(fromGraph.bundle.script).toBe(direct);
  });

  it("changes when a block is edited", () => {
    const base = hubGraphFromSettings(settings);
    const script = (graph: ModelGraph, detail: { modelType?: string | null } | null = { modelType: "distilbert" }) => {
      const result = hubScriptFromGraph(graph, run, data, detail);
      if (!result.ok) throw new Error(result.error);
      return result.bundle.script;
    };
    expect(script(withConfig(base, "hf_adapter", { r: 16, alpha: 32 }))).toMatch(/r=16, lora_alpha=32/);
    expect(script(withConfig(base, "hf_adapter", { targetModules: "q_lin, k_lin, v_lin" }))).toContain('target_modules=["q_lin","k_lin","v_lin"],  # the layers named in the model graph');
    expect(script(base)).toContain('target_modules=["q_lin","v_lin"],  # the attention layers of a distilbert model');
    expect(script(withConfig(base, "hf_model", { modelId: "bert-base-uncased" }))).toContain('MODEL_ID = "bert-base-uncased"');
    expect(script(withConfig(base, "hf_head", { learningRate: 0.001 }))).toContain("learning_rate=0.001");
    expect(script(withConfig(base, "hf_text", { maxTokens: 64 }))).toContain("MAX_LENGTH = 64");
    expect(script(withConfig(base, "hf_head", { task: "text-generation" }))).toContain("AutoModelForCausalLM");
    expect(script(base)).toContain("AutoModelForSequenceClassification");
    // The Output's column is the label column, and the classes are the column's values.
    expect(script(base)).toContain('LABEL_COLUMN = "sentiment"');
    expect(script(base)).toContain('CLASS_NAMES = ["negative","positive"]');
  });

  it("takes epochs and batch size from the training settings, and writes the adapter where it is told", () => {
    const result = hubScriptFromGraph(hubGraphFromSettings(settings), { epochs: 5, batchSize: 4, outputDir: "my-adapter" }, data, null);
    expect(result.ok && result.bundle.script).toContain("num_train_epochs=5");
    expect(result.ok && result.bundle.script).toContain("per_device_train_batch_size=4");
    expect(result.ok && result.bundle.script).toContain('OUTPUT_DIR = "my-adapter"');
  });

  it("brings the rows, the requirements and a notebook with it", () => {
    const result = hubScriptFromGraph(hubGraphFromSettings(settings), run, data, null);
    if (!result.ok) throw new Error(result.error);
    expect(result.bundle.datasetCsv.split("\n")[0]).toBe("review,sentiment");
    expect(result.bundle.datasetCsv.split("\n")).toHaveLength(21);
    expect(result.bundle.requirementsTxt).toContain("peft");
    expect(JSON.parse(result.bundle.notebook).cells[3].source.join("")).toBe(result.bundle.script);
    expect(result.bundle.classNames).toEqual(hubClassNames(data, "sentiment"));
  });

  it("is not written for a graph that is not whole, and says what to fix first", () => {
    const result = hubScriptFromGraph(without(hubGraphFromSettings(settings), "hf_adapter"), run, data, null);
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toMatch(/no LoRA adapter/);
    expect(hubScriptFromGraph(hubGraphFromSettings(settings), run, null, null)).toMatchObject({ ok: false, error: expect.stringMatching(/Bind a dataset/) });
  });

  // A real Python parse of every task, when one is on the machine; the checks above do not depend on it.
  const dump = process.env.FINE_TUNE_SCRIPT_DIR;
  if (dump) {
    it("writes every task for a Python parse", () => {
      for (const task of ["text-classification", "text-generation", "summarization", "translation"]) {
        const graph = task === "text-classification" ? hubGraphFromSettings(settings) : withConfig(without(hubGraphFromSettings(settings), "hf_output"), "hf_head", { task });
        const result = hubScriptFromGraph(graph, run, data, { modelType: "distilbert" });
        if (!result.ok) throw new Error(result.error);
        writeFileSync(`${dump}/graph-${task}.py`, result.bundle.script);
      }
    });
  }
});

describe("what an adapter trains, from the model's own config", () => {
  // The configs of the models named; every figure below is the arithmetic of r·(in + out) per adapted layer.
  const distilbert = { n_layers: 6, dim: 768, hidden_dim: 3072 };
  const bert = { num_hidden_layers: 12, hidden_size: 768, intermediate_size: 3072 };
  const gpt2 = { n_layer: 12, n_embd: 768 };
  const qwen = { num_hidden_layers: 24, hidden_size: 896, num_attention_heads: 14, num_key_value_heads: 2, head_dim: 64 };

  it("counts DistilBERT's query and value adapters and its classifier", () => {
    expect(hubFigures({ modelType: "distilbert", config: distilbert, r: 8, task: "text-classification", classes: 2, labelled: true })).toEqual({ lora: 6 * 2 * 8 * (768 + 768), head: 768 * 2 + 2, trainable: 6 * 2 * 8 * 1536 + 1538 });
  });

  it("counts BERT's, whose pooler stays frozen and whose classifier is one layer", () => {
    expect(hubFigures({ modelType: "bert", config: bert, r: 8, task: "text-classification", classes: 3, labelled: true })).toEqual({ lora: 294_912, head: 768 * 3 + 3, trainable: 294_912 + 2307 });
  });

  it("counts RoBERTa's classification head, which is a dense layer and a projection", () => {
    const figures = hubFigures({ modelType: "roberta", config: bert, r: 8, task: "text-classification", classes: 2, labelled: true });
    expect(figures).toMatchObject({ lora: 294_912, head: 768 * 768 + 768 + 768 * 2 + 2 });
  });

  it("counts GPT-2's fused attention layer, and its head without a bias", () => {
    expect(hubFigures({ modelType: "gpt2", config: gpt2, r: 8, task: "text-classification", classes: 2, labelled: true })).toEqual({ lora: 12 * 8 * (768 + 2304), head: 768 * 2, trainable: 12 * 8 * 3072 + 1536 });
  });

  it("uses a model's own head width and its fewer key-value heads, and trains no head for a language model", () => {
    // q: 896 → 14·64 = 896; v: 896 → 2·64 = 128.
    expect(hubFigures({ modelType: "qwen2", config: qwen, r: 8, task: "text-generation", classes: null, labelled: false })).toEqual({ lora: 24 * (8 * (896 + 896) + 8 * (896 + 128)), head: 0, trainable: 540_672 });
  });

  it("counts the layers a person names, when the architecture has them", () => {
    expect(hubFigures({ modelType: "distilbert", config: distilbert, r: 4, targets: ["q_lin", "k_lin", "v_lin", "out_lin"], task: "text-generation", classes: null, labelled: false })?.lora).toBe(6 * 4 * 4 * 1536);
    expect(hubFigures({ modelType: "distilbert", config: distilbert, r: 8, targets: ["lin1"], task: "text-generation", classes: null, labelled: false })?.lora).toBe(6 * 8 * (768 + 3072));
  });

  it("says nothing it cannot say exactly", () => {
    const common = { r: 8, task: "text-classification", classes: 2, labelled: true };
    expect(hubFigures({ ...common, modelType: "distilbert", config: null })).toBeNull();
    expect(hubFigures({ ...common, modelType: "t5", config: { num_layers: 6, d_model: 512 } })).toBeNull();
    expect(hubFigures({ ...common, modelType: null, config: distilbert })).toBeNull();
    expect(hubFigures({ ...common, modelType: "distilbert", config: { n_layers: 6 } })).toBeNull();
    expect(hubFigures({ ...common, modelType: "bert", config: bert, targets: ["dense"] })).toBeNull();
    expect(hubFigures({ ...common, modelType: "gpt2", config: gpt2, targets: ["c_proj"] })).toBeNull();
  });

  it("gives the adapters' size while the classes are not known, without the head", () => {
    expect(hubFigures({ modelType: "bert", config: bert, r: 8, task: "text-classification", classes: null, labelled: true })).toEqual({ lora: 294_912, head: null, trainable: null });
  });
});
