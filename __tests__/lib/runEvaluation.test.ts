import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { churnRows, node, runClassicalScript, type Row } from "../helpers/classicalHarness";
import { partitionDatasetRows } from "../../lib/ml/runEvaluation";
import type { TfjsWorkerLike } from "../../lib/runtime/tfjsClient";
import type { ModelArtifactFile } from "../../lib/ml/modelArtifact";

describe("which rows were train, validation and test", () => {
  const rows = (n: number, withSplit: boolean): Row[] =>
    Array.from({ length: n }, (_, i) => ({ x: i, label: i % 4 === 0 ? "rare" : "common", ...(withSplit ? { split: i % 10 < 6 ? "train" : i % 10 < 8 ? "val" : "test" } : {}) }));

  it("reads the split column when the data has one", () => {
    const data = rows(100, true);
    const p = partitionDatasetRows(data, ["x", "label", "split"], "label");
    expect(p.basis).toBe("split column");
    expect(p.train).toEqual(data.map((r, i) => (r.split === "train" ? i : -1)).filter((i) => i >= 0));
    expect(p.val).toEqual(data.map((r, i) => (r.split === "val" ? i : -1)).filter((i) => i >= 0));
    expect(p.test).toEqual(data.map((r, i) => (r.split === "test" ? i : -1)).filter((i) => i >= 0));
  });

  it("holds out 20% for validation at random from every class, the same rows every time, when there is no split column", () => {
    const data = rows(100, false);
    const a = partitionDatasetRows(data, ["x", "label"], "label");
    const b = partitionDatasetRows(data, ["x", "label"], "label");
    expect(a).toEqual(b);
    expect(a.basis).toBe("hold-out");
    expect(a.test).toEqual([]);
    expect(a.train.length + a.val.length).toBe(100);
    expect(new Set([...a.train, ...a.val]).size).toBe(100);
    // 25 rare and 75 common: about 20% of each is held out.
    const heldRare = a.val.filter((i) => data[i].label === "rare").length;
    const heldCommon = a.val.filter((i) => data[i].label === "common").length;
    expect(heldRare).toBe(5);
    expect(heldCommon).toBe(15);
    // Rows keep their order in both halves.
    expect([...a.train].sort((x, y) => x - y)).toEqual(a.train);
    expect([...a.val].sort((x, y) => x - y)).toEqual(a.val);
  });

  it("draws the hold-out from one pool for a number", () => {
    const p = partitionDatasetRows(rows(50, false), ["x", "label"], null);
    expect(p.val).toHaveLength(10);
    expect(p.train).toHaveLength(40);
  });

  it("holds out other rows for another seed", () => {
    const data = rows(100, false);
    expect(partitionDatasetRows(data, ["x", "label"], "label", 5).val).not.toEqual(partitionDatasetRows(data, ["x", "label"], "label").val);
  });

  it("holds out validation rows from the train rows when the split column has none", () => {
    const data = rows(100, true).map((r) => (r.split === "val" ? { ...r, split: "train" } : r));
    const p = partitionDatasetRows(data, ["x", "label", "split"], "label");
    expect(p.basis).toBe("split column");
    expect(p.val.length).toBeGreaterThan(0);
    expect(p.test.length).toBe(20);
    expect(p.train.every((i) => data[i].split === "train")).toBe(true);
    expect(p.val.every((i) => data[i].split === "train")).toBe(true);
    expect(p.train.length + p.val.length).toBe(80);
  });
});

