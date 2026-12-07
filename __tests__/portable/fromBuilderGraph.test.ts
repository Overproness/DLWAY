import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LAYER_REGISTRY, getDefaultConfig } from "@/components/studio/builder/layerRegistry";
import { TEMPLATES } from "@/components/studio/builder/templates";
import type { ModelGraph } from "@/components/studio/builder/types";
import { canonicalJson } from "@/lib/portable/hash";
import { fromBuilderGraph, lowerGraph, portabilityOf, type CompileResult, type PortabilityDiagnostic } from "@/lib/portable/ir/fromBuilderGraph";
import { NOT_PORTABLE_LAYER_TYPES, PORTABLE_LAYER_TYPES, isPortableLayerType, notPortableReason } from "@/lib/portable/ir/layerSupport";
import { inferIrShapes } from "@/lib/portable/ir/shapes";
import { V1_OP_KINDS, irSchema, parameterSchema } from "@/lib/portable/schema";
import { chain, classificationHead, configured, images, tabular, template, withNode, type Spec } from "./graphs";
import { PYTORCH_ONLY_GRAPHS } from "./pytorchOnlyGraphs";

const HASH = `sha256:${"a".repeat(64)}`;
const compile = (graph: ModelGraph, dataset: Parameters<typeof fromBuilderGraph>[0]["dataset"], extra: Partial<Parameters<typeof fromBuilderGraph>[0]> = {}): CompileResult =>
  fromBuilderGraph({ graph, designId: "mg_test", graphHash: HASH, dataset, ...extra });
const blockers = (diagnostics: PortabilityDiagnostic[]) => diagnostics.filter((d) => d.severity === "blocker");
const codes = (diagnostics: PortabilityDiagnostic[]) => diagnostics.map((d) => d.code);
const mustCompile = (result: CompileResult) => {
  if (!result.ok) throw new Error("did not compile:\n" + result.diagnostics.map((d) => `  ${d.severity} ${d.code}: ${d.message}`).join("\n"));
  return result;
};
/** A graph with an Output head after the last layer, so it can be compiled with a dataset. */
const headed = (graph: ModelGraph, target = "label"): ModelGraph => {
  const last = graph.nodes.filter((n) => !["output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop"].includes(n.type)).at(-1)!;
  return withNode(graph, { id: "out", type: "output", config: classificationHead(target) }, [last.id]);
};

describe("the table of layer types", () => {
  it("classifies every layer the registry offers", () => {
    for (const layer of LAYER_REGISTRY) {
      const classified = PORTABLE_LAYER_TYPES.has(layer.type) || NOT_PORTABLE_LAYER_TYPES.includes(layer.type);
      expect(classified, `${layer.type} is in neither the portable list nor the list with a reason`).toBe(true);
      expect(PORTABLE_LAYER_TYPES.has(layer.type) && NOT_PORTABLE_LAYER_TYPES.includes(layer.type), `${layer.type} is in both`).toBe(false);
    }
  });

  it("lists no layer the registry does not have", () => {
    const known = new Set(LAYER_REGISTRY.map((l) => l.type));
    for (const type of [...PORTABLE_LAYER_TYPES, ...NOT_PORTABLE_LAYER_TYPES]) expect(known.has(type), type).toBe(true);
  });

  it("gives a reason for an unknown type, and none for a portable one", () => {
    expect(notPortableReason("conv3d")).toMatch(/volume/);
    expect(notPortableReason("bidirectional")).toBeNull();
    expect(notPortableReason("lstm")).toBeNull();
    expect(notPortableReason("dense")).toBeNull();
    expect(notPortableReason("teleporter")).toMatch(/not a layer this builder knows/);
    expect(isPortableLayerType("conv2d")).toBe(true);
    expect(isPortableLayerType("conv3d")).toBe(false);
  });
});

