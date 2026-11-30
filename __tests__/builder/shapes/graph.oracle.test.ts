// The engine on whole graphs against TensorFlow.js: the templates, and a few hundred seeded random chains and branches. Each node's shape and weight count must be
// what the real library builds from the code the generator writes, and a graph TF.js cannot build must carry an error.

import { describe, expect, it } from "vitest";
import { getDefaultConfig } from "@/components/studio/builder/layerRegistry";
import { inferGraphShapes } from "@/components/studio/builder/shapes";
import { instantiateTemplate, TEMPLATES } from "@/components/studio/builder/templates";
import { isHubGraph } from "@/components/studio/builder/hubGraph";
import type { BuilderNodeData, Connection, ModelGraph } from "@/components/studio/builder/types";
import { buildGraph } from "./oracle";

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOT_LAYERS = new Set(["input", "output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box"]);

/** The graph with every weight initialiser cheap: the oracle only reads shapes, and an orthogonal initialiser on a recurrent kernel takes seconds. */
function cheap(graph: ModelGraph): ModelGraph {
  const zeros = Object.fromEntries(["kernelInitializer", "recurrentInitializer", "biasInitializer", "embeddingsInitializer", "depthwiseInitializer", "pointwiseInitializer"].map((key) => [key, "zeros"]));
  return { ...graph, nodes: graph.nodes.map((node) => ({ ...node, config: { ...node.config, ...zeros } })) };
}

/** Compares the engine with TF.js on a graph. Returns what disagrees. */
function disagreements(graph: ModelGraph, inputShape: number[]): string[] {
  const report = inferGraphShapes(graph);
  const truth = buildGraph(graph, inputShape);
  const errors = report.issues.filter((issue) => issue.severity === "error");
  const problems: string[] = [];
  if (truth.error) {
    if (errors.length === 0) problems.push(`TF.js cannot build it (${truth.error}) but the engine reports no error`);
    return problems;
  }
  if (errors.length > 0) problems.push(`TF.js builds it but the engine reports: ${errors.map((e) => e.message).join(" | ")}`);
  for (const node of graph.nodes) {
    if (NOT_LAYERS.has(node.type)) continue;
    const mine = report.nodes.get(node.id);
    const shape = truth.shapes.get(node.id);
    if (!mine || mine.output === null) {
      if (errors.length === 0) problems.push(`${node.type} ${node.id}: the engine has no shape`);
      continue;
    }
    // A size TF.js leaves open (a Reshape's -1 until data arrives) is open in the engine too.
    if (JSON.stringify(mine.output) !== JSON.stringify(shape)) problems.push(`${node.type} ${node.id}: ${JSON.stringify(mine.output)} but TF.js ${JSON.stringify(shape)}`);
    if (mine.params !== truth.params.get(node.id)) problems.push(`${node.type} ${node.id}: ${mine.params} weights but TF.js ${truth.params.get(node.id)}`);
  }
  return problems;
}

describe("the templates", () => {
  for (const template of TEMPLATES) {
    it(`${template.name}`, () => {
      const { nodes, connections } = instantiateTemplate(template);
      const graph = { nodes, connections };
      if (isHubGraph(nodes)) {
        expect(inferGraphShapes(graph).unchecked).toBe("hub");
        return;
      }
      const inputs = nodes.filter((n) => n.type === "input");
      const skipped = nodes.filter((n) => inferGraphShapes(graph).nodes.get(n.id)?.build === "skipped");
      if (skipped.length > 0) {
        // The browser cannot build these. The engine says so, with an error that blocks training, and TF.js's code generator has no layer for them either.
        const report = inferGraphShapes(graph);
        expect(report.issues.filter((i) => i.code === "E8" && i.severity === "error").map((i) => i.nodeId).sort()).toEqual(skipped.map((n) => n.id).sort());
        return;
      }
      if (inputs.length !== 1) {
        // Two inputs (the GAN's generator and discriminator): the generator refuses to build one model from two graphs, and each half is checked on its own.
        return;
      }
      const shape = String(inputs[0].config.shape).split(",").map(Number);
      expect(disagreements(cheap(graph), shape)).toEqual([]);
    });
  }

  it("shows the shapes of the demo CNN: 28×28×1 down to 10 classes, with 3,136 numbers entering the first Dense", () => {
    const cnn = TEMPLATES.find((t) => t.name === "Simple CNN (MNIST)")!;
    const { nodes, connections } = instantiateTemplate(cnn);
    const report = inferGraphShapes({ nodes, connections });
    const shapeOf = (index: number) => report.nodes.get(nodes[index].id)!.output;
    expect(shapeOf(1)).toEqual([28, 28, 32]);
    expect(shapeOf(2)).toEqual([14, 14, 32]);
    expect(shapeOf(4)).toEqual([7, 7, 64]);
    expect(shapeOf(5)).toEqual([3136]);
    expect(report.nodes.get(nodes[6].id)!.params).toBe(3136 * 128 + 128);
    expect(shapeOf(8)).toEqual([10]);
    expect(report.issues).toEqual([]);
  });
});

