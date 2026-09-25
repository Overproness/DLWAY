// Turns a saved Model Builder graph plus the data it will train on into the exact script the TF.js
// worker runs — and refuses, with a message that says what to change, whenever the graph and the
// data don't fit together. Model Builder itself lets the mismatches through (its Input node defaults
// to a 28×28×1 image, its last Dense layer isn't sized from the data, and with no Output node it
// trains on the last column), because there the user is looking at the result; a pipeline step runs
// unattended, so a graph that would silently train on the wrong thing must fail instead.
//
// Loads the code generator lazily: it is a large module the Studio's boot path shouldn't pay for.

import type { BuilderNodeData, Connection } from "@/components/studio/builder/BuilderCanvas";
import type { BoundDataset, OutputHeadConfig } from "@/components/studio/builder/tfCodeGenerator";

/** The `metadata.graph` Model Builder saves on a `modelGraph` asset. */
export interface SavedModelGraph {
  nodes: BuilderNodeData[];
  connections: Connection[];
  training?: {
    modelName?: string;
    epochs?: number;
    batchSize?: number;
    shuffle?: boolean;
    earlyStoppingEnabled?: boolean;
    earlyStoppingPatience?: number;
  };
}

export interface TrainingPlan {
  /** The complete script: a preamble reading the rows from `dlway.payload`, then the generated training code. */
  code: string;
  modelName: string;
  head: OutputHeadConfig;
  featureNames: string[];
  /** Sorted class labels for a classification target; empty for regression. */
  classNames: string[];
  epochs: number;
  batchSize: number;
  warnings: string[];
}

export type TrainingPlanResult = { ok: true; plan: TrainingPlan } | { ok: false; message: string };

const NON_LAYER_TYPES = new Set(["cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box", "input", "output"]);

const PREAMBLE = ["const hubData = dlway.payload.hubData;", "const dataHeaders = dlway.payload.dataHeaders;", ""].join("\n");

/** The generated training code turns every feature value into `Number(value) || 0`: a text column
 *  would silently become a column of zeros, and blanks silently zeros too. Text must fail; blanks warn. */
export function checkNumericFeatures(
  records: Record<string, unknown>[],
  featureNames: string[],
): { ok: true; warnings: string[] } | { ok: false; message: string } {
  const warnings: string[] = [];
  for (const name of featureNames) {
    let missing = 0;
    for (const record of records) {
      const value = record[name];
      if (value === null || value === undefined || value === "") {
        missing++;
      } else if (Number.isNaN(Number(value))) {
        return { ok: false, message: `Feature column "${name}" isn't numeric (it contains "${String(value)}"). Encode it in a PrepFlow step first, or set its role to ignore in the Schema Editor.` };
      }
    }
    if (missing > 0) warnings.push(`Feature column "${name}" has ${missing} blank value(s), which are trained as 0.`);
  }
  return { ok: true, warnings };
}

/** What the saved graph says without any data: is it something this step can train at all. */
export async function checkGraphTrainable(graph: SavedModelGraph | undefined): Promise<{ ok: true; head: OutputHeadConfig } | { ok: false; message: string }> {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.connections) || graph.nodes.length === 0) {
    return { ok: false, message: "The model graph is empty — build it in Model Builder and save it." };
  }
  const [{ collectOutputHeads }, { isClassicalGraph }] = await Promise.all([
    import("@/components/studio/builder/tfCodeGenerator"),
    import("@/components/studio/builder/classicalCodeGenerator"),
  ]);
  if (isClassicalGraph(graph.nodes)) {
    return { ok: false, message: "This graph uses a classical-ML node, which trains a different kind of model; only neural-network graphs can be trained here." };
  }
  const heads = collectOutputHeads(graph.nodes);
  if (heads.length === 0) {
    return { ok: false, message: "Set the target column on the graph's Output node in Model Builder — without one it would train on the last column of the data." };
  }
  if (heads.length > 1) {
    return { ok: false, message: `The graph has ${heads.length} Output nodes; only single-output models can be trained here.` };
  }
  return { ok: true, head: heads[0] };
}

