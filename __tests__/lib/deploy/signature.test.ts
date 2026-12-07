// The signature, worked out for each kind of model and each missing fact. The topologies are real: they are what TF.js
// writes when it saves a model, not hand-made look-alikes.

import { beforeAll, describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import type { ColumnProfile } from "@/lib/dataHub/eda";
import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { labelOf, resolveSignature } from "@/lib/deploy/signature/resolve";
import { embeddingRows, outputForms } from "@/lib/deploy/signature/topology";

async function topologyOf(model: tf.LayersModel): Promise<unknown> {
  let captured: tf.io.ModelArtifacts | undefined;
  await model.save(tf.io.withSaveHandler(async (artifacts) => { captured = artifacts; return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: "JSON" as const } }; }));
  return captured!.modelTopology;
}

const dense = (units: number, activation?: string, inputShape?: number[]) => tf.layers.dense({ units, ...(activation ? { activation: activation as "sigmoid" } : {}), ...(inputShape ? { inputShape } : {}) });

const topologies: Record<string, unknown> = {};
beforeAll(async () => {
  topologies.binary = await topologyOf(tf.sequential({ layers: [dense(6, "relu", [2]), dense(1, "sigmoid")] }));
  topologies.softmax = await topologyOf(tf.sequential({ layers: [dense(6, "relu", [2]), dense(3, "softmax")] }));
  topologies.regression = await topologyOf(tf.sequential({ layers: [dense(6, "relu", [2]), dense(1)] }));
  topologies.activationLayer = await topologyOf(tf.sequential({ layers: [dense(6, undefined, [2]), dense(3), tf.layers.activation({ activation: "softmax" })] }));
  topologies.embedding20 = await topologyOf(tf.sequential({ layers: [tf.layers.embedding({ inputDim: 20, outputDim: 4, inputLength: 12 }), tf.layers.globalAveragePooling1d(), dense(3, "softmax")] }));
  const input = tf.input({ shape: [2] });
  const trunk = dense(6, "relu").apply(input) as tf.SymbolicTensor;
  const species = tf.layers.dense({ units: 3, activation: "softmax", name: "species" }).apply(trunk) as tf.SymbolicTensor;
  const total = tf.layers.dense({ units: 1, name: "total" }).apply(trunk) as tf.SymbolicTensor;
  topologies.multi = await topologyOf(tf.model({ inputs: input, outputs: [species, total] }));
});

function artifact(overrides: Partial<ModelArtifactFile> = {}): ModelArtifactFile {
  return {
    formatVersion: 1,
    kind: "model",
    modelName: "m",
    savedAt: "2026-01-01T00:00:00.000Z",
    framework: "tfjs",
    modality: { input: "tabular", output: "classification" },
    inputShape: [2],
    featureNames: ["petal_length", "petal_width"],
    topology: topologies.binary,
    weightSpecs: [],
    weightDataBase64: "",
    ...overrides,
  } as ModelArtifactFile;
}

const ids = (findings: { id: string }[]) => findings.map((f) => f.id);

describe("outputForms, read from real saved topologies", () => {
  it("tells a binary model from a classifier from a regressor", () => {
    expect(outputForms(topologies.binary)).toEqual([{ units: 1, activation: "sigmoid" }]);
    expect(outputForms(topologies.softmax)).toEqual([{ units: 3, activation: "softmax" }]);
    expect(outputForms(topologies.regression)).toEqual([{ units: 1, activation: "linear" }]);
  });

  it("reads a softmax that is its own layer, taking the units from the layer before it", () => {
    expect(outputForms(topologies.activationLayer)).toEqual([{ units: 3, activation: "softmax" }]);
  });

  it("reads every output of a model with several, in the model's order", () => {
    expect(outputForms(topologies.multi)).toEqual([
      { units: 3, activation: "softmax" },
      { units: 1, activation: "linear" },
    ]);
  });

  it("answers with nothing for a topology it cannot read", () => {
    expect(outputForms(null)).toEqual([]);
    expect(outputForms({})).toEqual([]);
    expect(outputForms({ class_name: "Model", config: { layers: [] } })).toEqual([]);
    expect(outputForms("nonsense")).toEqual([]);
  });
});