describe("random chains and branches", () => {
  const pick = <T,>(random: () => number, items: readonly T[]): T => items[Math.floor(random() * items.length)];

  function randomGraph(seed: number): { graph: ModelGraph; inputShape: number[] } {
    const random = seeded(seed);
    const inputShape = pick(random, [[8], [12], [6, 3], [8, 8, 3], [16, 16, 1], [5, 5, 2], [10, 4]]);
    const nodes: BuilderNodeData[] = [{ id: "in", type: "input", x: 0, y: 0, config: { ...getDefaultConfig("input"), shape: inputShape.join(",") } }];
    const connections: Connection[] = [];
    const tensors: string[] = ["in"];
    const shapesNow = new Map<string, number[]>([["in", inputShape]]);
    const add = (type: string, config: Record<string, string | number>, from: string[]) => {
      const id = `n${nodes.length}`;
      nodes.push({ id, type, x: 0, y: nodes.length * 100, config: { ...getDefaultConfig(type), ...config } });
      from.forEach((source, port) => connections.push({ id: `c${connections.length}`, fromNode: source, fromPort: 0, toNode: id, toPort: port }));
      return id;
    };
    const steps = 3 + Math.floor(random() * 6);
    for (let step = 0; step < steps; step++) {
      const last = tensors[tensors.length - 1];
      const here = (inferGraphShapes({ nodes, connections }).nodes.get(last)?.output ?? shapesNow.get(last) ?? inputShape).map((d) => d ?? 1);
      const rank = here.length;
      // Mostly layers that suit the tensor at hand, so a good share of the graphs build; a few anything, so a good share do not.
      const ALL = ["dense", "conv2d", "conv1d", "max_pool2d", "avg_pool2d", "flatten", "global_avg_pool2d", "batch_norm", "layer_norm", "dropout", "relu", "lstm", "reshape", "merge", "separable_conv2d", "max_pool1d"] as const;
      const SUIT = { 1: ["dense", "dense", "batch_norm", "layer_norm", "dropout", "relu", "reshape", "merge"], 2: ["conv1d", "max_pool1d", "lstm", "flatten", "dense", "relu", "batch_norm", "merge"], 3: ["conv2d", "conv2d", "max_pool2d", "avg_pool2d", "separable_conv2d", "global_avg_pool2d", "flatten", "batch_norm", "dropout", "merge"] } as const;
      const suited = SUIT[rank as 1 | 2 | 3];
      const choice = random() < 0.15 || !suited ? pick(random, ALL) : pick(random, suited);
      let id: string;
      switch (choice) {
        case "dense":
          id = add("dense", { units: pick(random, [1, 3, 8, 16]), activation: pick(random, ["relu", "none"]) }, [last]);
          break;
        case "conv2d":
        case "separable_conv2d":
          id = add(choice, { out_channels: pick(random, [1, 4, 8]), kernel_size: pick(random, [1, 3, 5]), stride: pick(random, [1, 2]), padding: pick(random, ["same", "valid"]), activation: "relu" }, [last]);
          break;
        case "conv1d":
          id = add("conv1d", { out_channels: pick(random, [2, 4]), kernel_size: pick(random, [1, 3]), stride: pick(random, [1, 2]), padding: pick(random, ["same", "valid"]) }, [last]);
          break;
        case "max_pool2d":
        case "avg_pool2d":
        case "max_pool1d":
          id = add(choice, { kernel_size: pick(random, [1, 2, 3]), stride: pick(random, [0, 1, 2]) }, [last]);
          break;
        case "lstm":
          id = add("lstm", { hidden_size: pick(random, [2, 5]), num_layers: pick(random, [1, 2]), bidirectional: pick(random, ["false", "true"]), return_sequences: pick(random, ["false", "true"]) }, [last]);
          break;
        case "reshape": {
          const total = here.reduce((a, b) => a * b, 1);
          id = add("reshape", { shape: pick(random, [`${total}`, `${total},1`, `1,${total}`, `-1,1`]) }, [last]);
          break;
        }
        case "merge": {
          // A second path: a layer on the same input that keeps the shape, then Add or Concatenate over both.
          const side = add(rank === 3 ? "conv2d" : "dense", rank === 3 ? { out_channels: pick(random, [here[2], here[2], 2]), kernel_size: 1, activation: "none" } : { units: pick(random, [here[rank - 1], here[rank - 1], 3]), activation: "none" }, [last]);
          id = add(pick(random, ["add", "concatenate"] as const), { axis: -1 }, [last, side]);
          break;
        }
        default:
          id = add(choice, {}, [last]);
      }
      tensors.push(id);
      shapesNow.set(id, here);
    }
    add("output", { name: "y", targetColumn: "y", taskType: "regression" }, [tensors[tensors.length - 1]]);
    return { graph: { nodes, connections }, inputShape };
  }

  it("agree with TF.js on 250 graphs: every shape, every weight count, and whether the model builds at all", () => {
    let built = 0;
    let refused = 0;
    const failures: string[] = [];
    for (let seed = 1; seed <= 250; seed++) {
      const { graph, inputShape } = randomGraph(seed);
      const problems = disagreements(graph, inputShape);
      if (buildGraph(graph, inputShape).error) refused++;
      else built++;
      if (problems.length) failures.push(`seed ${seed}: ${problems.join("; ")}`);
    }
    expect(failures.slice(0, 5)).toEqual([]);
    // The generator makes both kinds, so neither half of the claim goes untested.
    expect(built).toBeGreaterThan(40);
    expect(refused).toBeGreaterThan(40);
  });
});
