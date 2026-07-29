// Auto-generates TensorFlow.js code from the node graph

import type { BuilderNodeData, Connection } from "./BuilderCanvas";
import { inferModality } from "@/lib/ml/modalityHeuristics";
import { isClassicalGraph, generateClassicalCode } from "./classicalCodeGenerator";

export interface GenerateTFJSCodeOptions {
  modelName?: string;
  /** Epoch interval to write a rolling checkpoint at. 0/undefined = off. */
  checkpointFrequency?: number;
  /** Resume from the last checkpoint for modelName, if one exists. */
  resume?: boolean;
}

function topoSort(nodes: BuilderNodeData[], connections: Connection[]): BuilderNodeData[] {
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) { inDeg.set(n.id, 0); adj.set(n.id, []); }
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

function tfLayer(node: BuilderNodeData, isFirst: boolean, inputShape?: number[]): string {
  const c = node.config;
  const shapeStr = isFirst && inputShape ? `, inputShape: [${inputShape.join(", ")}]` : "";

  switch (node.type) {
    // ── Dense / Linear ──────────────────────────────────────────────────────
    case "dense":
      return `tf.layers.dense({ units: ${c.units || 128}, activation: '${c.activation || "relu"}'${shapeStr} })`;

    // ── Convolutional ────────────────────────────────────────────────────────
    case "conv2d":
      return `tf.layers.conv2d({ filters: ${c.out_channels || 32}, kernelSize: ${c.kernel_size || 3}, strides: ${c.stride || 1}, padding: '${c.padding || "same"}', activation: '${c.activation || "relu"}'${shapeStr} })`;
    case "conv3d":
      return `tf.layers.conv3d({ filters: ${c.out_channels || 32}, kernelSize: ${c.kernel_size || 3}, strides: ${c.stride || 1}, padding: '${c.padding || "same"}'${shapeStr} })`;
    case "conv1d":
      return `tf.layers.conv1d({ filters: ${c.out_channels || 32}, kernelSize: ${c.kernel_size || 3}, strides: ${c.stride || 1}, padding: '${c.padding || "same"}', activation: '${c.activation || "relu"}'${shapeStr} })`;
    case "conv2d_transpose":
      return `tf.layers.conv2dTranspose({ filters: ${c.out_channels || 32}, kernelSize: ${c.kernel_size || 3}, strides: ${c.stride || 2}, padding: '${c.padding || "same"}'${shapeStr} })`;
    case "depthwise_conv2d":
      return `tf.layers.depthwiseConv2d({ kernelSize: ${c.kernel_size || 3}, strides: ${c.stride || 1}, padding: '${c.padding || "same"}'${shapeStr} })`;
    case "separable_conv2d":
      return `tf.layers.separableConv2d({ filters: ${c.out_channels || 32}, kernelSize: ${c.kernel_size || 3}, padding: '${c.padding || "same"}'${shapeStr} })`;

    // ── Recurrent ────────────────────────────────────────────────────────────
    case "lstm":
      return `tf.layers.lstm({ units: ${c.hidden_size || 128}, returnSequences: ${c.return_sequences === "true" ? "true" : "false"}, dropout: ${c.dropout || 0}${shapeStr} })`;
    case "gru":
      return `tf.layers.gru({ units: ${c.hidden_size || 128}, returnSequences: ${c.return_sequences === "true" ? "true" : "false"}${shapeStr} })`;
    case "simple_rnn":
      return `tf.layers.simpleRNN({ units: ${c.hidden_size || 64}${shapeStr} })`;

    // ── Embedding ────────────────────────────────────────────────────────────
    case "embedding":
      return `tf.layers.embedding({ inputDim: ${c.num_embeddings || 10000}, outputDim: ${c.embedding_dim || 128}${shapeStr} })`;

    // ── Reshape / Flatten ─────────────────────────────────────────────────────
    case "flatten":
      return `tf.layers.flatten(${isFirst && inputShape ? `{ inputShape: [${inputShape.join(", ")}] }` : "{}"})`;
    case "reshape": {
      const shape = String(c.shape || "").split(",").map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
      return `tf.layers.reshape({ targetShape: [${shape.join(", ")}]${shapeStr} })`;
    }

    // ── Dropout ──────────────────────────────────────────────────────────────
    case "dropout":
    case "alpha_dropout":
    case "spatial_dropout1d":
    case "spatial_dropout2d":
      return `tf.layers.dropout({ rate: ${c.p || 0.5}${shapeStr} })`;

    // ── Normalization ─────────────────────────────────────────────────────────
    case "batch_norm":
      return `tf.layers.batchNormalization({ momentum: ${c.momentum || 0.99}${shapeStr} })`;
    case "layer_norm":
      return `tf.layers.layerNormalization(${shapeStr ? `{ ${shapeStr.slice(2)} }` : "{}"})`;

    // ── Pooling ───────────────────────────────────────────────────────────────
    case "max_pool1d":
      return `tf.layers.maxPooling1d({ poolSize: ${c.kernel_size || 2}${shapeStr} })`;
    case "max_pool2d":
      return `tf.layers.maxPooling2d({ poolSize: [${c.kernel_size || 2}, ${c.kernel_size || 2}]${shapeStr} })`;
    case "avg_pool1d":
      return `tf.layers.averagePooling1d({ poolSize: ${c.kernel_size || 2}${shapeStr} })`;
    case "avg_pool2d":
      return `tf.layers.averagePooling2d({ poolSize: [${c.kernel_size || 2}, ${c.kernel_size || 2}]${shapeStr} })`;
    case "global_avg_pool2d":
      return `tf.layers.globalAveragePooling2d(${isFirst && inputShape ? `{ inputShape: [${inputShape.join(", ")}] }` : "{}"})`;
    case "global_max_pool2d":
      return `tf.layers.globalMaxPooling2d(${isFirst && inputShape ? `{ inputShape: [${inputShape.join(", ")}] }` : "{}"})`;

    // ── Activations (standalone) ──────────────────────────────────────────────
    case "relu":       return `tf.layers.reLU(${shapeStr ? `{ ${shapeStr.slice(2)} }` : "{}"})`;
    case "leaky_relu": return `tf.layers.leakyReLU({ alpha: ${c.negative_slope || 0.01}${shapeStr} })`;
    case "softmax":    return `tf.layers.softmax({ axis: ${c.dim || -1}${shapeStr} })`;
    case "sigmoid":    return `tf.layers.activation({ activation: 'sigmoid'${shapeStr} })`;
    case "tanh_act":   return `tf.layers.activation({ activation: 'tanh'${shapeStr} })`;
    case "gelu":       return `tf.layers.activation({ activation: 'gelu'${shapeStr} })`;
    case "silu":       return `tf.layers.activation({ activation: 'swish'${shapeStr} })`;

    // ── Attention / Transformer ────────────────────────────────────────────────
    case "multi_head_attention":
    case "self_attention":
      return `// MultiHeadAttention — use tf.layers.multiHeadAttention if available\ntf.layers.dense({ units: ${c.embed_dim || 64}${shapeStr} }) /* placeholder */`;

    // ── Merge layers ───────────────────────────────────────────────────────────
    case "add":      return `tf.layers.add()`;
    case "multiply": return `tf.layers.multiply()`;
    case "average":  return `tf.layers.average()`;
    case "concatenate": return `tf.layers.concatenate()`;

    // ── Skip / meta ────────────────────────────────────────────────────────────
    case "input":
    case "output":
    case "comment":
    case "group_box":
      return "";

    default:
      return `/* ${node.type} — no TF.js mapping */`;
  }
}

