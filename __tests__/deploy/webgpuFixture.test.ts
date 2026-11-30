// Writes bundles published with WebGPU for scripts/deploy-webgpu-smoke.mjs, which serves them and opens them in a browser that has WebGPU and in one that does not. Only runs when
// asked (DLWAY_WEBGPU_FIXTURE=<directory>), because it writes files.
//
//   DLWAY_WEBGPU_FIXTURE=.research-validation/webgpu-fixture npx vitest run __tests__/deploy/webgpuFixture.test.ts
//
// Five bundles: a table model and a 96 × 96 picture model, each on TF.js and on ONNX Runtime with WebGPU on, and the table model on TF.js without it (which must never fetch a WebGPU
// build). The picture models also work offline, to check the WebGPU builds are kept by the page's service worker. Each comes with an input and the raw answer this machine's
// CPU gave for it.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { runtimeFromDisk, trainedArtifact } from "./helpers";

const target = process.env.DLWAY_WEBGPU_FIXTURE;

/** The spike's 96 × 96 picture model (docs/measurements/m11-ort-webgpu-report.md), with seeded weights: what it answers does not matter, only that every engine gives the same. */
async function pictureArtifact() {
  tf.setBackend("cpu");
  const conv = (filters: number, inputShape?: number[]) => tf.layers.conv2d({ filters, kernelSize: 3, activation: "relu", padding: "same", kernelInitializer: tf.initializers.glorotUniform({ seed: filters }), ...(inputShape ? { inputShape } : {}) });
  const pool = () => tf.layers.maxPooling2d({ poolSize: 2 });
  const model = tf.sequential({
    layers: [conv(32, [96, 96, 3]), pool(), conv(64), pool(), conv(128), pool(), conv(128), tf.layers.globalAveragePooling2d({}), tf.layers.dense({ units: 64, activation: "relu", kernelInitializer: tf.initializers.glorotUniform({ seed: 1 }) }), tf.layers.dense({ units: 5, activation: "softmax", kernelInitializer: tf.initializers.glorotUniform({ seed: 2 }) })],
  });
  return serializeModelArtifact(model, { modelName: "pictures-96", kind: "model", modality: { input: "image", output: "classification" }, classNames: ["a", "b", "c", "d", "e"] });
}

/** A 96 × 96 picture with something in it, as RGBA bytes (what a page turns a photo into). */
function picture() {
  const data = new Uint8Array(96 * 96 * 4);
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) data.set([(x * 5 + y) % 256, (y * 7) % 256, ((x ^ y) * 3) % 256, 255], (y * 96 + x) * 4);
  return { width: 96, height: 96, data };
}

describe.skipIf(!target)("bundles published with WebGPU, for the browser smoke", { timeout: 300_000 }, () => {
  it("writes each, with an input and the answer this machine's CPU gave", async () => {
    const runtime = await runtimeFromDisk();
    const table = await trainedArtifact("softmax");
    const pictures = await pictureArtifact();
    const cases = [
      { name: "table-tfjs", artifact: table, backend: "tfjs", webgpu: true },
      { name: "table-onnx", artifact: table, backend: "onnx", webgpu: true },
      { name: "table-tfjs-plain", artifact: table, backend: "tfjs", webgpu: false },
      { name: "pictures-tfjs", artifact: pictures, backend: "tfjs", webgpu: true, offline: true },
      { name: "pictures-onnx", artifact: pictures, backend: "onnx", webgpu: true, offline: true },
    ] as const;
    for (const c of cases) {
      const signature = resolveSignature({ artifact: c.artifact }).signature;
      const bundle = await buildBundle({ artifact: c.artifact, signature, runtime, backend: c.backend, webgpu: c.webgpu, app: "offline" in c ? { offline: true } : undefined }, tf);
      const model = await loadModel({ tf, source: memorySource(asMemoryFiles((await buildBundle({ artifact: c.artifact, signature, runtime }, tf)).files)) });
      const input = signature.input.kind === "image" ? { picture: { width: 96, height: 96, data: Array.from(picture().data) } } : { values: { x: 0.7, y: 0.3 } };
      const raw = await model.predictRaw(signature.input.kind === "image" ? (picture() as never) : (input as { values: Record<string, number> }).values);
      model.dispose();
      const write = async (path: string, data: string | Uint8Array) => {
        const full = join(target!, c.name, path);
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, data);
      };
      for (const file of bundle.files) await write(`site/${file.path}`, file.bytes);
      await write("expected.json", JSON.stringify({ ...input, raw, webgpu: c.webgpu, backend: c.backend, offline: "offline" in c }, null, 2));
      expect(signature.input.kind).toBe(c.artifact === pictures ? "image" : "tabular");
    }
  });
});
