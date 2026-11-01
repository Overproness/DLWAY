// The Model Builder's graph, compiled to the portable IR (docs/project-format.md "ir.json").
//
// A pure function over the graph, the training settings and the bound dataset. It answers two questions with the same code, so they cannot disagree:
//   • `portabilityOf(graph)`: can this design be handed to another runtime? It needs only the graph, so the canvas can ask on every edit. It returns one
//     diagnostic per node that cannot be carried (a blocker) and, separately, notes about places where the canvas says one thing and the browser does
//     another.
//   • `fromBuilderGraph(...)`: the IR itself. It also needs a dataset, because the IR pins the target column, the class order and the split.
//
// The IR describes the model the **browser builds**, because the browser stays the source of browser runs. Where a canvas field is ignored by the code
// generator (a MaxPool2D stride that differs from its kernel, a Concatenate dim, an Adam weight decay) the IR follows the generator and says so in a note,
// rather than describing a model the browser never trains. Where the browser cannot build what the canvas asks for (a fused LeakyReLU), the design is
// blocked, since "runs in the browser and on the GPU" would not be true.

import { fedFeatureColumns, isImageManifest, LOSS_OPTIONS_BY_TASK_TYPE } from "@/components/studio/builder/datasetHints";
import { getLayerDef, isFrozen, WEIGHTED_LAYER_TYPES } from "@/components/studio/builder/layerRegistry";
import { layerName } from "@/components/studio/builder/startingWeights";
import { collectOutputHeads, computeLabelValues, topoSort } from "@/components/studio/builder/tfCodeGenerator";
import { DEFAULT_TRAINING, type BuilderNodeData, type ModelGraph, type SharedDataset, type TrainingSettings } from "@/components/studio/builder/types";
import { IR_VERSION, irSchema, type Ir, type IrOp } from "../schema";
import { isMergeOp, spatialPads } from "./core";
import { notPortableReason } from "./layerSupport";
import { checkInputShape, featureAxis, inferIrShapes, IrShapeError, opOutputShape, type IrLayout } from "./shapes";

/** What the IR's `provenance.compiler` says. Bumped when the compiler's output for the same graph changes. */
export const COMPILER_NAME = "portable-ir@1";

/** The seed a design is compiled with when the caller has none. */
export const DEFAULT_SEED = 1234;

type Parameter = Ir["parameters"][number];
type Training = Ir["training"];

export type DiagnosticSeverity = "blocker" | "note";

export interface PortabilityDiagnostic {
  /** Stable for the same problem on the same node, so a list can key on it. */
  id: string;
  /** A blocker keeps the design from being portable; a note says where the browser does something other than what the canvas shows, and does not. */
  severity: DiagnosticSeverity;
  /** A short machine code, e.g. "unsupported-layer". */
  code: string;
  message: string;
  /** The canvas node it is about; absent for a problem of the graph as a whole. */
  nodeId?: string;
}

export interface Portability {
  portable: boolean;
  blockers: PortabilityDiagnostic[];
  notes: PortabilityDiagnostic[];
  /** The nodes that carry a blocker, for the canvas badges. */
  blockedNodeIds: string[];
}

/** How the elements of a flat vector are ordered when it came from flattening a feature map. TensorFlow.js flattens [h, w, c] in H·W·C order and PyTorch flattens [c, h, w] in C·H·W order. */
type Order = null | { hwc: [number, number, number] } | "mixed";

interface Tensor {
  /** The op that made it, or `input`. */
  op: string;
  shape: number[];
  order: Order;
}

export interface Lowered {
  /** True when there is no blocker. */
  ok: boolean;
  diagnostics: PortabilityDiagnostic[];
  input: Ir["input"] | null;
  ops: IrOp[];
  parameters: Parameter[];
  /** The op the model's answer comes from, and the canvas node it belongs to. */
  output: { opId: string; nodeId: string; shape: number[]; endsIn: "softmax" | "sigmoid" | "other" } | null;
  /** The shape after each canvas node (after its activation, if it had one), without the batch axis. */
  nodeShapes: Map<string, number[]>;
  /** The ops each canvas node became, in order. */
  opsOfNode: Map<string, string[]>;
  /** The optimizer the browser would use, with the defaults it fills in. */
  optimizer: Training["optimizer"];
  /** The last loss node on the canvas (the one the browser reads when no Output layer names a loss). */
  lossNodeType: "cross_entropy" | "mse_loss" | "bce_loss" | null;
}

/** What the browser trains with when the canvas has no optimizer layer. */
const DEFAULT_OPTIMIZER: Training["optimizer"] = { kind: "adam", lr: 0.001, beta1: 0.9, beta2: 0.999, epsilon: 1e-7, weightDecay: 0 };

const META_TYPES = new Set(["input", "output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box"]);

