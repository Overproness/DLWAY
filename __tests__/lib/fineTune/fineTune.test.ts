// The Fine-Tune library: what is split off for validation, what a plan says before a run, which datasets
// are offered, and a run through a stand-in worker — stopped, failed and finished.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { holdOut, prepareFineTuneRows, featureProblems, type Row } from "../../../lib/fineTune/rows";
import { planFineTune, findSplitColumn, type BaseChoice, type DatasetChoice } from "../../../lib/fineTune/plan";
import { describeProjectModel } from "../../../lib/fineTune/model";
import { describeHiddenDatasets, splitFineTuneDatasets } from "../../../lib/fineTune/datasets";
import { buildContinueScript, runFineTune, type FineTuneSettings } from "../../../lib/fineTune/run";
import { FINE_TUNE_DEFAULTS } from "../../../lib/fineTune/defaults";
import { generateTFJSFineTuneCode } from "../../../components/studio/builder/tfFineTuneCodeGenerator";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { ModelRegistryEntry } from "../../../lib/ml/modelRegistry";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { DataSource } from "../../../lib/dataHub/types";

const classes = ["setosa", "versicolor", "virginica"];
const artifact = (extra: Partial<ModelArtifactFile> = {}): ModelArtifactFile => ({
  formatVersion: 1, kind: "model", modelName: "flower-net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [2],
  featureNames: ["sepal_length", "sepal_width"], classNames: classes, topology: { m: 1 }, weightSpecs: [], weightDataBase64: "AAAA",
  ...extra,
});
const entry = (input = "tabular"): ModelRegistryEntry => ({ name: "flower-net", path: "browser:m1", kind: "model", modality: { input, output: "classification" } as ModelRegistryEntry["modality"], framework: "tfjs", savedAt: "2026-01-01", sizeBytes: 4, storage: "browser", assetId: "m1" });
const base = (extra: Partial<Extract<BaseChoice, { source: "project" }>> = {}): BaseChoice => ({ source: "project", entry: entry(), artifact: artifact(), recorded: { targetColumn: "species" }, ...extra });

/** `perClass` rows of each class, sorted by class(?:, |: |\. | - )the way a CSV usually arrives. */
function sortedRows(perClass: number): Row[] {
  return classes.flatMap((name, c) => Array.from({ length: perClass }, (_, i) => ({ sepal_length: 4 + c + i / 100, sepal_width: 3, species: name })));
}
const dataset = (records: Row[], headers = ["sepal_length", "sepal_width", "species"]): DatasetChoice => ({ name: "flowers", headers, records });
const heads = describeProjectModel(artifact(), { targetColumn: "species" }).heads;

describe("rows.ts, what is trained on and what is validated on", () => {
  it("holds out a share from every class, so sorted data is not validated on its last class", () => {
    const split = holdOut(sortedRows(20), heads[0], 0.2, 1);
    expect(split.val).toHaveLength(12);
    expect(new Set(split.val.map((row) => row.species))).toEqual(new Set(classes));
    expect(split.train).toHaveLength(48);
    // Training is mixed, not class after class.
    expect(split.train.slice(0, 6).map((row) => row.species)).not.toEqual(Array(6).fill(split.train[0].species));
  });

  it("splits the same way every time for the same seed, and differently for another", () => {
    const a = holdOut(sortedRows(20), heads[0], 0.2, 7);
    const b = holdOut(sortedRows(20), heads[0], 0.2, 7);
    const c = holdOut(sortedRows(20), heads[0], 0.2, 8);
    expect(a).toEqual(b);
    expect(a.val).not.toEqual(c.val);
  });

  it("keeps every row of a class that has only one, and never empties training", () => {
    const rows = [...sortedRows(1), { sepal_length: 9, sepal_width: 1, species: "setosa" }];
    const split = holdOut(rows, heads[0], 0.5, 1);
    expect(split.train.length).toBeGreaterThanOrEqual(3);
    expect(split.val).toHaveLength(1);
    expect(holdOut([rows[0]], heads[0], 0.2, 1)).toEqual({ train: [rows[0]], val: [] });
  });

  it("counts the rows it leaves out instead of hiding them", () => {
    const records: Row[] = [...sortedRows(10), { sepal_length: 1, sepal_width: 1, species: "" }, { sepal_length: 1, sepal_width: 1, species: "unicorn" }, { sepal_length: 1, sepal_width: 1, species: null }];
    const prepared = prepareFineTuneRows({ records, heads });
    expect(prepared.droppedMissingTarget).toBe(2);
    expect(prepared.droppedUnseenLabel).toBe(1);
    expect(prepared.train.length + prepared.val.length).toBe(30);
    expect(prepared.split).toBe("held-out");
    expect(Object.keys(prepared.classCounts ?? {})).toEqual(classes);
  });

  it("uses the data's own partitions when it has them, and leaves a test partition alone", () => {
    const records = sortedRows(4);
    const partitions = records.map((_, i) => (i % 4 === 0 ? "val" : i % 4 === 1 ? "test" : "train"));
    const prepared = prepareFineTuneRows({ records, heads, partitions });
    expect(prepared.split).toBe("given");
    expect(prepared.val).toHaveLength(3);
    expect(prepared.leftOut).toBe(3);
    expect(prepared.train).toHaveLength(6);
  });

  it("treats a regression target as a number, and drops one that is not", () => {
    const regression = [{ name: null, targetColumn: "price", regression: true, classNames: [] }];
    const prepared = prepareFineTuneRows({ records: [{ price: 1 }, { price: "2.5" }, { price: "cheap" }, { price: null }, { price: 4 }, { price: 5 }, { price: 6 }, { price: 7 }], heads: regression });
    expect(prepared.droppedUnseenLabel).toBe(1);
    expect(prepared.droppedMissingTarget).toBe(1);
    expect(prepared.classCounts).toBeNull();
  });

  it("finds text and blank feature values", () => {
    const found = featureProblems([{ a: 1, b: "x" }, { a: "", b: 2 }, { a: null, b: 3 }], ["a", "b"]);
    expect(found.blanks).toEqual({ a: 2 });
    expect(found.text).toEqual({ column: "b", example: "x" });
  });
});