describe("every op of the v1 subset", () => {
  const graphs: Record<string, ModelGraph> = {
    vector: chain(
      ["input", { shape: "6" }], ["dense", { units: 4, activation: "none", use_bias: "false" }], ["layer_norm"], ["batch_norm"], ["dropout", { p: 0.2 }], ["relu"], ["leaky_relu", { negative_slope: 0.1 }],
      ["gelu"], ["silu"], ["sigmoid"], ["tanh_act"], ["softmax"],
    ),
    image: chain(
      ["input", { shape: "8,8,3" }], ["conv2d", { out_channels: 4, kernel_size: 3, padding: "same", stride: 2 }], ["max_pool2d", { kernel_size: 2 }], ["avg_pool2d", { kernel_size: 1 }],
      ["global_avg_pool2d"],
    ),
    flatten: chain(["input", { shape: "4,4,2" }], ["flatten"], ["dense", { units: 3, activation: "none" }]),
    text: chain(
      ["input", { shape: "10" }], ["embedding", { num_embeddings: 30, embedding_dim: 4 }], ["conv1d", { out_channels: 3, kernel_size: 3 }], ["max_pool1d", { kernel_size: 2 }], ["avg_pool1d", { kernel_size: 2, stride: 1 }],
      ["spatial_dropout1d"], ["alpha_dropout"], ["flatten"], ["dense", { units: 2, activation: "softmax" }],
    ),
    globalMax: chain(["input", { shape: "4,4,2" }], ["conv2d", { out_channels: 3, kernel_size: 1 }], ["global_max_pool2d"]),
    joins: (() => {
      let g = chain(["input", { shape: "4" }], ["dense", { units: 3, activation: "none" }]);
      g = withNode(g, { id: "b", type: "dense", config: { units: 3, activation: "none" } }, ["n0"]);
      g = withNode(g, { id: "mul", type: "multiply", config: {} }, ["n1", "b"]);
      return withNode(g, { id: "avg", type: "average", config: {} }, ["mul", "b"]);
    })(),
    attention: chain(["input", { shape: "5,6" }], ["multi_head_attention", { embed_dim: 6, num_heads: 3 }], ["self_attention", { embed_dim: 4, num_heads: 2 }]),
    convolutions: chain(["input", { shape: "6,6,2" }], ["depthwise_conv2d", { kernel_size: 3 }], ["separable_conv2d", { out_channels: 3, kernel_size: 3, stride: 2 }], ["conv2d_transpose", { out_channels: 2, kernel_size: 3, stride: 2 }]),
    recurrent: chain(["input", { shape: "18" }], ["reshape", { shape: "-1,3" }], ["lstm", { hidden_size: 4, return_sequences: "true" }], ["gru", { hidden_size: 4, return_sequences: "true" }], ["simple_rnn", { hidden_size: 4 }]),
    merge: (() => {
      let g = chain(["input", { shape: "4" }], ["dense", { units: 3, activation: "none" }]);
      g = withNode(g, { id: "b", type: "dense", config: { units: 3, activation: "none" } }, ["n0"]);
      g = withNode(g, { id: "sum", type: "add", config: {} }, ["n1", "b"]);
      return withNode(g, { id: "cat", type: "concatenate", config: {} }, ["sum", "b"]);
    })(),
  };

  it("lowers every op kind the schema defines, and nothing else", () => {
    const seen = new Set<string>();
    for (const [name, graph] of Object.entries({ ...graphs, ...Object.fromEntries(PYTORCH_ONLY_GRAPHS) })) {
      const lowered = lowerGraph(graph);
      expect(blockers(lowered.diagnostics), name).toEqual([]);
      lowered.ops.forEach((op) => seen.add(op.kind));
    }
    expect([...seen].sort()).toEqual([...V1_OP_KINDS].sort());
  });

  it("names the weights of a layer made of modules the way PyTorch does, and the schema accepts those names, and marks the layers with no TF.js twin", () => {
    for (const [name, graph] of PYTORCH_ONLY_GRAPHS) {
      const lowered = lowerGraph(graph);
      for (const p of lowered.parameters) expect(parameterSchema.safeParse(p).success, `${name}: ${p.name}`).toBe(true);
      expect(lowered.ops.some((op) => op.pytorchOnly === true), name).toBe(true);
    }
    // And the whole compile, with its own check of the IR against the schema, for the two designs that end in a classifier.
    for (const [features, classes, [, graph]] of [[24, 3, PYTORCH_ONLY_GRAPHS[4]], [20, 2, PYTORCH_ONLY_GRAPHS[5]]] as const) {
      const head = withNode(graph, { id: "out", type: "output", config: classificationHead() }, [graph.nodes.at(-1)!.id]);
      const result = mustCompile(compile(head, tabular(features, Array.from({ length: classes }, (_, i) => `k${i}`))));
      expect(irSchema.safeParse(result.ir).success).toBe(true);
    }
  });

  it("writes every default out, and never 'same'", () => {
    const { ops } = lowerGraph(graphs.image);
    expect(ops.map((o) => o.kind)).toEqual(["conv2d", "relu", "maxpool2d", "avgpool2d", "globalavgpool2d"]);
    // 8 cells, a window of 3 and a stride of 2 give 4 outputs and one cell of padding in all: the odd one goes after.
    expect(ops[0].params).toEqual({ filters: 4, kernel: [3, 3], stride: [2, 2], padding: { mode: "explicit", pads: [0, 0, 1, 1] }, dilation: [1, 1], bias: true });
    expect(ops[2].params).toEqual({ kernel: [2, 2], stride: [2, 2], padding: { mode: "explicit", pads: [0, 0, 0, 0] } });
    expect(ops[3].params).toMatchObject({ kernel: [1, 1], stride: [1, 1], countIncludePad: false });
  });

  it("splits an activation off a Dense or Conv2D into an op of its own, sharing the node", () => {
    const lowered = lowerGraph(chain(["input", { shape: "5" }], ["dense", { units: 3, activation: "gelu" }]));
    expect(lowered.ops.map((o) => [o.kind, o.nodeId])).toEqual([["dense", "n1"], ["gelu", "n1"]]);
    expect(lowered.ops[1].inputs).toEqual([lowered.ops[0].id]);
    expect(lowered.ops[1].params).toEqual({ approximate: "none" });
    expect(lowered.opsOfNode.get("n1")).toEqual(lowered.ops.map((o) => o.id));
  });

  it("treats the canvas's “none” as no activation at all", () => {
    expect(lowerGraph(chain(["input", { shape: "5" }], ["dense", { units: 3, activation: "none" }])).ops.map((o) => o.kind)).toEqual(["dense"]);
  });

  it("writes the numbers the browser uses where the canvas leaves them off", () => {
    const { ops } = lowerGraph(chain(["input", { shape: "6" }], ["batch_norm"], ["layer_norm"], ["leaky_relu", { negative_slope: 0 }]));
    expect(ops[0].params).toEqual({ epsilon: 0.001, runningAverageDecay: 0.9 });
    expect(ops[1].params).toEqual({ epsilon: 0.001 });
    expect(ops[2].params).toEqual({ negativeSlope: 0.01 });
  });

  it("writes uneven padding down: TensorFlow's extra cell goes after", () => {
    const pads = (size: number, kernel: number, stride: number) =>
      (lowerGraph(chain(["input", { shape: `${size},${size},1` }], ["conv2d", { kernel_size: kernel, stride, padding: "same", activation: "none" }])).ops[0].params as { padding: { pads: number[] } }).padding.pads;
    expect(pads(7, 3, 2)).toEqual([1, 1, 1, 1]);
    expect(pads(6, 3, 2)).toEqual([0, 0, 1, 1]);
    expect(pads(10, 4, 3)).toEqual([1, 1, 2, 2]);
    expect(pads(8, 2, 1)).toEqual([0, 0, 1, 1]);
  });

  it("builds op ids from node ids, so an edit elsewhere does not rename a layer", () => {
    const before = lowerGraph(template("Simple CNN (MNIST)"));
    const after = lowerGraph(configured(template("Simple CNN (MNIST)"), "t7", { p: 0.1 }));
    expect(after.ops.map((o) => o.id)).toEqual(before.ops.map((o) => o.id));
    expect(before.ops.every((o) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(o.id))).toBe(true);
    expect(new Set(before.ops.map((o) => o.id)).size).toBe(before.ops.length);
  });

  it("makes ids that are valid Python identifiers from node ids that are not", () => {
    const lowered = lowerGraph({
      nodes: [
        { id: "input", type: "input", x: 0, y: 0, config: { shape: "4" } },
        { id: "1-dense", type: "dense", x: 0, y: 0, config: { ...getDefaultConfig("dense"), units: 2, activation: "none" } },
        { id: "1_dense", type: "dense", x: 0, y: 0, config: { ...getDefaultConfig("dense"), units: 2, activation: "none" } },
      ],
      connections: [
        { id: "a", fromNode: "input", fromPort: 0, toNode: "1-dense", toPort: 0 },
        { id: "b", fromNode: "1-dense", fromPort: 0, toNode: "1_dense", toPort: 0 },
      ],
    });
    expect(blockers(lowered.diagnostics)).toEqual([]);
    const ids = lowered.ops.map((o) => o.id);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
  });
});