/** A canvas number setting, the way the code generator reads it (`c.x || fallback`: zero and a missing value both take the fallback). */
const setting = (value: unknown, fallback: number) => Number(value) || fallback;

/** A layer's op id: its node id as a Python identifier. Stable under edits elsewhere, which keeps a saved weight attached to its layer. */
function opIdFor(node: BuilderNodeData, taken: Set<string>): string {
  let id = node.id.replace(/[^A-Za-z0-9_]/g, "_");
  if (!/^[A-Za-z]/.test(id)) id = `n_${id}`;
  if (id === "input") id = "n_input";
  id = id.slice(0, 56);
  let candidate = id;
  for (let n = 2; taken.has(candidate) || taken.has(`${candidate}_act`); n++) candidate = `${id.slice(0, 52)}_${n}`;
  taken.add(candidate);
  taken.add(`${candidate}_act`);
  return candidate;
}

function parseInputShape(value: unknown): number[] {
  return String(value ?? "")
    .split(",")
    .map((part) => parseInt(part.trim(), 10))
    .filter((n) => !isNaN(n) && n > 0);
}

function parseBetas(raw: unknown): [number, number] {
  const parts = String(raw ?? "0.9,0.999").split(",").map((s) => Number(s.trim()));
  return [Number.isFinite(parts[0]) ? parts[0] : 0.9, Number.isFinite(parts[1]) ? parts[1] : 0.999];
}

const DEFAULT_KERNEL_INIT = "glorotUniform";
const DEFAULT_BIAS_INIT = "zeros";

