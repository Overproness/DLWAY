// Error analysis opened outside the Model Builder (pipeline run, Experiments, Research), two models set side by side, and the "Why?" that explains exactly the rows it is asked about.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows, node, runClassicalScript } from "../../helpers/classicalHarness";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import { analyseResearchRun, comparableEvaluations, evaluationOfModel, pairPredictions, researchDataset, researchPredictions } from "@/lib/ml/errors/sources";
import type { ProjectAsset } from "@/lib/project-store";
import type { ResearchRun } from "@/lib/research/types";

const evaluation = (id: string, model: string, extra: Record<string, unknown> = {}) =>
  ({ id, name: id, type: "evaluationRun", updatedAt: 1, createdAt: 1, inputs: [], outputs: [], metadata: { modelAssetId: model, partition: "test", taskType: "classification", rows: { scored: 4 }, predictionsHash: `h-${id}`, ...extra } }) as unknown as ProjectAsset;

describe("which evaluations go together", () => {
  const assets = [
    evaluation("a", "m1", { dataVersionId: "v1" }),
    evaluation("b", "m2", { dataVersionId: "v1" }),
    evaluation("other-data", "m3", { dataVersionId: "v2" }),
    evaluation("train-part", "m4", { dataVersionId: "v1", partition: "train" }),
    evaluation("regression", "m5", { dataVersionId: "v1", taskType: "regression" }),
    evaluation("no-rows", "m6", { dataVersionId: "v1", predictionsHash: undefined }),
    evaluation("builder-1", "m7", { datasetRows: 90, targetColumn: "y" }),
    evaluation("builder-2", "m8", { datasetRows: 90, targetColumn: "y" }),
    evaluation("builder-3", "m9", { datasetRows: 91, targetColumn: "y" }),
  ];

  it("offers only classifiers scored on the same part of the same data", () => {
    expect(comparableEvaluations(assets, "a").map((c) => c.id)).toEqual(["b"]);
    expect(comparableEvaluations(assets, "builder-1").map((c) => c.id)).toEqual(["builder-2"]);
    expect(comparableEvaluations(assets, "gone")).toEqual([]);
  });

  it("opens a model's evaluation that kept its rows", () => {
    expect(evaluationOfModel(assets, "m1")?.id).toBe("a");
    expect(evaluationOfModel(assets, "m6")).toBeNull();
    expect(evaluationOfModel(assets, null)).toBeNull();
  });

  it("pairs two models only when their rows carry the same true labels", () => {
    const base = { task: "classification" as const, classes: ["no", "yes"], keys: [0, 1, 2, 3], actual: [0, 1, 0, 1] };
    const a = buildRowPredictions({ ...base, predicted: [0, 1, 1, 1] });
    const b = buildRowPredictions({ ...base, predicted: [0, 0, 0, 1] });
    const paired = pairPredictions(a, b);
    expect(paired.ok && { aOnly: paired.result.aOnly, bOnly: paired.result.bOnly, bothRight: paired.result.bothRight }).toEqual({ aOnly: [1], bOnly: [2], bothRight: [0, 3] });
    // The same labels listed in another order are still the same rows.
    const swapped = buildRowPredictions({ task: "classification", classes: ["yes", "no"], keys: [0, 1, 2, 3], actual: [1, 0, 1, 0], predicted: [1, 0, 1, 0] });
    expect(pairPredictions(a, swapped).ok).toBe(true);
    const different = buildRowPredictions({ ...base, actual: [1, 1, 0, 1], predicted: [0, 0, 0, 1] });
    expect(pairPredictions(a, different)).toMatchObject({ ok: false });
  });
});

