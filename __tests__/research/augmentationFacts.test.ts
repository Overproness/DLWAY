// Augmentation and normalisation as the paper states them (M9, §4.5): what an extraction reports becomes settings, what it reports that DLWAY cannot do is kept in the paper's
// words (and makes the comparison differ), the run's side is what the run did, and per-channel and per-pixel-mean normalisation give the same numbers in both runtimes.

import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { fixtureSpec } from "./fixtures";
import { prepareData } from "@/lib/research/execution/browserRuntime.mjs";
import { compileProject } from "@/lib/research/generation/compile";
import { resolveConfig, validateConfig } from "@/lib/research/config/resolve";
import { reconcile } from "@/lib/research/reconciliation/merge";
import { guessAugmentation, paperAugmentation, paperProtocol, ourProtocol } from "@/lib/research/paper/compare";
import { readLocalAnswer, sourceLines } from "@/lib/research/extraction/local";
import type { Experiment, ExtractionRecord, PaperDocument, ReportedEntry, ResearchRun, ResearchSession } from "@/lib/research/types";
import type { SourceChunk } from "@/lib/research/extraction/evidence";

const h = (c: string) => c.repeat(64);
const evidence = [{ documentId: "paper", documentHash: h("1"), page: 1, blockId: "b", start: 0, end: 4, quote: "flip", method: "text" as const }];
const fact = (path: string, value: unknown) => ({ experimentId: "experiment", path, valueJson: JSON.stringify(value), unit: "", evidence });

function reconciled(task: Experiment["task"], facts: ReturnType<typeof fact>[]) {
  const session = { id: "s", projectId: "project", title: "t", mode: "reproduce", assignments: [{ documentId: "paper", role: "primary", included: true, parentId: null }] } as unknown as ResearchSession;
  const documents = [{ id: "paper", hash: h("1"), title: "p", arxivId: null }] as unknown as PaperDocument[];
  const image = task === "image_classification";
  const record = {
    id: "r", projectId: "project", sessionId: "s", documentId: "paper", stage: "data", fingerprint: h("9"), provider: "p", model: "m", createdAt: 1,
    data: { title: "", authors: [], diagnostics: [], figures: [], facts, experiments: [{ id: "experiment", title: "e", task, inputShape: image ? [3, 8, 8] : [4], layout: image ? "NCHW" : "NC", outputId: "head", output: "logits", operations: [{ id: "head", kind: "dense", inputs: ["input"], params: [{ name: "units", valueJson: "3" }], evidence: [] }], datasetName: "CIFAR-10", datasetVersion: "", protocol: "", preprocessing: "per-pixel mean subtracted" }] },
  } as unknown as ExtractionRecord;
  // The data stage's record also feeds the architecture here: one record read as both.
  return reconcile(session, documents, [{ ...record, stage: "architecture" } as ExtractionRecord, record], "pytorch").experiments[0];
}

describe("augmentation a paper states", () => {
  it("becomes settings, keeps what DLWAY cannot do in the paper's words, and normalisation is read from the words too", () => {
    const experiment = reconciled("image_classification", [fact("augmentFlip", true), fact("augmentCrop", 4), fact("augmentOther", "colour jitter")]);
    expect(experiment.parameters.augmentFlip).toMatchObject({ effectiveValue: true, origin: "reported", status: "accepted" });
    expect(experiment.parameters.augmentCrop.effectiveValue).toBe(4);
    expect(experiment.parameters.augmentOther).toBeUndefined();
    expect(experiment.dataset.preprocessing).toContain("other augmentation: colour jitter");
    expect(Object.values(experiment.parameters).filter((p) => p.status === "blocking").map((p) => p.reportedCandidates[0]?.path ?? "")).not.toContain("augmentOther");
    const entry = { metric: "accuracy", value: 0.9, unit: "fraction", split: "test", averaging: "none", variant: null, conditions: null } as unknown as ReportedEntry;
    const answer = { experimentId: "experiment", split: null, augmentation: null, evaluation: null, parameters: null, variant: null, boundDataset: null, boundSplitOfficial: false };
    const paper = paperProtocol(experiment, entry, answer);
    expect(paper.augmentation).toEqual(["flip", "pad_crop", "other:colour jitter"]);
    expect(paper.preprocessing.normalization).toBe("pixel_mean");
  });

  it("does not turn a stray flip into a blocking setting of a tabular experiment", () => {
    const experiment = reconciled("tabular_classification", [fact("augmentFlip", true)]);
    expect(experiment.parameters.augmentFlip).toBeUndefined();
  });

  it("says the paper's side from what the paper says, not from a setting changed here", () => {
    const experiment = fixtureSpec("cnn").experiments[0];
    experiment.parameters.augmentFlip = { ...experiment.parameters.augmentFlip, effectiveValue: true, origin: "user-override" };
    expect(paperAugmentation(experiment, "standardised inputs")).toBeNull();
    expect(guessAugmentation("flips; other augmentation: mixup with alpha 1")).toEqual(["flip", "other:mixup with alpha 1"]);
  });

  it("says our side from what the run did", () => {
    const run = { mode: "full", config: { augmentFlip: true, augmentCrop: 4, normalization: "per_channel" }, history: [], metrics: [], predictions: [], environment: {} } as unknown as ResearchRun;
    const entry = { metric: "accuracy", value: 0.9, unit: "fraction", split: "test", averaging: "none" } as unknown as ReportedEntry;
    const ours = ourProtocol(run, entry, { experimentId: "e", split: null, augmentation: null, evaluation: null, parameters: null, variant: null, boundDataset: null, boundSplitOfficial: false }, null);
    expect(ours.augmentation).toEqual(["flip", "pad_crop"]);
    expect(ours.preprocessing.normalization).toBe("per_channel");
  });

  it("is read by code from the lines a local model points at", () => {
    const chunk = (blockId: string, text: string, y: number): SourceChunk => ({ documentId: "paper", documentHash: h("a"), page: 1, blockId, start: 0, text, method: "text", at: [50, y] });
    const lines = sourceLines([chunk("a", "The per-pixel mean is subtracted.", 100), chunk("b", "4 pixels are padded on each side, and a 32x32 crop is", 112), chunk("c", "randomly sampled from the padded image or its horizontal flip.", 124)]);
    const { data } = readLocalAnswer("data", { experiments: [{ id: "exp1", preprocessingLine: 1 }] }, lines, [{ id: "exp1", title: "ResNet" }]) as { data: { facts: { path: string; valueJson: string }[] } };
    expect(data.facts.map((f) => [f.path, f.valueJson])).toEqual([["augmentCrop", "4"], ["augmentFlip", "true"]]);
  });
});