describe("what keeps a design from being portable", () => {
  // Every layer type that is not in the subset, wired to an Input as that layer wants to be: one blocker, on that node, and nothing else.
  const types = LAYER_REGISTRY.map((l) => l.type).filter((t) => !isPortableLayerType(t));
  it.each(types)("%s gives exactly one diagnostic, on its own node", (type) => {
    const def = LAYER_REGISTRY.find((l) => l.type === type)!;
    let graph = chain(["input", { shape: "6" }]);
    graph = withNode(graph, { id: "x", type, config: {} }, Array.from({ length: def.inputs }, () => "n0"));
    const found = blockers(portabilityOf(graph).blockers);
    expect(found.map((d) => [d.nodeId, d.code])).toEqual([["x", "unsupported-layer"]]);
    expect(found[0].message.length).toBeGreaterThan(20);
    expect(portabilityOf(graph).portable).toBe(false);
  });

  it("does not repeat itself for the layers downstream of one it cannot carry", () => {
    const graph = chain(["input", { shape: "4,4,1" }], ["conv3d"], ["flatten"], ["dense", { units: 3 }], ["relu"]);
    expect(portabilityOf(graph).blockers.map((d) => d.nodeId)).toEqual(["n1"]);
  });

  it("reports each of several blocked nodes once", () => {
    const graph = chain(["input", { shape: "4,4,1" }], ["conv3d"], ["lambda"], ["dense", { units: 2 }]);
    expect(portabilityOf(graph).blockedNodeIds.sort()).toEqual(["n1", "n2"]);
  });

  it("blocks a frozen layer", () => {
    const g = configured(chain(["input", { shape: "4" }], ["dense", { units: 3, activation: "none" }]), "n1", { trainable: "false" });
    expect(portabilityOf(g).blockers).toMatchObject([{ nodeId: "n1", code: "frozen-layer" }]);
  });

  it.each(["leaky_relu", "silu"])("carries a fused %s activation as the activation after the layer, as the browser builds it", (activation) => {
    const lowered = lowerGraph(chain(["input", { shape: "4" }], ["dense", { units: 3, activation }]));
    expect(portabilityOf(chain(["input", { shape: "4" }], ["dense", { units: 3, activation }])).portable).toBe(true);
    expect(lowered.ops.map((op) => op.kind)).toEqual(["dense", activation]);
  });

  it("blocks an activation the IR does not have", () => {
    expect(portabilityOf(chain(["input", { shape: "4" }], ["dense", { units: 3, activation: "mish" }])).blockers).toMatchObject([{ nodeId: "n1", code: "unsupported-setting" }]);
  });

  it("carries RMSProp (the runner reproduces TensorFlow.js's update), with the browser's names and defaults", () => {
    const base = chain(["input", { shape: "4" }], ["dense", { units: 3 }]);
    const defaults = withNode(base, { id: "opt", type: "rmsprop", config: {} }, ["n1"]);
    expect(portabilityOf(defaults).portable).toBe(true);
    expect(lowerGraph(defaults).optimizer).toEqual({ kind: "rmsprop", lr: 0.001, rho: 0.9, momentum: 0, epsilon: 1e-7, centered: false });
    const set = withNode(base, { id: "opt", type: "rmsprop", config: { lr: 0.002, decay: 0.8, momentum: 0.5, epsilon: 1e-3, centered: "true" } }, ["n1"]);
    expect(lowerGraph(set).optimizer).toEqual({ kind: "rmsprop", lr: 0.002, rho: 0.8, momentum: 0.5, epsilon: 1e-3, centered: true });
  });

  it("blocks a Dense layer that reads a feature map, with the shape in the message", () => {
    const found = portabilityOf(chain(["input", { shape: "6,6,2" }], ["conv2d", { kernel_size: 3 }], ["dense", { units: 4 }])).blockers;
    expect(found).toMatchObject([{ nodeId: "n2", code: "shape" }]);
    expect(found[0].message).toMatch(/\[6, 6, 32\]/);
    expect(found[0].message).toMatch(/Flatten/);
  });

  it("blocks a window that does not fit, a Softmax over another axis and a rate of 1", () => {
    expect(portabilityOf(chain(["input", { shape: "2,2,1" }], ["conv2d", { kernel_size: 5, padding: "valid" }])).blockers[0].message).toMatch(/cannot fit a 5×5 window in \[2, 2, 1\]/);
    expect(portabilityOf(chain(["input", { shape: "4" }], ["softmax", { dim: 2 }])).blockers).toMatchObject([{ code: "unsupported-setting" }]);
    expect(portabilityOf(chain(["input", { shape: "4" }], ["dropout", { p: 1 }])).blockers).toMatchObject([{ code: "bad-setting" }]);
  });

  it("blocks a graph with no Input, with two, with a four-axis one, or with a loop", () => {
    expect(portabilityOf(chain(["dense", { units: 2 }])).blockers.map((d) => d.code)).toContain("no-input");
    const two = withNode(chain(["input", { shape: "4" }], ["dense", { units: 2 }]), { id: "i2", type: "input", config: { shape: "4" } }, []);
    expect(portabilityOf(two).blockers).toMatchObject([{ code: "many-inputs", nodeId: "i2" }]);
    expect(portabilityOf(chain(["input", { shape: "2,3,4,5" }], ["dense", { units: 2 }])).blockers.map((d) => d.code)).toEqual(["bad-input-shape"]);
    // a sequence is carried, but a Dense layer cannot read it as it is
    expect(portabilityOf(chain(["input", { shape: "12,4" }], ["dense", { units: 2 }])).blockers.map((d) => d.code)).toEqual(["shape"]);
    const loop = chain(["input", { shape: "4" }], ["dense", { units: 2 }], ["dense", { units: 2 }]);
    loop.connections.push({ id: "back", fromNode: "n2", fromPort: 0, toNode: "n1", toPort: 1 });
    expect(portabilityOf(loop).blockers.map((d) => d.code)).toEqual(["cycle"]);
  });

  it("blocks layers that are not connected, that take too many inputs, or that lead nowhere", () => {
    const floating = withNode(chain(["input", { shape: "4" }], ["dense", { units: 2 }]), { id: "f", type: "dense", config: {} }, []);
    expect(portabilityOf(floating).blockers).toMatchObject([{ nodeId: "f", code: "unconnected" }]);
    const crowded = withNode(chain(["input", { shape: "4" }], ["dense", { units: 2 }]), { id: "g", type: "dense", config: { units: 2 } }, ["n1", "n0"]);
    expect(portabilityOf(crowded).blockers).toMatchObject([{ nodeId: "g", code: "many-inputs" }]);
    const fork = withNode(chain(["input", { shape: "4" }], ["dense", { units: 2 }]), { id: "h", type: "dense", config: { units: 2 } }, ["n0"]);
    expect(portabilityOf(fork).blockers.map((d) => d.code)).toEqual(["many-ends"]);
    const lonelyMerge = withNode(chain(["input", { shape: "4" }]), { id: "m", type: "add", config: {} }, ["n0"]);
    expect(portabilityOf(lonelyMerge).blockers).toMatchObject([{ nodeId: "m", code: "few-inputs" }]);
  });

  it("blocks Add of two vectors whose elements the runtimes order differently", () => {
    let g = chain(["input", { shape: "4,4,2" }], ["flatten"]);
    g = withNode(g, { id: "d", type: "dense", config: { units: 32, activation: "none" } }, ["n1"]);
    g = withNode(g, { id: "s", type: "add", config: {} }, ["n1", "d"]);
    expect(portabilityOf(g).blockers).toMatchObject([{ nodeId: "s", code: "mixed-flatten" }]);
  });

  it("blocks normalisation right after a Flatten of a feature map, and a model that ends in one", () => {
    expect(portabilityOf(chain(["input", { shape: "4,4,2" }], ["flatten"], ["batch_norm"])).blockers).toMatchObject([{ nodeId: "n2", code: "norm-after-flatten" }]);
    expect(portabilityOf(chain(["input", { shape: "4,4,2" }], ["flatten"])).blockers).toMatchObject([{ code: "mixed-flatten" }]);
  });

  it("blocks several Output heads", () => {
    let g = chain(["input", { shape: "4" }], ["dense", { units: 2 }]);
    g = withNode(g, { id: "o1", type: "output", config: { targetColumn: "a" } }, ["n1"]);
    g = withNode(g, { id: "o2", type: "output", config: { targetColumn: "b" } }, ["n1"]);
    expect(portabilityOf(g).blockers.map((d) => [d.nodeId, d.code])).toEqual([["o1", "many-heads"], ["o2", "many-heads"]]);
  });
});

