// A small real run for the capsule tests: a seeded network trained on a toy table by the generated script, with TensorFlow.js on the CPU.

import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import { tfScriptWorkerFactory } from "../helpers/tfNodeWorker";

export const rows = Array.from({ length: 60 }, (_, i) => ({ a: (i % 7) / 7, b: (i % 5) / 5 + (i % 2) * 0.3, label: i % 2 === 0 ? "yes" : "no", split: i % 6 === 0 ? "val" : "train" }));
export const headers = ["a", "b", "label", "split"];
export const dataset: BoundDataset = { name: "toy", headers, rows: rows.map((r) => [r.a, r.b, r.label, r.split]), records: rows };

export const nodes: BuilderNodeData[] = [
  { id: "in1", type: "input", x: 0, y: 0, config: { shape: 2 } },
  { id: "n1", type: "dense", x: 0, y: 0, config: { units: 6, activation: "relu" } },
  { id: "n2", type: "dropout", x: 0, y: 0, config: { p: 0.3 } },
  { id: "n3", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
  { id: "out1", type: "output", x: 0, y: 0, config: { targetColumn: "label", taskType: "classification" } },
];
const ids = ["in1", "n1", "n2", "n3", "out1"];
export const connections: Connection[] = ids.slice(1).map((to, i) => ({ id: `c${i}`, fromNode: ids[i], fromPort: 0, toNode: to, toPort: 0 }));

export const preamble = `const hubData = ${JSON.stringify(rows)};\nconst dataHeaders = ${JSON.stringify(headers)};\nconst dataName = "toy";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\n`;

export const scriptFor = (seed?: number) => generateTFJSCode(nodes, connections, dataset, { modelName: "toy-net", epochs: 3, batchSize: 8, shuffle: true, ...(seed !== undefined ? { seed } : null) });

export interface TrainedRun {
  artifact: { weightDataBase64: string; weightSpecs: unknown; modelName: string } & Record<string, unknown>;
  runInfo: Record<string, unknown>;
  epochs: { epoch: number; totalEpochs: number; loss: number; accuracy: number; valLoss: number; valAccuracy: number }[];
}

/** Runs a script for real and returns what the worker reported and the model it made. */
export async function trainScript(code: string): Promise<TrainedRun> {
  const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
  client.spawn();
  await client.waitUntilReady();
  let artifact: TrainedRun["artifact"] | null = null;
  let runInfo: Record<string, unknown> = {};
  const epochs: TrainedRun["epochs"] = [];
  await client.run({ code: preamble + code, captureModelArtifacts: true }, {
    onRunInfo: (info) => (runInfo = { ...runInfo, ...info }),
    onMetrics: (metrics) => {
      const m = metrics as { kind?: string } & TrainedRun["epochs"][number];
      if (m.kind === "epoch") epochs.push({ epoch: m.epoch, totalEpochs: m.totalEpochs, loss: m.loss, accuracy: m.accuracy, valLoss: m.valLoss, valAccuracy: m.valAccuracy });
    },
    onModelArtifact: ({ artifact: kept }) => (artifact = kept as TrainedRun["artifact"]),
  });
  client.terminate();
  return { artifact: artifact!, runInfo, epochs };
}