describe("normalising pictures per channel", () => {
  const spec = () => {
    const s = fixtureSpec("cnn", "tfjs");
    const experiment = s.experiments[0];
    experiment.architecture.inputShape = [4, 4, 3];
    experiment.parameters = resolveConfig(experiment, "tfjs").provenance;
    return s;
  };
  // 12 pictures, 4 × 4 × 3 bytes, each channel on its own scale.
  const rows = Array.from({ length: 12 }, (_, i) => ({ __pixels: Buffer.from(Array.from({ length: 48 }, (_, j) => ((i * 7 + j) % 50) + (j % 3) * 60)).toString("base64"), label: ["0", "1", "2"][i % 3], split: i < 8 ? "train" : i < 10 ? "validation" : "test" }));

  it("takes one mean and deviation per channel from the training pictures, or the ones written", async () => {
    const generation = await compileProject(spec(), "experiment", "tfjs");
    const doc = JSON.parse(generation.files["configs/smoke.json"]);
    const values = { ...doc.values, classOrder: ["0", "1", "2"], label: "label", splitColumn: "split", features: [], normalization: "per_channel", channelMean: "", channelStd: "" };
    const learned = prepareData({ ...doc, mode: "full", values }, rows);
    expect(learned.preprocessing.mean[0]).toBeCloseTo(learned.preprocessing.mean[3], 10);
    expect(learned.preprocessing.mean[0]).not.toBeCloseTo(learned.preprocessing.mean[1], 2);
    const given = prepareData({ ...doc, mode: "full", values: { ...values, channelMean: "0.5, 0.4, 0.3", channelStd: "0.2,0.2,0.2" } }, rows);
    expect(given.preprocessing.mean.slice(0, 4)).toEqual([0.5, 0.4, 0.3, 0.5]);
    const pixelMean = prepareData({ ...doc, mode: "full", values: { ...values, normalization: "pixel_mean" } }, rows);
    expect(pixelMean.preprocessing.scale.every((s) => s === 1)).toBe(true);

    if (!process.env.RESEARCH_PYTHON) return;
    // The generated Python gives the same statistics (NHWC here, so pictures are laid out as in the browser).
    const native = await compileProject(fixtureSpec("cnn", "pytorch"), "experiment", "pytorch");
    const root = resolve(".research-validation", "norm-" + Date.now());
    await mkdir(resolve(root, "src"), { recursive: true });
    for (const [path, content] of Object.entries(native.files)) if (path.startsWith("src/")) await writeFile(resolve(root, path), content);
    const pixels = rows.map((r) => Array.from(Buffer.from(r.__pixels, "base64"), (v) => v / 255));
    await writeFile(resolve(root, "pixels.json"), JSON.stringify(pixels));
    await writeFile(resolve(root, "check.py"), "import json, numpy as np\nfrom src.runtime import fit_preprocessing\nx = np.array(json.load(open('pixels.json')), dtype='float64').reshape(12, 4, 4, 3)\nout = {kind: fit_preprocessing(x, list(range(8)), kind, 'NHWC', '', '') for kind in ('per_channel', 'pixel_mean', 'standard')}\nprint(json.dumps({kind: {key: np.array(value).ravel().tolist() for key, value in p.items()} for kind, p in out.items()}))\n");
    const { stdout } = await promisify(execFile)(process.env.RESEARCH_PYTHON, ["check.py"], { cwd: root });
    const python = JSON.parse(stdout) as Record<string, { mean: number[]; scale: number[] }>;
    for (const [kind, here] of [["per_channel", learned], ["pixel_mean", pixelMean], ["standard", prepareData({ ...doc, mode: "full", values: { ...values, normalization: "standard" } }, rows)]] as const) {
      here.preprocessing.mean.forEach((v: number, i: number) => expect(v).toBeCloseTo(python[kind].mean[i], 6));
      here.preprocessing.scale.forEach((v: number, i: number) => expect(v).toBeCloseTo(python[kind].scale[i], 6));
    }
  }, 120000);

  it("refuses numbers that do not fit the channels, and is offered to picture experiments only", () => {
    const experiment = spec().experiments[0];
    const config = { ...resolveConfig(experiment, "tfjs").config, "model.stem.filters": 4, normalization: "per_channel", channelMean: "0.5, 0.4", channelStd: "0,1,1" };
    expect(Object.keys(validateConfig(experiment, "tfjs", config))).toEqual(expect.arrayContaining(["channelMean", "channelStd"]));
    const tabular = fixtureSpec("mlp", "tfjs").experiments[0];
    expect(validateConfig(tabular, "tfjs", { ...resolveConfig(tabular, "tfjs").config, normalization: "per_channel" })).toHaveProperty("normalization");
  });
});
