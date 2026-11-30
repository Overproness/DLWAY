// The layers the browser used to stand in for (M3): attention built from TensorFlow.js's own layers, dropout of whole channels, alpha dropout, a fused LeakyReLU — trained by the
// generated script from a table feeding a sequence-shaped Input, saved, and loaded again with nothing but TensorFlow.js.

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { generatePythonModelCode } from "../../components/studio/builder/pythonCodeGenerator";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import { tfScriptWorkerFactory } from "../helpers/tfNodeWorker";
import { deserializeModelArtifact, type ModelArtifactFile } from "../../lib/ml/modelArtifact";

// 3 steps of 4 numbers; the class says which step holds the large value.
const FEATURES = Array.from({ length: 12 }, (_, i) => `f${i}`);
const rows = Array.from({ length: 120 }, (_, i) => {
  const where = i % 3;
  const row: Record<string, number | string> = { label: `step${where}`, split: i % 5 === 0 ? "val" : "train" };
  FEATURES.forEach((name, j) => (row[name] = Math.floor(j / 4) === where ? 1 + ((i * 7 + j) % 5) / 20 : ((i * 3 + j) % 7) / 50));
  return row;
});
const dataset: BoundDataset = { name: "steps", headers: [...FEATURES, "label", "split"], rows: rows.map((r) => [...FEATURES.map((f) => r[f]), r.label, r.split]), records: rows };

function graph(): { nodes: BuilderNodeData[]; connections: Connection[] } {
  const layers: [string, Record<string, string | number>][] = [
    ["multi_head_attention", { embed_dim: 8, num_heads: 2, dropout: 0 }],
    ["spatial_dropout1d", { p: 0.1 }],
    ["flatten", {}],
    ["dense", { units: 16, activation: "leaky_relu" }],
    ["alpha_dropout", { p: 0.05 }],
    ["dense", { units: 3, activation: "softmax" }],
  ];
  const nodes: BuilderNodeData[] = [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "3,4" } },
    ...layers.map(([type, config], i): BuilderNodeData => ({ id: `n${i}`, type: type as BuilderNodeData["type"], x: 0, y: 0, config })),
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "label", taskType: "classification", lossFn: "categorical_crossentropy" } },
    { id: "opt", type: "adam", x: 0, y: 0, config: { lr: 0.03 } },
  ];
  const ids = ["in", ...layers.map((_, i) => `n${i}`), "out"];
  return { nodes, connections: ids.slice(1).map((to, i) => ({ id: `c${i}`, fromNode: ids[i], fromPort: 0, toNode: to, toPort: 0 })) };
}

const preamble = `const hubData = ${JSON.stringify(rows)};\nconst dataHeaders = ${JSON.stringify(dataset.headers)};\nconst dataName = "steps";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\n`;

describe("real layers in the browser", () => {
  it("trains from a table feeding a sequence, saves, and loads with TensorFlow.js alone", async () => {
    const { nodes, connections } = graph();
    const code = generateTFJSCode(nodes, connections, dataset, { epochs: 12, batchSize: 16, seed: 5 });
    expect(code).toContain("function dlwayAttention(");
    expect(code).toContain("tf.layers.reshape({ targetShape: [3, 4] })");
    expect(code).toContain('"tabular"');
    const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
    client.spawn();
    await client.waitUntilReady();
    let artifact: ModelArtifactFile | null = null;
    const output: string[] = [];
    await client.run({ code: preamble + code, captureModelArtifacts: true }, { onOutput: (text) => output.push(text), onModelArtifact: (saved) => (artifact = saved.artifact as ModelArtifactFile) });
    client.terminate();
    expect(output.join("\n")).not.toMatch(/Error/);
    expect(artifact).not.toBeNull();
    const model = await deserializeModelArtifact(artifact! as ModelArtifactFile);
    // Every row's class, from flat features: the reshape and the attention are inside the model.
    const predicted = (await (model.predict(tf.tensor2d(rows.map((r) => FEATURES.map((f) => Number(r[f]))))) as tf.Tensor).argMax(-1).array()) as number[];
    const right = predicted.filter((p, i) => p === i % 3).length;
    expect(right / rows.length).toBeGreaterThan(0.9);
    model.dispose();
  }, 120000);

  it("writes the same layers for Keras, with the browser's LeakyReLU slope", () => {
    const { nodes, connections } = graph();
    const python = generatePythonModelCode(nodes, connections, dataset, {}, { standalone: true }).code;
    expect(python).toContain("layers.MultiHeadAttention(num_heads=2, key_dim=max(1, 8 // 2), output_shape=8");
    expect(python).toContain("layers.SpatialDropout1D(0.1)");
    expect(python).toContain("layers.LeakyReLU(negative_slope=0.01)(layers.Dense(16");
  });
});
