// Generates PyTorch code from the node graph

import type { BuilderNodeData, Connection } from "./BuilderCanvas";
import { getLayerDef } from "./layerRegistry";

function topoSort(nodes: BuilderNodeData[], connections: Connection[]): BuilderNodeData[] {
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const c of connections) {
    adj.get(c.fromNode)?.push(c.toNode);
    inDeg.set(c.toNode, (inDeg.get(c.toNode) || 0) + 1);
  }
  const queue = nodes.filter(n => (inDeg.get(n.id) || 0) === 0).map(n => n.id);
  const order: string[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const next of adj.get(cur) || []) {
      const d = (inDeg.get(next) || 1) - 1;
      inDeg.set(next, d);
      if (d === 0) queue.push(next);
    }
  }
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  return order.map(id => nodeMap.get(id)!).filter(Boolean);
}

function varName(node: BuilderNodeData, idx: number): string {
  return `x_${node.type}_${idx}`;
}

function layerName(node: BuilderNodeData, idx: number): string {
  return `self.${node.type}_${idx}`;
}

// Maps our shared initializer option values (layerRegistry.ts's kernelInitField()/
// biasInitField() — same identifiers TF.js uses) to torch.nn.init function names, so a choice
// made once in the Properties panel produces equivalent behavior in both generated targets.
const TORCH_INIT_FN: Record<string, string> = {
  glorotUniform: "xavier_uniform_",
  glorotNormal: "xavier_normal_",
  heUniform: "kaiming_uniform_",
  heNormal: "kaiming_normal_",
  leCunUniform: "uniform_",
  leCunNormal: "normal_",
  randomNormal: "normal_",
  randomUniform: "uniform_",
  zeros: "zeros_",
  ones: "ones_",
  orthogonal: "orthogonal_",
};
/** Emits `nn.init.<fn>_(self.X_i.<param>)` lines for whichever initializer fields this layer type
 *  declares (see layerRegistry.ts) — a no-op (empty array) for layers with no weights. */
function initLines(node: BuilderNodeData, idx: number, pairs: [string, string][]): string[] {
  const name = layerName(node, idx);
  return pairs
    .filter(([configKey]) => node.config[configKey] !== undefined)
    .map(([configKey, param]) => {
      const fn = TORCH_INIT_FN[String(node.config[configKey])] || "xavier_uniform_";
      return `        nn.init.${fn}(${name}.${param})`;
    });
}