function getLossAndOptimizer(nodes: BuilderNodeData[]): { loss: string; optimizer: string } {
  let loss = "categoricalCrossentropy";
  let optimizer = "adam";
  let lr = 0.001;

  for (const n of nodes) {
    switch (n.type) {
      case "cross_entropy": loss = "categoricalCrossentropy"; break;
      case "mse_loss":      loss = "meanSquaredError"; break;
      case "bce_loss":      loss = "binaryCrossentropy"; break;
      case "adam":   optimizer = "adam"; lr = Number(n.config.lr) || 0.001; break;
      case "adamw":  optimizer = "adamax"; lr = Number(n.config.lr) || 0.001; break;
      case "sgd":    optimizer = "sgd"; lr = Number(n.config.lr) || 0.01; break;
      case "rmsprop": optimizer = "rmsprop"; lr = Number(n.config.lr) || 0.001; break;
    }
  }
  return { loss, optimizer: `tf.train.${optimizer}(${lr})` };
}

export function generateTFJSCode(
  nodes: BuilderNodeData[],
  connections: Connection[],
  dataset?: { name: string; headers: string[]; rows: (string | number)[][]; records: Record<string, string | number>[]; queryBacked?: boolean } | null,
  options?: GenerateTFJSCodeOptions,
): string {
  // A "Classical ML" node (Linear/Logistic Regression, …) isn't a layer that stitches into a
  // tf.sequential() stack — it's a complete, self-contained training algorithm. Route the whole
  // graph to classicalCodeGenerator.ts instead of falling through to the NN-layer path below.
  // Every call site of generateTFJSCode gets this for free with no changes on their end.
  if (isClassicalGraph(nodes)) {
    return generateClassicalCode(nodes, dataset);
  }

  const sorted = topoSort(nodes, connections);

  const skipTypes = new Set(["cross_entropy", "mse_loss", "bce_loss", "ctc_loss", "contrastive_loss", "triplet_loss", "adam", "adamw", "sgd", "rmsprop", "lamb", "adafactor", "comment", "group_box"]);
  const inputNodes = sorted.filter(n => n.type === "input");
  const moduleNodes = sorted.filter(n => !skipTypes.has(n.type) && n.type !== "input" && n.type !== "output");
  const { loss, optimizer } = getLossAndOptimizer(sorted);

  // Image-manifest datasets (from folder/media imports — see DataHub.tsx's
  // buildMediaManifestRow) carry sample_id/media_ref/width/height/label columns rather than flat
  // numeric features.
  const isImageManifest =
    !!dataset && dataset.headers.includes("media_ref") && dataset.headers.includes("sample_id");

  // Determine input shape from dataset or input node config. The "input" layer's only declared
  // field is `shape` (a comma-separated dims string — see layerRegistry.ts), not `units`; reading
  // `units` here meant editing the visible Shape field in the UI had no effect on generated code.
  let inputShape: number[] = [];
  if (inputNodes.length > 0) {
    const inp = inputNodes[0];
    const parsedShape = String(inp.config.shape ?? "")
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !isNaN(n) && n > 0);
    if (parsedShape.length > 0) inputShape = parsedShape;
  } else if (isImageManifest && dataset) {
    const firstRow = dataset.records?.[0];
    inputShape = [Number(firstRow?.height) || 224, Number(firstRow?.width) || 224, 3];
  } else if (dataset) {
    inputShape = [dataset.headers.length];
  }

  const modelName = options?.modelName?.trim() || "my-model";
  const checkpointFrequency = options?.checkpointFrequency ?? 0;
  const resume = options?.resume ?? false;
  const modality = inferModality(nodes, connections);
  const modalityLiteral = JSON.stringify(modality);
  const modelNameLiteral = JSON.stringify(modelName);

  const lines: string[] = [];

  lines.push("// ─── Auto-generated TensorFlow.js Model ──────────────────────────────────────");
  lines.push("// This file is regenerated automatically from Model Builder.");
  lines.push("// Edit the graph in the Model Builder tab to update this code.");
  lines.push("");

  if (dataset) {
    const rowCount = dataset.records ? dataset.records.length : 0;
    lines.push(`// Active dataset: ${dataset.name} (${rowCount} rows × ${dataset.headers.length} cols)`);
    lines.push(`// Columns: ${dataset.headers.slice(0, 8).join(", ")}${dataset.headers.length > 8 ? ` … +${dataset.headers.length - 8} more` : ""}`);
    lines.push("");
  }

  lines.push("const tf = require('@tensorflow/tfjs');");
  lines.push("");

  // `model` must be reassignable when resuming — a loaded checkpoint replaces
  // the freshly-built architecture below with its own trained weights.
  const modelDecl = resume ? "let" : "const";
  if (moduleNodes.length === 0) {
    lines.push("// ─── Empty model — drag layers onto the canvas to generate code ─────────────");
    lines.push(`${modelDecl} model = tf.sequential();`);
  } else {
    lines.push(`${modelDecl} model = tf.sequential({`);
    lines.push("  layers: [");

    moduleNodes.forEach((node, i) => {
      const layer = tfLayer(node, i === 0, inputShape);
      if (!layer) return;
      const isComment = layer.startsWith("//") || layer.startsWith("/*");
      if (isComment) {
        lines.push(`    ${layer}`);
      } else {
        lines.push(`    ${layer},`);
      }
    });

    lines.push("  ],");
    lines.push("});");
  }

  lines.push("");
  lines.push("// dlway.saveModel/saveCheckpoint/loadCheckpoint are available to any TF.js");
  lines.push("// run, not just Model Builder — they no-op with a warning if no project");
  lines.push("// folder is open (saving requires real disk access, not browser storage).");
  lines.push("let __startEpoch = 0;");
  if (resume) {
    lines.push(`// Resume from the last checkpoint saved for ${modelNameLiteral}, if one exists.`);
    lines.push("// Only weights + topology are restored — the optimizer (Adam/SGD moments)");
    lines.push("// always starts fresh on resume, so this is a warm start, not a bit-exact one.");
    lines.push(`const __resumed = await dlway.loadCheckpoint(${modelNameLiteral});`);
    lines.push("if (__resumed) {");
    lines.push("  model = __resumed.model;");
    lines.push("  __startEpoch = __resumed.epoch;");
    lines.push(`  console.log(\`Resumed ${modelName} from epoch \${__resumed.epoch}\`);`);
    lines.push("}");
  }
  lines.push("");
  lines.push("model.compile({");
  lines.push(`  optimizer: ${optimizer},`);
  lines.push(`  loss: '${loss}',`);
  lines.push("  metrics: ['accuracy'],");
  lines.push("});");
  lines.push("");
  lines.push("model.summary();");
  lines.push(`console.log('Parameters:', model.countParams().toLocaleString());`);
  lines.push("");

  if (dataset) {
    const labelHeader = dataset.headers[dataset.headers.length - 1];
    // Baked in at generation time from the currently-loaded rows/preview — if the full dataset
    // has label values not present here (e.g. a query-backed source whose preview didn't see
    // every class), regenerate this code after loading more rows.
    const labelValues = dataset.records?.length
      ? Array.from(new Set(dataset.records.map((r) => String(r[labelHeader])))).sort()
      : [];
    const labelValuesLiteral = JSON.stringify(labelValues);

    lines.push("// ─── Training with Data Hub dataset ─────────────────────────────────────────");
    lines.push("// hubData/dataHeaders are auto-injected when you click Run while a dataset is loaded.");
    if (!isImageManifest) {
      lines.push(`// Convention: the last column ("${labelHeader}") is the label, all others are features.`);
    }
    lines.push(`const labelValues = ${labelValuesLiteral};`);
    lines.push("const numClasses = labelValues.length;");
    lines.push("");

    if (isImageManifest) {
      lines.push("// Image dataset — each row's media_ref is an OPFS key; dlway.loadImageTensor decodes");
      lines.push("// + resizes it to the configured input shape inside this worker.");
      lines.push(`const IMG_HEIGHT = ${inputShape[0] || 224};`);
      lines.push(`const IMG_WIDTH = ${inputShape[1] || 224};`);
      lines.push(`const IMG_CHANNELS = ${inputShape[2] || 3};`);
      lines.push("const BATCH_SIZE = 16;");
      lines.push("const TOTAL_EPOCHS = 10;");
      lines.push("");
      lines.push("async function loadImageBatch(rows) {");
      lines.push("  const tensors = await Promise.all(");
      lines.push("    rows.map((r) => dlway.loadImageTensor(r.media_ref, IMG_HEIGHT, IMG_WIDTH, IMG_CHANNELS)),");
      lines.push("  );");
      lines.push("  const xs = tf.stack(tensors);");
      lines.push("  tensors.forEach((t) => t.dispose());");
      lines.push("  const ys = tf.oneHot(tf.tensor1d(rows.map((r) => labelValues.indexOf(String(r.label))), 'int32'), numClasses);");
      lines.push("  return { xs, ys };");
      lines.push("}");
      lines.push("");
      lines.push("for (let epoch = __startEpoch; epoch < TOTAL_EPOCHS; epoch++) {");
      lines.push("  let epochLoss = 0, batches = 0;");
      lines.push("  for (let i = 0; i < hubData.length; i += BATCH_SIZE) {");
      lines.push("    const rows = hubData.slice(i, i + BATCH_SIZE);");
      lines.push("    const { xs, ys } = await loadImageBatch(rows);");
      lines.push("    const history = await model.fit(xs, ys, { epochs: 1, batchSize: rows.length });");
      lines.push("    xs.dispose(); ys.dispose();");
      lines.push("    epochLoss += history.history.loss?.[0] ?? 0;");
      lines.push("    batches++;");
      lines.push("  }");
      lines.push("  console.log(`Epoch ${epoch + 1}: loss=${(epochLoss / Math.max(1, batches)).toFixed(4)}`);");
      if (checkpointFrequency > 0) {
        lines.push(`  if ((epoch + 1) % ${checkpointFrequency} === 0) {`);
        lines.push(`    await dlway.saveCheckpoint(model, ${modelNameLiteral}, epoch + 1, TOTAL_EPOCHS, {});`);
        lines.push("  }");
      }
      lines.push("}");
    } else if (dataset.queryBacked) {
      lines.push("// Query-backed database dataset — streams pages via dlway.datasetBatches() rather");
      lines.push("// than relying on hubData (which only holds the preview, not the full table).");
      lines.push("const TOTAL_EPOCHS = 10;");
      lines.push("const featureHeaders = dataHeaders.slice(0, -1);");
      lines.push("const labelHeader = dataHeaders[dataHeaders.length - 1];");
      lines.push("");
      lines.push("for (let epoch = __startEpoch; epoch < TOTAL_EPOCHS; epoch++) {");
      lines.push("  for await (const batch of dlway.datasetBatches({ limit: 1000 })) {");
      lines.push("    const features = batch.records.map((r) => featureHeaders.map((h) => Number(r[h]) || 0));");
      lines.push("    const labels = batch.records.map((r) => labelValues.indexOf(String(r[labelHeader])));");
      lines.push("    const xs = tf.tensor2d(features);");
      lines.push("    const ys = tf.oneHot(tf.tensor1d(labels, 'int32'), numClasses);");
      lines.push("    const history = await model.fit(xs, ys, { epochs: 1, batchSize: 32 });");
      lines.push("    xs.dispose(); ys.dispose();");
      lines.push("    console.log(`Epoch ${epoch + 1}: loss=${history.history.loss?.[0]}`);");
      lines.push("  }");
      if (checkpointFrequency > 0) {
        lines.push(`  if ((epoch + 1) % ${checkpointFrequency} === 0) {`);
        lines.push(`    await dlway.saveCheckpoint(model, ${modelNameLiteral}, epoch + 1, TOTAL_EPOCHS, {});`);
        lines.push("  }");
      }
      lines.push("}");
    } else {
      lines.push("const TOTAL_EPOCHS = 10;");
      lines.push("const featureHeaders = dataHeaders.slice(0, -1);");
      lines.push("const labelHeader = dataHeaders[dataHeaders.length - 1];");
      lines.push("const xs = tf.tensor2d(hubData.map((r) => featureHeaders.map((h) => Number(r[h]) || 0)));");
      lines.push("const ys = tf.oneHot(tf.tensor1d(hubData.map((r) => labelValues.indexOf(String(r[labelHeader]))), 'int32'), numClasses);");
      lines.push("");
      lines.push("await model.fit(xs, ys, {");
      lines.push("  epochs: TOTAL_EPOCHS,");
      lines.push("  initialEpoch: __startEpoch,");
      lines.push("  batchSize: 32,");
      lines.push("  callbacks: {");
      lines.push("    onEpochEnd: async (epoch, logs) => {");
      lines.push("      console.log(`Epoch ${epoch + 1}: loss=${logs.loss.toFixed(4)}`);");
      if (checkpointFrequency > 0) {
        lines.push(`      if ((epoch + 1) % ${checkpointFrequency} === 0) {`);
        lines.push(`        await dlway.saveCheckpoint(model, ${modelNameLiteral}, epoch + 1, TOTAL_EPOCHS, { loss: logs.loss, accuracy: logs.acc });`);
        lines.push("      }");
      }
      lines.push("    },");
      lines.push("  },");
      lines.push("});");
      lines.push("xs.dispose(); ys.dispose();");
    }
    lines.push("");
    lines.push(`await dlway.saveModel(model, ${modelNameLiteral}, ${modalityLiteral});`);
    lines.push(`console.log('✓ Training complete — model "' + ${modelNameLiteral} + '" saved.');`);
  } else {
    lines.push("// ─── Quick training demo (synthetic data) ────────────────────────────────────");
    if (inputShape.length > 0) {
      lines.push(`const SAMPLES = 500;`);
      lines.push(`const TOTAL_EPOCHS = 5;`);
      lines.push(`const xs = tf.randomUniform([SAMPLES, ${inputShape[0]}]);`);
      lines.push(`const ys = tf.oneHot(tf.floor(tf.mul(tf.randomUniform([SAMPLES]), 2)).toInt(), 2);`);
      lines.push("");
      lines.push("await model.fit(xs, ys, {");
      lines.push("  epochs: TOTAL_EPOCHS,");
      lines.push("  initialEpoch: __startEpoch,");
      lines.push("  batchSize: 32,");
      lines.push("  validationSplit: 0.1,");
      lines.push("  callbacks: {");
      lines.push("    onEpochEnd: async (epoch, logs) => {");
      lines.push("      console.log(`Epoch ${epoch + 1}: loss=${logs.loss.toFixed(4)} acc=${(logs.acc * 100).toFixed(1)}%`);");
      if (checkpointFrequency > 0) {
        lines.push(`      if ((epoch + 1) % ${checkpointFrequency} === 0) {`);
        lines.push(`        await dlway.saveCheckpoint(model, ${modelNameLiteral}, epoch + 1, TOTAL_EPOCHS, { loss: logs.loss, accuracy: logs.acc });`);
        lines.push("      }");
      }
      lines.push("    },");
      lines.push("  },");
      lines.push("});");
      lines.push("");
      lines.push(`await dlway.saveModel(model, ${modelNameLiteral}, ${modalityLiteral});`);
      lines.push(`console.log('✓ Training complete — model "' + ${modelNameLiteral} + '" saved.');`);
    }
  }

  return lines.join("\n");
}

