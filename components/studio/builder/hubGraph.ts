// A Hugging Face fine-tune drawn as a graph: a text column, a pretrained model, a LoRA adapter and a task
// head, ending in an Output that names the labels. This module is everything about those blocks that
// needs no React — which of them may connect to which, what is wrong with a graph of them, the graph a
// Fine-Tune form's settings amount to, and the Python script a graph is written as.
//
// The blocks are a family of their own: a pretrained transformer is not a stack of the builder's
// layers, and its fine-tune runs as a Python script elsewhere (a GPU machine, Colab), never in the
// browser. So the two families do not mix: ordinary layers cannot follow these blocks, and these blocks
// accept nothing but each other. `connectionRefusal` says which connections are refused, and why; the
// same rules are checked again on a graph that arrives by import or paste.
//
// The script itself is written by hfFineTuneCodeGenerator.ts. This module only reads the blocks'
// settings into that generator's options — the Fine-Tune form builds the same small graph behind its
// settings (`hubGraphFromSettings`) and goes through the same function, so editing a block and changing
// a setting there are one path.

import { csvText } from "@/lib/fineTune/csv";
import { findSplitColumn } from "@/lib/fineTune/plan";
import { generateHFFineTuneNotebook, generateHFFineTuneScript, generateHFRequirementsTxt, suggestMaxLength, type HFFineTuneOptions } from "./hfFineTuneCodeGenerator";
import { getLayerDef } from "./layerRegistry";
import { isAnnotation, nodeTitle } from "./nodeMeta";
import type { BuilderNodeData, ModelGraph } from "./types";
import type { GraphProblem } from "./validation";

/** The rows a script is written with. A builder dataset and a Data Hub table both fit. */
export interface HubData {
  name: string;
  headers: string[];
  rows: unknown[][];
  records: Record<string, unknown>[];
}

export const HUB_TYPES: ReadonlySet<string> = new Set(["hf_text", "hf_pretrained", "hf_lora", "hf_head"]);

export const isHubType = (type: string): boolean => HUB_TYPES.has(type);

/** Whether a graph is a Hugging Face fine-tune: it has at least one of the blocks. */
export function isHubGraph(nodes: readonly { type: string }[]): boolean {
  return nodes.some((node) => isHubType(node.type));
}

/** Tasks whose training data has a label column; the rest tune on the text itself. */
const LABELLED_TASKS = new Set(["text-classification"]);
export const hubTaskIsLabelled = (task: string): boolean => LABELLED_TASKS.has(task);

// ─── Which blocks connect ───────────────────────────────────────────────────

/** What each block takes as its input. A block that is not listed takes nothing (a Text input). */
const TAKES: Record<string, string[]> = {
  hf_pretrained: ["hf_text"],
  hf_lora: ["hf_pretrained"],
  hf_head: ["hf_pretrained", "hf_lora"],
};

const label = (type: string) => getLayerDef(type)?.label ?? type;

/** Why `from → to` may not be drawn, or null when it may. Only connections that cross between the
 *  Hugging Face blocks and anything else, or skip a step among them, are refused. */
export function connectionRefusal(nodes: readonly { id: string; type: string }[], from: string, to: string): string | null {
  const source = nodes.find((node) => node.id === from);
  const target = nodes.find((node) => node.id === to);
  if (!source || !target) return null;
  if (isHubType(target.type)) {
    const accepted = TAKES[target.type] ?? [];
    if (accepted.includes(source.type)) return null;
    if (accepted.length === 0) return `${label(target.type)} starts a Hugging Face model; it takes no input.`;
    return `${label(target.type)} takes ${accepted.map((type) => `a ${label(type)}`).join(" or ")}, not ${isHubType(source.type) ? `a ${label(source.type)}` : `${label(source.type)}, an ordinary layer`}.`;
  }
  if (isHubType(source.type)) {
    if (target.type === "output") return source.type === "hf_head" ? null : `Output follows a Task head in a Hugging Face model, not a ${label(source.type)}.`;
    return `${label(target.type)} cannot follow a ${label(source.type)}. Training a head of ordinary layers on a pretrained model's output is not available yet; the Task head is its head.`;
  }
  return null;
}

// ─── Reading a graph ────────────────────────────────────────────────────────

export interface HubParts {
  text: BuilderNodeData[];
  model: BuilderNodeData[];
  adapter: BuilderNodeData[];
  head: BuilderNodeData[];
  output: BuilderNodeData[];
  /** Layers that belong to the other family, which this graph cannot hold. */
  strangers: BuilderNodeData[];
}

export function hubParts(graph: ModelGraph): HubParts {
  const of = (type: string) => graph.nodes.filter((node) => node.type === type);
  return {
    text: of("hf_text"),
    model: of("hf_pretrained"),
    adapter: of("hf_lora"),
    head: of("hf_head"),
    output: of("output"),
    strangers: graph.nodes.filter((node) => !isHubType(node.type) && node.type !== "output" && !isAnnotation(node.type)),
  };
}