/** Lowers the graph's layers to IR ops and parameters. Needs no dataset. */
export function lowerGraph(graph: ModelGraph): Lowered {
  const { nodes, connections } = graph;
  const diagnostics: PortabilityDiagnostic[] = [];
  const counts = new Map<string, number>();
  const report = (severity: DiagnosticSeverity, code: string, message: string, node?: BuilderNodeData) => {
    const key = `${code}:${node?.id ?? "graph"}`;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    diagnostics.push({ id: n === 1 ? key : `${key}#${n}`, severity, code, message, ...(node ? { nodeId: node.id } : {}) });
  };
  const blocker = (node: BuilderNodeData | undefined, code: string, message: string) => report("blocker", code, message, node);
  const note = (node: BuilderNodeData | undefined, code: string, message: string) => report("note", code, message, node);
  const labelOf = (node: BuilderNodeData) => getLayerDef(node.type)?.label ?? node.type;

  const result = (partial: Partial<Lowered> & Pick<Lowered, "input" | "ops" | "parameters" | "output" | "nodeShapes" | "opsOfNode">): Lowered => ({
    ok: !diagnostics.some((d) => d.severity === "blocker"),
    diagnostics,
    optimizer: DEFAULT_OPTIMIZER,
    lossNodeType: null,
    ...partial,
  });
  const empty = () => result({ input: null, ops: [], parameters: [], output: null, nodeShapes: new Map(), opsOfNode: new Map() });

  const sorted = topoSort(nodes, connections);
  if (sorted.length !== nodes.length) {
    blocker(undefined, "cycle", "The connections form a loop, so the layers have no order to run in.");
    return empty();
  }

  // Every node that is not a layer of the model, and every layer the IR cannot carry, gets its say here. One diagnostic per node.
  const poisoned = new Set<string>();
  for (const node of sorted) {
    if (node.type === "comment" || node.type === "group_box") continue;
    const reason = notPortableReason(node.type);
    if (reason) {
      blocker(node, "unsupported-layer", `${labelOf(node)}: ${reason}`);
      poisoned.add(node.id);
    }
  }

  // ── The input ───────────────────────────────────────────────────────────────────────────────────────
  const inputs = sorted.filter((node) => node.type === "input");
  if (inputs.length === 0 && !diagnostics.some((d) => d.code === "unsupported-layer")) blocker(undefined, "no-input", "The model has no Input layer.");
  for (const extra of inputs.slice(1)) blocker(extra, "many-inputs", `The portable format has one Input; this model has ${inputs.length}. Remove this one, or put it in a design of its own.`);
  let input: Ir["input"] | null = null;
  if (inputs.length === 1) {
    const shape = parseInputShape(inputs[0].config.shape);
    if (shape.length === 1) input = { shape, layout: "NC" };
    else if (shape.length === 3) input = { shape, layout: "NHWC" };
    else blocker(inputs[0], "bad-input-shape", shape.length === 0 ? "Input has no shape." : `Input is [${shape.join(", ")}]. The portable format reads a flat vector or a [height, width, channels] image, not ${shape.length} axes.`);
  }
  if (collectOutputHeads(nodes).length > 1) {
    for (const head of nodes.filter((node) => node.type === "output" && String(node.config.targetColumn ?? "").trim())) {
      blocker(head, "many-heads", "The portable format has one Output head and one target column. This model has several.");
    }
  }
  if (!input) return empty();
  const layout: IrLayout = input.layout;
  try {
    checkInputShape(input);
  } catch (error) {
    if (!(error instanceof IrShapeError)) throw error;
    blocker(inputs[0], "bad-input-shape", error.message);
    return empty();
  }

  // ── The layers ──────────────────────────────────────────────────────────────────────────────────────
  const ops: IrOp[] = [];
  const parameters: Parameter[] = [];
  const tensors = new Map<string, Tensor>();
  const nodeShapes = new Map<string, number[]>();
  const opsOfNode = new Map<string, string[]>();
  const takenIds = new Set<string>(["input"]);
  tensors.set(inputs[0].id, { op: "input", shape: [...input.shape], order: null });
  nodeShapes.set(inputs[0].id, [...input.shape]);

  for (const node of sorted) {
    if (META_TYPES.has(node.type) || poisoned.has(node.id)) continue;
    const label = labelOf(node);
    const incoming = connections.filter((c) => c.toNode === node.id).sort((a, b) => a.toPort - b.toPort);
    const sources: Tensor[] = [];
    let blockedUpstream = false;
    for (const edge of incoming) {
      const tensor = tensors.get(edge.fromNode);
      if (tensor) sources.push(tensor);
      else if (poisoned.has(edge.fromNode)) blockedUpstream = true;
    }
    if (blockedUpstream) {
      poisoned.add(node.id);
      continue;
    }
    const merging = isMergeOp(node.type === "concatenate" ? "concat" : node.type);
    if (sources.length === 0) {
      blocker(node, "unconnected", `${label} has no input, connect a layer into it.`);
      poisoned.add(node.id);
      continue;
    }
    if (!merging && sources.length > 1) {
      blocker(node, "many-inputs", `${label} takes one input, but ${sources.length} are connected.`);
      poisoned.add(node.id);
      continue;
    }
    if (merging && sources.length < 2) {
      blocker(node, "few-inputs", `${label} joins two or more layers, but only ${sources.length} is connected.`);
      poisoned.add(node.id);
      continue;
    }
    if (WEIGHTED_LAYER_TYPES.has(node.type) && isFrozen(node)) {
      blocker(node, "frozen-layer", `${label} is frozen (Trainable: No). Frozen layers are not part of the portable format yet, so the other runtime would train it.`);
      poisoned.add(node.id);
      continue;
    }

    const id = opIdFor(node, takenIds);
    const c = node.config;
    const first = sources[0];
    const made: string[] = [];
    let ok = true;
    const bad = (code: string, message: string) => {
      blocker(node, code, message);
      ok = false;
    };

    /** Adds an op, taking its shape from the shared transfer function. Returns the tensor it makes, or null (and a blocker) when it cannot read its inputs. */
    const emit = (op: IrOp, from: Tensor[], order: Order): Tensor | null => {
      try {
        const shape = opOutputShape(op, from.map((t) => t.shape), layout);
        ops.push(op);
        made.push(op.id);
        return { op: op.id, shape, order };
      } catch (error) {
        if (!(error instanceof IrShapeError)) throw error;
        bad("shape", `${label} ${error.message}`);
        return null;
      }
    };
    const params = (entries: Parameter[]) => parameters.push(...entries);
    const f32 = (name: string, shape: number[], tfjs: Parameter["tfjs"], buffer = false): Parameter => ({ name, shape, dtype: "float32", ...(buffer ? { buffer: true } : {}), tfjs });
    const layer = layerName(node);

    /** The fused activation of a Dense or Conv2D becomes an op of its own. Returns false (and a blocker) when the IR or the browser cannot do it. */
    const activate = (after: Tensor): Tensor | null => {
      const chosen = String(c.activation || "relu");
      const op = (kind: "relu" | "gelu" | "sigmoid" | "tanh" | "softmax"): IrOp =>
        (kind === "gelu"
          ? { id: `${id}_act`, nodeId: node.id, kind, inputs: [after.op], params: { approximate: "none" } }
          : { id: `${id}_act`, nodeId: node.id, kind, inputs: [after.op], params: {} }) as IrOp;
      switch (chosen) {
        case "none":
        case "linear":
          return after;
        case "relu":
        case "gelu":
        case "sigmoid":
        case "tanh":
        case "softmax":
          return emit(op(chosen), [after], after.order);
        case "leaky_relu":
        case "silu":
          bad("browser-cannot-build", `${label} with a ${chosen === "silu" ? "SiLU" : "LeakyReLU"} activation: TensorFlow.js has no such fused activation, so the browser cannot build this layer. Use a separate ${chosen === "silu" ? "SiLU" : "LeakyReLU"} layer after it.`);
          return null;
        default:
          bad("unsupported-setting", `${label} with a ${chosen} activation is not in the portable subset yet.`);
          return null;
      }
    };
    const initNote = () => {
      const kernel = String(c.kernelInitializer ?? DEFAULT_KERNEL_INIT);
      const bias = String(c.biasInitializer ?? DEFAULT_BIAS_INIT);
      if (kernel !== DEFAULT_KERNEL_INIT || bias !== DEFAULT_BIAS_INIT) {
        note(node, "initializer", `${label} starts from ${kernel !== DEFAULT_KERNEL_INIT ? `${kernel} kernel weights` : `${bias} biases`}. The portable format starts every layer from Glorot-uniform weights and zero biases, so a run on the other runtime starts from those.`);
      }
    };
    const wholeNumber = (value: number, what: string, min = 1) => {
      if (!Number.isInteger(value) || value < min) {
        bad("bad-setting", `${label}: ${what} must be a whole number of at least ${min}.`);
        return false;
      }
      return true;
    };

    let out: Tensor | null = null;
    switch (node.type) {
      case "dense": {
        const units = setting(c.units, 128);
        if (!wholeNumber(units, "Units")) break;
        const bias = c.use_bias !== "false";
        initNote();
        if (first.order === "mixed") {
          bad("mixed-flatten", `${label} reads a vector made by joining a flattened feature map with other layers; the order of its weights would differ between the runtimes. Put Dense directly after the Flatten.`);
          break;
        }
        const dense = emit({ id, nodeId: node.id, kind: "dense", inputs: [first.op], params: { units, bias } }, [first], null);
        if (!dense) break;
        const inFeatures = first.shape[0];
        params([
          f32(`${id}.weight`, [units, inFeatures], { layer, var: "kernel", perm: [1, 0], ...(first.order ? { flattenFrom: { hwc: first.order.hwc } } : {}) }),
          ...(bias ? [f32(`${id}.bias`, [units], { layer, var: "bias" })] : []),
        ]);
        out = activate(dense);
        break;
      }
      case "conv2d": {
        const filters = setting(c.out_channels, 32);
        const kernel = setting(c.kernel_size, 3);
        const stride = setting(c.stride, 1);
        const padding = String(c.padding || "same");
        if (![wholeNumber(filters, "Filters"), wholeNumber(kernel, "Kernel"), wholeNumber(stride, "Stride")].every(Boolean)) break;
        if (padding !== "same" && padding !== "valid") {
          bad("bad-setting", `${label}: padding “${padding}” is not “same” or “valid”.`);
          break;
        }
        initNote();
        if (layout !== "NHWC" || first.shape.length !== 3) {
          // The shape check below says it properly; this only keeps the padding arithmetic from reading a vector.
          emit({ id, nodeId: node.id, kind: "conv2d", inputs: [first.op], params: { filters, kernel: [kernel, kernel], stride: [stride, stride], padding: { mode: "explicit", pads: [0, 0, 0, 0] }, dilation: [1, 1], bias: true } }, [first], null);
          break;
        }
        const pads = spatialPads(padding, first.shape[0], first.shape[1], [kernel, kernel], [stride, stride]);
        const conv = emit({ id, nodeId: node.id, kind: "conv2d", inputs: [first.op], params: { filters, kernel: [kernel, kernel], stride: [stride, stride], padding: { mode: "explicit", pads }, dilation: [1, 1], bias: true } }, [first], null);
        if (!conv) break;
        params([
          f32(`${id}.weight`, [filters, first.shape[2], kernel, kernel], { layer, var: "kernel", perm: [3, 2, 0, 1] }),
          f32(`${id}.bias`, [filters], { layer, var: "bias" }),
        ]);
        out = activate(conv);
        break;
      }
      case "max_pool2d":
      case "avg_pool2d": {
        const kernel = setting(c.kernel_size, 2);
        if (!wholeNumber(kernel, "Kernel")) break;
        if (node.type === "max_pool2d" && c.stride !== undefined && setting(c.stride, 2) !== kernel) {
          note(node, "browser-ignores-stride", `${label} has Stride ${setting(c.stride, 2)}, but the browser builds it without one, so the window moves by its size (${kernel}). The portable model does the same.`);
        }
        const padding = { mode: "explicit" as const, pads: [0, 0, 0, 0] as [number, number, number, number] };
        out = node.type === "max_pool2d"
          ? emit({ id, nodeId: node.id, kind: "maxpool2d", inputs: [first.op], params: { kernel: [kernel, kernel], stride: [kernel, kernel], padding } }, [first], null)
          : emit({ id, nodeId: node.id, kind: "avgpool2d", inputs: [first.op], params: { kernel: [kernel, kernel], stride: [kernel, kernel], padding, countIncludePad: false } }, [first], null);
        break;
      }
      case "global_avg_pool2d":
        out = emit({ id, nodeId: node.id, kind: "globalavgpool2d", inputs: [first.op], params: {} }, [first], null);
        break;
      case "flatten": {
        const order: Order = first.shape.length === 3 && layout === "NHWC" ? { hwc: [first.shape[0], first.shape[1], first.shape[2]] } : first.order;
        out = emit({ id, nodeId: node.id, kind: "flatten", inputs: [first.op], params: {} }, [first], order);
        break;
      }
      case "batch_norm":
      case "layer_norm": {
        if (first.order) {
          bad("norm-after-flatten", `${label} right after a Flatten of a feature map is not in the portable subset yet: its per-feature numbers are kept in a different order by the two libraries. Put it before the Flatten, or after a Dense layer.`);
          break;
        }
        const features = first.shape[featureAxis(first.shape, layout)];
        if (node.type === "batch_norm") {
          const decay = Number(c.momentum) || 0.99;
          if (!(decay >= 0 && decay < 1)) {
            bad("bad-setting", `${label}: momentum must be at least 0 and below 1.`);
            break;
          }
          if (c.num_features !== undefined && Number(c.num_features) !== features) {
            note(node, "size-from-input", `${label} says ${c.num_features} features, but the layer before it makes ${features}. The browser takes the number from the layer before it, and so does the portable model.`);
          }
          note(node, "momentum", `${label}: Momentum ${decay} is the weight TensorFlow.js gives the old running average (PyTorch's “momentum” is the opposite). The portable model keeps TensorFlow.js's meaning.`);
          out = emit({ id, nodeId: node.id, kind: "batchnorm", inputs: [first.op], params: { epsilon: 0.001, runningAverageDecay: decay } }, [first], null);
          if (out) {
            params([
              f32(`${id}.weight`, [features], { layer, var: "gamma" }),
              f32(`${id}.bias`, [features], { layer, var: "beta" }),
              f32(`${id}.running_mean`, [features], { layer, var: "moving_mean" }, true),
              f32(`${id}.running_var`, [features], { layer, var: "moving_variance" }, true),
            ]);
          }
        } else {
          if (c.normalized_shape !== undefined && String(c.normalized_shape).trim() !== String(features)) {
            note(node, "size-from-input", `${label} says Norm Shape ${c.normalized_shape}, but the last axis of the layer before it is ${features}. The browser normalises over the last axis, and so does the portable model.`);
          }
          out = emit({ id, nodeId: node.id, kind: "layernorm", inputs: [first.op], params: { epsilon: 0.001 } }, [first], null);
          if (out) params([f32(`${id}.weight`, [features], { layer, var: "gamma" }), f32(`${id}.bias`, [features], { layer, var: "beta" })]);
        }
        break;
      }
      case "dropout": {
        const rate = Number(c.p ?? 0.5);
        if (!(rate >= 0 && rate < 1)) {
          bad("bad-setting", `${label}: the rate must be at least 0 and below 1.`);
          break;
        }
        out = emit({ id, nodeId: node.id, kind: "dropout", inputs: [first.op], params: { rate } }, [first], first.order);
        break;
      }
      case "relu":
      case "silu":
      case "sigmoid":
        out = emit({ id, nodeId: node.id, kind: node.type, inputs: [first.op], params: {} } as IrOp, [first], first.order);
        break;
      case "tanh_act":
        out = emit({ id, nodeId: node.id, kind: "tanh", inputs: [first.op], params: {} }, [first], first.order);
        break;
      case "gelu":
        out = emit({ id, nodeId: node.id, kind: "gelu", inputs: [first.op], params: { approximate: "none" } }, [first], first.order);
        break;
      case "leaky_relu":
        out = emit({ id, nodeId: node.id, kind: "leaky_relu", inputs: [first.op], params: { negativeSlope: setting(c.negative_slope, 0.01) } }, [first], first.order);
        break;
      case "softmax": {
        const axis = setting(c.dim, -1);
        if (axis !== -1 && axis !== first.shape.length) {
          bad("unsupported-setting", `${label} over axis ${axis}: the portable format applies Softmax over the last axis only.`);
          break;
        }
        out = emit({ id, nodeId: node.id, kind: "softmax", inputs: [first.op], params: {} }, [first], first.order);
        break;
      }
      case "add": {
        const orders = sources.map((s) => s.order);
        const same = orders.every((o) => o === null) || (orders.every((o) => o && o !== "mixed") && orders.every((o) => JSON.stringify(o) === JSON.stringify(orders[0])));
        if (!same) {
          bad("mixed-flatten", `${label} adds a flattened feature map to another vector. The two libraries order a flattened map differently, so the sum would pair different elements.`);
          break;
        }
        out = emit({ id, nodeId: node.id, kind: "add", inputs: sources.map((s) => s.op), params: {} }, sources, orders[0]);
        break;
      }
      case "concatenate": {
        const axis = first.shape.length - 1;
        const dim = c.dim === undefined ? null : Number(c.dim);
        if (dim !== null && dim !== -1 && dim !== first.shape.length) {
          note(node, "browser-ignores-dim", `${label} has Dim ${dim}, but the browser always joins on the last axis. The portable model does the same.`);
        }
        out = emit({ id, nodeId: node.id, kind: "concat", inputs: sources.map((s) => s.op), params: { axis } }, sources, sources.some((s) => s.order) ? "mixed" : null);
        break;
      }
      default:
        // A type the table calls portable but this switch does not handle is a bug in the compiler, not in the design.
        bad("internal", `${label} is listed as portable, but the compiler has no lowering for it.`);
    }

    if (!ok || !out) {
      poisoned.add(node.id);
      continue;
    }
    tensors.set(node.id, out);
    nodeShapes.set(node.id, out.shape);
    opsOfNode.set(node.id, made);
  }

  // ── Where the model ends ────────────────────────────────────────────────────────────────────────────
  const layerIds = new Set([...tensors.keys()].filter((nodeId) => nodeId !== inputs[0].id));
  const feedsLayer = new Set(connections.filter((c) => layerIds.has(c.toNode) && layerIds.has(c.fromNode)).map((c) => c.fromNode));
  const ends = [...layerIds].filter((nodeId) => !feedsLayer.has(nodeId));
  let output: Lowered["output"] = null;
  if (!diagnostics.some((d) => d.severity === "blocker")) {
    if (layerIds.size === 0) blocker(undefined, "no-layers", "The model has no layers between the Input and the Output.");
    else if (ends.length > 1) blocker(nodes.find((n) => n.id === ends[1]), "many-ends", `${ends.length} layers lead nowhere: a model has one end. Connect them into one, or remove the extra.`);
    else {
      const tensor = tensors.get(ends[0])!;
      const last = ops.find((op) => op.id === tensor.op)!;
      if (tensor.order) {
        blocker(nodes.find((n) => n.id === ends[0]), "mixed-flatten", "The model ends in a flattened feature map, whose element order differs between the runtimes. End it in a Dense layer.");
      }
      output = { opId: tensor.op, nodeId: ends[0], shape: tensor.shape, endsIn: last.kind === "softmax" ? "softmax" : last.kind === "sigmoid" ? "sigmoid" : "other" };
    }
  }

  // ── Optimizer (the last one on the canvas wins, as in the generated code) ────────────────────────────
  let optimizer: Training["optimizer"] = DEFAULT_OPTIMIZER;
  let lossNodeType: Lowered["lossNodeType"] = null;
  for (const node of sorted) {
    const c = node.config;
    switch (node.type) {
      case "cross_entropy":
      case "mse_loss":
      case "bce_loss":
        lossNodeType = node.type;
        if (node.type === "cross_entropy" && Number(c.label_smoothing) > 0) {
          note(node, "browser-ignores-label-smoothing", `${labelOf(node)} has Label Smoothing ${c.label_smoothing}, but the browser's loss does not smooth labels. The portable model does not either.`);
        }
        break;
      case "adam": {
        const [beta1, beta2] = parseBetas(c.betas);
        optimizer = { kind: "adam", lr: setting(c.lr, 0.001), beta1, beta2, epsilon: setting(c.epsilon, 1e-7), weightDecay: 0 };
        if (Number(c.weight_decay) > 0) note(node, "browser-ignores-weight-decay", `${labelOf(node)} has Weight Decay ${c.weight_decay}, but the browser's Adam has none (AdamW does). The portable model does not apply it either.`);
        break;
      }
      case "adamw": {
        const [beta1, beta2] = parseBetas(c.betas);
        optimizer = { kind: "adamw", lr: setting(c.lr, 0.001), beta1, beta2, epsilon: setting(c.epsilon, 1e-7), weightDecay: Number(c.weight_decay) || 0 };
        break;
      }
      case "sgd":
        optimizer = { kind: "sgd", lr: setting(c.lr, 0.01), momentum: Number(c.momentum) || 0, nesterov: false };
        break;
      case "rmsprop":
        // tf.train.rmsprop(lr, decay, momentum, epsilon, centered): the runner reproduces TensorFlow.js's update, which is not PyTorch's (lib/portable/runner/python/common.py).
        optimizer = { kind: "rmsprop", lr: setting(c.lr, 0.001), rho: c.decay !== undefined ? Number(c.decay) : 0.9, momentum: Number(c.momentum) || 0, epsilon: setting(c.epsilon, 1e-7), centered: c.centered === "true" };
        break;
      default:
        break;
    }
  }

  return result({ input, ops, parameters, output, nodeShapes, opsOfNode, optimizer, lossNodeType });
}