describe("the signature of a table model", () => {
  it("is a binary output for one sigmoid unit and two class names (the case that could not be deployed)", () => {
    const { signature, findings, ready } = resolveSignature({ artifact: artifact({ classNames: ["no", "yes"] }) });
    expect(signature.outputs).toEqual([{ kind: "binary", name: "prediction", labels: ["no", "yes"], threshold: 0.5 }]);
    expect(signature.input.kind).toBe("tabular");
    expect(ready).toBe(true);
    expect(findings.filter((f) => f.severity !== "info")).toEqual([]);
  });

  it("is a classes output for a softmax over the recorded classes", () => {
    const { signature, ready } = resolveSignature({ artifact: artifact({ topology: topologies.softmax, classNames: ["a", "b", "c"] }) });
    expect(signature.outputs).toEqual([{ kind: "classes", name: "prediction", labels: ["a", "b", "c"], form: "softmax", topK: 5 }]);
    expect(ready).toBe(true);
  });

  it("reads a softmax that is its own layer as a classes output", () => {
    const { signature } = resolveSignature({ artifact: artifact({ topology: topologies.activationLayer, classNames: ["a", "b", "c"] }) });
    expect(signature.outputs[0]).toMatchObject({ kind: "classes", form: "softmax" });
  });

  it("is a number for a regression model, named after the target column when the model's asset records it", () => {
    const { signature } = resolveSignature({ artifact: artifact({ topology: topologies.regression, modality: { input: "tabular", output: "regression" } }), metadata: { targetColumn: "price" } });
    expect(signature.outputs).toEqual([{ kind: "number", name: "price", decimals: 4 }]);
  });

  it("has one output per head for a model with several, each read by its own task", () => {
    const heads = [
      { name: "species", targetColumn: "species", taskType: "classification" as const, classNames: ["a", "b", "c"] },
      { name: "total", targetColumn: "total", taskType: "regression" as const },
    ];
    const { signature, ready } = resolveSignature({ artifact: artifact({ topology: topologies.multi, modality: { input: "tabular", output: "unknown" }, classNames: undefined, heads }) });
    expect(signature.outputs).toEqual([
      { kind: "classes", name: "species", labels: ["a", "b", "c"], form: "softmax", topK: 5 },
      { kind: "number", name: "total", decimals: 4 },
    ]);
    expect(ready).toBe(true);
  });

  it("blocks when a model's record lists a different number of outputs than its layers have", () => {
    const heads = [
      { name: "a", targetColumn: "a", taskType: "regression" as const },
      { name: "b", targetColumn: "b", taskType: "regression" as const },
      { name: "c", targetColumn: "c", taskType: "regression" as const },
    ];
    const { findings, ready } = resolveSignature({ artifact: artifact({ topology: topologies.multi, heads }) });
    expect(ids(findings)).toContain("output-count-mismatch");
    expect(ready).toBe(false);
  });

  it("builds one field per recorded column, labelled for a person", () => {
    const { signature } = resolveSignature({ artifact: artifact({ classNames: ["no", "yes"] }) });
    expect(signature.input).toEqual({
      kind: "tabular",
      fields: [
        { name: "petal_length", label: "Petal length", type: "number", required: true },
        { name: "petal_width", label: "Petal width", type: "number", required: true },
      ],
    });
  });

  it("takes each field's type, range and starting value from the training data's profile", () => {
    const profile: ColumnProfile[] = [
      { header: "petal_length", kind: "numeric", count: 10, missing: 0, distinct: 8, numeric: { min: 1, max: 7, mean: 3.7, median: 4, std: 1.7, histogram: [] } },
      { header: "petal_width", kind: "numeric", count: 10, missing: 0, distinct: 8, numeric: { min: 0.1, max: 2.5, mean: 1.2, median: 1.3, std: 0.7, histogram: [] } },
    ];
    const { signature, findings } = resolveSignature({ artifact: artifact({ classNames: ["no", "yes"] }), profile });
    expect(signature.input.kind === "tabular" && signature.input.fields).toEqual([
      { name: "petal_length", label: "Petal length", type: "integer", min: 1, max: 7, default: 4, required: true },
      { name: "petal_width", label: "Petal width", type: "number", min: 0.1, max: 2.5, default: 1.3, required: true },
    ]);
    expect(ids(findings)).not.toContain("field-ranges-unknown");
  });

  it("says plainly when there is no profile, and applies a person's edits to a field", () => {
    const { signature, findings } = resolveSignature({
      artifact: artifact({ classNames: ["no", "yes"] }),
      corrections: { fields: { petal_width: { label: "Width of the petal", unit: "cm", min: 0, max: 3 } } },
    });
    expect(ids(findings)).toContain("field-ranges-unknown");
    expect(signature.input.kind === "tabular" && signature.input.fields[1]).toMatchObject({ name: "petal_width", label: "Width of the petal", unit: "cm", min: 0, max: 3 });
  });

  it("names columns feature_0, feature_1… with a warning when the model recorded none", () => {
    const { signature, findings, ready } = resolveSignature({ artifact: artifact({ featureNames: undefined, classNames: ["no", "yes"] }) });
    expect(signature.input.kind === "tabular" && signature.input.fields.map((f) => f.name)).toEqual(["feature_0", "feature_1"]);
    expect(findings.find((f) => f.id === "feature-names-missing")?.severity).toBe("warning");
    expect(ready).toBe(true);
  });

  it("finds the column names in what the model's asset records when the file has none", () => {
    const { signature, findings } = resolveSignature({ artifact: artifact({ featureNames: undefined, classNames: ["no", "yes"] }), metadata: { featureNames: ["a", "b"] } });
    expect(signature.input.kind === "tabular" && signature.input.fields.map((f) => f.name)).toEqual(["a", "b"]);
    expect(ids(findings)).not.toContain("feature-names-missing");
  });

  it("blocks when the recorded columns and the model's input width disagree", () => {
    const { findings, ready } = resolveSignature({ artifact: artifact({ featureNames: ["only_one"], classNames: ["no", "yes"] }) });
    expect(ids(findings)).toContain("feature-count-mismatch");
    expect(ready).toBe(false);
  });

  it("names the classes class_0, class_1… with a warning when none were recorded, or the wrong number", () => {
    const none = resolveSignature({ artifact: artifact({ topology: topologies.softmax }) });
    expect(none.signature.outputs[0]).toMatchObject({ kind: "classes", labels: ["class_0", "class_1", "class_2"] });
    expect(ids(none.findings)).toContain("labels-missing");
    const wrong = resolveSignature({ artifact: artifact({ topology: topologies.softmax, classNames: ["a", "b"] }) });
    expect(wrong.signature.outputs[0]).toMatchObject({ labels: ["class_0", "class_1", "class_2"] });
    expect(wrong.findings.find((f) => f.id === "labels-missing")?.message).toContain("lists 2 class names but answers with 3");
    expect(none.ready && wrong.ready).toBe(true);
  });

  it("takes class names from a person's correction before anything the model recorded", () => {
    const { signature } = resolveSignature({ artifact: artifact({ classNames: ["a", "b"] }), corrections: { classNames: ["no", "yes"] } });
    expect(signature.outputs[0]).toMatchObject({ kind: "binary", labels: ["no", "yes"] });
  });

  it("blocks an output it cannot tell, says what the layers suggest, and is ready once a person says", () => {
    const unknown = artifact({ modality: { input: "tabular", output: "unknown" } });
    const first = resolveSignature({ artifact: unknown });
    expect(first.ready).toBe(false);
    expect(first.findings.find((f) => f.id === "output-unknown")?.message).toContain("single unit");
    const corrected = resolveSignature({ artifact: unknown, corrections: { modality: { output: "regression" } } });
    expect(corrected.ready).toBe(true);
    expect(corrected.signature.outputs[0]).toMatchObject({ kind: "number" });
  });

  it("reads a model whose topology cannot be read by the labels it recorded, and decodes by the row's length", () => {
    const { signature, ready } = resolveSignature({ artifact: artifact({ topology: { nothing: true }, classNames: ["no", "yes"] }) });
    expect(signature.outputs[0]).toMatchObject({ kind: "classes", labels: ["no", "yes"], form: "softmax" });
    expect(ready).toBe(true);
  });
});