describe("notes: where the browser does something other than what the canvas shows", () => {
  const noteCodes = (g: ModelGraph) => codes(portabilityOf(g).notes);

  it("builds a pooling layer's Stride as the browser does, and the window's own size when there is none", () => {
    const g = chain(["input", { shape: "8,8,1" }], ["max_pool2d", { kernel_size: 3, stride: 1 }]);
    expect(portabilityOf(g).portable).toBe(true);
    expect(noteCodes(g)).not.toContain("browser-ignores-stride");
    expect(lowerGraph(g).ops[0].params).toMatchObject({ kernel: [3, 3], stride: [1, 1] });
    const none = chain(["input", { shape: "8,8,1" }], ["avg_pool2d", { kernel_size: 2 }]);
    delete none.nodes[1].config.stride;
    expect(lowerGraph(none).ops[0].params).toMatchObject({ kernel: [2, 2], stride: [2, 2] });
  });

  it("joins on the last axis, and refuses an Axis the portable format cannot carry", () => {
    let g = chain(["input", { shape: "4,4,1" }], ["conv2d", { out_channels: 2, kernel_size: 1 }]);
    g = withNode(g, { id: "b", type: "conv2d", config: { out_channels: 3, kernel_size: 1 } }, ["n0"]);
    g = withNode(g, { id: "cat", type: "concatenate", config: { axis: -1 } }, ["n1", "b"]);
    expect(lowerGraph(g).ops.at(-1)!.params).toEqual({ axis: 2 });
    expect(lowerGraph(g).output!.shape).toEqual([4, 4, 5]);
    // Axis 3 is the last axis of a 4 × 4 × c example (the batch is axis 0), and is the same thing.
    const last = { ...g, nodes: g.nodes.map((n) => (n.id === "cat" ? { ...n, config: { axis: 3 } } : n)) };
    expect(lowerGraph(last).ops.at(-1)!.params).toEqual({ axis: 2 });
    // A design saved before the field was renamed has a Dim, which the browser never read.
    const old = { ...g, nodes: g.nodes.map((n) => (n.id === "cat" ? { ...n, config: { dim: 1 } } : n)) };
    expect(portabilityOf(old).portable).toBe(true);
    const height = { ...g, nodes: g.nodes.map((n) => (n.id === "cat" ? { ...n, config: { axis: 1 } } : n)) };
    expect(portabilityOf(height).portable).toBe(false);
    expect(portabilityOf(height).blockers.map((b) => b.message).join(" ")).toContain("joins on axis 1");
  });

  it("says Adam's weight decay and the loss's label smoothing are ignored", () => {
    let g = chain(["input", { shape: "4" }], ["dense", { units: 2 }]);
    g = withNode(g, { id: "opt", type: "adam", config: { weight_decay: 0.1 } }, ["n1"]);
    g = withNode(g, { id: "loss", type: "cross_entropy", config: { label_smoothing: 0.1 } }, ["n1"]);
    expect(noteCodes(g)).toEqual(expect.arrayContaining(["browser-ignores-weight-decay", "browser-ignores-label-smoothing"]));
    expect(lowerGraph(g).optimizer).toMatchObject({ kind: "adam", weightDecay: 0 });
  });

  it("reads a batch-norm Momentum as PyTorch does, so TensorFlow.js keeps the rest", () => {
    const g = chain(["input", { shape: "4" }], ["batch_norm", { momentum: 0.1 }]);
    expect(noteCodes(g)).not.toContain("momentum");
    expect(lowerGraph(g).ops[0].params).toEqual({ epsilon: 0.001, runningAverageDecay: 0.9 });
  });

  it("says a size typed into a normalisation layer is overruled by the layer before it", () => {
    expect(noteCodes(chain(["input", { shape: "4" }], ["batch_norm", { num_features: 64 }], ["layer_norm", { normalized_shape: "512" }]))).toEqual(expect.arrayContaining(["size-from-input"]));
  });

  it("says a weight initializer is not carried over", () => {
    expect(noteCodes(chain(["input", { shape: "4" }], ["dense", { units: 2, kernelInitializer: "heNormal" }]))).toContain("initializer");
  });

  it("never turns a note into a blocker", () => {
    const g = chain(["input", { shape: "8,8,1" }], ["max_pool2d", { kernel_size: 3, stride: 1 }], ["flatten"], ["dense", { units: 2, kernelInitializer: "heNormal", biasInitializer: "ones" }]);
    expect(portabilityOf(g).portable).toBe(true);
    expect(portabilityOf(g).notes.length).toBeGreaterThan(0);
  });
});