describe("plan.ts, what is said before a run", () => {
  const ids = (plan: ReturnType<typeof planFineTune>) => plan.findings.map((f) => f.id);

  it("waits for a model, then for a dataset", () => {
    expect(planFineTune({ base: null, dataset: null })).toMatchObject({ method: "undecided", ready: false });
    const noData = planFineTune({ base: base(), dataset: null });
    expect(noData).toMatchObject({ method: "continue", ready: false });
    expect(noData.facts?.featureNames).toEqual(["sepal_length", "sepal_width"]);
    expect(planFineTune({ base: base({ artifact: null }), dataset: dataset([]) })).toMatchObject({ method: "continue", ready: false, reason: "Reading the model…" });
  });

  it("is ready for a model and data that fit, and says how the rows are used", () => {
    const plan = planFineTune({ base: base(), dataset: dataset(sortedRows(20)) });
    expect(plan).toMatchObject({ method: "continue", ready: true });
    expect(plan.prepared?.val.length).toBe(12);
    expect(plan.findings.find((f) => f.id === "split")?.message).toContain("held out at random from every class");
    expect(plan.findings.some((f) => f.severity === "blocking")).toBe(false);
  });

  it("blocks on what a run would trip over, naming the column", () => {
    expect(ids(planFineTune({ base: base(), dataset: dataset(sortedRows(5), ["sepal_length", "species"]) }))).toContain("missing-features");
    expect(ids(planFineTune({ base: base(), dataset: dataset(sortedRows(5), ["sepal_length", "sepal_width"]) }))).toContain("missing-target:species");
    expect(ids(planFineTune({ base: base({ recorded: {} }), dataset: dataset(sortedRows(5)) }))).toContain("no-target");
    expect(ids(planFineTune({ base: base({ artifact: artifact({ featureNames: undefined }), recorded: { targetColumn: "species" } }), dataset: dataset(sortedRows(5)) }))).toContain("no-features");
    const text = planFineTune({ base: base(), dataset: dataset(sortedRows(8).map((row, i) => (i === 3 ? { ...row, sepal_width: "wide" } : row))) });
    expect(ids(text)).toContain("text-feature");
    expect(text.ready).toBe(false);
  });

  it("takes the target the person chose for a model that records none", () => {
    const plan = planFineTune({ base: base({ recorded: {} }), dataset: dataset(sortedRows(20)), targetColumn: "species" });
    expect(plan.ready).toBe(true);
    expect(plan.facts?.heads[0].targetColumn).toBe("species");
  });

  it("counts what is left out and warns about thin or lopsided data", () => {
    const records: Row[] = [...sortedRows(20), { sepal_length: 1, sepal_width: 1, species: "" }, { sepal_length: 1, sepal_width: 1, species: "unicorn" }, { sepal_length: "", sepal_width: 1, species: "setosa" }];
    const plan = planFineTune({ base: base(), dataset: dataset(records) });
    expect(ids(plan)).toEqual(expect.arrayContaining(["dropped-missing", "dropped-unseen", "blank:sepal_length"]));
    const lopsided = planFineTune({ base: base(), dataset: dataset([...sortedRows(2).slice(0, 4), ...Array.from({ length: 60 }, () => ({ sepal_length: 5, sepal_width: 3, species: "virginica" }))]) });
    expect(ids(lopsided)).toContain("imbalance");
    expect(ids(planFineTune({ base: base(), dataset: dataset(sortedRows(1)) }))).toContain("no-validation");
  });

  it("uses a train / val column when the data has one", () => {
    const records = sortedRows(8).map((row, i) => ({ ...row, split: i % 4 === 0 ? "val" : i % 4 === 1 ? "test" : "train" }));
    const data = dataset(records, ["sepal_length", "sepal_width", "species", "split"]);
    expect(findSplitColumn(data)).toBe("split");
    const plan = planFineTune({ base: base(), dataset: data });
    expect(plan.prepared?.split).toBe("given");
    expect(ids(plan)).toContain("left-out");
    expect(findSplitColumn(dataset(records))).toBeNull();
  });

  it("explains the other two cases plainly", () => {
    const image = planFineTune({ base: base({ entry: entry("image") }), dataset: dataset(sortedRows(3)) });
    expect(image).toMatchObject({ method: "unsupported", ready: false });
    expect(image.reason).toContain("image input");
    const hub = planFineTune({ base: { source: "huggingface", selection: { modelId: "distilbert-base-uncased", task: "text-classification" } }, dataset: dataset(sortedRows(3)) });
    expect(hub).toMatchObject({ method: "export-script", ready: true });
    expect(hub.reason).toContain("does not run it");
  });
});

