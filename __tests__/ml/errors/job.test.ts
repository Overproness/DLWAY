import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { datasetMatchesEvaluation, evaluationChoices } from "@/lib/ml/errors/job";
import { makeRandom } from "@/lib/ml/explain/random";

describe("choosing an evaluation", () => {
  const asset = (id: string, partition: string, extra: Record<string, unknown> = {}) => ({ id, name: `m: ${partition}`, type: "evaluationRun", updatedAt: id.length, metadata: { modelAssetId: "m", partition, taskType: "classification", rows: { scored: 10 }, ...extra } });
  it("lists the evaluations of models, test first, and says which kept predictions and an analysis", () => {
    const list = evaluationChoices([
      asset("a-train", "train"),
      asset("b-test", "test", { predictionsHash: "h1", errorAnalysisFor: "h1" }),
      asset("c-val", "val", { predictionsHash: "h2", errorAnalysisFor: "old" }),
      { id: "x", name: "other", type: "dataset", metadata: {} },
      { id: "y", name: "no model", type: "evaluationRun", metadata: { partition: "test" } },
    ]);
    expect(list.map((c) => c.id)).toEqual(["b-test", "c-val", "a-train"]);
    expect(list.map((c) => [c.hasPredictions, c.analysed])).toEqual([[true, true], [true, false], [false, false]]);
    expect(list[0].rows).toBe(10);
  });
  it("trusts row positions only on the data the evaluation read", () => {
    const records = Array.from({ length: 5 }, () => ({}));
    expect(datasetMatchesEvaluation({ datasetRows: 5 }, { headers: [], records })).toBe(true);
    expect(datasetMatchesEvaluation({ datasetRows: 6 }, { headers: [], records })).toBe(false);
    expect(datasetMatchesEvaluation({ dataVersionId: "v1" }, { headers: [], records, versionId: "v1" })).toBe(true);
    expect(datasetMatchesEvaluation({ dataVersionId: "v1" }, { headers: [], records, versionId: "v2" })).toBe(false);
    expect(datasetMatchesEvaluation({ datasetRows: 5 }, null)).toBe(false);
    expect(datasetMatchesEvaluation({}, { headers: [], records })).toBe(false);
  });
});