describe("the ten templates", () => {
  const verdict = (name: string) => portabilityOf(template(name));

  it("has exactly these ten", () => {
    expect(TEMPLATES.map((t) => t.name)).toEqual([
      "Simple CNN (MNIST)", "ResNet Block", "LSTM Text Classifier", "Transformer Encoder", "Hugging Face text classifier", "Head on a text encoder", "Head on a picture encoder", "Autoencoder", "GPT-style Decoder", "GAN",
    ]);
  });

  it.each(["Simple CNN (MNIST)", "ResNet Block", "LSTM Text Classifier", "Autoencoder"])("%s is portable", (name) => {
    const v = verdict(name);
    expect(v.blockers.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
    expect(v.portable).toBe(true);
  });

  it("carries the LSTM template, whose Embedding reads token ids", () => {
    const lowered = lowerGraph(template("LSTM Text Classifier"));
    expect(blockers(lowered.diagnostics)).toEqual([]);
    expect(lowered.ops.map((o) => o.kind)).toContain("embedding");
  });

  it("carries the attention blocks of the Transformer and GPT templates, and says what their own sizes get wrong", () => {
    // The layers are portable now; what is left is the templates' own sizes (a D Model of 512 over 128 features, a Dense over steps), which the shape rules report as they would in the browser.
    const encoder = verdict("Transformer Encoder");
    expect(encoder.portable).toBe(false);
    expect(encoder.blockers.map((d) => d.code)).toEqual(["shape"]);
    expect(encoder.blockers[0].message).toMatch(/D Model is 512/);
    const decoder = verdict("GPT-style Decoder");
    expect(decoder.portable).toBe(false);
    expect(decoder.blockers[0].message).toMatch(/needs a flat input/);
    expect(lowerGraph(template("GPT-style Decoder")).ops.map((o) => o.kind)).toEqual(expect.arrayContaining(["embedding", "positionalencoding", "transformerencoder"]));
  });

  it("blocks the three Hugging Face templates on their Hugging Face blocks", () => {
    for (const name of ["Hugging Face text classifier", "Head on a text encoder", "Head on a picture encoder"]) {
      const v = verdict(name);
      expect(v.portable, name).toBe(false);
      expect(v.blockers.some((d) => /Hugging Face/.test(d.message)), name).toBe(true);
      // The one-neuron sigmoid head of the second template is fine in itself: it is not named among the blockers.
      expect(v.blockers.every((d) => d.code === "unsupported-layer" || d.code === "no-input"), name).toBe(true);
    }
  });

  it("blocks the GAN on its second Input", () => {
    const g = template("GAN");
    const v = verdict("GAN");
    expect(v.portable).toBe(false);
    expect(v.blockers).toMatchObject([{ code: "many-inputs", nodeId: g.nodes.filter((n) => n.type === "input")[1].id }]);
  });

  it("gives every verdict a reason", () => {
    for (const t of TEMPLATES) {
      const v = verdict(t.name);
      expect(v.portable, t.name).toBe(v.blockers.length === 0);
      for (const d of v.blockers) expect(d.message.length, `${t.name}: ${d.code}`).toBeGreaterThan(15);
    }
  });
});

describe("editing a portable design into a non-portable one", () => {
  it("flips the verdict on the very next evaluation, with the reason on the new node", () => {
    const before = template("Simple CNN (MNIST)");
    expect(portabilityOf(before).portable).toBe(true);
    // Put a Lambda layer between the Flatten and the first Dense, as someone would on the canvas.
    const flatten = before.nodes.find((n) => n.type === "flatten")!;
    const dense = before.connections.find((c) => c.fromNode === flatten.id)!;
    const after: ModelGraph = {
      nodes: [...before.nodes, { id: "lstm1", type: "lambda", x: 0, y: 0, config: getDefaultConfig("lambda") }],
      connections: before.connections.map((c) => (c === dense ? { ...c, fromNode: "lstm1" } : c)).concat({ id: "x", fromNode: flatten.id, fromPort: 0, toNode: "lstm1", toPort: 0 }),
    };
    const v = portabilityOf(after);
    expect(v.portable).toBe(false);
    expect(v.blockers).toHaveLength(1);
    expect(v.blockers[0]).toMatchObject({ nodeId: "lstm1", code: "unsupported-layer" });
    expect(v.blockers[0].message).toMatch(/Lambda/);
    // And back again.
    expect(portabilityOf({ nodes: before.nodes, connections: before.connections }).portable).toBe(true);
  });
});

describe("compiling a whole IR", () => {
  const cnn = () => headed(template("Simple CNN (MNIST)"));
  const digits = images(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].slice(0, 10), [28, 28, 1]);

  it("compiles the Simple CNN template to an IR that satisfies the schema, with its shapes, parameters and data", () => {
    const { ir, lowered } = mustCompile(compile(cnn(), digits, { training: { epochs: 3, batchSize: 64, shuffle: false } }));
    expect(irSchema.safeParse(ir).success).toBe(true);
    expect(ir.input).toEqual({ shape: [28, 28, 1], layout: "NHWC" });
    expect(ir.ops.map((o) => o.kind)).toEqual(["conv2d", "relu", "maxpool2d", "conv2d", "relu", "maxpool2d", "flatten", "dense", "relu", "dropout", "dense", "softmax"]);
    expect(ir.output).toEqual({ id: ir.ops.at(-1)!.id, kind: "probabilities" });
    expect(ir.parameters.map((p) => [p.name.split(".")[1], p.shape])).toEqual([
      ["weight", [32, 1, 3, 3]], ["bias", [32]], ["weight", [64, 32, 3, 3]], ["bias", [64]], ["weight", [128, 3136]], ["bias", [128]], ["weight", [10, 128]], ["bias", [10]],
    ]);
    const firstDense = ir.parameters.find((p) => p.shape[1] === 3136)!;
    expect(firstDense.tfjs).toEqual({ layer: expect.stringMatching(/^L_t\d$/), var: "kernel", perm: [1, 0], flattenFrom: { hwc: [7, 7, 64] } });
    expect(ir.parameters[0].tfjs).toMatchObject({ var: "kernel", perm: [3, 2, 0, 1] });
    expect(ir.training).toEqual({
      loss: { kind: "cross_entropy", from: "probabilities", labelSmoothing: 0 },
      optimizer: { kind: "adam", lr: 0.001, beta1: 0.9, beta2: 0.999, epsilon: 1e-7, weightDecay: 0 },
      epochs: 3, batchSize: 64, shuffle: false, seed: 1234, earlyStopping: null,
    });
    expect(ir.data).toEqual({
      task: "classification", features: { image: { column: "media_ref", shape: [28, 28, 1] } }, target: "label",
      classes: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"], split: { column: "__split" },
    });
    expect(ir.provenance).toEqual({ graphHash: HASH, compiler: "portable-ir@1" });
    // The IR's own shape inference gives the shapes the compiler saw.
    const shapes = inferIrShapes(ir);
    for (const [nodeId, shape] of lowered.nodeShapes) expect(shapes.get(lowered.opsOfNode.get(nodeId)?.at(-1) ?? "input"), nodeId).toEqual(shape);
  });

  it("compiles the ResNet Block template, which has no head, once it is given one", () => {
    let g = template("ResNet Block");
    g = withNode(g, { id: "gap", type: "global_avg_pool2d", config: {} }, ["t6"]);
    g = withNode(g, { id: "fc", type: "dense", config: { units: 3, activation: "softmax" } }, ["gap"]);
    g = headed(g);
    const { ir } = mustCompile(compile(g, images(["a", "b", "c"], [32, 32, 64]), { training: { earlyStoppingEnabled: true, earlyStoppingPatience: 4 } }));
    expect(ir.ops.map((o) => o.kind)).toEqual(["conv2d", "relu", "batchnorm", "conv2d", "batchnorm", "add", "relu", "globalavgpool2d", "dense", "softmax"]);
    expect(ir.ops.find((o) => o.kind === "add")!.inputs).toHaveLength(2);
    expect(ir.ops.find((o) => o.kind === "add")!.inputs).toContain("input");
    expect(ir.parameters.filter((p) => p.buffer).map((p) => p.name.split(".")[1])).toEqual(["running_mean", "running_var", "running_mean", "running_var"]);
    // An image dataset's per-batch loop has no validation rows to watch.
    expect(ir.training.earlyStopping).toEqual({ monitor: "loss", patience: 4 });
  });

  it("pins the class order as the browser sorts it: as strings", () => {
    const g = headed(chain(["input", { shape: "3" }], ["dense", { units: 3, activation: "softmax" }]));
    const { ir } = mustCompile(compile(g, tabular(3, ["2", "10", "1"])));
    expect(ir.data.classes).toEqual(["1", "10", "2"]);
    expect(ir.data.features).toEqual(["f0", "f1", "f2"]);
  });

  it("watches the validation loss for a table, and honours the settings it is given", () => {
    const g = headed(chain(["input", { shape: "3" }], ["dense", { units: 2, activation: "softmax" }]));
    const { ir } = mustCompile(compile(g, tabular(3, ["a", "b"]), { seed: 99, training: { epochs: 7.9, batchSize: 0, earlyStoppingEnabled: true, earlyStoppingPatience: 2 } }));
    expect(ir.training).toMatchObject({ epochs: 7, batchSize: 1, seed: 99, shuffle: true, earlyStopping: { monitor: "val_loss", patience: 2 } });
  });

  it("compiles a binary head (one sigmoid unit, binary cross-entropy) and a regression head", () => {
    const binary = withNode(chain(["input", { shape: "3" }], ["dense", { units: 1, activation: "sigmoid" }]), { id: "out", type: "output", config: { targetColumn: "label", taskType: "binary", lossFn: "binary_crossentropy" } }, ["n1"]);
    const b = mustCompile(compile(binary, tabular(3, ["no", "yes"]))).ir;
    expect(b.data).toMatchObject({ task: "binary", classes: ["no", "yes"] });
    expect(b.training.loss).toMatchObject({ kind: "bce", from: "probabilities" });
    expect(b.output.kind).toBe("probabilities");

    const regression = withNode(chain(["input", { shape: "3" }], ["dense", { units: 1, activation: "none" }]), { id: "out", type: "output", config: { targetColumn: "label", taskType: "regression", lossFn: "huber" } }, ["n1"]);
    const r = mustCompile(compile(regression, tabular(3, ["1.5", "2.5", "3.5"]))).ir;
    expect(r.data).toMatchObject({ task: "regression", classes: [] });
    expect(r.training.loss).toEqual({ kind: "huber", from: "values", labelSmoothing: 0 });
    expect(r.output.kind).toBe("values");
  });

  it("takes the optimizer from the canvas, the last one winning", () => {
    let g = headed(chain(["input", { shape: "3" }], ["dense", { units: 2, activation: "softmax" }]));
    g = withNode(g, { id: "o1", type: "sgd", config: { lr: 0.05, momentum: 0.8 } }, ["n1"]);
    g = withNode(g, { id: "o2", type: "adamw", config: { lr: 0.002, weight_decay: 0.05, betas: "0.8,0.99" } }, ["n1"]);
    expect(mustCompile(compile(g, tabular(3, ["a", "b"]))).ir.training.optimizer).toEqual({ kind: "adamw", lr: 0.002, beta1: 0.8, beta2: 0.99, epsilon: 1e-7, weightDecay: 0.05 });
    expect(mustCompile(compile(g.nodes.some((n) => n.id === "o2") ? { ...g, nodes: g.nodes.filter((n) => n.id !== "o2") } : g, tabular(3, ["a", "b"]))).ir.training.optimizer).toEqual({ kind: "sgd", lr: 0.05, momentum: 0.8, nesterov: false });
  });

  it("is deterministic, and its IR changes when the design does", () => {
    const g = cnn();
    const a = canonicalJson(mustCompile(compile(g, digits)).ir);
    expect(canonicalJson(mustCompile(compile(cnn(), digits)).ir)).toEqual(a);
    expect(canonicalJson(mustCompile(compile(configured(cnn(), "t8", { units: 9 }), images(["0", "1", "2", "3", "4", "5", "6", "7", "8"]))).ir)).not.toEqual(a);
  });

  describe("refuses, with the reason, when the data does not fit", () => {
    const mlp = () => headed(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["dense", { units: 2, activation: "softmax" }]));
    const why = (graph: ModelGraph, dataset: Parameters<typeof compile>[1]) => {
      const result = compile(graph, dataset);
      expect(result.ok).toBe(false);
      return blockers(result.ok ? [] : result.diagnostics);
    };

    it("without a dataset", () => expect(why(mlp(), null).map((d) => d.code)).toEqual(["no-dataset"]));
    it("without an Output head", () => expect(why(chain(["input", { shape: "3" }], ["dense", { units: 2, activation: "softmax" }]), tabular(3, ["a", "b"])).map((d) => d.code)).toEqual(["no-target"]));
    it("when the target is not a column", () => expect(why(headed(chain(["input", { shape: "3" }], ["dense", { units: 2, activation: "softmax" }]), "nope"), tabular(3, ["a", "b"])).map((d) => d.code)).toEqual(["target-missing"]));
    it("when the Input is not the number of feature columns", () => expect(why(mlp(), tabular(5, ["a", "b"])).map((d) => d.code)).toEqual(["input-data-mismatch"]));
    it("when an image-shaped input does not hold the table's columns (when it does, each row is reshaped)", () => {
      const g = headed(chain(["input", { shape: "3,3,1" }], ["flatten"], ["dense", { units: 2, activation: "softmax" }]));
      expect(why(g, tabular(8, ["a", "b"])).map((d) => d.code)).toEqual(["input-data-mismatch"]);
      expect(compile(g, tabular(9, ["a", "b"])).ok).toBe(true);
    });
    it("when the last layer has the wrong number of units", () => {
      const found = why(headed(chain(["input", { shape: "3" }], ["dense", { units: 5, activation: "softmax" }])), tabular(3, ["a", "b"]));
      expect(found.map((d) => d.code)).toEqual(["output-units"]);
      expect(found[0].message).toMatch(/5 units, but label needs 2/);
    });
    it("when the model does not end in softmax but the loss reads probabilities", () => {
      const found = why(headed(chain(["input", { shape: "3" }], ["dense", { units: 2, activation: "none" }])), tabular(3, ["a", "b"]));
      expect(found.map((d) => d.code)).toEqual(["loss-reads-probabilities"]);
      expect(found[0].message).toMatch(/softmax/);
    });
    it("when the model ends in a feature map", () => {
      const found = why(headed(chain(["input", { shape: "4,4,1" }], ["conv2d", { out_channels: 2, kernel_size: 1 }])), images(["a", "b"], [4, 4, 1]));
      expect(found.map((d) => d.code)).toContain("output-shape");
    });
    it("when the loss does not fit the task", () => {
      const g = chain(["input", { shape: "3" }], ["dense", { units: 2, activation: "softmax" }]);
      const bad = withNode(g, { id: "out", type: "output", config: { targetColumn: "label", taskType: "classification", lossFn: "mse" } }, ["n1"]);
      expect(why(bad, tabular(3, ["a", "b"])).map((d) => d.code)).toEqual(["loss-task-mismatch"]);
    });
    it("when a classification has one class", () => expect(why(mlp(), tabular(3, ["a"])).map((d) => d.code)).toContain("classes"));
    it("when the design itself is not portable, passing its diagnostics on", () => {
      const g = headed(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["lambda"], ["dense", { units: 2, activation: "softmax" }]));
      expect(why(g, tabular(3, ["a", "b"])).map((d) => [d.nodeId, d.code])).toEqual([["n2", "unsupported-layer"]]);
    });
  });
});