const text = (value: unknown) => String(value ?? "").trim();

/** The task a graph is tuned for: its Task head's, or classification while it has none. */
export function hubTask(graph: ModelGraph): string {
  return text(hubParts(graph).head[0]?.config.task) || "text-classification";
}

/** The columns of the dataset the graph reads: its text, and the labels its Output names (none for a task without labels). */
export function hubColumns(graph: ModelGraph): { textColumn: string; labelColumn: string | null } {
  const parts = hubParts(graph);
  const label = text(parts.output[0]?.config.targetColumn);
  return { textColumn: text(parts.text[0]?.config.column), labelColumn: hubTaskIsLabelled(hubTask(graph)) && label ? label : null };
}

/** The classes of a label column, as the script is told them: its distinct values, sorted. */
export function hubClassNames(dataset: Pick<HubData, "records">, column: string): string[] {
  return [...new Set(dataset.records.map((record) => record[column]).filter((value) => value !== null && value !== undefined && value !== "").map(String))].sort();
}

// ─── What is wrong with it ──────────────────────────────────────────────────

/** Problems of a graph of Hugging Face blocks. Errors stop a script being written; warnings do not. */
export function hubGraphProblems(graph: ModelGraph, dataset?: HubData | null): GraphProblem[] {
  if (!isHubGraph(graph.nodes)) return [];
  const problems: GraphProblem[] = [];
  const parts = hubParts(graph);
  const error = (id: string, message: string, nodeId?: string) => problems.push({ id, severity: "error", message, ...(nodeId ? { nodeId } : null) });

  for (const connection of graph.connections) {
    const reason = connectionRefusal(graph.nodes, connection.fromNode, connection.toNode);
    if (reason) error(`refused:${connection.id}`, reason, connection.toNode);
  }
  for (const stranger of parts.strangers) {
    error(`stranger:${stranger.id}`, `${nodeTitle(stranger)} is an ordinary layer, and cannot be part of a Hugging Face model. Remove it, or build it in a graph of its own.`, stranger.id);
  }

  const exactly = (nodes: BuilderNodeData[], type: string, what: string, advice: string) => {
    if (nodes.length === 0) error(`missing:${type}`, `The model has no ${what}. ${advice}`);
    else if (nodes.length > 1) error(`several:${type}`, `The model has ${nodes.length} ${what}s; a Hugging Face fine-tune has one.`, nodes[1].id);
  };
  exactly(parts.text, "hf_text", "Text input", "Add one and choose the column that holds the text.");
  exactly(parts.model, "hf_pretrained", "Pretrained model", "Add one and choose a model from the Hub.");
  exactly(parts.adapter, "hf_lora", "LoRA adapter", "DLWAY tunes a pretrained model through an adapter; add one after the model.");
  exactly(parts.head, "hf_head", "Task head", "Add one to say what the model is tuned to do.");

  if (parts.model[0] && !text(parts.model[0].config.modelId)) error(`no-model:${parts.model[0].id}`, "No Hub model is chosen. Search the Hub in the layer's settings, or type a model id.", parts.model[0].id);
  const labelled = hubTaskIsLabelled(hubTask(graph));
  if (labelled) {
    if (parts.output.length === 0) error("missing:output", "A classifier needs an Output layer naming the column that holds the labels.");
    else if (parts.output.length > 1) error("several:output", "A Hugging Face classifier has one Output layer.", parts.output[1].id);
  }

  // Which columns are chosen is a question for a graph with data bound, as it is for any other model: a graph
  // with none yet — a template — is not wrong for not having picked them.
  if (dataset) {
    if (parts.text[0] && !text(parts.text[0].config.column)) error(`no-column:${parts.text[0].id}`, "No text column is chosen.", parts.text[0].id);
    if (labelled && parts.output.length === 1 && !text(parts.output[0].config.targetColumn)) error(`no-label:${parts.output[0].id}`, "The Output layer has no target column. Choose the column that holds the labels.", parts.output[0].id);
    const { textColumn, labelColumn } = hubColumns(graph);
    if (textColumn && !dataset.headers.includes(textColumn)) error(`text-missing:${parts.text[0].id}`, `${dataset.name} has no column “${textColumn}”.`, parts.text[0].id);
    if (labelColumn && !dataset.headers.includes(labelColumn)) error(`label-missing:${parts.output[0].id}`, `${dataset.name} has no column “${labelColumn}”.`, parts.output[0].id);
    if (labelColumn && labelColumn === textColumn) error(`same-column:${parts.output[0].id}`, "The labels cannot be the text column.", parts.output[0].id);
  }
  return problems;
}

// ─── The script a graph is written as ───────────────────────────────────────

export const HUB_DATASET_FILE = "dataset.csv";

export interface HubBundle {
  script: string;
  requirementsTxt: string;
  datasetCsv: string;
  datasetFileName: string;
  notebook: string;
  modelId: string;
  task: string;
  textColumn: string;
  labelColumn: string | null;
  maxLength: number;
  /** The names of the classes, for a classifier. */
  classNames: string[];
}