describe("datasets.ts, which datasets are offered", () => {
  const inline = (name: string, extra: Record<string, unknown> = {}) => ({ id: name, name, access: "inline", headers: ["a"], rows: [], records: [], addedAt: 0, ...extra }) as unknown as DataSource;
  const cursor = (name: string) => ({ id: name, name, access: "cursor", headers: ["a"], blobKey: "k", rowIndex: { offsets: [], totalRows: 0 }, totalRows: 0, addedAt: 0 }) as unknown as DataSource;

  it("offers tables held in memory and says why it hides the rest", () => {
    const { usable, hidden } = splitFineTuneDatasets([inline("iris"), inline("scan.pdf", { kind: "document" }), inline("clip.mp4", { kind: "manifest" }), cursor("orders"), inline("big", { inlineSpillKey: "spill" }), inline("tab", { kind: "tabular" })]);
    expect(usable.map((d) => d.name)).toEqual(["iris", "tab"]);
    expect(hidden.map((d) => d.reason)).toEqual(["not-a-table", "not-a-table", "paged", "preview-only"]);
    expect(describeHiddenDatasets(hidden)).toBe("4 other datasets are not offered: 2 are documents, media or other non-table datasets; 1 is read in pages (too large to hold in memory); 1 has only a preview of its rows in memory.");
    expect(describeHiddenDatasets([])).toBeNull();
  });

  it("offers a large table that has a version to read again, and hides one that came straight from a database", () => {
    const paged = (name: string, extra: Record<string, unknown>) => ({ ...(cursor(name) as unknown as Record<string, unknown>), totalRows: 750000, ...extra }) as unknown as DataSource;
    const { usable, large, hidden } = splitFineTuneDatasets([
      inline("small"),
      paged("events", { versionId: "v3" }),
      inline("spilled", { inlineSpillKey: "k", versionId: "v9", rowCountEstimate: 300000 }),
      paged("orders-live", { versionId: "v1", queryBacked: true }),
      paged("unversioned", {}),
    ]);
    expect(usable.map((d) => d.name)).toEqual(["small"]);
    expect(large).toEqual([
      { id: "events", name: "events", versionId: "v3", rows: 750000 },
      { id: "spilled", name: "spilled", versionId: "v9", rows: 300000 },
    ]);
    expect(hidden.map((d) => [d.name, d.reason])).toEqual([["orders-live", "paged"], ["unversioned", "paged"]]);
  });
});

