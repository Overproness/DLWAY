// Writes bundles of one model for each family of layers the Model Builder can draw to disk, with the answers this machine's TF.js gave for inputs
// that are not just zeros, for scripts/deploy-python-smoke.mjs: the Python runtime rebuilds each model on Keras and must give the same numbers.
// Only runs when asked (DLWAY_PY_FIXTURES=<directory>), because it writes files.
//
//   DLWAY_PY_FIXTURES=.research-validation/py-fixtures npx vitest run __tests__/deploy/pythonFixtures.test.ts

import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { quantizeArtifact } from "@/lib/deploy/quantize";
import { loadModel } from "@/lib/deploy/runtime/model";
import { memorySource } from "@/lib/deploy/runtime/files";
import { pixelsOf } from "@/lib/deploy/bundle/tests";
import { runtimeFromDisk } from "./helpers";

const target = process.env.DLWAY_PY_FIXTURES;

import * as ort from "onnxruntime-node";
import { buildImportedBundle } from "@/lib/deploy/bundle/importOnnx";
import { readOnnxFile } from "@/lib/deploy/import/onnxReader";
import { resolveOnnxSignature } from "@/lib/deploy/import/onnxSignature";
import type { Ort } from "@/lib/deploy/runtime/onnx";
import { families } from "./families";
import { channelsFirstModel, idsModel, tableModel } from "./onnxFiles";

describe.skipIf(!target)("bundles of each layer family, for the Python runtime", () => {
  it.each(families.map((f) => [f.name, f] as const))("writes %s", async (_name, family) => {
    tf.randomUniform([1]).dispose();
    const model = family.model();
    if (family.fit) await family.fit(model);
    const trained = await serializeModelArtifact(model, { modelName: family.name, kind: "model", modality: family.modality ?? { input: "tabular", output: "classification" }, ...(family.modality?.input === "text" ? { tokenizer: { scheme: "hashing-v1", vocabSize: 200 } } : {}) });
    const signature = family.signature(model);
    const runtime = await runtimeFromDisk();
    // The model as trained, and (for two families) with its weights stored as 16-bit floats and as 8-bit integers: the Python runtime reads those too.
    const variants: [string, typeof trained][] = [[family.name, trained]];
    if (["dense-stack", "conv2d-net", "text-lstm"].includes(family.name)) for (const precision of ["float16", "uint8"] as const) variants.push([`${family.name}-${precision}`, quantizeArtifact(trained, precision)]);
    for (const [folder, artifact] of variants) {
      const bundle = await buildBundle({ artifact, signature, runtime }, tf);
      const loaded = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
      const cases = [];
      for (const input of family.inputs(model)) {
        const given = typeof input === "object" && input !== null && "pixels" in input ? pixelsOf((input as { pixels: { width: number; height: number; data: string } }).pixels) : input;
        cases.push({ input, raw: await loaded.predictRaw(given as never) });
      }
      loaded.dispose();
      const write = async (path: string, data: string | Uint8Array) => {
        const full = join(target!, folder, path);
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, data);
      };
      for (const file of bundle.files) await write(`bundle/${file.path}`, file.bytes);
      // The same model as an ONNX file, for the Python runtime on ONNX Runtime (no TensorFlow): the answers to expect are the same TF.js's.
      const onnx = await buildBundle({ artifact, signature, runtime, backend: "onnx" }, tf);
      for (const file of onnx.files) await write(`bundle-onnx/${file.path}`, file.bytes);
      await write("extra.json", JSON.stringify({ family: folder, cases }, null, 2));
      expect(cases.length).toBeGreaterThan(0);
    }
    model.dispose();
  });
});

describe.skipIf(!target)("ONNX files made elsewhere, for the Python runtime", () => {
  it("writes a picture model that takes its channels first, a table model and a model that reads 64-bit ids, with the answers ONNX Runtime gave in this process", async () => {
    const node = ort as unknown as Ort;
    const runtime = await runtimeFromDisk();
    const pixels = (width: number, height: number) => {
      const bytes = new Uint8Array(width * height * 4);
      for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + (i >> 3) * 11) % 256;
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { width, height, data: btoa(binary) };
    };
    const jobs: [string, Uint8Array, Record<string, unknown>, unknown[]][] = [
      ["imported-nchw", channelsFirstModel(), { scale: "-1..1", classNames: ["a", "b", "c"] }, [{ pixels: pixels(17, 13) }, { pixels: pixels(8, 8) }, { pixels: pixels(31, 5) }]],
      ["imported-table", tableModel("softmax"), { classNames: ["low", "mid", "high"] }, [{ feature_0: 0.3, feature_1: -0.2, feature_2: 0.5, feature_3: 0.1 }, { feature_0: 1, feature_1: 1, feature_2: 1, feature_3: 1 }]],
      ["imported-ids", idsModel(), {}, [{ tensor: [1, 2, 3, 4, 5, 6] }, { tensor: [29, 0, 3, 3, 17, 8] }]],
    ];
    // The files the tools people use write (torch.onnx.export, skl2onnx), with the numbers each framework gave: the Python runtime must give them too.
    const realDir = join(process.cwd(), "__tests__/deploy/fixtures/real-onnx");
    const real = JSON.parse(readFileSync(join(realDir, "manifest.json"), "utf8")).cases as { file: string; input: string; sample: number[][]; classes?: number }[];
    for (const c of real) {
      if (c.file.includes("zipmap") || c.file.includes("external")) continue; // refused on import, and covered by importRealOnnx.test.ts
      const fields = (values: number[]) => Object.fromEntries(values.map((v, i) => [`feature_${i}`, v]));
      const inputs: unknown[] = c.input === "pixel_values" ? [{ pixels: pixels(17, 13) }, { pixels: pixels(8, 8) }] : c.input === "input_ids" ? [{ tensor: c.sample[0] }, { tensor: [29, 0, 3, 3, 17, 8] }] : [fields(c.sample[0]), fields(c.sample[0].map((v) => v * -1))];
      jobs.push([`real-${c.file.replace(".onnx", "")}`, new Uint8Array(readFileSync(join(realDir, c.file))), c.classes ? { classNames: ["a", "b", "c"].slice(0, c.classes) } : {}, inputs]);
    }
    for (const [folder, bytes, corrections, inputs] of jobs) {
      const info = readOnnxFile(bytes);
      const resolved = resolveOnnxSignature(info, corrections);
      const open = (shell: { files: { path: string; bytes: Uint8Array }[] }) => loadModel({ ort: node, onnx: { session: { executionProviders: ["cpu"] } }, source: memorySource(asMemoryFiles(shell.files as never)) });
      const bundle = await buildImportedBundle({ onnx: { bytes, info }, signature: resolved.signature, name: folder, runtime, open });
      const loaded = await open(bundle);
      const cases = [];
      for (const input of inputs) {
        const given = typeof input === "object" && input !== null && "pixels" in input ? pixelsOf((input as { pixels: { width: number; height: number; data: string } }).pixels) : input;
        cases.push({ input, raw: await loaded.predictRaw(given as never) });
      }
      loaded.dispose();
      for (const file of bundle.files) {
        const full = join(target!, folder, "bundle-onnx", file.path);
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, file.bytes);
      }
      await writeFile(join(target!, folder, "extra.json"), JSON.stringify({ family: folder, cases }, null, 2));
      expect(cases.length).toBeGreaterThan(0);
    }
  });
});
