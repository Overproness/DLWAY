import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows, node, runClassicalScript } from "../../helpers/classicalHarness";
import { meanAbsShap } from "../../../lib/ml/explain/types";

describe("explaining a model of the project", () => {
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
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const run = await import("../../../lib/ml/runEvaluation");
    const explain = await import("../../../lib/ml/explain/run");
    const record = await import("../../../lib/ml/explain/record");
    const partitions = await import("../../../lib/ml/runPartitions");
    return { projectStore, run, explain, record, partitions };
  }

  const dataOf = () => churnRows(200).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));

  async function trained(env: Awaited<ReturnType<typeof freshEnv>>, algorithm = "random_forest") {
    const data = dataOf();
    const script = runClassicalScript([node(algorithm, { numTrees: 12, maxDepth: 5 })], data, "Churn", { seed: 5 });
    const result = await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "Churn forest" });
    expect(result.ok).toBe(true);
    return { data, model: result.model!, script };
  }

  it("keeps the script's own split with the model, and only for a dataset of the same size", async () => {
    const env = await freshEnv();
    const { data, model, script } = await trained(env);
    const payload = script.payload as { partitions: { train: number[]; val: number[]; test: number[] } };
    const saved = await env.partitions.loadPartitions("proj-1", env.projectStore.getAsset(model.id, "proj-1")!, data.length);
    expect(saved).toEqual({ train: payload.partitions.train, val: payload.partitions.val ?? [], test: payload.partitions.test });
    expect(await env.partitions.loadPartitions("proj-1", env.projectStore.getAsset(model.id, "proj-1")!, data.length + 1)).toBeNull();
  });

  it("lists the classical models that can be explained", async () => {
    const env = await freshEnv();
    const { model } = await trained(env);
    const models = env.explain.listExplainableModels("proj-1");
    expect(models.map((m) => m.id)).toEqual([model.id]);
    expect(models[0]).toMatchObject({ kind: "classical", targetColumn: "Churn" });
    expect([...models[0].classNames].sort()).toEqual(["No", "Yes"]);
  });

  it("explains on the rows the model did not train on, against its train rows, and the values add up", async () => {
    const env = await freshEnv();
    const { data, model, script } = await trained(env);
    const payload = script.payload as { partitions: { train: number[]; test: number[] } };
    const headers = Object.keys(data[0]);
    const { explanation, rows } = await env.explain.explainModel({ projectId: "proj-1", modelAssetId: model.id, data: { headers, records: data }, preset: "quick", groupOneHot: false });
    expect(rows.part).toBe("test");
    expect(rows.trainedOn).toBe(false);
    expect(rows.basis).toBe("saved with the model");
    expect(rows.explain).toHaveLength(payload.partitions.test.length);
    expect(rows.background).toHaveLength(payload.partitions.train.length);
    expect(explanation.method).toBe("tree-shap");
    expect(explanation.exact).toBe(true);
    for (const row of explanation.rows) expect(explanation.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 6);
    // Tenure drives churn in the fixture, so it carries the most weight.
    const ranked = meanAbsShap(explanation).sort((a, b) => b.impact - a.impact);
    expect(ranked[0].feature).toBe("tenure");
  });

  it("runs permutation importance on the held-out rows, the same numbers for the same seed", async () => {
    const env = await freshEnv();
    const { data, model } = await trained(env);
    const job = { projectId: "proj-1", modelAssetId: model.id, data: { headers: Object.keys(data[0]), records: data }, preset: "quick" as const, groupOneHot: false, repeats: 3, seed: 4 };
    const a = await env.explain.permutationOfModel(job);
    const b = await env.explain.permutationOfModel(job);
    expect(b.result).toEqual(a.result);
    expect(a.result.metric).toBe("ROC-AUC");
    expect(a.result.features.find((f) => f.feature === "tenure")!.mean).toBeGreaterThan(0.02);
  });

  it("saves what it found with the model and offers it as a table", async () => {
    const env = await freshEnv();
    const { data, model } = await trained(env);
    const job = { projectId: "proj-1", modelAssetId: model.id, data: { headers: Object.keys(data[0]), records: data }, preset: "quick" as const, groupOneHot: false, repeats: 2 };
    const shap = await env.explain.explainModel(job);
    const perm = await env.explain.permutationOfModel(job);
    await env.record.saveExplanation("proj-1", { model: { id: model.id, name: model.name }, shap: shap.explanation });
    await env.record.saveExplanation("proj-1", { model: { id: model.id, name: model.name }, permutation: perm.result });
    const assets = env.projectStore.getAssetsByType("explanation", "proj-1");
    expect(assets).toHaveLength(1);
    const loaded = await env.record.loadExplanation("proj-1", assets[0]);
    expect(loaded?.shap?.rows.length).toBe(shap.explanation.rows.length);
    expect(loaded?.permutation?.features.length).toBe(3);
    const { featureImpactTable } = await import("../../../lib/ml/modelTables");
    const table = featureImpactTable(assets, env.projectStore.getAssetsByType("modelArtifact", "proj-1"));
    expect(table.records.filter((r) => r.kind === "SHAP")).toHaveLength(3);
    expect(table.records.filter((r) => r.kind === "Permutation")).toHaveLength(3);
  });

  it("says which column is missing when the open dataset is not the one the model was trained on", async () => {
    const env = await freshEnv();
    const { data, model } = await trained(env);
    const records = data.map((r) => ({ tenure: r.tenure, Churn: r.Churn }));
    await expect(env.explain.explainModel({ projectId: "proj-1", modelAssetId: model.id, data: { headers: ["tenure", "Churn"], records }, preset: "quick", groupOneHot: false })).rejects.toThrow(/"charges", "calls"/);
    const setup = await env.explain.describeSetup({ projectId: "proj-1", modelAssetId: model.id, data: { headers: ["tenure", "Churn"], records } });
    expect(setup.missingColumns).toEqual(["charges", "calls"]);
  });

  it("falls back to the train rows, and says so, when nothing was held out", async () => {
    const env = await freshEnv();
    const { data, model } = await trained(env);
    // The same model on a dataset of a different size has no saved split and no split column: everything is train, a fifth held out as validation.
    const bigger = [...data, ...data.slice(0, 20)];
    const chosen = await env.explain.chooseRows("proj-1", env.projectStore.getAsset(model.id, "proj-1")!, { headers: Object.keys(bigger[0]), records: bigger }, "Churn", false, "test");
    expect(chosen.basis).toBe("hold-out");
    expect(chosen.part).toBe("val");
    expect(chosen.trainedOn).toBe(false);
    const alone = await env.explain.chooseRows("proj-1", env.projectStore.getAsset(model.id, "proj-1")!, { headers: ["x", "Churn"], records: [{ x: 1, Churn: "No" }] }, "Churn", false);
    expect(alone.trainedOn).toBe(true);
    expect(alone.part).toBe("train");
  });
});