/** Whether the design can be handed to another runtime, and what keeps it from being. Needs only the graph. */
export function portabilityOf(graph: ModelGraph): Portability {
  const { diagnostics } = lowerGraph(graph);
  const blockers = diagnostics.filter((d) => d.severity === "blocker");
  const notes = diagnostics.filter((d) => d.severity === "note");
  return { portable: blockers.length === 0, blockers, notes, blockedNodeIds: [...new Set(blockers.flatMap((d) => (d.nodeId ? [d.nodeId] : [])))] };
}

// ─── The whole IR ──────────────────────────────────────────────────────────────────────────────────────

export interface CompileInput {
  graph: ModelGraph;
  /** The design this IR belongs to (a project-format identifier). */
  designId: string;
  /** `sha256:…` of the design's graph.json, recorded as provenance. */
  graphHash: string;
  /** The dataset the design trains on. Without one the IR cannot name its target, classes or split. */
  dataset: SharedDataset | null | undefined;
  /** The Train dialog's settings. */
  training?: Partial<TrainingSettings>;
  seed?: number;
}

export type CompileResult =
  | { ok: true; ir: Ir; notes: PortabilityDiagnostic[]; lowered: Lowered }
  | { ok: false; diagnostics: PortabilityDiagnostic[] };

export function fromBuilderGraph(input: CompileInput): CompileResult {
  const { graph, dataset } = input;
  const lowered = lowerGraph(graph);
  const diagnostics = [...lowered.diagnostics];
  const refuse = (): CompileResult => ({ ok: false, diagnostics });
  const add = (code: string, message: string, nodeId?: string) => diagnostics.push({ id: `${code}:${nodeId ?? "graph"}`, severity: "blocker", code, message, ...(nodeId ? { nodeId } : {}) });
  if (!lowered.ok || !lowered.input || !lowered.output) return refuse();

  const heads = collectOutputHeads(graph.nodes);
  const outputNode = graph.nodes.find((node) => node.type === "output");
  if (!dataset) {
    add("no-dataset", "Bind a dataset first: the portable model names its target column, the order of its classes and its train/validation split.");
    return refuse();
  }
  if (heads.length !== 1) {
    add("no-target", `No Output layer names a target column. Add an Output layer and choose the column of ${dataset.name} to predict.`, outputNode?.id);
    return refuse();
  }
  const head = heads[0];
  const headNode = graph.nodes.find((node) => node.type === "output" && String(node.config.targetColumn ?? "").trim() === head.targetColumn);
  if (!dataset.headers.includes(head.targetColumn)) {
    add("target-missing", `The Output layer targets “${head.targetColumn}”, which is not a column of ${dataset.name}.`, headNode?.id);
    return refuse();
  }

  // The data: what the browser feeds the model, as the generated code builds it.
  const image = isImageManifest(dataset);
  let features: Ir["data"]["features"];
  if (image) {
    if (lowered.input.layout !== "NHWC") add("input-data-mismatch", `${dataset.name} holds images, so the Input must be [height, width, channels]; it is [${lowered.input.shape.join(", ")}].`);
    features = { image: { column: "media_ref", shape: lowered.input.shape.length === 3 ? lowered.input.shape : [1, 1, 1] } };
  } else {
    const columns = fedFeatureColumns(dataset, graph.nodes);
    if (lowered.input.layout !== "NC") add("input-data-mismatch", `The browser feeds ${dataset.name}'s rows to the model as flat vectors, but the Input is [${lowered.input.shape.join(", ")}]. A model that reads images needs an image dataset.`);
    else if (columns.length === 0) add("no-features", `${dataset.name} has no feature columns left once the target is taken out.`);
    else if (columns.length !== lowered.input.shape[0]) add("input-data-mismatch", `Input is [${lowered.input.shape[0]}], but ${dataset.name} feeds ${columns.length} feature ${columns.length === 1 ? "column" : "columns"}.`, inputNodeId(graph));
    features = columns.length ? columns : ["?"];
  }

  const task = head.taskType;
  const allowed = LOSS_OPTIONS_BY_TASK_TYPE[task] ?? [];
  if (!allowed.includes(head.lossFn)) add("loss-task-mismatch", `${LOSS_NAMES[head.lossFn] ?? head.lossFn} does not fit a ${task} head. Use ${allowed.map((l) => LOSS_NAMES[l] ?? l).join(" or ")}.`, headNode?.id);
  const classes = task === "regression" ? [] : computeLabelValues(dataset, head.targetColumn);
  if (task === "classification" && classes.length < 2) add("classes", `${head.targetColumn} has ${classes.length} distinct ${classes.length === 1 ? "value" : "values"} in the loaded rows; a classification needs at least two.`, headNode?.id);
  if (task === "binary" && classes.length !== 2) add("classes", `${head.targetColumn} has ${classes.length} distinct values, but a binary task has exactly two.`, headNode?.id);

  // The model's last layer against the head: the size, and what the loss reads.
  const outShape = lowered.output.shape;
  const wantUnits = task === "classification" ? classes.length : 1;
  if (outShape.length !== 1) add("output-shape", `The model ends in [${outShape.join(", ")}]; the last layer must give one number per ${task === "regression" ? "target" : "class"}. End it in a Dense layer.`, lowered.output.nodeId);
  else if (wantUnits > 0 && outShape[0] !== wantUnits) add("output-units", `The last layer has ${outShape[0]} units, but ${head.targetColumn} needs ${wantUnits} (${task}).`, lowered.output.nodeId);
  const endsIn = lowered.output.endsIn;
  const wantEnd = task === "classification" ? "softmax" : task === "binary" ? "sigmoid" : null;
  if (wantEnd && endsIn !== wantEnd) {
    add("loss-reads-probabilities", `A ${task} head's loss reads the model's outputs as probabilities, but the model ends in ${endsIn === "other" ? "a layer that is not " + wantEnd : endsIn}. End it in ${wantEnd}.`, lowered.output.nodeId);
  }
  if (lowered.lossNodeType && !LOSS_NODE_FOR_TASK[lowered.lossNodeType].includes(task)) {
    diagnostics.push({ id: "loss-node-ignored:graph", severity: "note", code: "loss-node-ignored", message: "A loss layer on the canvas is not the one the Output layer's loss names. The browser uses the Output layer's, and so does the portable model." });
  }
  if (diagnostics.some((d) => d.severity === "blocker")) return refuse();

  const settings = { ...DEFAULT_TRAINING, ...input.training };
  const lossKind: Training["loss"]["kind"] = task === "regression" ? (head.lossFn === "mae" ? "mae" : head.lossFn === "huber" ? "huber" : "mse") : task === "binary" ? "bce" : "cross_entropy";
  const training: Training = {
    loss: { kind: lossKind, from: task === "regression" ? "values" : "probabilities", labelSmoothing: 0 },
    optimizer: lowered.optimizer,
    epochs: Math.max(1, Math.floor(settings.epochs)),
    batchSize: Math.max(1, Math.floor(settings.batchSize)),
    shuffle: settings.shuffle,
    seed: input.seed ?? DEFAULT_SEED,
    // The browser's early stopping watches the validation loss, or the training loss when no rows are held out (the per-batch image loop has none).
    earlyStopping: settings.earlyStoppingEnabled ? { monitor: image ? "loss" : "val_loss", patience: Math.max(1, Math.floor(settings.earlyStoppingPatience)) } : null,
  };

  const ir: Ir = {
    irVersion: IR_VERSION,
    designId: input.designId,
    input: lowered.input,
    ops: lowered.ops,
    output: { id: lowered.output.opId, kind: task === "regression" ? "values" : "probabilities" },
    parameters: lowered.parameters,
    training,
    data: { task, features, target: head.targetColumn, classes, split: { column: "__split" } },
    provenance: { graphHash: input.graphHash as Ir["provenance"]["graphHash"], compiler: COMPILER_NAME },
  };

  // The compiler checks its own work: the IR must satisfy the schema, and its shapes must come out as the ones the lowering saw.
  const parsed = irSchema.safeParse(ir);
  if (!parsed.success) {
    add("internal", `The compiler produced an IR that does not validate (${parsed.error.issues[0]?.path.join(".") || "root"}: ${parsed.error.issues[0]?.message}). This is a bug, not a problem with the design.`);
    return refuse();
  }
  try {
    const shapes = inferIrShapes(ir);
    for (const [nodeId, shape] of lowered.nodeShapes) {
      const last = lowered.opsOfNode.get(nodeId)?.at(-1);
      const again = last ? shapes.get(last) : undefined;
      if (again && JSON.stringify(again) !== JSON.stringify(shape)) throw new IrShapeError(last!, `came out as [${again.join(", ")}] on re-inference, but [${shape.join(", ")}] while compiling.`);
    }
  } catch (error) {
    if (!(error instanceof IrShapeError)) throw error;
    add("internal", `The compiler's shapes disagree with the IR's (${error.opId} ${error.message}). This is a bug, not a problem with the design.`);
    return refuse();
  }
  return { ok: true, ir: parsed.data, notes: diagnostics.filter((d) => d.severity === "note"), lowered };
}

const LOSS_NAMES: Record<string, string> = {
  categorical_crossentropy: "Categorical crossentropy",
  sparse_categorical_crossentropy: "Sparse categorical crossentropy",
  binary_crossentropy: "Binary crossentropy",
  mse: "Mean squared error",
  mae: "Mean absolute error",
  huber: "Huber",
};

const LOSS_NODE_FOR_TASK: Record<NonNullable<Lowered["lossNodeType"]>, string[]> = {
  cross_entropy: ["classification"],
  bce_loss: ["binary"],
  mse_loss: ["regression"],
};

function inputNodeId(graph: ModelGraph): string | undefined {
  return graph.nodes.find((node) => node.type === "input")?.id;
}
