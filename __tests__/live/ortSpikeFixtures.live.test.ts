// Writes the models the ONNX Runtime WebGPU spike times (module plan M11 Phase 2, decision D3), as TensorFlow.js files and as the ONNX the Studio's own exporter writes.
// Skipped unless DLWAY_ORT_SPIKE_OUT names a folder. Then: node scripts/ort-webgpu-spike.mjs --models <that folder>.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { exportOnnx } from "@/lib/deploy/onnx/export";

const out = process.env.DLWAY_ORT_SPIKE_OUT;
const run = out ? describe : describe.skip;

function models(): { name: string; model: tf.LayersModel; input: number[] }[] {
  const dense = (units: number, activation?: "relu" | "softmax", inputShape?: number[]) => tf.layers.dense({ units, ...(activation ? { activation } : {}), ...(inputShape ? { inputShape } : {}) });
  const conv = (filters: number, inputShape?: number[]) => tf.layers.conv2d({ filters, kernelSize: 3, activation: "relu", padding: "same", ...(inputShape ? { inputShape } : {}) });
  const pool = () => tf.layers.maxPooling2d({ poolSize: 2 });
  return [
    { name: "table-mlp", input: [20], model: tf.sequential({ layers: [dense(64, "relu", [20]), dense(64, "relu"), dense(3, "softmax")] }) },
    { name: "simple-cnn-28", input: [28, 28, 1], model: tf.sequential({ layers: [conv(32, [28, 28, 1]), pool(), conv(64), pool(), tf.layers.flatten(), dense(128, "relu"), dense(10, "softmax")] }) },
    { name: "cnn-96-rgb", input: [96, 96, 3], model: tf.sequential({ layers: [conv(32, [96, 96, 3]), pool(), conv(64), pool(), conv(128), pool(), conv(128), tf.layers.globalAveragePooling2d({}), dense(64, "relu"), dense(5, "softmax")] }) },
  ];
}

run("the ONNX Runtime WebGPU spike's models", () => {
  it("writes each as TensorFlow.js files and as ONNX", async () => {
    for (const { name, model, input } of models()) {
      const dir = join(out!, name);
      mkdirSync(dir, { recursive: true });
      let saved: tf.io.ModelArtifacts | null = null;
      await model.save(tf.io.withSaveHandler(async (artifacts) => {
        saved = artifacts;
        return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" } };
      }));
      const artifacts = saved! as tf.io.ModelArtifacts;
      const weightData = new Uint8Array(artifacts.weightData as ArrayBuffer);
      writeFileSync(join(dir, "weights.bin"), weightData);
      writeFileSync(join(dir, "model.json"), JSON.stringify({ modelTopology: artifacts.modelTopology, weightsManifest: [{ paths: ["weights.bin"], weights: artifacts.weightSpecs }] }));
      const onnx = exportOnnx({ name, topology: artifacts.modelTopology, weightSpecs: artifacts.weightSpecs!, weightData });
      if (!onnx.ok) throw new Error(`${name}: ${onnx.unsupported.map((u) => u.reason).join("; ")}`);
      writeFileSync(join(dir, "model.onnx"), onnx.bytes);
      writeFileSync(join(dir, "info.json"), JSON.stringify({ name, input, params: model.countParams(), onnxInput: onnx.inputs[0]?.name, onnxInputShape: onnx.inputs[0]?.shape }));
    }
  }, 120000);
});