export async function planTraining(input: { graph: SavedModelGraph; dataset: BoundDataset; modelName?: string }): Promise<TrainingPlanResult> {
  const trainable = await checkGraphTrainable(input.graph);
  if (!trainable.ok) return trainable;
  const { head } = trainable;
  const { dataset } = input;

  if (!dataset.headers.includes(head.targetColumn)) {
    return { ok: false, message: `The graph's target column "${head.targetColumn}" isn't in the training data (columns: ${dataset.headers.slice(0, 12).join(", ")}${dataset.headers.length > 12 ? ", …" : ""}).` };
  }

  const { generateTFJSCode, resolveFeatureHeaders, computeLabelValues, topoSort } = await import("@/components/studio/builder/tfCodeGenerator");
  const featureNames = resolveFeatureHeaders(dataset, [head]);
  if (featureNames.length === 0) return { ok: false, message: "There are no feature columns left once the target and split columns are set aside." };

  const numeric = checkNumericFeatures(dataset.records, featureNames);
  if (!numeric.ok) return numeric;
  const warnings: string[] = [...numeric.warnings];

  const classNames = head.taskType === "regression" ? [] : computeLabelValues(dataset, head.targetColumn);
  if (head.taskType === "classification" && classNames.length < 2) {
    return { ok: false, message: `The target "${head.targetColumn}" has ${classNames.length} distinct value(s); classification needs at least 2.` };
  }
  if (head.taskType === "binary" && classNames.length !== 2) {
    return { ok: false, message: `The target "${head.targetColumn}" is set to binary but has ${classNames.length} distinct values.` };
  }

  // Applied to a copy: the saved graph is never modified.
  const nodes: BuilderNodeData[] = input.graph.nodes.map((n) => ({ ...n, config: { ...n.config } }));

  const inputNode = nodes.find((n) => n.type === "input");
  if (inputNode) inputNode.config.shape = String(featureNames.length);

  const layers = topoSort(nodes, input.graph.connections).filter((n) => !NON_LAYER_TYPES.has(n.type));
  const last = layers[layers.length - 1];
  if (!last) return { ok: false, message: "The graph has no layers between its Input and Output." };
  if (last.type === "dense") {
    const expectedUnits = head.taskType === "classification" ? classNames.length : 1;
    const expectedActivation = head.taskType === "regression" ? "linear" : head.taskType === "binary" ? "sigmoid" : "softmax";
    const units = Number(last.config.units || 128);
    if (units !== expectedUnits) {
      return {
        ok: false,
        message: `The last Dense layer has ${units} units, but the target "${head.targetColumn}" needs ${expectedUnits} (${head.taskType === "classification" ? `${classNames.length} classes, softmax` : head.taskType === "binary" ? "sigmoid" : "one linear output"}). Set its Units to ${expectedUnits} in Model Builder.`,
      };
    }
    const activation = String(last.config.activation || "relu");
    if (activation !== expectedActivation) {
      warnings.push(`The last Dense layer uses "${activation}" activation; a ${head.taskType} target normally uses "${expectedActivation}".`);
    }
  } else {
    warnings.push(`The last layer is "${last.type}", not Dense, so its output size couldn't be checked against the target.`);
  }

  const training = input.graph.training ?? {};
  const modelName = input.modelName?.trim() || training.modelName?.trim() || "model";
  const epochs = Math.max(1, Math.floor(training.epochs ?? 10));
  const batchSize = Math.max(1, Math.floor(training.batchSize ?? 32));
  const script = generateTFJSCode(nodes, input.graph.connections, dataset, {
    modelName,
    // Checkpoints and resume write to / read from a project folder, which a pipeline step doesn't use.
    checkpointFrequency: 0,
    resume: false,
    epochs,
    batchSize,
    shuffle: training.shuffle ?? true,
    earlyStopping: { enabled: training.earlyStoppingEnabled ?? false, patience: training.earlyStoppingPatience ?? 3 },
  });

  return { ok: true, plan: { code: PREAMBLE + script, modelName, head, featureNames, classNames, epochs, batchSize, warnings } };
}