function pyLayer(node: BuilderNodeData, idx: number): string {
  const c = node.config;
  switch (node.type) {
    case "dense": return `nn.Linear(in_features, ${c.units})  # + ${c.activation}`;
    case "conv2d": return `nn.Conv2d(in_channels, ${c.out_channels}, kernel_size=${c.kernel_size}, stride=${c.stride}, padding="${c.padding}")`;
    case "conv1d": return `nn.Conv1d(in_channels, ${c.out_channels}, kernel_size=${c.kernel_size}, stride=${c.stride}, padding="${c.padding}")`;
    case "conv3d": return `nn.Conv3d(in_channels, ${c.out_channels}, kernel_size=${c.kernel_size}, stride=${c.stride}, padding="${c.padding}")`;
    case "conv2d_transpose": return `nn.ConvTranspose2d(in_channels, ${c.out_channels}, kernel_size=${c.kernel_size}, stride=${c.stride}, padding="${c.padding}")`;
    case "conv1d_transpose": return `nn.ConvTranspose1d(in_channels, ${c.out_channels}, kernel_size=${c.kernel_size}, stride=${c.stride})`;
    case "depthwise_conv2d": return `nn.Conv2d(in_channels, in_channels, kernel_size=${c.kernel_size}, stride=${c.stride}, padding="${c.padding}", groups=in_channels)`;
    case "separable_conv2d": return `nn.Sequential(nn.Conv2d(in_channels, in_channels, ${c.kernel_size}, padding="${c.padding}", groups=in_channels), nn.Conv2d(in_channels, ${c.out_channels}, 1))`;
    case "lstm": return `nn.LSTM(input_size, ${c.hidden_size}, num_layers=${c.num_layers}, bidirectional=${c.bidirectional === "true" ? "True" : "False"}, dropout=${c.dropout}, batch_first=True)`;
    case "gru": return `nn.GRU(input_size, ${c.hidden_size}, num_layers=${c.num_layers}, bidirectional=${c.bidirectional === "true" ? "True" : "False"}, batch_first=True)`;
    case "simple_rnn": return `nn.RNN(input_size, ${c.hidden_size}, num_layers=${c.num_layers}, batch_first=True)`;
    case "embedding": return `nn.Embedding(${c.num_embeddings}, ${c.embedding_dim})`;
    case "flatten": return `nn.Flatten()`;
    case "reshape": return `# Reshape to (${c.shape})`;
    case "dropout": return `nn.Dropout(p=${c.p})`;
    case "spatial_dropout1d": return `nn.Dropout(p=${c.p})  # SpatialDropout1D`;
    case "spatial_dropout2d": return `nn.Dropout2d(p=${c.p})`;
    case "alpha_dropout": return `nn.AlphaDropout(p=${c.p})`;
    case "batch_norm": return `nn.BatchNorm2d(${c.num_features}, momentum=${c.momentum})`;
    case "layer_norm": return `nn.LayerNorm(${c.normalized_shape})`;
    case "group_norm": return `nn.GroupNorm(${c.num_groups}, ${c.num_channels})`;
    case "instance_norm": return `nn.InstanceNorm2d(${c.num_features})`;
    case "rms_norm": return `RMSNorm(${c.normalized_shape})`;
    case "max_pool1d": return `nn.MaxPool1d(kernel_size=${c.kernel_size}, stride=${c.stride})`;
    case "max_pool2d": return `nn.MaxPool2d(kernel_size=${c.kernel_size}, stride=${c.stride})`;
    case "avg_pool1d": return `nn.AvgPool1d(kernel_size=${c.kernel_size})`;
    case "avg_pool2d": return `nn.AvgPool2d(kernel_size=${c.kernel_size})`;
    case "global_avg_pool2d": return `nn.AdaptiveAvgPool2d(1)`;
    case "global_max_pool2d": return `nn.AdaptiveMaxPool2d(1)`;
    case "adaptive_avg_pool2d": return `nn.AdaptiveAvgPool2d((${c.output_size}))`;
    case "relu": return `nn.ReLU(inplace=True)`;
    case "leaky_relu": return `nn.LeakyReLU(negative_slope=${c.negative_slope}, inplace=True)`;
    case "gelu": return `nn.GELU()`;
    case "silu": return `nn.SiLU(inplace=True)`;
    case "softmax": return `nn.Softmax(dim=${c.dim})`;
    case "sigmoid": return `nn.Sigmoid()`;
    case "tanh_act": return `nn.Tanh()`;
    case "mish": return `nn.Mish(inplace=True)`;
    case "multi_head_attention": return `nn.MultiheadAttention(embed_dim=${c.embed_dim}, num_heads=${c.num_heads}, dropout=${c.dropout})`;
    case "self_attention": return `nn.MultiheadAttention(embed_dim=${c.embed_dim}, num_heads=${c.num_heads})`;
    case "positional_encoding": return `PositionalEncoding(d_model=${c.d_model}, max_len=${c.max_len})`;
    case "transformer_encoder": return `nn.TransformerEncoder(nn.TransformerEncoderLayer(d_model=${c.d_model}, nhead=${c.nhead}, dim_feedforward=${c.dim_feedforward}, dropout=${c.dropout}), num_layers=${c.num_layers})`;
    case "transformer_decoder": return `nn.TransformerDecoder(nn.TransformerDecoderLayer(d_model=${c.d_model}, nhead=${c.nhead}, dim_feedforward=${c.dim_feedforward}, dropout=${c.dropout}), num_layers=${c.num_layers})`;
    case "feed_forward": return `nn.Sequential(nn.Linear(${c.d_model}, ${c.d_ff}), nn.GELU(), nn.Dropout(${c.dropout}), nn.Linear(${c.d_ff}, ${c.d_model}))`;
    case "repeat_vector": return `# RepeatVector(${c.n})`;
    case "permute": return `# Permute(${c.dims})`;
    default: return `# ${node.type}`;
  }
}

