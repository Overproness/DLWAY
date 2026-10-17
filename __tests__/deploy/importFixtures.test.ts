// Files to bring in, for scripts/deploy-onnx-smoke.mjs: an ONNX picture model that takes its channels first (as PyTorch writes it), and a Teachable Machine download, with the numbers they
// answer for one picture so that the browser can be held to them. Only runs when asked (DLWAY_IMPORT_FILES=<directory>), because it writes files.
//
//   DLWAY_IMPORT_FILES=.research-validation/import-files npx vitest run __tests__/deploy/importFixtures.test.ts

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import * as ort from "onnxruntime-node";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { resizeToModel } from "@/lib/deploy/runtime/prep";
import { channelsFirstModel } from "./onnxFiles";

const target = process.env.DLWAY_IMPORT_FILES;

/** The picture the smoke gives both models: 17 × 13, the same bytes everywhere. */
function picture() {
  const width = 17;
  const height = 13;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 3) * 11) % 256;
  return { width, height, data };
}

describe.skipIf(!target)("files to bring in", () => {
  it("writes an ONNX picture model and a Teachable Machine zip, with what each answers for one picture", async () => {
    await mkdir(target!, { recursive: true });
    const pixels = picture();

    // The ONNX file, and what ONNX Runtime says for the picture scaled to 8 × 8 and to -1..1, channels first.
    const bytes = channelsFirstModel();
    await writeFile(join(target!, "pytorch-style.onnx"), bytes);
    const hwc = resizeToModel(pixels, 3, 8, 8).map((v) => v / 127.5 - 1);
    const chw = new Float32Array(3 * 8 * 8);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) for (let c = 0; c < 3; c++) chw[(c * 8 + y) * 8 + x] = hwc[(y * 8 + x) * 3 + c];
    const session = await ort.InferenceSession.create(bytes);
    const answered = await session.run({ pixel_values: new ort.Tensor("float32", chw, [1, 3, 8, 8]) });

    // A Teachable Machine download: a layers model, its weights, and metadata with the labels.
    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.conv2d({ inputShape: [8, 8, 3], filters: 2, kernelSize: 3, activation: "relu" }), tf.layers.globalAveragePooling2d({}), tf.layers.dense({ units: 2, activation: "softmax" })] });
    let artifacts: tf.io.ModelArtifacts | null = null;
    await model.save(tf.io.withSaveHandler(async (a) => ((artifacts = a), { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" } })));
    const saved = artifacts as unknown as tf.io.ModelArtifacts;
    const json = JSON.stringify({ modelTopology: saved.modelTopology, format: "layers-model", generatedBy: "teachablemachine", convertedBy: null, weightsManifest: [{ paths: ["weights.bin"], weights: saved.weightSpecs }] });
    const metadata = JSON.stringify({ packageName: "@teachablemachine/image", modelName: "cups-and-plates", labels: ["Cup", "Plate"], imageSize: 8 });
    await writeFile(join(target!, "teachable-machine.zip"), zipSync({ "model.json": new TextEncoder().encode(json), "weights.bin": new Uint8Array(saved.weightData as ArrayBuffer), "metadata.json": new TextEncoder().encode(metadata) }));
    const input = tf.tensor(Array.from(hwc), [1, 8, 8, 3]);
    const expected = Array.from(await (model.predict(input) as tf.Tensor).data());
    input.dispose();

    await writeFile(join(target!, "expected.json"), JSON.stringify({ onnx: Array.from(answered.probabilities.data as Float32Array), teachable: expected, picture: { width: pixels.width, height: pixels.height } }));
    expect(expected).toHaveLength(2);
  });
});
