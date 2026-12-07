// The graphs of the layers the browser has no TF.js layer for (plan 19 L, groups 4 to 6), shared by the PyTorch test and the "every op is covered" test.

import type { ModelGraph } from "@/components/studio/builder/types";
import { chain, withNode } from "./graphs";

/** Two branches off one layer, joined by a merge layer. */
function joined(head: ModelGraph, type: string, left: Record<string, string | number> = {}, right: Record<string, string | number> = {}): ModelGraph {
  const last = head.nodes[head.nodes.length - 1].id;
  let graph = withNode(head, { id: "l", type: "dense", config: { units: 4, activation: "none", ...left } }, [last]);
  graph = withNode(graph, { id: "r", type: "dense", config: { units: 4, activation: "none", ...right } }, [last]);
  return withNode(graph, { id: "m", type: type, config: {} }, ["l", "r"]);
}

export const PYTORCH_ONLY_GRAPHS: [name: string, graph: ModelGraph][] = [
  ["Mish, Subtract and the normalisations over a vector: RMSNorm, GroupNorm", (() => {
    const g = chain(["input", { shape: "8" }], ["dense", { units: 4, activation: "none" }], ["rms_norm", { normalized_shape: "4" }], ["group_norm", { num_groups: 2, num_channels: 4 }]);
    return withNode(joined(g, "subtract"), { id: "act", type: "mish", config: {} }, ["m"]);
  })()],
  ["GroupNorm, InstanceNorm and AdaptiveAvgPool2D over a feature map", chain(
    ["input", { shape: "6,6,4" }], ["conv2d", { out_channels: 4, kernel_size: 3, padding: "same" }], ["group_norm", { num_groups: 2, num_channels: 4 }], ["instance_norm", { num_features: 4 }],
    ["adaptive_avg_pool2d", { output_size: "2,4" }], ["flatten"], ["dense", { units: 3, activation: "softmax" }],
  )],
  ["Permute, RepeatVector, TimeDistributed, over sequences", chain(
    ["input", { shape: "5,3" }], ["permute", { dims: "0,2,1" }], ["time_distributed", { units: 4 }], ["permute", { dims: "2,1" }], ["flatten"], ["repeat_vector", { n: 2 }], ["time_distributed", { units: 3 }],
    ["flatten"], ["dense", { units: 2, activation: "softmax" }],
  )],
  ["Conv1DTranspose with a stride, and a Bidirectional GRU", chain(
    ["input", { shape: "5,3" }], ["conv1d_transpose", { out_channels: 4, kernel_size: 3, stride: 2 }], ["conv1d_transpose", { out_channels: 2, kernel_size: 2, stride: 3 }],
    ["bidirectional", { hidden_size: 3, rnn_type: "gru" }], ["dense", { units: 2, activation: "softmax" }],
  )],
  ["PositionalEncoding, a TransformerEncoder of two layers, FeedForward", chain(
    ["input", { shape: "6,4" }], ["positional_encoding", { max_len: 16, d_model: 4 }], ["transformer_encoder", { d_model: 4, nhead: 2, num_layers: 2, dim_feedforward: 8, dropout: 0.1 }],
    ["feed_forward", { d_model: 4, d_ff: 6, activation: "gelu", dropout: 0.1 }], ["flatten"], ["dense", { units: 3, activation: "softmax" }],
  )],
  ["CrossAttention and a TransformerDecoder over two sequences", (() => {
    let g = chain(["input", { shape: "5,4" }], ["time_distributed", { units: 4 }]);
    g = withNode(g, { id: "memory", type: "time_distributed", config: { units: 4 } }, ["n0"]);
    g = withNode(g, { id: "cross", type: "cross_attention", config: { embed_dim: 4, num_heads: 2 } }, ["n1", "memory"]);
    g = withNode(g, { id: "dec", type: "transformer_decoder", config: { d_model: 4, nhead: 2, num_layers: 1, dim_feedforward: 6, dropout: 0.1 } }, ["cross", "memory"]);
    g = withNode(g, { id: "flat", type: "flatten", config: {} }, ["dec"]);
    return withNode(g, { id: "head", type: "dense", config: { units: 2, activation: "softmax" } }, ["flat"]);
  })()],
];