export type HubScript = { ok: true; bundle: HubBundle } | { ok: false; error: string };

export interface HubRunSettings {
  epochs: number;
  batchSize: number;
  /** The folder the script writes the tuned adapter to. */
  outputDir: string;
}

/** The script, requirements, notebook and rows for a graph. Refused, with the first thing that is wrong, while it is incomplete. */
export function hubScriptFromGraph(graph: ModelGraph, run: HubRunSettings, dataset: HubData | null, detail: { modelType?: string | null } | null): HubScript {
  const errors = hubGraphProblems(graph, dataset).filter((problem) => problem.severity === "error");
  if (errors.length > 0) return { ok: false, error: errors[0].message };
  if (!dataset) return { ok: false, error: "Bind a dataset: the script is written together with its rows." };

  const parts = hubParts(graph);
  const [model, adapter, head] = [parts.model[0], parts.adapter[0], parts.head[0]];
  const { textColumn, labelColumn } = hubColumns(graph);
  const task = hubTask(graph);
  const maxTokens = Number(parts.text[0].config.maxTokens);
  const maxLength = maxTokens > 0 ? Math.floor(maxTokens) : suggestMaxLength(dataset.records.map((record) => record[textColumn]));
  const classNames = labelColumn ? hubClassNames(dataset, labelColumn) : [];
  const targets = text(adapter.config.targetModules)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  const options: HFFineTuneOptions = {
    epochs: run.epochs,
    batchSize: run.batchSize,
    learningRate: Number(head.config.learningRate) || 0.0002,
    loraR: Number(adapter.config.r) || 8,
    loraAlpha: Number(adapter.config.alpha) || 16,
    loraDropout: Number(adapter.config.dropout) || 0,
    datasetFileName: HUB_DATASET_FILE,
    textColumn,
    labelColumn: labelColumn ?? undefined,
    classNames: labelColumn ? classNames : undefined,
    outputDir: run.outputDir || "finetuned-model",
    modelType: detail?.modelType,
    maxLength,
    splitColumn: findSplitColumn({ name: dataset.name, headers: dataset.headers, records: dataset.records }) ?? undefined,
    ...(targets.length > 0 ? { targetModules: targets } : null),
  };
  const modelId = text(model.config.modelId);
  const script = generateHFFineTuneScript({ modelId, task }, options);
  return {
    ok: true,
    bundle: {
      script,
      requirementsTxt: generateHFRequirementsTxt(),
      datasetCsv: csvText(dataset.headers, dataset.rows),
      datasetFileName: HUB_DATASET_FILE,
      notebook: generateHFFineTuneNotebook(script, { modelId, task, datasetFileName: HUB_DATASET_FILE }),
      modelId,
      task,
      textColumn,
      labelColumn,
      maxLength,
      classNames,
    },
  };
}

// ─── The graph behind a form ────────────────────────────────────────────────

export interface HubSettings {
  modelId: string;
  task: string;
  textColumn: string;
  /** The column of labels; null for a task without them. */
  labelColumn: string | null;
  learningRate: number;
  loraR: number;
  loraAlpha: number;
  loraDropout: number;
  /** Tokens, or 0 to fit the data. */
  maxTokens?: number;
  targetModules?: string;
}

const STEP = 100;

/** The graph a Hugging Face fine-tune form's settings amount to: the same blocks a person would draw. */
export function hubGraphFromSettings(settings: HubSettings): ModelGraph {
  const at = (index: number) => ({ x: 400, y: 40 + index * STEP });
  const node = (id: string, type: string, index: number, config: BuilderNodeData["config"]): BuilderNodeData => ({ id, type, ...at(index), config: { ...defaultsOf(type), ...config } });
  const nodes: BuilderNodeData[] = [
    node("hf_text", "hf_text", 0, { column: settings.textColumn, maxTokens: settings.maxTokens ?? 0 }),
    node("hf_model", "hf_pretrained", 1, { modelId: settings.modelId }),
    node("hf_adapter", "hf_lora", 2, { r: settings.loraR, alpha: settings.loraAlpha, dropout: settings.loraDropout, targetModules: settings.targetModules ?? "" }),
    node("hf_head", "hf_head", 3, { task: settings.task, learningRate: settings.learningRate }),
  ];
  if (settings.labelColumn) nodes.push(node("hf_output", "output", 4, { name: settings.labelColumn, targetColumn: settings.labelColumn, taskType: "classification", lossFn: "categorical_crossentropy" }));
  const ids = nodes.map((candidate) => candidate.id);
  const connections = ids.slice(1).map((to, index) => ({ id: `hf_link_${index + 1}`, fromNode: ids[index], fromPort: 0, toNode: to, toPort: 0 }));
  return { nodes, connections };
}

function defaultsOf(type: string): BuilderNodeData["config"] {
  const config: BuilderNodeData["config"] = {};
  for (const field of getLayerDef(type)?.fields ?? []) config[field.key] = field.default;
  return config;
}