function activationCode(act: string): string {
  switch (act) {
    case "relu": return "F.relu";
    case "leaky_relu": return "F.leaky_relu";
    case "gelu": return "F.gelu";
    case "silu": return "F.silu";
    case "sigmoid": return "torch.sigmoid";
    case "tanh": return "torch.tanh";
    case "softmax": return "F.softmax";
    case "mish": return "F.mish";
    default: return "";
  }
}

export function generatePyTorchCode(nodes: BuilderNodeData[], connections: Connection[]): string {
  const sorted = topoSort(nodes, connections);
  
  // Filter out non-module nodes
  const skipTypes = new Set(["input", "output", "comment", "group_box", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop"]);
  const moduleNodes = sorted.filter(n => !skipTypes.has(n.type));
  const inputNodes = sorted.filter(n => n.type === "input");
  const lossNodes = sorted.filter(n => ["cross_entropy", "mse_loss", "bce_loss"].includes(n.type));
  const optimNodes = sorted.filter(n => ["adam", "adamw", "sgd", "rmsprop"].includes(n.type));

  const lines: string[] = [];
  lines.push("import torch");
  lines.push("import torch.nn as nn");
  lines.push("import torch.nn.functional as F");
  lines.push("");
  lines.push("");
  lines.push("class GeneratedModel(nn.Module):");
  lines.push("    def __init__(self):");
  lines.push("        super(GeneratedModel, self).__init__()");

  if (moduleNodes.length === 0) {
    lines.push("        pass");
  }

  // Which torch parameter names a layer's declared initializer fields (layerRegistry.ts) map
  // onto — separable_conv2d is deliberately absent: it generates a two-module nn.Sequential with
  // no single `.weight` attribute to initialize.
  const INIT_PARAM_MAP: Record<string, [string, string][]> = {
    dense: [["kernelInitializer", "weight"], ["biasInitializer", "bias"]],
    conv1d: [["kernelInitializer", "weight"], ["biasInitializer", "bias"]],
    conv2d: [["kernelInitializer", "weight"], ["biasInitializer", "bias"]],
    conv3d: [["kernelInitializer", "weight"], ["biasInitializer", "bias"]],
    conv1d_transpose: [["kernelInitializer", "weight"], ["biasInitializer", "bias"]],
    conv2d_transpose: [["kernelInitializer", "weight"], ["biasInitializer", "bias"]],
    depthwise_conv2d: [["depthwiseInitializer", "weight"], ["biasInitializer", "bias"]],
    lstm: [["kernelInitializer", "weight_ih_l0"], ["recurrentInitializer", "weight_hh_l0"], ["biasInitializer", "bias_ih_l0"]],
    gru: [["kernelInitializer", "weight_ih_l0"], ["recurrentInitializer", "weight_hh_l0"], ["biasInitializer", "bias_ih_l0"]],
    simple_rnn: [["kernelInitializer", "weight_ih_l0"], ["recurrentInitializer", "weight_hh_l0"], ["biasInitializer", "bias_ih_l0"]],
    embedding: [["embeddingsInitializer", "weight"]],
  };

  moduleNodes.forEach((node, i) => {
    const layer = pyLayer(node, i);
    lines.push(`        ${layerName(node, i)} = ${layer}`);
    const pairs = INIT_PARAM_MAP[node.type];
    if (pairs) lines.push(...initLines(node, i, pairs));
  });

  lines.push("");
  lines.push(`    def forward(self, ${inputNodes.map((_, i) => `x${i > 0 ? i : ""}`).join(", ") || "x"}):`);

  if (moduleNodes.length === 0) {
    lines.push(`        return ${inputNodes.length > 0 ? "x" : "None"}`);
  } else {
    let lastVar = inputNodes.length > 0 ? "x" : "x";
    moduleNodes.forEach((node, i) => {
      const curVar = i === moduleNodes.length - 1 ? "out" : `x`;
      const def = getLayerDef(node.type);
      const act = node.config.activation as string;
      
      if (node.type === "reshape") {
        lines.push(`        ${curVar} = ${lastVar}.view(${lastVar}.size(0), ${node.config.shape})`);
      } else if (node.type === "permute") {
        lines.push(`        ${curVar} = ${lastVar}.permute(${node.config.dims})`);
      } else if (node.type === "add" || node.type === "multiply" || node.type === "average" || node.type === "subtract") {
        lines.push(`        ${curVar} = ${lastVar}  # ${node.type} merge`);
      } else {
        lines.push(`        ${curVar} = ${layerName(node, i)}(${lastVar})`);
      }

      if (act && act !== "none" && act !== "softmax" && !["relu", "leaky_relu", "gelu", "silu", "sigmoid", "tanh_act", "mish"].includes(node.type)) {
        const actFn = activationCode(act);
        if (actFn) {
          lines.push(`        ${curVar} = ${actFn}(${curVar})`);
        }
      }
      lastVar = curVar;
    });
    lines.push(`        return out`);
  }

  lines.push("");
  lines.push("");
  lines.push("# ─── Instantiation ───");
  lines.push("model = GeneratedModel()");

  if (lossNodes.length > 0) {
    const l = lossNodes[0];
    const lossMap: Record<string, string> = {
      cross_entropy: "nn.CrossEntropyLoss()",
      mse_loss: "nn.MSELoss()",
      bce_loss: "nn.BCELoss()",
    };
    lines.push(`criterion = ${lossMap[l.type] || "nn.CrossEntropyLoss()"}`);
  }

  if (optimNodes.length > 0) {
    const o = optimNodes[0];
    const lr = o.config.lr || 0.001;
    const parseBetas = (raw: unknown): [number, number] => {
      const parts = String(raw ?? "0.9,0.999").split(",").map((s) => Number(s.trim()));
      return [Number.isFinite(parts[0]) ? parts[0] : 0.9, Number.isFinite(parts[1]) ? parts[1] : 0.999];
    };
    const optimMap: Record<string, string> = {
      adam: (() => {
        const [b1, b2] = parseBetas(o.config.betas);
        return `torch.optim.Adam(model.parameters(), lr=${lr}, betas=(${b1}, ${b2}), eps=${o.config.epsilon || 1e-7})`;
      })(),
      adamw: (() => {
        const [b1, b2] = parseBetas(o.config.betas);
        return `torch.optim.AdamW(model.parameters(), lr=${lr}, betas=(${b1}, ${b2}), eps=${o.config.epsilon || 1e-7}, weight_decay=${o.config.weight_decay || 0.01})`;
      })(),
      sgd: `torch.optim.SGD(model.parameters(), lr=${lr}, momentum=${o.config.momentum || 0.9})`,
      rmsprop: `torch.optim.RMSprop(model.parameters(), lr=${lr}, alpha=${o.config.decay ?? 0.9}, momentum=${o.config.momentum || 0}, eps=${o.config.epsilon || 1e-7}, centered=${o.config.centered === "true" ? "True" : "False"})`,
    };
    lines.push(`optimizer = ${optimMap[o.type] || `torch.optim.Adam(model.parameters(), lr=${lr})`}`);
  }

  lines.push("");
  lines.push(inputNodes.length > 0 ? `print(f"Parameters: {sum(p.numel() for p in model.parameters()):,}")` : "");

  return lines.join("\n");
}
