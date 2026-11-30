// TensorFlow.js as the judge. Builds the layer the code generator writes for a node, on a symbolic input of a given shape, and says what shape it makes, how many
// weights it holds, and whether it refuses. The shape engine's rules are held to this, so "we believe TF.js does X" is a test that fails when it does not.

import * as tf from "@tensorflow/tfjs";
import { ATTENTION_HELPER, tfLayers, topoSort } from "@/components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, ModelGraph } from "@/components/studio/builder/types";

export interface Verdict {
  ok: boolean;
  shape?: (number | null)[];
  params?: number;
  trainable?: number;
  error?: string;
}

const NOT_LAYERS = new Set(["input", "output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box"]);

/** The layers of a node as TF.js builds them (a stacked recurrent node is several). */
export function layersOf(node: BuilderNodeData): tf.layers.Layer[] {
  return tfLayers(node, false).map((text) => new Function("tf", `${ATTENTION_HELPER}
return ${text};`)(tf) as tf.layers.Layer);
}

/** The shape a layer (or a node's stack of layers) gives for one input of this shape, or its refusal. `inputs` are shapes without the batch axis. */
export function judge(node: BuilderNodeData, inputs: number[][]): Verdict {
  try {
    const symbolic = inputs.map((shape) => tf.input({ shape }));
    const layers = layersOf(node);
    let value: tf.SymbolicTensor | tf.SymbolicTensor[] = inputs.length > 1 ? symbolic : symbolic[0];
    for (const layer of layers) value = layer.apply(value) as tf.SymbolicTensor;
    const out = value as tf.SymbolicTensor;
    const params = layers.reduce((sum, layer) => sum + layer.countParams(), 0);
    const trainable = layers.reduce((sum, layer) => sum + layer.trainableWeights.reduce((n, w) => n + (w.shape as number[]).reduce((a, b) => a * b, 1), 0), 0);
    return { ok: true, shape: (out.shape as (number | null)[]).slice(1), params, trainable };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** The whole model of a graph, built the way the generator builds it (a chain or a branch, one layer per node), with its per-node output shapes. */
export function buildGraph(graph: ModelGraph, inputShape: number[]): { shapes: Map<string, (number | null)[]>; params: Map<string, number>; error?: string } {
  const shapes = new Map<string, (number | null)[]>();
  const params = new Map<string, number>();
  try {
    const inputNode = graph.nodes.find((n) => n.type === "input")!;
    const symbolic = new Map<string, tf.SymbolicTensor>([[inputNode.id, tf.input({ shape: inputShape })]]);
    shapes.set(inputNode.id, inputShape);
    for (const node of topoSort(graph.nodes, graph.connections)) {
      if (NOT_LAYERS.has(node.type)) continue;
      const sources = graph.connections.filter((c) => c.toNode === node.id).sort((a, b) => a.toPort - b.toPort).map((c) => symbolic.get(c.fromNode)!);
      const layers = layersOf(node);
      let value: tf.SymbolicTensor | tf.SymbolicTensor[] = sources.length > 1 ? sources : sources[0];
      for (const layer of layers) value = layer.apply(value) as tf.SymbolicTensor;
      symbolic.set(node.id, value as tf.SymbolicTensor);
      const made = ((value as tf.SymbolicTensor).shape as (number | null)[]).slice(1);
      shapes.set(node.id, made);
      // TF.js builds a layer whose window does not fit and gives it an empty size; the first batch would fail. That is a refusal.
      if (made.some((d) => d !== null && d <= 0)) return { shapes, params, error: `${node.type} gets an empty size (${made.join("×")})` };
      params.set(node.id, layers.reduce((sum, layer) => sum + layer.countParams(), 0));
    }
    return { shapes, params };
  } catch (error) {
    return { shapes, params, error: error instanceof Error ? error.message : String(error) };
  }
}
