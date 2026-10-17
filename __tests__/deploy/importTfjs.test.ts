// A TensorFlow.js model that was made somewhere else, brought in to be deployed: read from its model.json and weight files (or the zip Teachable Machine gives) with the labels file where
// there is one, and from there deployed like any model: signature from the file, what the file cannot say left to the person, a page that answers as the imported model does.

import * as tf from "@tensorflow/tfjs";
import { zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { expandZips, readTfjsModel, type PickedFile } from "@/lib/deploy/import/tfjs";
import { parseLabels } from "@/lib/deploy/import/labels";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import type { Tf } from "@/lib/deploy/runtime/prep";
import { runtimeFromDisk } from "./helpers";

vi.setConfig({ testTimeout: 60_000 });
const tfNs = tf as unknown as Tf;
const encode = (text: string) => new TextEncoder().encode(text);

/** A model saved the way TensorFlow.js's own save does: model.json and a weights file, as picked files. */
async function savedFiles(model: tf.LayersModel, extra: PickedFile[] = []): Promise<PickedFile[]> {
  let artifacts: tf.io.ModelArtifacts | null = null;
  await model.save(tf.io.withSaveHandler(async (a) => ((artifacts = a), { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" } })));
  const a = artifacts as unknown as tf.io.ModelArtifacts;
  const json = { modelTopology: a.modelTopology, format: "layers-model", generatedBy: "test", convertedBy: null, weightsManifest: [{ paths: ["weights.bin"], weights: a.weightSpecs }] };
  return [{ name: "model.json", bytes: encode(JSON.stringify(json)) }, { name: "weights.bin", bytes: new Uint8Array(a.weightData as ArrayBuffer) }, ...extra];
}

const classifier = () => tf.sequential({ layers: [tf.layers.dense({ units: 5, activation: "relu", inputShape: [4] }), tf.layers.dense({ units: 3, activation: "softmax" })] });
const picture = () => tf.sequential({ layers: [tf.layers.conv2d({ inputShape: [8, 8, 3], filters: 2, kernelSize: 3, activation: "relu" }), tf.layers.globalAveragePooling2d({}), tf.layers.dense({ units: 2, activation: "softmax" })] });

describe("class names from a labels file", () => {
  it("reads one name a line, with or without the index in front", () => {
    expect(parseLabels("cat\ndog\n")).toEqual(["cat", "dog"]);
    expect(parseLabels("0 Cat\r\n1 Dog\r\n2 Bird")).toEqual(["Cat", "Dog", "Bird"]);
    expect(parseLabels(["Class 1", "Class 2"])).toEqual(["Class 1", "Class 2"]);
    expect(parseLabels("1 Cat\n2 Dog")).toEqual(["1 Cat", "2 Dog"]);
    expect(parseLabels("a\na")).toBeNull();
    expect(parseLabels("")).toBeNull();
    expect(parseLabels(null)).toBeNull();
  });
});

describe("a TensorFlow.js model brought in from files", () => {
  it("is read from model.json and its weights, and is a table model asking for its columns by number until they are named", async () => {
    tf.randomUniform([1]).dispose();
    const files = await savedFiles(classifier());
    const read = await readTfjsModel(files, tfNs);
    if (!read.ok) throw new Error(read.reason);
    expect(read.source).toBe("tfjs");
    expect(read.artifact.modality).toEqual({ input: "tabular", output: "classification" });
    expect(read.artifact.inputShape).toEqual([4]);
    expect(read.notes.join(" ")).toMatch(/does not name the classes/);
    expect(read.notes.join(" ")).toMatch(/columns of the table/);
    const { signature, findings } = resolveSignature({ artifact: read.artifact });
    expect(signature.input.kind).toBe("tabular");
    expect(findings.length).toBeGreaterThanOrEqual(0);
  });

  it("deploys: the signature is completed by the person's corrections, and the bundle answers as the original model does", async () => {
    tf.randomUniform([1]).dispose();
    const original = classifier();
    const files = await savedFiles(original, [{ name: "labels.txt", bytes: encode("0 low\n1 mid\n2 high\n") }]);
    const read = await readTfjsModel(files, tfNs);
    if (!read.ok) throw new Error(read.reason);
    expect(read.artifact.classNames).toEqual(["low", "mid", "high"]);
    const { signature, ready } = (() => {
      const r = resolveSignature({ artifact: read.artifact, corrections: { fields: { x1: { min: 0, max: 1, default: 0.5 } } } });
      return { signature: r.signature, ready: r.ready };
    })();
    expect(signature.outputs[0]).toMatchObject({ kind: "classes", labels: ["low", "mid", "high"] });
    expect(ready).toBe(true);
    const bundle = await buildBundle({ artifact: read.artifact, signature, runtime: await runtimeFromDisk() }, tfNs);
    const loaded = await loadModel({ tf: tfNs, source: memorySource(asMemoryFiles(bundle.files)) });
    expect((await loaded.runTests()).failures).toEqual([]);
    const values = Object.fromEntries(signature.input.kind === "tabular" ? signature.input.fields.map((f, i) => [f.name, 0.2 + i * 0.1]) : []);
    const [row] = await loaded.predictRaw(values);
    const direct = original.predict(tf.tensor2d([Object.values(values) as number[]])) as tf.Tensor;
    const wanted = Array.from(await direct.data());
    row.forEach((v, i) => expect(v).toBeCloseTo(wanted[i], 5));
    loaded.dispose();
  });

  it("reads a Teachable Machine download: the zip is opened, the labels are the classes, and pixels are scaled from -1 to 1", async () => {
    tf.randomUniform([1]).dispose();
    const files = await savedFiles(picture());
    const metadata = JSON.stringify({ packageName: "@teachablemachine/image", modelName: "my-image-model", labels: ["Cup", "Plate"], imageSize: 8 });
    const zip = zipSync({ "model.json": files[0].bytes, "weights.bin": files[1].bytes, "metadata.json": encode(metadata) });
    expect((await expandZips([{ name: "tm.zip", bytes: zip }])).map((f) => f.name).sort()).toEqual(["metadata.json", "model.json", "weights.bin"]);
    const read = await readTfjsModel([{ name: "tm.zip", bytes: zip }], tfNs);
    if (!read.ok) throw new Error(read.reason);
    expect(read.source).toBe("teachable-machine");
    expect(read.artifact.modelName).toBe("my-image-model");
    expect(read.artifact.classNames).toEqual(["Cup", "Plate"]);
    expect(read.artifact.modality).toEqual({ input: "image", output: "classification" });
    expect(read.corrections.scale).toBe("-1..1");
    const { signature } = resolveSignature({ artifact: read.artifact, corrections: read.corrections });
    expect(signature.input).toMatchObject({ kind: "image", height: 8, width: 8, channels: 3, scale: "-1..1" });
    expect(signature.outputs[0]).toMatchObject({ kind: "classes", labels: ["Cup", "Plate"] });
  });

  it("says what is wrong with files it cannot read, in words", async () => {
    expect(await readTfjsModel([{ name: "notes.txt", bytes: encode("hello") }], tfNs)).toMatchObject({ ok: false, reason: expect.stringMatching(/No model\.json/) });
    expect(await readTfjsModel([{ name: "model.json", bytes: encode("{not json") }], tfNs)).toMatchObject({ ok: false });
    expect(await readTfjsModel([{ name: "model.json", bytes: encode(JSON.stringify({ format: "graph-model", modelTopology: { node: [] } })) }], tfNs)).toMatchObject({ ok: false, reason: expect.stringMatching(/graph model/) });
    const files = await savedFiles(classifier());
    expect(await readTfjsModel([files[0]], tfNs)).toMatchObject({ ok: false, reason: expect.stringMatching(/weights\.bin was not among the files/) });
    const extra = await readTfjsModel([...files, { name: "labels.txt", bytes: encode("a\nb\n") }], tfNs);
    if (!extra.ok) throw new Error(extra.reason);
    expect(extra.artifact.classNames).toBeUndefined();
    expect(extra.notes.join(" ")).toMatch(/lists 2 names and the model gives 3 numbers/);
  });
});
