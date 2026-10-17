// A model whose preprocessing travels with it: the signature asks for the raw columns, the bundle carries the program, the runtime in the bundle makes the model's numbers from what is
// entered, its own sample inputs pass, a scaled target comes back in its own units, and the check that compares the program with the real pipeline passes. With
// DLWAY_PY_FIXTURES=<directory> the bundle is written for scripts/deploy-python-check.py, so that Python gives the same answers.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import "@/lib/ml/preprocessing/transforms";
import { PipelineRunner } from "@/lib/ml/preprocessing/pipeline";
import type { CellValue, Column, ColumnType, DataFrame } from "@/lib/ml/preprocessing/types";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { runChecks } from "@/lib/deploy/checks/run";
import { checkPrep, sampleRawRows } from "@/lib/deploy/prep/check";
import { serializePrepFlow } from "@/lib/ml/preprocessing/serialization";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { tokenizerFromPrep } from "@/lib/deploy/prep/tokenizer";
import { tokenizeWith } from "@/lib/deploy/runtime/prep";
import { bundleOf, FEATURES, prepared } from "./prepHelpers";
import { runtimeFromDisk } from "./helpers";

const target = process.env.DLWAY_PY_FIXTURES;

const column = (name: string, type: ColumnType, values: CellValue[]): Column => ({ name, type, values });