describe("analysing a kept evaluation", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("@/lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    const { buildRowPredictions } = await import("@/lib/ml/errors/rowPredictions");
    const { putRowPredictions, predictionsMetadata } = await import("@/lib/ml/errors/store");
    const job = await import("@/lib/ml/errors/job");

    // 1,200 customers; the model is wrong far more often in the north.
    const random = makeRandom(5);
    const records = Array.from({ length: 1200 }, (_, i) => ({ id: i, region: random() < 0.3 ? "north" : "south", age: Math.round(20 + random() * 50), churn: random() < 0.5 ? "yes" : "no" }));
    const actual = records.map((r) => (r.churn === "yes" ? 1 : 0));
    const predicted = actual.map((a, i) => (random() < (records[i].region === "north" ? 0.45 : 0.05) ? 1 - a : a));
    const predictions = buildRowPredictions({ task: "classification", classes: ["no", "yes"], keys: records.map((_, i) => i), actual, predicted, scores: predicted.map((p) => (p ? [0.15, 0.85] : [0.85, 0.15])) });
    const kept = (await putRowPredictions("proj-1", predictions))!;
    const evaluation = store.upsertAsset({ type: "evaluationRun", name: "model: test evaluation", module: "modelBuilder", status: "ready", metadata: { modelAssetId: "m1", partition: "test", taskType: "classification", targetColumn: "churn", rows: { scored: 1200 }, datasetRows: 1200, ...predictionsMetadata(kept) } }, "proj-1")!;
    return { store, job, records, evaluation };
  }

  it("leaves a column about people out of the slices until the project allows it, and works the analysis out again when the setting changes", async () => {
    const { job, records, evaluation } = await setup();
    // The north rows, where the model errs, are all one gender here: a slice on gender would find them too.
    const withGender = records.map((r) => ({ ...r, gender: r.region === "north" ? "F" : "M" }));
    const dataset = { headers: ["id", "region", "age", "gender", "churn"], records: withGender };
    const left = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset });
    expect(left.sensitive.map((s) => s.name).sort()).toEqual(["age", "gender"]);
    expect(left.sensitiveInSlices).toBe(false);
    expect(left.analysis.sensitiveSlices).toBe("left-out");
    expect(left.analysis.slices!.slices.some((slice) => slice.conditions.some((c) => c.column === "gender" || c.column === "age"))).toBe(false);
    expect(left.features.map((f) => f.name)).toContain("gender"); // still a column of the rows, for the grid and the group comparison

    const { writeErrorsPolicy } = await import("@/lib/ml/errors/sensitive");
    await writeErrorsPolicy("proj-1", { sensitiveInSlices: true });
    const included = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset });
    expect(included.fromCache).toBe(false); // the kept analysis was made with the columns left out
    expect(included.analysis.sensitiveSlices).toBe("included");
    expect(included.analysis.slices!.slices.some((slice) => slice.conditions.some((c) => c.column === "gender"))).toBe(true);
  });

  it("finds the slice, keeps the analysis with the evaluation, and reads it back the next time", async () => {
    const { store, job, records, evaluation } = await setup();
    const dataset = { headers: ["id", "region", "age", "churn"], records };
    const first = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset });
    expect(first.fromCache).toBe(false);
    expect(first.analysis.slices!.slices[0].label).toBe("region = north");
    expect(first.features.map((f) => f.name)).toEqual(["region", "age"]); // not the target, not the id
    expect(first.featureNote).toBeNull();
    expect(store.getAsset(evaluation.id, "proj-1")!.metadata.errorAnalysisFor).toBe(store.getAsset(evaluation.id, "proj-1")!.metadata.predictionsHash);

    const second = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset });
    expect(second.fromCache).toBe(true);
    expect(second.analysis).toEqual(first.analysis);
    expect((await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset, force: true })).fromCache).toBe(false);
  });

  it("works without the dataset, saying why there are no slices, and adds them once the dataset is open", async () => {
    const { job, records, evaluation } = await setup();
    const bare = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id });
    expect(bare.analysis.slices).toBeNull();
    expect(bare.featureNote).toMatch(/Open the dataset/);
    expect(bare.analysis.confusion!.pairs.length).toBeGreaterThan(0);
    const other = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset: { headers: ["region"], records: records.slice(0, 10) } });
    expect(other.features).toEqual([]);
    expect(other.featureNote).toMatch(/not the one/);
    const withData = await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset: { headers: ["id", "region", "age", "churn"], records } });
    expect(withData.fromCache).toBe(false);
    expect(withData.analysis.slices!.slices.length).toBeGreaterThan(0);
  });

  it("keeps what is worth a look as words, and analyses an evaluation on its own after it is made", async () => {
    const { store, job, records, evaluation } = await setup();
    const auto = await import("@/lib/ml/errors/auto");
    expect(auto.worthAnalysing("proj-1", [evaluation.id, "nope"])).toEqual([evaluation.id]);
    const train = store.upsertAsset({ type: "evaluationRun", name: "model: train evaluation", module: "modelBuilder", status: "ready", metadata: { ...store.getAsset(evaluation.id, "proj-1")!.metadata, partition: "train" } }, "proj-1")!;
    // The held-out part is analysed; the training part only when there is nothing else.
    expect(auto.worthAnalysing("proj-1", [train.id, evaluation.id])).toEqual([evaluation.id]);
    expect(auto.worthAnalysing("proj-1", [train.id])).toEqual([train.id]);

    const { useJobStore } = await import("@/lib/jobs/jobStore");
    vi.stubGlobal("window", globalThis);
    auto.analyseInBackground("proj-1", [evaluation.id], 0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    vi.unstubAllGlobals();
    expect(Object.values(useJobStore.getState().jobs).map((j) => [j.kind, (j.input as { evaluationId: string }).evaluationId])).toEqual([["error-analysis", evaluation.id]]);

    await job.analyseEvaluation({ projectId: "proj-1", evaluationId: evaluation.id, dataset: { headers: ["id", "region", "age", "churn"], records } });
    const metadata = store.getAsset(evaluation.id, "proj-1")!.metadata;
    expect(job.errorHighlightsOf(metadata)[0]).toMatch(/failure slice/);
    expect(job.errorHighlightsOf({ ...metadata, predictionsHash: "other" })).toEqual([]);
    // Analysed already: nothing to queue again.
    expect(auto.worthAnalysing("proj-1", [evaluation.id])).toEqual([]);
  });

  it("explains an evaluation with nothing kept, and one that is gone", async () => {
    const { store, job } = await setup();
    const old = store.upsertAsset({ type: "evaluationRun", name: "old", module: "modelBuilder", status: "ready", metadata: { modelAssetId: "m", partition: "test" } }, "proj-1")!;
    await expect(job.analyseEvaluation({ projectId: "proj-1", evaluationId: old.id })).rejects.toThrow(/Evaluate the model again/);
    await expect(job.analyseEvaluation({ projectId: "proj-1", evaluationId: "nope" })).rejects.toThrow(/gone/);
  });
});