describe("agreement with the hand-written fixtures", () => {
  const FIXTURES = resolve(process.cwd(), "__tests__/fixtures/portable/v1");
  const read = (slug: string, file: string) => JSON.parse(readFileSync(resolve(FIXTURES, slug, "dlway/designs", slug, file), "utf8"));

  /** Op ids are the author's choice in a fixture and the node's in the compiler; compare the rest, naming each op by its node and kind. */
  const normalise = (ir: { ops: { id: string; nodeId?: string; kind: string; inputs: string[]; params: unknown }[]; parameters: { name: string; shape: number[]; dtype: string; buffer?: boolean; tfjs?: unknown }[] }) => {
    const name = new Map(ir.ops.map((o) => [o.id, `${o.nodeId}/${o.kind}`]));
    return {
      ops: ir.ops.map((o) => ({ op: name.get(o.id), nodeId: o.nodeId, inputs: o.inputs.map((i) => (i === "input" ? "input" : name.get(i))), params: o.params })),
      parameters: ir.parameters.map((p) => ({ ...p, name: `${name.get(p.name.split(".")[0])}.${p.name.split(".")[1]}` })),
    };
  };

  it("compiles the digits-cnn graph to the ops and parameter table the fixture lists", () => {
    const graph = read("digits-cnn", "graph.json");
    const lowered = lowerGraph(graph);
    expect(blockers(lowered.diagnostics)).toEqual([]);
    const compiled = normalise({ ops: lowered.ops, parameters: lowered.parameters });
    expect(compiled).toEqual(normalise(read("digits-cnn", "ir.json")));
  });

  it("compiles the iris-mlp graph to the whole fixture IR (data and training included)", () => {
    const graph = read("iris-mlp", "graph.json");
    const fixture = read("iris-mlp", "ir.json");
    const dataset = tabular(4, fixture.data.classes, "species");
    dataset.headers = [...fixture.data.features, "species"];
    dataset.records = fixture.data.classes.map((label: string, i: number) => Object.fromEntries(dataset.headers.map((h, k) => [h, k === dataset.headers.length - 1 ? label : i + k])));
    const { ir } = mustCompile(compile(graph, dataset, { designId: fixture.designId, graphHash: fixture.provenance.graphHash, training: graph.training, seed: fixture.training.seed }));
    expect(normalise(ir)).toEqual(normalise(fixture));
    expect(ir.input).toEqual(fixture.input);
    expect(ir.output.kind).toBe(fixture.output.kind);
    expect(ir.training).toEqual(fixture.training);
    expect(ir.data).toEqual(fixture.data);
  });

  it("compiles the digits-cnn graph, which reads an 8×8 image from a table's columns, now that the browser reshapes each row", () => {
    const graph = read("digits-cnn", "graph.json");
    const fixture = read("digits-cnn", "ir.json");
    const dataset = tabular(64, fixture.data.classes, "digit");
    dataset.headers = [...fixture.data.features, "digit"];
    dataset.records = fixture.data.classes.map((label: string, i: number) => Object.fromEntries(dataset.headers.map((h, k) => [h, k === dataset.headers.length - 1 ? label : (i + k) % 7])));
    const { ir } = mustCompile(compile(graph, dataset));
    expect(ir.input).toEqual(fixture.input);
    expect(ir.data.features).toEqual(fixture.data.features);
  });
});

