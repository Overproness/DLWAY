// The same training, run twice: in TensorFlow.js (the browser's `model.fit` with the optimizer the generator writes) and by the Python runner, from the same
// starting weights, on the same rows in the same order. Whatever differs between the two runtimes' losses, optimizers, batch-norm and backpropagation
// shows up as weights, running statistics or losses that drift apart. Then the trained weights cross over, both ways, through the converters and a
// safetensors file, and must predict the same on 64 rows in the runtime they did not train in.
//
// Needs Python with torch (DLWAY_PYTHON); skipped without it.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, describe, expect, it } from "vitest";
import { getLossAndOptimizer, ADAMW_OPTIMIZER_HELPER } from "@/components/studio/builder/tfCodeGenerator";
import type { ModelGraph, SharedDataset } from "@/components/studio/builder/types";
import { writeParquet } from "@/lib/portable/data/parquet";
import { buildPortableProject } from "@/lib/portable/export";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { canonicalToTfjs, tfjsToCanonical, weightsOfArtifact } from "@/lib/portable/weights/convert";
import { readSafetensors, toFloat32, writeSafetensors } from "@/lib/portable/weights/safetensors";
import { classificationHead, chain, withNode } from "./graphs";
import { build, randomize, rng, variablesOf } from "./oracle";
import { pngGray, pythonCanRun, readParquet, runPython, writeProject } from "./projectOnDisk";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const TRAIN = 96;
const ROWS = 128;
const EPOCHS = 4;
const BATCH = 16;
const CLASSES = ["a", "b", "c"];

interface Case {
  name: string;
  graph: ModelGraph;
  kind: "table" | "images";
}

const head = (g: ModelGraph, last: string) => withNode(g, { id: "out", type: "output", config: classificationHead() }, [last]);
const optimizer = (g: ModelGraph, last: string, type: string, config: Record<string, string | number>) => withNode(g, { id: "opt", type: type as never, config }, [last]);

const MLP = () => chain(["input", { shape: "6" }], ["dense", { units: 12, activation: "relu" }], ["batch_norm"], ["dense", { units: 3, activation: "softmax" }]);
const CNN = () => chain(["input", { shape: "8,8,1" }], ["conv2d", { out_channels: 4, kernel_size: 3, padding: "same", activation: "relu" }], ["max_pool2d", { kernel_size: 2 }], ["batch_norm"], ["flatten"], ["dense", { units: 3, activation: "softmax" }]);

const CASES: Case[] = [
  { name: "an MLP with batch-norm, trained by Adam", kind: "table", graph: head(optimizer(MLP(), "n3", "adam", { lr: 0.01 }), "n3") },
  { name: "an MLP with batch-norm, trained by RMSProp with momentum", kind: "table", graph: head(optimizer(MLP(), "n3", "rmsprop", { lr: 0.005, momentum: 0.5, decay: 0.8 }), "n3") },
  { name: "an MLP with batch-norm, trained by AdamW", kind: "table", graph: head(optimizer(MLP(), "n3", "adamw", { lr: 0.01, weight_decay: 0.05 }), "n3") },
  { name: "a CNN with max-pool and batch-norm, trained by SGD with momentum", kind: "images", graph: head(optimizer(CNN(), "n5", "sgd", { lr: 0.05, momentum: 0.9 }), "n5") },
];

function numbers(seed: number, n: number) {
  const next = rng(seed);
  return Array.from({ length: n }, () => next() * 2 - 1);
}

function tableData(): SharedDataset {
  const noise = numbers(3, ROWS * 6);
  const headers = [...Array.from({ length: 6 }, (_, i) => `f${i}`), "label", "split"];
  const records = Array.from({ length: ROWS }, (_, r) => {
    const k = r % 3;
    const record: Record<string, string | number> = {};
    for (let i = 0; i < 6; i++) record[`f${i}`] = Math.fround(noise[r * 6 + i] + (i % 3 === k ? 1.2 : 0));
    record.label = CLASSES[k];
    record.split = r < TRAIN ? "train" : "val";
    return record;
  });
  return { name: "table", headers, rows: records.map((r) => headers.map((h) => r[h])), records };
}

function imageData() {
  const noise = numbers(4, ROWS * 64);
  const pixels = Array.from({ length: ROWS }, (_, r) => Array.from({ length: 64 }, (_, p) => Math.round(Math.min(255, Math.max(0, 128 + noise[r * 64 + p] * 70 + (Math.floor(p / 8) % 3 === r % 3 ? 60 : 0))))));
  const headers = ["sample_id", "media_ref", "width", "height", "label", "split"];
  const records = pixels.map((_, r) => ({ sample_id: `s${r}`, media_ref: `m${r}`, width: 8, height: 8, label: CLASSES[r % 3], split: r < TRAIN ? "train" : "val" }));
  const dataset: SharedDataset = { name: "pictures", headers, rows: records.map((r) => headers.map((h) => r[h as keyof typeof r])), records, modelMeta: { imageShape: [8, 8, 1] } };
  return { dataset, pixels };
}

