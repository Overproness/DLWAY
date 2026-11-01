// Small canvas graphs and datasets for the portable-IR tests.

import { getDefaultConfig } from "@/components/studio/builder/layerRegistry";
import { instantiateTemplate, TEMPLATES } from "@/components/studio/builder/templates";
import type { BuilderNodeData, Connection, ModelGraph, SharedDataset } from "@/components/studio/builder/types";

export type Spec = readonly [type: string, config?: Record<string, string | number>];

/** A straight chain of layers, each with the registry's default settings under the config given. */
export function chain(...specs: Spec[]): ModelGraph {
  const nodes: BuilderNodeData[] = specs.map(([type, config], i) => ({ id: `n${i}`, type, x: 0, y: i * 100, config: { ...getDefaultConfig(type), ...config } }));
  const connections: Connection[] = nodes.slice(1).map((node, i) => ({ id: `c${i}`, fromNode: nodes[i].id, fromPort: 0, toNode: node.id, toPort: 0 }));
  return { nodes, connections };
}

/** Adds a node and the edges into it, by node id. Returns a new graph. */
export function withNode(graph: ModelGraph, node: Omit<BuilderNodeData, "x" | "y"> & Partial<Pick<BuilderNodeData, "x" | "y">>, from: string[]): ModelGraph {
  return {
    nodes: [...graph.nodes, { x: 0, y: 0, ...node, config: { ...getDefaultConfig(node.type), ...node.config } }],
    connections: [...graph.connections, ...from.map((source, port) => ({ id: `c_${node.id}_${port}`, fromNode: source, fromPort: 0, toNode: node.id, toPort: port }))],
  };
}

export function template(name: string): ModelGraph {
  const found = TEMPLATES.find((t) => t.name === name);
  if (!found) throw new Error(`no template called ${name}`);
  const { nodes, connections } = instantiateTemplate(found);
  // Template ids carry Date.now(); a fixed id keeps op ids (which come from node ids) the same from run to run.
  const rename = new Map(nodes.map((n, i) => [n.id, `t${i}`]));
  return {
    nodes: nodes.map((n) => ({ ...n, id: rename.get(n.id)! })),
    connections: connections.map((c) => ({ ...c, fromNode: rename.get(c.fromNode)!, toNode: rename.get(c.toNode)! })),
  };
}

/** The graph with one node's settings changed. */
export function configured(graph: ModelGraph, id: string, config: Record<string, string | number>): ModelGraph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, config: { ...n.config, ...config } } : n)) };
}

/** A tabular dataset: `features` numeric columns and a label column holding `labels`, one row per label (so the class set is exactly `labels`). */
export function tabular(features: number, labels: string[], target = "label"): SharedDataset {
  const headers = [...Array.from({ length: features }, (_, i) => `f${i}`), target];
  const records = labels.map((label, row) => Object.fromEntries(headers.map((h, i) => [h, h === target ? label : row + i])));
  return { name: "table", headers, rows: records.map((r) => headers.map((h) => r[h])), records };
}

/** An image-folder dataset in the shape DataHub writes: sample_id, media_ref, width, height, label. */
export function images(labels: string[], shape: [number, number, number] = [28, 28, 1]): SharedDataset {
  const headers = ["sample_id", "media_ref", "width", "height", "label"];
  const records = labels.map((label, row) => ({ sample_id: `s${row}`, media_ref: `m${row}`, width: shape[1], height: shape[0], label }));
  return { name: "pictures", headers, rows: records.map((r) => headers.map((h) => r[h as keyof typeof r])), records, modelMeta: { imageShape: shape } };
}

/** The settings of an Output head that classifies the column `target`. */
export const classificationHead = (target = "label"): Record<string, string | number> => ({ name: target, targetColumn: target, taskType: "classification", lossFn: "categorical_crossentropy" });
