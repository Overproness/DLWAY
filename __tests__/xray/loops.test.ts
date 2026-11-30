// X-ray around the other training loops (M10): several outputs, probed with a loss for each; detailed probing; and a picture table, probed on a fixed batch of pictures. Real
// TensorFlow.js training (CPU).

import { describe, expect, it } from "vitest";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import type { XrayFrame } from "../../lib/xray/rules";
import { tfNodeWorkerFactory, tfScriptWorkerFactory, tf } from "../helpers/tfNodeWorker";

const rows = Array.from({ length: 40 }, (_, i) => ({ a: (i % 7) / 7, b: (i % 5) / 5, label: i % 2 === 0 ? "yes" : "no", value: (i % 3) / 3, split: i % 5 === 0 ? "val" : "train" }));
const headers = ["a", "b", "label", "value", "split"];
const dataset: BoundDataset = { name: "two", headers, rows: rows.map((r) => headers.map((h) => r[h as keyof typeof r])), records: rows };
const preamble = `const hubData = ${JSON.stringify(rows)};\nconst dataHeaders = ${JSON.stringify(headers)};\nconst dataName = "two";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\n`;

async function framesOf(code: string, factory = tfScriptWorkerFactory()) {
  const client = new TfjsClient({ workerFactory: factory });
  client.spawn();
  await client.waitUntilReady();
  const frames: XrayFrame[] = [];
  const output: string[] = [];
  await client.run({ code: preamble + code, captureModelArtifacts: true }, { onMetrics: (m) => (m as { kind?: string }).kind === "xray" && frames.push(m as XrayFrame), onOutput: (text) => output.push(text) });
  client.terminate();
  return { frames, output };
}

const node = (id: string, type: string, config: Record<string, string | number>): BuilderNodeData => ({ id, type: type as BuilderNodeData["type"], x: 0, y: 0, config });
const link = (from: string, to: string, i: number): Connection => ({ id: `c${i}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

describe("X-ray around other loops", () => {
  it("probes a model with two outputs, and probes about four times an epoch when asked", async () => {
    const nodes = [node("in", "input", { shape: "2" }), node("n1", "dense", { units: 4, activation: "relu" }), node("o1", "output", { name: "label", targetColumn: "label", taskType: "classification" }), node("o2", "output", { name: "value", targetColumn: "value", taskType: "regression", lossFn: "mse" })];
    const connections = [link("in", "n1", 0), link("n1", "o1", 1), link("n1", "o2", 2)];
    const code = generateTFJSCode(nodes, connections, dataset, { epochs: 5, batchSize: 4, seed: 3, xray: true, xrayDetailed: true });
    const { frames, output } = await framesOf(code);
    expect(output.join("\n")).not.toMatch(/Error/);
    expect(frames.length).toBeGreaterThan(5 * 3);
    expect(frames.every((f) => !f.disabled)).toBe(true);
    expect(frames.at(-1)!.layers.L_n1.grad).toBeGreaterThan(0);
  }, 120000);

  it("probes a fixed batch of pictures", async () => {
    const pictures = Array.from({ length: 12 }, (_, i) => ({ sample_id: `s${i}`, media_ref: `p${i}`, width: 4, height: 4, label: i % 2 ? "b" : "a" }));
    const header = ["sample_id", "media_ref", "width", "height", "label"];
    const images: BoundDataset = { name: "pics", headers: header, rows: pictures.map((r) => header.map((h) => r[h as keyof typeof r])), records: pictures, modelMeta: { imageShape: [4, 4, 1] } } as unknown as BoundDataset;
    const nodes = [node("in", "input", { shape: "4,4,1" }), node("f", "flatten", {}), node("n1", "dense", { units: 2, activation: "softmax" }), node("out", "output", { targetColumn: "label", taskType: "classification" })];
    const connections = [link("in", "f", 0), link("f", "n1", 1), link("n1", "out", 2)];
    const code = generateTFJSCode(nodes, connections, images, { epochs: 2, batchSize: 4, seed: 3, xray: true });
    const preambleImages = `const hubData = ${JSON.stringify(pictures)};\nconst dataHeaders = ${JSON.stringify(header)};\nconst dataName = "pics";\n`;
    const frames: XrayFrame[] = [];
    const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
    void tfNodeWorkerFactory;
    client.spawn();
    await client.waitUntilReady();
    const errors: string[] = [];
    await client.run({ code: `dlway.loadImageTensor = async (ref, h, w) => tf.fill([h, w, 1], Number(ref.slice(1)) % 2 ? 0.9 : 0.1);\n${preambleImages}${code}`, captureModelArtifacts: true }, { onMetrics: (m) => (m as { kind?: string }).kind === "xray" && frames.push(m as XrayFrame), onOutput: (text, level) => level === "error" && errors.push(text) });
    client.terminate();
    expect(errors).toEqual([]);
    expect(frames.map((f) => f.epoch)).toEqual([1, 2]);
    expect(frames[1].layers.L_n1.grad).toBeGreaterThanOrEqual(0);
    void tf;
  }, 120000);
});