describe("scoring what a Model Builder run trained", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function freshEnv() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const run = await import("../../lib/ml/runEvaluation");
    const tables = await import("../../lib/ml/modelResults");
    return { projectStore, run, tables };
  }

  it("saves a classical model and scores it on the rows its script used, then does not pile up copies on a repeat run", async () => {
    const env = await freshEnv();
    // No split column: the script makes its own seeded 80/20 split and reports which rows went where.
    const data = churnRows(160).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
    const script = runClassicalScript([node("random_forest", { numTrees: 10, maxDepth: 5 })], data, "Churn", { seed: 11 });
    const payload = script.payload as { partitions: { train: number[]; val: number[]; test: number[] }; targetColumn: string; seed: number };
    expect(payload.targetColumn).toBe("Churn");
    expect(payload.partitions.train.length + payload.partitions.test.length).toBe(160);

    const first = await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "Churn forest" });
    expect(first.ok).toBe(true);
    expect(first.message).toBe("Scored on train, test.");
    expect(first.model?.metadata).toMatchObject({ classical: true, algorithm: "random_forest_classifier", seed: 11, targetColumn: "Churn" });
    expect(first.evaluations.map((e) => e.metadata.partition)).toEqual(["train", "test"]);
    const test = first.evaluations.find((e) => e.metadata.partition === "test")!;
    // The records say where they came from, and carry the metrics that need a score per row.
    expect(test.metadata).toMatchObject({ source: "modelBuilder", classical: true, engine: "classical", modelAssetId: first.model!.id, targetColumn: "Churn" });
    expect((test.metadata.scores as { rocAuc: { value: number } }).rocAuc.value).toBeGreaterThan(0.5);
    // Scored on exactly the rows the script held out: the script's own confusion matrix is reproduced.
    expect((test.metadata.metrics as { confusion: number[][] }).confusion).toEqual(script.payload.confusionMatrix);

    // The record also keeps what the model said about each of those rows, by position in the data, so the rows it got wrong can be listed later.
    const errors = await import("../../lib/ml/errors/store");
    const kept = await errors.loadRowPredictions("proj-1", test.metadata);
    expect(kept).not.toBeNull();
    expect(kept!.keyKind).toBe("position");
    expect(kept!.keys).toEqual(payload.partitions.test);
    expect(kept!.scores).toHaveLength(payload.partitions.test.length);
    const overview = (await import("../../lib/ml/errors/overview")).classificationOverview(kept!);
    expect(overview.confusion).toEqual(script.payload.confusionMatrix);

    // Training again on the same rows with the same seed is the same model: no second asset, the same records updated.
    const again = await env.run.recordClassicalRun({ projectId: "proj-1", payload: runClassicalScript([node("random_forest", { numTrees: 10, maxDepth: 5 })], data, "Churn", { seed: 11 }).payload, records: data, name: "Churn forest" });
    expect(again.model!.id).toBe(first.model!.id);
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(1);
    expect(env.projectStore.getAssetsByType("evaluationRun", "proj-1")).toHaveLength(2);

    // And it shows up in the model results table, with its algorithm.
    const { results } = env.tables.buildModelTables(env.projectStore.getAssetsByType("evaluationRun", "proj-1"), env.projectStore.getAssetsByType("modelArtifact", "proj-1"));
    expect(new Set(results.map((r) => r.algorithm))).toEqual(new Set(["random_forest_classifier"]));
    expect(new Set(results.map((r) => r.split))).toEqual(new Set(["train", "test"]));
  });

  it("keeps a different seed as a different model", async () => {
    const env = await freshEnv();
    const data = churnRows(160).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
    const a = await env.run.recordClassicalRun({ projectId: "proj-1", payload: runClassicalScript([node("random_forest", { numTrees: 8, maxDepth: 4 })], data, "Churn", { seed: 1 }).payload, records: data, name: "forest" });
    const b = await env.run.recordClassicalRun({ projectId: "proj-1", payload: runClassicalScript([node("random_forest", { numTrees: 8, maxDepth: 4 })], data, "Churn", { seed: 2 }).payload, records: data, name: "forest" });
    expect(b.model!.id).not.toBe(a.model!.id);
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(2);
  });

  it("scores all three parts when the data has a split column", async () => {
    const env = await freshEnv();
    const data = churnRows(160).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn, split: r.split }));
    const script = runClassicalScript([node("decision_tree", { algorithm: "c45", maxDepth: 5 })], data, "Churn");
    const result = await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "tree" });
    expect(result.evaluations.map((e) => e.metadata.partition)).toEqual(["train", "val", "test"]);
  });

  it("says why a report cannot be saved, without throwing", async () => {
    const env = await freshEnv();
    expect(await env.run.recordClassicalRun({ projectId: "proj-1", payload: { algorithm: "kmeans" }, records: [], name: "x" })).toMatchObject({ ok: false, message: expect.stringMatching(/did not hand back its fitted model/) });
    const data = churnRows(40).map((r) => ({ tenure: r.tenure, Churn: r.Churn }));
    const script = runClassicalScript([node("decision_tree", { maxDepth: 3 })], data, "Churn");
    const noTarget = { ...script.payload, targetColumn: undefined };
    expect(await env.run.recordClassicalRun({ projectId: "proj-1", payload: noTarget, records: data, name: "x" })).toMatchObject({ ok: false, message: expect.stringMatching(/which column it predicts/) });
    const noRows = await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: [], name: "x" });
    expect(noRows.ok).toBe(false);
    expect(noRows.message).toMatch(/no usable rows/);
  });

  it("scores a neural network on the rows it used, predicting in a worker", async () => {
    const env = await freshEnv();
    const data = churnRows(120).map((r) => ({ tenure: r.tenure, charges: r.charges, Churn: r.Churn, split: r.split }));
    // The kept model: a registered browser model asset plus its artifact. The worker answers with a probability from tenure alone.
    const artifact = {
      formatVersion: 1,
      kind: "model",
      modelName: "net",
      savedAt: "now",
      framework: "tfjs",
      modality: { input: "tabular", output: "classification" },
      inputShape: [2],
      classNames: ["No", "Yes"],
      featureNames: ["tenure", "charges"],
      topology: {},
      weightSpecs: [],
      weightDataBase64: "",
    } as unknown as ModelArtifactFile;
    const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "net", module: "modelBuilder", status: "ready", metadata: { storage: "browser", hash: "h", taskType: "classification", targetColumn: "Churn", classNames: ["No", "Yes"] } }, "proj-1")!;

    const worker = (): TfjsWorkerLike => {
      const w = {
        onmessage: null as ((e: { data: unknown }) => void) | null,
        onerror: null,
        postMessage(message: unknown) {
          const m = message as { id: unknown; payload: { features: number[][]; headIndex?: number } };
          // One sigmoid unit: P(Yes), higher when tenure is short.
          const predictions = m.payload.features.map(([tenure]) => [Math.min(0.99, Math.max(0.01, 1 - tenure / 72))]);
          queueMicrotask(() => [{ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions } }, { type: "done" }].forEach((reply) => w.onmessage?.({ data: { id: m.id, ...reply } })));
        },
        terminate() {},
      };
      queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
      return w as never;
    };

    const result = await env.run.recordNeuralRunEvaluations({ projectId: "proj-1", modelAssetId: asset.id, artifact, records: data, headers: ["tenure", "charges", "Churn", "split"], workerFactory: worker });
    expect(result.ok).toBe(true);
    expect(result.evaluations.map((e) => e.metadata.partition)).toEqual(["train", "val", "test"]);
    const test = result.evaluations.find((e) => e.metadata.partition === "test")!;
    expect(test.metadata).toMatchObject({ source: "modelBuilder", modelAssetId: asset.id, targetColumn: "Churn", partitionBasis: "split column" });
    const rows = data.filter((r) => r.split === "test");
    expect((test.metadata.rows as { scored: number }).scored).toBe(rows.length);
    // A model that ranks by tenure ranks the leavers well.
    expect((test.metadata.scores as { rocAuc: { value: number } }).rocAuc.value).toBeGreaterThan(0.6);
    // Its per-row predictions are kept: the test rows by position, with the probability the worker gave each.
    const kept = await (await import("../../lib/ml/errors/store")).loadRowPredictions("proj-1", test.metadata);
    expect(kept!.keys).toEqual(data.map((r, i) => (r.split === "test" ? i : -1)).filter((i) => i >= 0));
    expect(kept!.classes).toEqual(["No", "Yes"]);
    kept!.keys.forEach((key, i) => expect(kept!.scores![i][1]).toBeCloseTo(Math.min(0.99, Math.max(0.01, 1 - Number(data[Number(key)].tenure) / 72)), 2));
    // Scored again, the same records are updated, not added.
    await env.run.recordNeuralRunEvaluations({ projectId: "proj-1", modelAssetId: asset.id, artifact, records: data, headers: ["tenure", "charges", "Churn", "split"], workerFactory: worker });
    expect(env.projectStore.getAssetsByType("evaluationRun", "proj-1")).toHaveLength(3);
  });

  it("will not score a model that reads images, and says to use a pipeline", async () => {
    const env = await freshEnv();
    const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "cnn", module: "modelBuilder", status: "ready", metadata: {} }, "proj-1")!;
    const artifact = { modality: { input: "image", output: "classification" }, inputShape: [8, 8, 3], classNames: ["a", "b"] } as unknown as ModelArtifactFile;
    const result = await env.run.recordNeuralRunEvaluations({ projectId: "proj-1", modelAssetId: asset.id, artifact, records: [], headers: [] });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/pipeline/) });
  });

  it("holds out the rows the run's own seed held out, which the run keeps and the model does not", async () => {
    const env = await freshEnv();
    const record = env.projectStore.upsertAsset({ type: "trainingRun", name: "t", module: "modelBuilder", status: "ready", metadata: { hyperparams: { runSeed: 91 } } }, "proj-1")!;
    const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "net", module: "modelBuilder", status: "ready", metadata: { trainingRunId: record.id } }, "proj-1")!;
    expect(env.run.trainingSeedOf("proj-1", asset)).toBe(91);
    expect(env.run.trainingSeedOf("proj-1", { id: "x", metadata: { hyperparams: { seed: 4 } } })).toBe(4);
    expect(env.run.trainingSeedOf("proj-1", { id: "x", metadata: {} })).toBeUndefined();
  });
});