describe("a model with its preparation", () => {
  it("is asked for the raw columns, as they are in the person's data, with what is known about each", async () => {
    const { resolved } = await bundleOf();
    expect(resolved.ready).toBe(true);
    const input = resolved.signature.input;
    if (input.kind !== "tabular") throw new Error("a table");
    expect(input.fields.map((f) => [f.name, f.type, f.required])).toEqual([
      ["age", "number", false], // the preparation fills a blank age
      ["income", "number", true],
      ["plan", "category", true],
      ["member", "boolean", true],
      ["joined", "date", true],
    ]);
    expect(input.fields.find((f) => f.name === "plan")?.options).toEqual(["basic", "free", "pro", "team"]);
    expect(input.prep?.output).toEqual(FEATURES);
    expect(resolved.findings.map((f) => f.id)).toContain("raw-inputs");
  });

  it("keeps the numbers the model reads when the person asks for them", async () => {
    const artifact = (await bundleOf()).artifact;
    const { lowered } = await prepared();
    const features = resolveSignature({ artifact, prep: { lowered }, corrections: { inputs: "features" } });
    const input = features.signature.input;
    expect(input.kind === "tabular" && input.prep).toBeFalsy();
    expect(input.kind === "tabular" && input.fields.map((f) => f.name)).toEqual(FEATURES);
  });

  it("gives a scaled target back in the units of the data, in the signature's output", async () => {
    const { resolved, source } = await bundleOf();
    const output = resolved.signature.outputs[0];
    expect(output.kind).toBe("number");
    if (output.kind !== "number") return;
    expect(output.inverse).toBeDefined();
    // The numbers the real pipeline makes of a spend turn back into the spend.
    const probe: DataFrame = { rowCount: 3, columns: [column("age", "float64", [30, 30, 30]), column("income", "float64", [50000, 50000, 50000]), column("plan", "string", ["pro", "pro", "pro"]), column("member", "boolean", [true, true, true]), column("joined", "datetime", ["2020-01-01", "2020-01-01", "2020-01-01"]), column("spent", "float64", [15, 150, 480])] };
    const made = await PipelineRunner.transform(source.pipeline, probe, { strict: true });
    const scaled = made.df.columns.find((c) => c.name === "spent")!.values as number[];
    [15, 150, 480].forEach((spent, i) => expect(Math.abs(scaled[i] * output.inverse!.mul + output.inverse!.add - spent)).toBeLessThan(1e-6));
  });

  it("carries the program in the bundle, whose own sample inputs pass in the runtime that ships", async () => {
    const { bundle } = await bundleOf();
    expect(bundle.manifest.signature.input.kind === "tabular" && bundle.manifest.signature.input.prep?.steps.length).toBeGreaterThan(3);
    const loaded = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    const report = await loaded.runTests();
    expect(report.failures).toEqual([]);
    expect(report.total).toBeGreaterThanOrEqual(5);
    loaded.dispose();
  });

  it("predicts from the values as entered, takes a blank age as the preparation does, and refuses a blank it cannot fill", async () => {
    const { bundle } = await bundleOf();
    const loaded = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    const row = { age: 41, income: 64000, plan: "pro", member: true, joined: "2021-03-05" };
    const answer = await loaded.predict(row);
    expect(answer.spent.kind).toBe("number");
    // A blank age is the median (41), which is what training filled it with: the same answer as entering the median.
    const blank = await loaded.predictRaw({ ...row, age: "" });
    const median = await loaded.predictRaw({ ...row, age: 41 });
    expect(blank[0][0]).toBeCloseTo(median[0][0], 4);
    // A plan nobody had is all zeros, as in training, and still gives an answer.
    await expect(loaded.predict({ ...row, plan: "gold" })).resolves.toBeDefined();
    // Nothing fills an income, so it must be given.
    await expect(loaded.predict({ ...row, income: "" })).rejects.toThrow("Enter a value for Income.");
    await expect(loaded.predict({ ...row, joined: "soon" })).rejects.toThrow(/joined_year/);
    loaded.dispose();
  });

  it("passes the check that compares the program with the real preprocessing, and fails it when the program is wrong", async () => {
    const { bundle, source, resolved } = await bundleOf();
    const report = await runChecks({ bundle, tf, findings: resolved.findings, prep: source });
    const prep = report.results.find((r) => r.id === "prep");
    expect(prep).toMatchObject({ status: "passed", blocking: false });
    expect(report.ok).toBe(true);
    // A program that was changed (a mean off by one) is caught, and stops publishing.
    const input = bundle.manifest.signature.input;
    if (input.kind !== "tabular" || !input.prep) throw new Error("a program");
    const wrong = JSON.parse(JSON.stringify(input.prep));
    const scale = wrong.steps.find((s: { op: string; column: string }) => s.op === "affine" && s.column === "income");
    scale.sub += 1000;
    const failed = await checkPrep(source, wrong, input.fields);
    expect(failed.status).toBe("failed");
    expect(failed.message).toMatch(/income/);
  });

  it("makes rows of every category and a blank where a blank is allowed, to compare", async () => {
    const { resolved } = await bundleOf();
    const input = resolved.signature.input;
    if (input.kind !== "tabular") return;
    const rows = sampleRawRows(input.fields, 1);
    expect(new Set(rows.map((r) => r.plan))).toEqual(new Set(["basic", "free", "pro", "team"]));
    expect(rows.some((r) => r.age === null)).toBe(true);
    expect(rows.every((r) => r.income !== null)).toBe(true);
  });
});