describe("a Research run", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ size: i, colour: i % 2 ? "red" : "blue", label: i % 3 === 0 ? "yes" : "no" }));
  const run = (path: string, overrides: Partial<ResearchRun> = {}) =>
    ({
      id: "run_abc",
      status: "completed",
      mode: "full",
      classes: ["no", "yes"],
      config: { dataPath: path, label: "label", splitColumn: "" },
      predictions: rows.slice(30).map((row, i) => ({ rowId: String(30 + i), actual: row.label === "yes" ? 1 : 0, predicted: row.colour === "red" ? 0 : 1, scores: row.colour === "red" ? [0.9, 0.1] : [0.2, 0.8] })),
      ...overrides,
    }) as unknown as ResearchRun;
  const csv = ["size,colour,label", ...rows.map((row) => `${row.size},${row.colour},${row.label}`)].join("\n") + "\n";
  const generation = { files: { "data/bound.json": JSON.stringify(rows), "data/bound.csv": csv } };

  it("reads its rows from the data frozen with the generation, as JSON or as CSV", () => {
    expect(researchDataset(generation, run("data/bound.json"))!.records[31]).toEqual(rows[31]);
    expect(researchDataset(generation, run("data/bound.csv"))!.records[31]).toEqual({ size: "31", colour: "red", label: "no" });
    expect(researchDataset(generation, run("data/images"))).toBeNull();
    expect(researchDataset(undefined, run("data/bound.json"))).toBeNull();
  });

  it("is analysed from its own predictions, keyed by the rows it scored", () => {
    const analysed = analyseResearchRun(run("data/bound.json"), generation, "Logistic regression")!;
    expect(analysed.errors.predictions.keys[0]).toBe(30);
    expect(analysed.errors.features.map((f) => f.name)).toEqual(["size", "colour"]);
    expect(analysed.errors.analysis.task).toBe("classification");
    expect(analysed.errors.asset).toMatchObject({ id: "run_abc", name: "Logistic regression", metadata: { targetColumn: "label" } });
    expect(analysed.errors.featureNote).toBeNull();
  });

  it("still gives the counts when the data is outside the project, and nothing for a smoke check", () => {
    const outside = analyseResearchRun(run("data/images"), generation, "CNN")!;
    expect(outside.errors.features).toEqual([]);
    expect(outside.errors.featureNote).toMatch(/not kept inside the project/);
    expect(researchPredictions(run("data/bound.json", { mode: "smoke" }))).toBeNull();
    expect(researchPredictions(run("data/bound.json", { status: "failed" }))).toBeNull();
  });
});

describe("with a project", () => {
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
    const store = await import("@/lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    return { store, run: await import("@/lib/ml/runEvaluation"), explain: await import("@/lib/ml/explain/run"), sources: await import("@/lib/ml/errors/sources"), experiments: await import("@/lib/experiments/index") };
  }

  it("follows a pipeline training step to its model, and from there to the data version it read", async () => {
    const env = await freshEnv();
    const training = env.store.upsertAsset({ type: "trainingRun", name: "t", module: "modelBuilder", status: "ready", metadata: { source: "pipeline", dataVersionId: "v7" } }, "proj-1")!;
    const model = env.store.upsertAsset({ type: "modelArtifact", name: "m", module: "modelBuilder", status: "ready", inputs: [training.id], metadata: {} }, "proj-1")!;
    const row = env.experiments.rowFromTrainingRun(env.store.getAsset(training.id, "proj-1")!, "proj-1");
    expect(row.modelAssetId).toBe(model.id);
    // An evaluation that records no version of its own takes the one its model was trained on.
    const scored = env.store.upsertAsset({ type: "evaluationRun", name: "e", module: "modelBuilder", status: "ready", metadata: { modelAssetId: model.id } }, "proj-1")!;
    expect(env.sources.versionOfEvaluation("proj-1", scored.id)).toBe("v7");
  });

  it("finds a classical model's data in the assets it was made from", async () => {
    const env = await freshEnv();
    const version = env.store.upsertAsset({ type: "datasetVersion", name: "d, v2", module: "dataHub", status: "ready", metadata: { datasetId: "ds1" } }, "proj-1")!;
    const model = env.store.upsertAsset({ type: "modelArtifact", name: "forest", module: "modelBuilder", status: "ready", inputs: [version.id], metadata: { source: "run" } }, "proj-1")!;
    const scored = env.store.upsertAsset({ type: "evaluationRun", name: "e", module: "modelBuilder", status: "ready", metadata: { modelAssetId: model.id } }, "proj-1")!;
    const { trainedOn } = await import("@/lib/deploy/lineage");
    expect(trainedOn("proj-1", model.id)).toEqual({ versionId: version.id, datasetId: "ds1" });
    expect(env.sources.versionOfEvaluation("proj-1", scored.id)).toBe(version.id);
  });

  it("explains exactly the row, or the rows of a slice, that it is asked about", async () => {
    const env = await freshEnv();
    const data = churnRows(200).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
    const script = runClassicalScript([node("random_forest", { numTrees: 12, maxDepth: 5 })], data, "Churn", { seed: 5 });
    const model = (await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "Churn forest" })).model!;
    const job = { projectId: "proj-1", modelAssetId: model.id, data: { headers: Object.keys(data[0]), records: data }, preset: "quick" as const, groupOneHot: false };

    const one = await env.explain.explainModel({ ...job, records: [data[17]], positiveClass: "Yes" });
    expect(one.explanation.rows).toHaveLength(1);
    expect(one.explanation.rows[0].values.slice(0, 2).map(Number)).toEqual([Number(data[17].tenure), Number(data[17].charges)]);
    expect(one.explanation.target.positiveClass).toBe("Yes");
    expect(one.explanation.baseValue + one.explanation.rows[0].shap.reduce((a, b) => a + b, 0)).toBeCloseTo(one.explanation.rows[0].prediction, 6);

    const slice = data.filter((r) => Number(r.tenure) < 12);
    const measured = await env.explain.permutationOfModel({ ...job, records: slice, repeats: 2 });
    expect(measured.result.settings.rows).toBe(slice.length);
  });
});
