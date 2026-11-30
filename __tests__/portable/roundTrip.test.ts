// The whole way round, which is what the handoff is for: a design is exported from the Web Studio, TRAINED BY THE PYTHON RUNNER outside the browser, and the
// project folder is read back. The run must be a run the Studio can use: it appears with its hardware and history, its model predicts what the runner's
// own predict.py says, a deployed page built from it gives the same answers, and Evaluate's numbers on the held-out rows are the runner's.
//
// Needs Python with torch (DLWAY_PYTHON); skipped without it.

import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, describe, expect, it } from "vitest";
import type { ModelGraph, SharedDataset } from "@/components/studio/builder/types";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { runChecks } from "@/lib/deploy/checks/run";
import type { RecordedAnswers } from "@/lib/deploy/native";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { deserializeModelArtifact, serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { writeParquet } from "@/lib/portable/data/parquet";
import { buildPortableProject } from "@/lib/portable/export";
import { readTabularVersion } from "@/lib/portable/data/readVersion";
import { readFinishedRun, scanRuns } from "@/lib/portable/read";
import { projectSchema } from "@/lib/portable/schema";
import { runtimeFromDisk } from "../deploy/helpers";
import { chain, classificationHead, withNode } from "./graphs";
import { rng } from "./oracle";
import { diskFiles, pngGray, pythonCanRun, readParquet, runPython, writeProject } from "./projectOnDisk";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const TRAIN = 96;
const ROWS = 128;
const EPOCHS = 6;
const CLASSES = ["a", "b", "c"];

const head = (g: ModelGraph, last: string) => withNode(g, { id: "out", type: "output", config: classificationHead() }, [last]);
const optimizer = (g: ModelGraph, last: string, type: string, config: Record<string, string | number>) => withNode(g, { id: "opt", type: type as never, config }, [last]);
const MLP = () => chain(["input", { shape: "6" }], ["dense", { units: 12, activation: "relu" }], ["batch_norm"], ["dense", { units: 3, activation: "softmax" }]);
const CNN = () => chain(["input", { shape: "8,8,1" }], ["conv2d", { out_channels: 4, kernel_size: 3, padding: "same", activation: "relu" }], ["max_pool2d", { kernel_size: 2 }], ["batch_norm"], ["flatten"], ["dense", { units: 3, activation: "softmax" }]);

function numbers(seed: number, n: number) {
  const next = rng(seed);
  return Array.from({ length: n }, () => next() * 2 - 1);
}

function tableData(): SharedDataset & { versionId: string; datasetId: string; versionNumber: number } {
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
  return { name: "table", headers, rows: records.map((r) => headers.map((h) => r[h])), records, versionId: "dsv_t", datasetId: "ds_t", versionNumber: 1 };
}

function imageData() {
  const noise = numbers(4, ROWS * 64);
  const pixels = Array.from({ length: ROWS }, (_, r) => Array.from({ length: 64 }, (_, p) => Math.round(Math.min(255, Math.max(0, 128 + noise[r * 64 + p] * 70 + (Math.floor(p / 8) % 3 === r % 3 ? 60 : 0))))));
  const headers = ["sample_id", "media_ref", "width", "height", "label", "split"];
  const records = pixels.map((_, r) => ({ sample_id: `s${r}`, media_ref: `m${r}`, width: 8, height: 8, label: CLASSES[r % 3], split: r < TRAIN ? "train" : "val" }));
  const dataset: SharedDataset = { name: "pictures", headers, rows: records.map((r) => headers.map((h) => r[h as keyof typeof r])), records, modelMeta: { imageShape: [8, 8, 1] }, versionId: "dsv_i", datasetId: "ds_i", versionNumber: 1 } as SharedDataset;
  return { dataset, pixels };
}

/** Exports the design, trains it with the runner on the CPU, and returns the project folder with a finished native run in it. */
async function trainNatively(graph: ModelGraph, dataset: SharedDataset, readImage?: (ref: string) => Promise<Uint8Array>) {
  const built = await buildPortableProject({ projectId: "p", projectName: "P", design: { id: "mg_t", name: "Native", graph, training: { epochs: EPOCHS, batchSize: 16, shuffle: false, modelName: "native-model" } }, dataset, readImage, runId: "run_native", now: new Date("2026-11-01T00:00:00.000Z") });
  if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
  const dir = mkdtempSync(join(tmpdir(), "dlway-roundtrip-"));
  dirs.push(dir);
  writeProject(dir, built.files);
  writeFileSync(join(dir, "dlway.json"), JSON.stringify(projectSchema.parse(built.project), null, 2) + "\n");
  const ran = await runPython([join(dir, "dlway/designs/native/pytorch/runner/train.py"), "--run", "dlway/runs/run_native", "--device", "cpu"], dir);
  expect(ran.stderr).toBe("");
  expect(ran.code).toBe(0);
  return { dir, built };
}

async function importFrom(dir: string, index: Parameters<typeof readFinishedRun>[0]["index"]) {
  const files = diskFiles(dir);
  const found = (await scanRuns(files, Date.now())).find((f) => f.id === "run_native");
  expect(found?.state).toBe("finished");
  if (found?.state !== "finished") throw new Error("not finished");
  return readFinishedRun({ files, index, run: found.run, runPath: found.path, tools: async () => ({ tf, serialize: serializeModelArtifact }) });
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-4 + 1e-3 * Math.abs(b);

/** The recorded rows as Deployment holds a full-precision copy to them. */
const asRecorded = (samples: NonNullable<Awaited<ReturnType<typeof importFrom>>["imported"]["samples"]>): RecordedAnswers => ({ ...samples, runtime: "native-pytorch", blocking: true, tolerance: { abs: 2e-3, rel: 1e-2 } });

describe.skipIf(!pythonCanRun())("a design trained by the Python runner comes back into the Web", () => {
  it("a table model: the imported model, the deployed page and Evaluate all agree with the runner", async () => {
    const dataset = tableData();
    const { dir, built } = await trainNatively(head(optimizer(MLP(), "n3", "adam", { lr: 0.02 }), "n3"), dataset);
    const { imported, model } = await importFrom(dir, built.project);
    // For scripts/portable-roundtrip-smoke.mjs: keep the folder the runner trained in, to be read back by a real browser.
    if (process.env.DLWAY_ROUNDTRIP_KEEP) cpSync(dir, process.env.DLWAY_ROUNDTRIP_KEEP, { recursive: true });

    // ── the record: a native run, with what it ran on and its epochs ──
    expect(imported).toMatchObject({ runtime: "native-pytorch", status: "completed", modelName: "native-model", epochsCompleted: EPOCHS, totalEpochs: EPOCHS, datasetVersionId: "dsv_t", designSlug: "native" });
    expect(imported.hardware).toMatchObject({ device: "cpu" });
    expect(imported.environment).toMatchObject({ torch: expect.any(String) });
    expect(imported.writer.app).toBe("runner");
    expect(imported.history).toHaveLength(EPOCHS);
    expect(imported.history[EPOCHS - 1].loss).toBeLessThan(imported.history[0].loss!);
    if (!model.ok) throw new Error(model.note);
    expect(model.artifact).toMatchObject({ modelName: "native-model", classNames: CLASSES, featureNames: ["f0", "f1", "f2", "f3", "f4", "f5"] });

    // ── the runner's own answers on 64 rows ──
    const rows = dataset.records.slice(0, 64);
    writeFileSync(join(dir, "rows.parquet"), writeParquet(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, type: "double" as const, values: rows.map((r) => r[`f${i}`] as number) }))));
    const predicted = await runPython([join(dir, "dlway/designs/native/pytorch/runner/predict.py"), "--run", "dlway/runs/run_native", "--input", join(dir, "rows.parquet"), "--output", join(dir, "out.parquet"), "--device", "cpu"], dir);
    expect(predicted.code, predicted.stderr).toBe(0);
    const runnerAnswers = (await readParquet(join(dir, "out.parquet"))).map((row) => CLASSES.map((c) => row[`p_${c}`] as number));
    expect(runnerAnswers).toHaveLength(64);

    // ── the imported model predicts the same ──
    const loaded = await deserializeModelArtifact(model.artifact);
    const x = tf.tensor2d(rows.map((r) => Array.from({ length: 6 }, (_, i) => r[`f${i}`] as number)));
    const inWeb = (loaded.predict(x) as tf.Tensor).arraySync() as number[][];
    inWeb.forEach((row, r) => row.forEach((p, c) => expect(near(p, runnerAnswers[r][c]), `row ${r} class ${CLASSES[c]}: Web ${p}, runner ${runnerAnswers[r][c]}`).toBe(true)));

    // ── a page deployed from it gives the same answers ──
    const profile = Array.from({ length: 6 }, (_, i) => ({ header: `f${i}`, kind: "numeric" as const, count: ROWS, missing: 0, distinct: ROWS, numeric: { min: -2, max: 2, mean: 0, median: 0, std: 1, histogram: [] } }));
    const { signature } = resolveSignature({ artifact: model.artifact, profile });
    const bundle = await buildBundle({ artifact: model.artifact, signature, runtime: await runtimeFromDisk() }, tf);
    const page = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    expect((await page.runTests()).failures).toEqual([]);

    // ── the run's own recorded rows hold the page: the check Deployment makes ──
    expect(imported.samples?.inputs.length).toBeGreaterThan(0);
    const checked = await runChecks({ bundle, tf, findings: [], recorded: asRecorded(imported.samples!) });
    expect(checked.results.find((r) => r.id === "native")).toMatchObject({ status: "passed" });
    const wrong = { ...asRecorded(imported.samples!), outputs: imported.samples!.outputs.map((o) => [...o].reverse()) };
    expect((await runChecks({ bundle, tf, findings: [], recorded: wrong })).ok).toBe(false);

    for (const [r, row] of rows.entries()) {
      const [answer] = Object.values(await page.predict(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}`, row[`f${i}`] as number]))));
      if (answer?.kind !== "classes") throw new Error(`the page answered with ${answer?.kind}`);
      CLASSES.forEach((c, i) => expect(near(answer.scores[c], runnerAnswers[r][i]), `page, row ${r} class ${c}: page ${answer.scores[c]}, runner ${runnerAnswers[r][i]}`).toBe(true));
      expect(answer.label).toBe(CLASSES[runnerAnswers[r].indexOf(Math.max(...runnerAnswers[r]))]);
    }

    // ── Evaluate on the held-out rows: the Web's loss and accuracy are the runner's ──
    const evaluated = await runPython([join(dir, "dlway/designs/native/pytorch/runner/evaluate.py"), "--run", "dlway/runs/run_native", "--split", "validation", "--device", "cpu"], dir);
    expect(evaluated.code, evaluated.stderr).toBe(0);
    const theirs = JSON.parse(evaluated.stdout) as { loss: number; accuracy: number };
    const held = dataset.records.slice(TRAIN);
    const heldX = tf.tensor2d(held.map((r) => Array.from({ length: 6 }, (_, i) => r[`f${i}`] as number)));
    const heldY = tf.oneHot(tf.tensor1d(held.map((r) => CLASSES.indexOf(String(r.label))), "int32"), 3);
    loaded.compile({ optimizer: "sgd", loss: "categoricalCrossentropy", metrics: ["accuracy"] });
    const [loss, accuracy] = (loaded.evaluate(heldX, heldY, { batchSize: 16 }) as tf.Tensor[]).map((t) => t.dataSync()[0]);
    expect(Math.abs(loss - theirs.loss), `loss: Web ${loss}, runner ${theirs.loss}`).toBeLessThan(1e-4 + 1e-4 * theirs.loss);
    expect(Math.abs(accuracy - theirs.accuracy), `accuracy: Web ${accuracy}, runner ${theirs.accuracy}`).toBeLessThan(1e-9);

    // ── scoring an import reads the rows and the split from the folder: its validation rows are the ones the runner evaluated ──
    const version = built.project.datasets[0].versions[0];
    const table = await readTabularVersion(diskFiles(dir), version, imported.ir!, imported.dataContentHash);
    if (!table.ok) throw new Error(table.note);
    expect(table.headers).toEqual(["f0", "f1", "f2", "f3", "f4", "f5", "label", "split"]);
    const fromFolder = table.records.filter((r) => r.split === "val");
    expect(fromFolder.map((r) => r.label)).toEqual(held.map((r) => r.label));
    const out = (loaded.predict(tf.tensor2d(fromFolder.map((r) => Array.from({ length: 6 }, (_, i) => r[`f${i}`] as number)))) as tf.Tensor).arraySync() as number[][];
    const right = fromFolder.filter((r, i) => CLASSES[out[i].indexOf(Math.max(...out[i]))] === r.label).length / fromFolder.length;
    expect(Math.abs(right - theirs.accuracy)).toBeLessThan(1e-9);
  }, 400000);

  it("an image model: the imported CNN scores the held-out pictures as the runner does", async () => {
    const { dataset, pixels } = imageData();
    const png = new Map(pixels.map((row, r) => [`m${r}`, pngGray(8, 8, row)]));
    const { dir, built } = await trainNatively(head(optimizer(CNN(), "n5", "sgd", { lr: 0.05, momentum: 0.9 }), "n5"), dataset, async (ref) => png.get(ref)!);
    const { imported, model } = await importFrom(dir, built.project);
    expect(imported).toMatchObject({ runtime: "native-pytorch", status: "completed", epochsCompleted: EPOCHS });
    if (!model.ok) throw new Error(model.note);
    expect(model.artifact).toMatchObject({ inputShape: [8, 8, 1], classNames: CLASSES, modality: { input: "image" } });
    expect(model.artifact.featureNames).toBeUndefined();
    expect(imported.samples?.shape).toEqual([8, 8, 1]);
    const imageBundle = await buildBundle({ artifact: model.artifact, signature: resolveSignature({ artifact: model.artifact }).signature, runtime: await runtimeFromDisk() }, tf);
    expect((await runChecks({ bundle: imageBundle, tf, findings: [], recorded: asRecorded(imported.samples!) })).results.find((r) => r.id === "native")).toMatchObject({ status: "passed" });

    const evaluated = await runPython([join(dir, "dlway/designs/native/pytorch/runner/evaluate.py"), "--run", "dlway/runs/run_native", "--split", "validation", "--device", "cpu"], dir);
    expect(evaluated.code, evaluated.stderr).toBe(0);
    const theirs = JSON.parse(evaluated.stdout) as { loss: number; accuracy: number };
    const loaded = await deserializeModelArtifact(model.artifact);
    const heldX = tf.tensor(Float32Array.from(pixels.slice(TRAIN).flatMap((row) => row.map((v) => v / 255))), [ROWS - TRAIN, 8, 8, 1]);
    const heldY = tf.oneHot(tf.tensor1d(Array.from({ length: ROWS - TRAIN }, (_, i) => (TRAIN + i) % 3), "int32"), 3);
    loaded.compile({ optimizer: "sgd", loss: "categoricalCrossentropy", metrics: ["accuracy"] });
    const [loss, accuracy] = (loaded.evaluate(heldX, heldY, { batchSize: 16 }) as tf.Tensor[]).map((t) => t.dataSync()[0]);
    expect(Math.abs(loss - theirs.loss), `loss: Web ${loss}, runner ${theirs.loss}`).toBeLessThan(1e-4 + 1e-4 * theirs.loss);
    expect(Math.abs(accuracy - theirs.accuracy)).toBeLessThan(1e-9);

    // ── a prediction is traced to its picture: predict.py carries the Data Hub's sample id into its output, and says what the imported model says ──
    const version = built.project.datasets[0].versions[0];
    const predicted = await runPython([join(dir, "dlway/designs/native/pytorch/runner/predict.py"), "--run", "dlway/runs/run_native", "--input", join(dir, version.path, "labels.parquet"), "--output", join(dir, "pictures-out.parquet"), "--device", "cpu"], dir);
    expect(predicted.code, predicted.stderr).toBe(0);
    const answers = await readParquet(join(dir, "pictures-out.parquet"));
    expect(answers.map((r) => r.sample_id)).toEqual(Array.from({ length: ROWS }, (_, i) => `s${i}`));
    expect(Object.keys(answers[0])[0]).toBe("sample_id");
    const all = tf.tensor(Float32Array.from(pixels.flatMap((row) => row.map((v) => v / 255))), [ROWS, 8, 8, 1]);
    const asked = (loaded.predict(all) as tf.Tensor).arraySync() as number[][];
    answers.forEach((row, i) => expect(row.prediction, `${row.sample_id}`).toBe(CLASSES[asked[i].indexOf(Math.max(...asked[i]))]));
  }, 400000);

  it("reads a run the runner was stopped in the middle of as incomplete, with its checkpoint, and imports nothing from it", async () => {
    const { dir } = await trainNatively(head(optimizer(MLP(), "n3", "adam", { lr: 0.02 }), "n3"), tableData());
    // Take a finished run apart the way a crash would leave it: no run.json, an old event log, the checkpoint still there.
    const { rmSync: remove, utimesSync } = await import("node:fs");
    remove(join(dir, "dlway/runs/run_native/run.json"));
    const old = new Date(Date.now() - 30 * 60_000);
    utimesSync(join(dir, "dlway/runs/run_native/events.jsonl"), old, old);
    const [folder] = await scanRuns(diskFiles(dir), Date.now());
    expect(folder).toMatchObject({ id: "run_native", state: "incomplete", hasCheckpoint: true, progress: { epoch: EPOCHS, totalEpochs: EPOCHS } });
  }, 400000);
});