describe("tfFineTuneCodeGenerator, early stopping and evaluation", () => {
  const options = { featureNames: ["a", "b"], targetColumn: "y", classNames: ["p", "q", "r"], epochs: 5, batchSize: 4, learningRate: 0.01, trainableLayers: 0, validationSplit: 0, outputModelName: "out", fromPayload: true };
  const syntaxOk = (code: string) => expect(() => new Function(`return (async () => {\n${code}\n})`)).not.toThrow();

  it("is unchanged when neither option is given", () => {
    const code = generateTFJSFineTuneCode(artifact(), { headers: [], rows: [] }, options);
    expect(code).not.toContain("bestWeights");
    expect(code).not.toContain("evaluateOn");
    syntaxOk(code);
  });

  it("tracks the best epoch, stops early, keeps the best weights, and evaluates base and tuned", () => {
    const code = generateTFJSFineTuneCode(artifact(), { headers: [], rows: [] }, { ...options, earlyStopPatience: 3, evaluate: true });
    syntaxOk(code);
    expect(code).toContain("const PATIENCE = 3;");
    expect(code).toContain("model.stopTraining = true;");
    expect(code).toContain("model.setWeights(bestWeights)");
    expect(code).toContain("kind: \"fineTuneResult\"");
    expect(code).toContain("function confusionOn(m)");
    // A copy of each improvement is saved, so a run stopped by hand keeps its best epoch.
    expect(code).toMatch(/if \(KEEP_COPIES\) await dlway\.saveModel\(model, "out"/);
    // The best weights are restored before the evaluation and the final save, in that order.
    expect(code.indexOf("model.setWeights(bestWeights)")).toBeLessThan(code.indexOf("const tunedEval"));
    expect(code.lastIndexOf("await dlway.saveModel(model")).toBeGreaterThan(code.indexOf("const tunedEval"));
  });

  it("measures a regression model without a confusion matrix, and a multi-output model by loss only", () => {
    const regression = generateTFJSFineTuneCode(artifact({ modality: { input: "tabular", output: "regression" } }), { headers: [], rows: [] }, { ...options, classNames: undefined, evaluate: true });
    syntaxOk(regression);
    expect(regression).not.toContain("function confusionOn");
    const heads = [{ name: "kind", targetColumn: "k", taskType: "classification" as const, classNames: ["u", "v"] }, { name: "size", targetColumn: "s", taskType: "regression" as const }];
    const multi = generateTFJSFineTuneCode(artifact({ heads }), { headers: [], rows: [] }, { ...options, heads, evaluate: true, earlyStopPatience: 2 });
    syntaxOk(multi);
    expect(multi).toContain("accuracy: undefined");
    expect(multi).not.toContain("function confusionOn");
  });
});

// ── A run, through a stand-in worker ────────────────────────────────────────

type Reply = Record<string, unknown>;
function fakeWorker(onRun: (message: Record<string, unknown>) => Reply[] | "hang") {
  const workers: (TfjsWorkerLike & { runs: Record<string, unknown>[]; terminated: boolean })[] = [];
  const factory = () => {
    const worker = {
      runs: [] as Record<string, unknown>[],
      terminated: false,
      onmessage: null as TfjsWorkerLike["onmessage"],
      onerror: null as TfjsWorkerLike["onerror"],
      postMessage(message: unknown) {
        const m = message as Record<string, unknown>;
        worker.runs.push(m);
        const replies = onRun(m);
        if (replies === "hang") return;
        queueMicrotask(() => replies.forEach((reply) => worker.onmessage?.({ data: { id: m.id, ...reply } } as MessageEvent)));
      },
      terminate() {
        worker.terminated = true;
      },
    } as unknown as TfjsWorkerLike & { runs: Record<string, unknown>[]; terminated: boolean };
    workers.push(worker);
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } } as MessageEvent));
    return worker;
  };
  return { factory, workers };
}