describe("a text model whose text PrepFlow tokenised", () => {
  it("reads typed text with the scheme and the vocabulary of the preparation, not DLWAY's own hashing", async () => {
    const train: DataFrame = { rowCount: 6, columns: [column("review", "string", ["great product", "slow support", "great support", "slow product", "fine", "great price"])] };
    const pipeline = { id: "t", name: "text", steps: [{ id: "tok", transformId: "tokenize", params: { column: "review", scheme: "whitespace", vocabSize: 20, sequenceLength: 6, newColumnName: "tokens", removeOriginal: false }, enabled: true }], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
    const fitted = await PipelineRunner.fitTransform(pipeline, train, { strict: true });
    const tokenizer = tokenizerFromPrep({ pipeline: fitted.pipeline, inputColumns: [], targetColumns: [] });
    expect(tokenizer?.vocab?.great).toBeGreaterThan(0);

    tf.randomUniform([1]).dispose();
    const model = tf.sequential({ layers: [tf.layers.embedding({ inputDim: 20, outputDim: 4, inputLength: 6 }), tf.layers.globalAveragePooling1d({}), tf.layers.dense({ units: 1, activation: "sigmoid" })] });
    const artifact = await serializeModelArtifact(model, { modelName: "reviews", kind: "model", modality: { input: "text", output: "classification" }, classNames: ["bad", "good"] });
    // The model recorded no tokenizer: without the preparation, the page would guess DLWAY's hashing, which this model never saw.
    const guessed = resolveSignature({ artifact });
    expect(guessed.findings.map((f) => f.id)).toContain("tokenizer-not-recorded");
    const resolved = resolveSignature({ artifact, prep: { tokenizer: tokenizer ?? undefined } });
    expect(resolved.findings.map((f) => f.id)).toContain("tokenizer-from-preparation");
    expect(resolved.findings.map((f) => f.id)).not.toContain("tokenizer-not-recorded");
    const input = resolved.signature.input;
    if (input.kind !== "text") throw new Error("text");
    expect(input.tokenizer.scheme).toBe("whitespace");
    expect(input.tokenizer.vocab).toEqual(tokenizer?.vocab);
    expect(input.maxLength).toBe(6);

    // The ids the runtime makes of a text are the ids the real step makes of it.
    const bundle = await buildBundle({ artifact, signature: resolved.signature, runtime: await runtimeFromDisk() }, tf);
    const loaded = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    expect((await loaded.runTests()).failures).toEqual([]);
    expect(await loaded.predict("Great product, unknown words")).toBeDefined();
    loaded.dispose();
    const real = await PipelineRunner.transform(fitted.pipeline, { rowCount: 1, columns: [column("review", "string", ["great product unknown words"])] }, { strict: true });
    expect(JSON.parse(real.df.columns.find((c) => c.name === "tokens")!.values[0] as string)).toEqual(tokenizeWith(input.tokenizer, "great product unknown words", 6));
  });
});

describe.skipIf(!target)("the bundle, written for the Python runtime", () => {
  it("writes the program's bundle and rows the JavaScript runtime answered", async () => {
    const { bundle } = await bundleOf(true);
    const loaded = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    const input = bundle.manifest.signature.input;
    if (input.kind !== "tabular") throw new Error("a table");
    const rows = [...sampleRawRows(input.fields, 7, 10).filter((r) => input.fields.every((f) => r[f.name] !== null)), { age: "", income: "70000", plan: "gold", member: "yes", joined: "3/5/2021" }];
    const cases = [];
    for (const row of rows) cases.push({ input: row, raw: await loaded.predictRaw(row as never) });
    const write = async (path: string, data: string | Uint8Array) => {
      const full = join(target!, "prep-bundle", path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, data);
    };
    for (const file of bundle.files) await write(`bundle/${file.path}`, file.bytes);
    await write("extra.json", JSON.stringify({ family: "prep-bundle", cases }, null, 2));
    expect(cases.length).toBeGreaterThan(8);
    loaded.dispose();
  });
});

const prepflowTarget = process.env.DLWAY_PREPFLOW_FIXTURE;

describe.skipIf(!prepflowTarget)("the preparation, written for the browser smoke", () => {
  it("writes the fitted preparation as the artifact a model carries, with the features it makes", async () => {
    const { source } = await prepared();
    const pipeline = { ...source.pipeline, targetColumns: ["spent"] };
    const artifact = serializePrepFlow(pipeline, source.inputColumns.map((c) => ({ name: c.name, type: c.type })), FEATURES.map((name) => ({ name, type: "float64" })), 12, "customers", "customers.csv");
    await mkdir(dirname(prepflowTarget!), { recursive: true });
    await writeFile(prepflowTarget!, JSON.stringify({ artifact, features: FEATURES }));
    expect(artifact.pipeline.steps.length).toBe(4);
  });
});