describe("layers for token sequences (plan 19 L, groups 1 and 2)", () => {
  const text = (shape: string, ...more: Spec[]) => chain(["input", { shape }], ["embedding", { num_embeddings: 30, embedding_dim: 4 }], ...more);

  it("reads a vector of ids as a sequence of vectors, and says how its table is stored", () => {
    const lowered = lowerGraph(text("10", ["conv1d", { out_channels: 3, kernel_size: 3, padding: "same" }], ["max_pool1d", { kernel_size: 2 }], ["flatten"]));
    expect(blockers(lowered.diagnostics)).toEqual([]);
    expect(lowered.ops.map((o) => o.kind)).toEqual(["embedding", "conv1d", "relu", "maxpool1d", "flatten"]);
    expect(lowered.ops[0].params).toEqual({ vocab: 30, dim: 4 });
    expect(lowered.parameters.map((p) => [p.name, p.shape, p.tfjs])).toEqual([
      ["n1.weight", [30, 4], { layer: "L_n1", var: "embeddings" }],
      ["n2.weight", [3, 4, 3], { layer: "L_n2", var: "kernel", perm: [2, 1, 0] }],
      ["n2.bias", [3], { layer: "L_n2", var: "bias" }],
    ]);
    expect(lowered.output!.shape).toEqual([15]);
  });

  it("writes a 'same' Conv1D's padding out: the odd cell goes after, as TensorFlow does", () => {
    // 10 steps, a window of 4 and a stride of 3: 4 outputs need 13 cells, so 3 are added: one before and the odd one after.
    const lowered = lowerGraph(chain(["input", { shape: "10" }], ["embedding", { num_embeddings: 5, embedding_dim: 2 }], ["conv1d", { out_channels: 2, kernel_size: 4, stride: 3, padding: "same", activation: "none" }]));
    expect(blockers(lowered.diagnostics)).toEqual([]);
    expect(lowered.ops[1].params).toEqual({ filters: 2, kernel: 4, stride: 3, padding: { mode: "explicit", pads: [1, 2] }, dilation: 1, bias: true });
    expect(lowered.output!.shape).toEqual([4, 2]);
  });

  it("refuses an Embedding that does not read a flat vector, and a Conv1D that does not read a sequence", () => {
    const image = lowerGraph(chain(["input", { shape: "4,4,2" }], ["embedding", { num_embeddings: 5, embedding_dim: 2 }]));
    expect(blockers(image.diagnostics).map((d) => d.message)).toEqual([expect.stringMatching(/Embedding layer needs a flat vector of token ids/)]);
    const vector = lowerGraph(chain(["input", { shape: "6" }], ["conv1d", { out_channels: 2 }]));
    expect(blockers(vector.diagnostics).map((d) => d.message)).toEqual([expect.stringMatching(/needs a sequence/)]);
    const dropout = lowerGraph(chain(["input", { shape: "6" }], ["spatial_dropout1d"]));
    expect(blockers(dropout.diagnostics).map((d) => d.message)).toEqual([expect.stringMatching(/drops whole channels/)]);
  });

  it("notes an embedding that starts from other weights than the portable format does", () => {
    const g = text("6");
    const other = { ...g, nodes: g.nodes.map((n) => (n.type === "embedding" ? { ...n, config: { ...n.config, embeddingsInitializer: "randomNormal" } } : n)) };
    const lowered = lowerGraph(other);
    expect(lowered.diagnostics.filter((d) => d.severity === "note").map((d) => d.code)).toEqual(["initializer"]);
  });

  it("freezes nothing quietly: a frozen Embedding is a blocker, like any frozen layer", () => {
    const g = text("6");
    const frozen = { ...g, nodes: g.nodes.map((n) => (n.type === "embedding" ? { ...n, config: { ...n.config, trainable: "false" } } : n)) };
    expect(blockers(lowerGraph(frozen).diagnostics).map((d) => d.code)).toEqual(["frozen-layer"]);
  });
});