describe("run.ts, running a fine-tune", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  const settings: FineTuneSettings = { ...FINE_TUNE_DEFAULTS, epochs: 3, batchSize: 8, trainableLayers: 1 };
  const facts = describeProjectModel(artifact(), { targetColumn: "species" });
  const rows = prepareFineTuneRows({ records: sortedRows(10), heads: facts.heads });
  const epochMetric = (epoch: number) => ({ type: "metrics", metrics: { kind: "fineTune", epoch, totalEpochs: 3, loss: 1 / epoch, valLoss: 1 / epoch, accuracy: 0.5 + epoch / 10 } });
  const tuned = (name = "tuned") => ({ type: "model-artifact", name, artifact: artifact({ modelName: name, weightDataBase64: "BBBB" }) });
  const result = { type: "metrics", metrics: { kind: "fineTuneResult", bestEpoch: 3, base: { loss: 1.1, accuracy: 0.33 }, tuned: { loss: 0.3, accuracy: 0.9 }, baseConfusion: [[1]], tunedConfusion: [[2]] } };

  it("sends the model and the rows as the payload, and reports the epochs, the best epoch and both evaluations", async () => {
    const { runFineTune: run } = await import("../../../lib/fineTune/run");
    const worker = fakeWorker(() => [{ type: "metrics", metrics: { kind: "fineTuneBase", loss: 1.1, accuracy: 0.33 } }, epochMetric(1), epochMetric(2), epochMetric(3), tuned(), result, { type: "done" }]);
    const seen: number[] = [];
    let baseSeen: unknown = null;
    const outcome = await run({ artifact: artifact(), facts, rows, settings, outputName: "tuned", workerFactory: worker.factory, onEpoch: (p) => void seen.push(p.epoch), onBase: (b) => (baseSeen = b) });
    expect(outcome.error).toBeNull();
    expect(outcome.stopped).toBe(false);
    expect(outcome.artifact?.modelName).toBe("tuned");
    expect(outcome.epochs.map((p) => p.epoch)).toEqual([1, 2, 3]);
    expect(seen).toEqual([1, 2, 3]);
    expect(baseSeen).toEqual({ loss: 1.1, accuracy: 0.33 });
    expect(outcome.result).toMatchObject({ bestEpoch: 3, tuned: { accuracy: 0.9 }, tunedConfusion: [[2]] });
    const sent = worker.workers[0].runs[0] as { payload: { rows: unknown[]; valRows: unknown[] }; captureModelArtifacts: boolean; code: string };
    expect(sent.payload.rows).toHaveLength(rows.train.length);
    expect(sent.payload.valRows).toHaveLength(rows.val.length);
    expect(sent.captureModelArtifacts).toBe(true);
    expect(sent.code).toBe(buildContinueScript(artifact(), facts, settings, "tuned"));
    expect(sent.code).toContain("tf.train.adam(0.0005)");
    expect(sent.code).toContain("const PATIENCE = 3;");
  });

  it("keeps the best epoch when stopped, and nothing when it was stopped before there was one", async () => {
    // A run that has saved its best epoch so far and is still going: it never says "done".
    const going = new AbortController();
    const withBest = fakeWorker(() => [epochMetric(1), tuned("best-so-far")]);
    const running = runFineTune({ artifact: artifact(), facts, rows, settings, outputName: "tuned", signal: going.signal, workerFactory: withBest.factory });
    await new Promise((resolve) => setTimeout(resolve, 20));
    going.abort();
    const kept = await running;
    expect(kept).toMatchObject({ stopped: true, error: null });
    expect(kept.artifact?.modelName).toBe("best-so-far");
    expect(kept.epochs).toHaveLength(1);
    expect(withBest.workers[0].terminated).toBe(true);

    // A run stopped before it had saved anything leaves nothing.
    const early = new AbortController();
    const silent = fakeWorker(() => "hang");
    const waiting = runFineTune({ artifact: artifact(), facts, rows, settings, outputName: "tuned", signal: early.signal, workerFactory: silent.factory });
    await new Promise((resolve) => setTimeout(resolve, 20));
    early.abort();
    expect(await waiting).toMatchObject({ stopped: true, artifact: null, error: null });
  });

  it("returns the script's own error, with no model", async () => {
    const worker = fakeWorker(() => [epochMetric(1), tuned(), { type: "run-error", text: "Error: Input shape mismatch" }, { type: "done" }]);
    const outcome = await runFineTune({ artifact: artifact(), facts, rows, settings, outputName: "tuned", workerFactory: worker.factory });
    expect(outcome.error).toBe("Error: Input shape mismatch");
    expect(outcome.artifact).toBeNull();
    expect(outcome.epochs).toHaveLength(1);
  });

  it("finishes without a model when the script never saves one", async () => {
    const worker = fakeWorker(() => [{ type: "done" }]);
    const outcome = await runFineTune({ artifact: artifact(), facts, rows, settings, outputName: "tuned", workerFactory: worker.factory });
    expect(outcome).toMatchObject({ artifact: null, error: null, stopped: false });
  });
});