describe("the signature of other kinds of model", () => {
  it("reads a picture model's size and channels from its input shape", () => {
    const { signature, findings } = resolveSignature({ artifact: artifact({ modality: { input: "image", output: "classification" }, inputShape: [28, 28, 1], featureNames: undefined, classNames: ["a", "b"] }) });
    expect(signature.input).toEqual({ kind: "image", height: 28, width: 28, channels: 1, fit: "stretch", scale: "0..1" });
    expect(ids(findings)).not.toContain("image-size-guessed");
  });

  it("warns when a picture model's input shape is not height × width × channels", () => {
    const { signature, findings } = resolveSignature({ artifact: artifact({ modality: { input: "image", output: "classification" }, inputShape: [1, 28, 28], featureNames: undefined, classNames: ["a", "b"] }) });
    expect(signature.input).toMatchObject({ kind: "image", height: 28, width: 28 });
    expect(ids(findings)).toContain("image-size-guessed");
  });

  it("warns about a text model whose tokenizer was not recorded, and not about one whose was", () => {
    const base = { modality: { input: "text" as const, output: "classification" as const }, inputShape: [64], featureNames: undefined, classNames: ["no", "yes"] };
    const guessed = resolveSignature({ artifact: artifact(base) });
    expect(guessed.signature.input).toEqual({ kind: "text", maxLength: 64, tokenizer: { scheme: "hashing-v1", vocabSize: 10000 } });
    expect(ids(guessed.findings)).toContain("tokenizer-not-recorded");
    const recorded = resolveSignature({ artifact: artifact({ ...base, tokenizer: { scheme: "hashing-v1", vocabSize: 5000 } }) });
    expect(recorded.signature.input).toMatchObject({ kind: "text", tokenizer: { vocabSize: 5000 } });
    expect(ids(recorded.findings)).not.toContain("tokenizer-not-recorded");
  });

  it("keeps the ids a text is turned into inside the model's embedding table (a 20-row table was given ids up to 9,999)", () => {
    expect(embeddingRows(topologies.embedding20)).toBe(20);
    expect(embeddingRows(topologies.binary)).toBeNull();
    const base = { modality: { input: "text" as const, output: "classification" as const }, inputShape: [12], featureNames: undefined, classNames: ["a", "b", "c"], topology: topologies.embedding20 };
    // Never told its tokenizer: the default one, with the table's size in place of 10,000.
    const guessed = resolveSignature({ artifact: artifact(base) });
    expect(guessed.signature.input).toEqual({ kind: "text", maxLength: 12, tokenizer: { scheme: "hashing-v1", vocabSize: 20 } });
    expect(ids(guessed.findings)).toEqual(expect.arrayContaining(["tokenizer-not-recorded", "tokenizer-larger-than-model"]));
    // One that was told it, larger than the table.
    const recorded = resolveSignature({ artifact: artifact({ ...base, tokenizer: { scheme: "hashing-v1", vocabSize: 5000 } }) });
    expect(recorded.signature.input).toMatchObject({ tokenizer: { vocabSize: 20 } });
    // One that fits is left as it is, and says nothing.
    const fits = resolveSignature({ artifact: artifact({ ...base, tokenizer: { scheme: "hashing-v1", vocabSize: 20 } }) });
    expect(fits.signature.input).toMatchObject({ tokenizer: { vocabSize: 20 } });
    expect(ids(fits.findings)).not.toContain("tokenizer-larger-than-model");
    // A vocabulary's own ids cannot be moved into a smaller table: said, not changed.
    const words = resolveSignature({ artifact: artifact({ ...base, tokenizer: { scheme: "whitespace", vocabSize: 5000 } }) });
    expect(words.signature.input).toMatchObject({ tokenizer: { scheme: "whitespace", vocabSize: 5000 } });
    expect(ids(words.findings)).toContain("tokenizer-larger-than-model");
  });

  it("reads a head on an encoder as an encoded input of the encoder's kind", () => {
    const encoder = { kind: "text" as const, modelId: "Xenova/all-MiniLM-L6-v2", dtype: "q8" as const, pooling: "mean" as const, normalize: true, dimension: 2 };
    const { signature, ready } = resolveSignature({ artifact: artifact({ modality: { input: "text", output: "classification" }, featureNames: undefined, encoder, classNames: ["no", "yes"] }) });
    expect(signature.input).toEqual({ kind: "encoded", source: "text", encoder });
    expect(ready).toBe(true);
  });

  it("blocks audio, which models trained in DLWAY cannot take yet", () => {
    const { findings, ready } = resolveSignature({ artifact: artifact({ modality: { input: "audio", output: "classification" }, inputShape: [16000], featureNames: undefined, classNames: ["a", "b"] }) });
    expect(ids(findings)).toContain("audio-unsupported");
    expect(ready).toBe(false);
  });

  it("blocks an input it cannot tell, and falls back to a raw tensor", () => {
    const { signature, ready } = resolveSignature({ artifact: artifact({ modality: { input: "unknown", output: "classification" }, classNames: ["no", "yes"] }) });
    expect(signature.input).toEqual({ kind: "tensor", shape: [2], dtype: "float32" });
    expect(ready).toBe(false);
  });
});

describe("labelOf", () => {
  it("turns a column name into words", () => {
    expect(labelOf("sepal_length")).toBe("Sepal length");
    expect(labelOf("petalWidth")).toBe("Petal Width");
    expect(labelOf("age")).toBe("Age");
    expect(labelOf("x.y-z")).toBe("X y z");
    expect(labelOf("___")).toBe("___");
  });
});