/** The canonical weights of a TF.js model, from a saved artifact of it. */
async function canonicalOf(model: tf.LayersModel, ir: Parameters<typeof tfjsToCanonical>[1]) {
  const artifact = await serializeModelArtifact(model, { modelName: "m", kind: "model" });
  const result = tfjsToCanonical(weightsOfArtifact(artifact), ir);
  if (!result.ok) throw new Error(result.problems.join("; "));
  return result.tensors;
}

const maxDifference = (a: Float32Array, b: Float32Array) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

describe.skipIf(!pythonCanRun())("training in TensorFlow.js and in the runner, from the same weights on the same rows", () => {
  it.each(CASES)("$name", async ({ graph, kind }) => {
    // ── the data, and the project the Web would export for it ──
    let dataset: SharedDataset;
    let xs: Float32Array;
    let predictInput: { name: string; values: number[] }[] | null = null;
    let readImage: ((ref: string) => Promise<Uint8Array>) | undefined;
    if (kind === "table") {
      dataset = tableData();
      xs = Float32Array.from(dataset.records.flatMap((r) => Array.from({ length: 6 }, (_, i) => r[`f${i}`] as number)));
      predictInput = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, values: dataset.records.slice(0, 64).map((r) => r[`f${i}`] as number) }));
    } else {
      const made = imageData();
      dataset = made.dataset;
      xs = Float32Array.from(made.pixels.flatMap((row) => row.map((v) => v / 255)));
      const png = new Map(made.pixels.map((row, r) => [`m${r}`, pngGray(8, 8, row)]));
      readImage = async (ref) => png.get(ref)!;
    }
    const built = await buildPortableProject({ projectId: "p", projectName: "P", design: { id: "mg_t", name: "Parity", graph, training: { epochs: EPOCHS, batchSize: BATCH, shuffle: false } }, dataset, readImage, runId: "run_main", now: new Date("2026-11-01T00:00:00.000Z") });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
    const dir = mkdtempSync(join(tmpdir(), "dlway-train-"));
    dirs.push(dir);
    writeProject(dir, built.files);
    const ir = JSON.parse(readFileSync(join(dir, "dlway/designs/parity/ir.json"), "utf8"));
    expect(ir.data.classes).toEqual(CLASSES);

    // ── the browser: its model, its optimizer, its loss, `model.fit` over the training rows in order ──
    const { model, inputShape } = build(graph);
    randomize(model, rng(77));
    const initial = await canonicalOf(model, ir);
    const { optimizerExpr, needsAdamW } = getLossAndOptimizer(graph.nodes);
    model.compile({ optimizer: new Function("tf", `${needsAdamW ? ADAMW_OPTIMIZER_HELPER : ""}\nreturn ${optimizerExpr};`)(tf), loss: "categoricalCrossentropy", metrics: ["accuracy"] });
    const size = inputShape.reduce((a, b) => a * b, 1);
    const labels = dataset.records.map((r) => CLASSES.indexOf(String(r.label)));
    const trainX = tf.tensor(xs.slice(0, TRAIN * size), [TRAIN, ...inputShape]);
    const trainY = tf.oneHot(tf.tensor1d(labels.slice(0, TRAIN), "int32"), 3);
    const history = await model.fit(trainX, trainY, { epochs: EPOCHS, batchSize: BATCH, shuffle: false, verbose: 0 });

    // ── the runner, started from the same initial weights ──
    const startFrom = "dlway/runs/run_start/weights.safetensors";
    mkdirSync(join(dir, "dlway/runs/run_start"), { recursive: true });
    writeFileSync(join(dir, startFrom), writeSafetensors(initial));
    const configPath = join(dir, "dlway/runs/run_main/config.json");
    writeFileSync(configPath, JSON.stringify({ ...JSON.parse(readFileSync(configPath, "utf8")), startFrom }, null, 2));
    const ran = await runPython([join(dir, "dlway/designs/parity/pytorch/runner/train.py"), "--run", "dlway/runs/run_main", "--device", "cpu"], dir);
    expect(ran.stderr).toBe("");
    expect(ran.code).toBe(0);

    // ── the losses and accuracies, epoch by epoch ──
    const epochs = readFileSync(join(dir, "dlway/runs/run_main/events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.kind === "epoch");
    expect(epochs).toHaveLength(EPOCHS);
    const tfLoss = history.history.loss as number[];
    const tfAcc = (history.history.acc ?? history.history.accuracy) as number[];
    epochs.forEach((e, i) => {
      expect(Math.abs(e.loss - tfLoss[i]), `epoch ${i + 1} loss: runner ${e.loss}, TensorFlow.js ${tfLoss[i]}`).toBeLessThan(2e-4 + 2e-4 * tfLoss[i]);
      expect(Math.abs(e.accuracy - tfAcc[i]), `epoch ${i + 1} accuracy`).toBeLessThan(0.04);
    });
    expect(tfLoss[EPOCHS - 1], "the model learned something").toBeLessThan(tfLoss[0]);

    // ── the weights and the batch-norm statistics ──
    const runnerWeights = readSafetensors(new Uint8Array(readFileSync(join(dir, "dlway/runs/run_main/weights.safetensors")))).tensors;
    const tfWeights = await canonicalOf(model, ir);
    for (const p of ir.parameters as { name: string }[]) {
      const diff = maxDifference(toFloat32(runnerWeights.get(p.name)!), toFloat32(tfWeights.get(p.name)!));
      expect(diff, `${p.name} differs by ${diff} after ${EPOCHS} epochs`).toBeLessThan(5e-4);
    }
    expect([...runnerWeights.keys()].some((k) => k.endsWith(".running_var"))).toBe(true);

    // ── across, both ways: 64 rows predicted in the runtime the weights did not train in ──
    const rows = Math.min(64, ROWS);
    const probe = tf.tensor(xs.slice(0, rows * size), [rows, ...inputShape]);
    const trainedHere = (m: tf.LayersModel) => Array.from((m.predict(probe) as tf.Tensor).dataSync());

    // runner → TensorFlow.js: the runner's weights, converted, in a fresh model.
    const fresh = build(graph).model;
    const converted = canonicalToTfjs(runnerWeights, ir);
    if (!converted.ok) throw new Error(converted.problems.join("; "));
    for (const w of converted.weights) {
      const [layer, ...rest] = w.name.split("/");
      const name = rest.join("/");
      variablesOf(fresh, layer).get(name)!.write(tf.tensor(w.data, w.shape));
    }
    const fromRunnerInTf = trainedHere(fresh);

    // TensorFlow.js → runner: the browser's weights, in a run folder of their own, predicted by predict.py.
    const tfRun = "dlway/runs/run_tf";
    mkdirSync(join(dir, tfRun), { recursive: true });
    writeFileSync(join(dir, tfRun, "weights.safetensors"), writeSafetensors(tfWeights));
    writeFileSync(join(dir, tfRun, "config.json"), readFileSync(configPath, "utf8").replace('"run_main"', '"run_tf"'));
    const tfInTf = trainedHere(model);
    if (predictInput) {
      writeFileSync(join(dir, "rows.parquet"), writeParquet(predictInput.map((c) => ({ name: c.name, type: "double" as const, values: c.values }))));
      const predicted = async (run: string) => {
        const r = await runPython([join(dir, "dlway/designs/parity/pytorch/runner/predict.py"), "--run", run, "--input", join(dir, "rows.parquet"), "--output", join(dir, `${run.split("/").pop()}.parquet`), "--device", "cpu"], dir);
        expect(r.code, r.stderr).toBe(0);
        return (await readParquet(join(dir, `${run.split("/").pop()}.parquet`))).flatMap((row) => CLASSES.map((c) => row[`p_${c}`] as number));
      };
      const runnerOnTfWeights = await predicted(tfRun);
      const runnerOnOwn = await predicted("dlway/runs/run_main");
      for (let i = 0; i < tfInTf.length; i++) {
        expect(Math.abs(runnerOnTfWeights[i] - tfInTf[i]), `TF.js-trained weights, row ${Math.floor(i / 3)}: runner ${runnerOnTfWeights[i]}, TensorFlow.js ${tfInTf[i]}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(tfInTf[i]));
        expect(Math.abs(runnerOnOwn[i] - fromRunnerInTf[i]), `runner-trained weights, row ${Math.floor(i / 3)}: runner ${runnerOnOwn[i]}, TensorFlow.js ${fromRunnerInTf[i]}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(fromRunnerInTf[i]));
      }
    } else {
      // Images: the runner's own evaluation of the validation rows, against TensorFlow.js's, for the weights each trained.
      const valX = tf.tensor(xs.slice(TRAIN * size, ROWS * size), [ROWS - TRAIN, ...inputShape]);
      const valY = tf.oneHot(tf.tensor1d(labels.slice(TRAIN), "int32"), 3);
      const evaluated = async (run: string) => {
        const r = await runPython([join(dir, "dlway/designs/parity/pytorch/runner/evaluate.py"), "--run", run, "--split", "validation", "--device", "cpu"], dir);
        expect(r.code, r.stderr).toBe(0);
        return JSON.parse(r.stdout) as { loss: number; accuracy: number };
      };
      const lossOf = (m: tf.LayersModel) => {
        if (!m.optimizer) m.compile({ optimizer: "sgd", loss: "categoricalCrossentropy", metrics: ["accuracy"] });
        const out = m.evaluate(valX, valY, { batchSize: BATCH }) as tf.Tensor[];
        return out.map((t) => t.dataSync()[0]);
      };
      const [tfLossOnOwn] = lossOf(model);
      const [tfLossOnRunner] = lossOf(fresh);
      expect(Math.abs((await evaluated(tfRun)).loss - tfLossOnOwn), "TF.js-trained weights, validation loss").toBeLessThan(1e-4 + 1e-4 * tfLossOnOwn);
      expect(Math.abs((await evaluated("dlway/runs/run_main")).loss - tfLossOnRunner), "runner-trained weights, validation loss").toBeLessThan(1e-4 + 1e-4 * tfLossOnRunner);
    }
  }, 400000);
});
