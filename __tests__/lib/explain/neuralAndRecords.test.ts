import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows } from "../../helpers/classicalHarness";
import { explainNeural, permutationForNeural } from "../../../lib/ml/explain/neural";
import { detectOneHotGroups, groupExplanation, groupsForPermutation } from "../../../lib/ml/explain/grouping";
import { kernelShap } from "../../../lib/ml/explain/kernelShap";
import { meanAbsShap, type ShapExplanation } from "../../../lib/ml/explain/types";
import { featureImpactTable, liveModelSources, LIVE_FEATURE_IMPACT_ID } from "../../../lib/ml/modelTables";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";

// A network that only looks at tenure: P(Yes) falls as tenure grows. The `charges` column is ignored, so it must get no credit.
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

let calls = 0;
const worker = (): TfjsWorkerLike => {
  const w = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    onerror: null,
    postMessage(message: unknown) {
      calls++;
      const m = message as { id: unknown; payload: { features: number[][] } };
      const predictions = m.payload.features.map(([tenure]) => [Math.min(0.99, Math.max(0.01, 1 - tenure / 72))]);
      queueMicrotask(() => [{ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions } }, { type: "done" }].forEach((reply) => w.onmessage?.({ data: { id: m.id, ...reply } })));
    },
    terminate() {},
  };
  queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
  return w as never;
};

const metadata = { storage: "browser", taskType: "classification", targetColumn: "Churn", classNames: ["No", "Yes"] };
const data = churnRows(160).map((r) => ({ tenure: r.tenure, charges: r.charges, Churn: r.Churn }));

describe("explaining a neural network", () => {
  it("gives the credit to the column the network reads, adds up to its answers, and asks the worker in few calls", async () => {
    calls = 0;
    const explanation = await explainNeural({ artifact, modelName: "net", metadata, records: data, background: data.slice(0, 60), preset: "quick", method: "kernel", workerFactory: worker });
    expect(explanation.method).toBe("kernel-shap");
    expect(explanation.exact).toBe(false);
    expect(explanation.features).toEqual(["tenure", "charges"]);
    expect(explanation.target).toMatchObject({ scale: "probability", positiveClass: "Yes" });
    expect(explanation.rows).toHaveLength(50);
    for (const row of explanation.rows) {
      const sum = row.shap.reduce((a, b) => a + b, 0);
      expect(explanation.baseValue + sum).toBeCloseTo(row.prediction, 6);
      expect(row.shap[1]).toBeCloseTo(0, 6);
    }
    const [tenure, charges] = meanAbsShap(explanation);
    expect(tenure.impact).toBeGreaterThan(0.05);
    expect(charges.impact).toBeLessThan(1e-6);
    // Two features: every coalition is tried, so a few calls cover everything (the worker is slow to start).
    expect(calls).toBeLessThan(20);
  });

  it("gives the same numbers for the same seed", async () => {
    const a = await explainNeural({ artifact, modelName: "net", metadata, records: data, background: data.slice(0, 60), seed: 7, method: "kernel", workerFactory: worker });
    const b = await explainNeural({ artifact, modelName: "net", metadata, records: data, background: data.slice(0, 60), seed: 7, method: "kernel", workerFactory: worker });
    expect(b).toEqual(a);
  });

  it("ranks the column the network reads first by permutation, and the ignored column at zero", async () => {
    const result = await permutationForNeural({ artifact, modelName: "net", metadata, records: data, repeats: 3, workerFactory: worker });
    expect(result.metric).toBe("ROC-AUC");
    const byName = new Map(result.features.map((f) => [f.feature, f]));
    expect(byName.get("tenure")!.mean).toBeGreaterThan(0.05);
    expect(Math.abs(byName.get("charges")!.mean)).toBeLessThan(1e-9);
  });

  it("will not explain a model that reads images, and says why", async () => {
    const images = { ...artifact, modality: { input: "image", output: "classification" } } as unknown as ModelArtifactFile;
    await expect(explainNeural({ artifact: images, modelName: "cnn", metadata, records: data, background: data })).rejects.toThrow(/images/);
  });
});

describe("kernel SHAP in blocks", () => {
  it("gives the same values however many rows go to the model in one call", async () => {
    const f = (rows: (number | string | null)[][]): number[] => rows.map((r) => (r[0] as number) * 2 + (r[1] as number) * (r[2] as number));
    const rows = Array.from({ length: 9 }, (_, i) => [i, i % 3, (i * 7) % 5]);
    const background = Array.from({ length: 6 }, (_, i) => [i * 2, i % 2, i % 4]);
    const small = await kernelShap(f, rows, background, { seed: 3, batch: 50 });
    const large = await kernelShap(f, rows, background, { seed: 3, batch: 100_000 });
    expect(large.values).toEqual(small.values);
    expect(large.predictions).toEqual(small.predictions);
  });
});

describe("one-hot columns", () => {
  const features = ["tenure", "plan_basic", "plan_plus", "plan_pro", "region_east", "region_west", "ratio_x"];
  const records = Array.from({ length: 30 }, (_, i) => ({
    tenure: i,
    plan_basic: i % 3 === 0 ? 1 : 0,
    plan_plus: i % 3 === 1 ? 1 : 0,
    plan_pro: i % 3 === 2 ? 1 : 0,
    region_east: i % 2,
    region_west: 1 - (i % 2),
    ratio_x: i / 3,
  }));

  it("finds the sets that are one category spread over columns, and nothing else", () => {
    const groups = detectOneHotGroups(features, records);
    expect(groups.map((g) => g.name).sort()).toEqual(["plan", "region"]);
    expect(groups.find((g) => g.name === "plan")!.columns).toEqual([1, 2, 3]);
  });

  it("leaves columns alone when more than one can be on in a row, or a value is not 0 or 1", () => {
    const overlapping = records.map((r) => ({ ...r, plan_pro: 1, plan_basic: 1 }));
    expect(detectOneHotGroups(features, overlapping).map((g) => g.name)).toEqual(["region"]);
    const numeric = records.map((r) => ({ ...r, region_east: r.tenure }));
    expect(detectOneHotGroups(features, numeric).map((g) => g.name)).toEqual(["plan"]);
  });

  it("does not group columns when the prefix is a real column of its own", () => {
    expect(detectOneHotGroups(["plan", "plan_a", "plan_b"], [{ plan: 1, plan_a: 1, plan_b: 0 }])).toEqual([]);
  });

  it("adds the values of a group, keeping the explanation additive, and names the category that is on", () => {
    const explanation: ShapExplanation = {
      method: "tree-shap",
      exact: true,
      target: { label: "the chance of Yes", scale: "probability", positiveClass: "Yes" },
      features,
      baseValue: 0.4,
      rows: [{ index: 0, values: [5, 0, 1, 0, 1, 0, 2], shap: [0.1, 0.01, 0.02, -0.03, 0.05, -0.04, 0.02], prediction: 0.4 + 0.1 + 0.01 + 0.02 - 0.03 + 0.05 - 0.04 + 0.02 }],
      settings: { rowsExplained: 1, backgroundRows: 1, seed: 1 },
    };
    const grouped = groupExplanation(explanation, detectOneHotGroups(features, records));
    expect(grouped.features).toEqual(["tenure", "ratio_x", "plan", "region"]);
    const row = grouped.rows[0];
    expect(row.shap[0]).toBeCloseTo(0.1);
    expect(row.shap[2]).toBeCloseTo(0.0);
    expect(row.shap[3]).toBeCloseTo(0.01);
    expect(grouped.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 12);
    expect(row.values).toEqual([5, 2, "plus", "east"]);
  });

  it("lists groups and loose columns for permutation", () => {
    const groups = detectOneHotGroups(features, records);
    const lists = groupsForPermutation(features, groups);
    expect(lists.flat().sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(lists).toContainEqual([1, 2, 3]);
    expect(lists).toContainEqual([0]);
  });
});

describe("saved explanations and the Feature impact table", () => {
  let env: Awaited<ReturnType<typeof freshEnv>>;

  async function freshEnv() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const record = await import("../../../lib/ml/explain/record");
    return { projectStore, record };
  }

  beforeEach(async () => {
    installLocalStorageShim();
    installOpfsShim();
    env = await freshEnv();
  });
  afterEach(() => {
    uninstallOpfsShim();
    uninstallLocalStorageShim();
  });

  const shapOf = (): ShapExplanation => ({
    method: "tree-shap",
    exact: true,
    target: { label: "the chance of Yes", scale: "probability", positiveClass: "Yes" },
    features: ["tenure", "charges"],
    baseValue: 0.3,
    rows: [
      { index: 0, values: [1, 2], shap: [0.2, -0.05], prediction: 0.45 },
      { index: 1, values: [3, 4], shap: [-0.3, 0.05], prediction: 0.05 },
    ],
    settings: { rowsExplained: 2, backgroundRows: 5, seed: 1 },
  });

  async function modelAsset(name: string) {
    const projectId = "proj-1";
    return { projectId, asset: env.projectStore.upsertAsset({ type: "modelArtifact", name, module: "modelBuilder", status: "ready", metadata: { classical: true, hash: "h", algorithm: "Random Forest" } }, projectId)! };
  }

  it("keeps SHAP values and permutation importance together, in one asset per model, and reads them back", async () => {
    const { projectId, asset } = await modelAsset("forest");
    const saved = await env.record.saveExplanation(projectId, { model: { id: asset.id, name: asset.name }, shap: shapOf() });
    expect(saved?.type).toBe("explanation");
    expect(saved?.inputs).toContain(asset.id);
    // Running permutation afterwards keeps the SHAP values.
    await env.record.saveExplanation(projectId, {
      model: { id: asset.id, name: asset.name },
      permutation: { metric: "ROC-AUC", baseline: 0.8, features: [{ feature: "tenure", mean: 0.1, std: 0.01, runs: [0.09, 0.11] }, { feature: "charges", mean: 0.0, std: 0.0, runs: [0, 0] }], settings: { rows: 200, repeats: 2, seed: 1 } },
    });
    const assets = env.projectStore.getAssetsByType("explanation", projectId);
    expect(assets).toHaveLength(1);
    const file = await env.record.loadExplanation(projectId, assets[0]);
    expect(file?.shap?.rows).toHaveLength(2);
    expect(file?.permutation?.metric).toBe("ROC-AUC");
    expect(env.record.summaryOf(assets[0])?.shap?.impacts).toEqual([{ feature: "tenure", impact: 0.25 }, { feature: "charges", impact: 0.05 }]);
  });

  it("replaces the SHAP values when the model is explained again", async () => {
    const { projectId, asset } = await modelAsset("forest");
    await env.record.saveExplanation(projectId, { model: { id: asset.id, name: asset.name }, shap: shapOf() });
    const again = { ...shapOf(), rows: [{ index: 0, values: [1, 2], shap: [0.5, 0.0], prediction: 0.8 }] };
    await env.record.saveExplanation(projectId, { model: { id: asset.id, name: asset.name }, shap: again });
    const assets = env.projectStore.getAssetsByType("explanation", projectId);
    expect(assets).toHaveLength(1);
    expect((await env.record.loadExplanation(projectId, assets[0]))?.shap?.rows).toHaveLength(1);
  });

  it("builds the Feature impact table from the assets alone, ranked within each model and kind", async () => {
    const { projectId, asset } = await modelAsset("forest");
    await env.record.saveExplanation(projectId, { model: { id: asset.id, name: asset.name }, shap: shapOf() });
    await env.record.saveExplanation(projectId, {
      model: { id: asset.id, name: asset.name },
      permutation: { metric: "ROC-AUC", baseline: 0.8, features: [{ feature: "charges", mean: 0.01, std: 0.02, runs: [] }, { feature: "tenure", mean: 0.1, std: 0.01, runs: [] }], settings: { rows: 200, repeats: 2, seed: 1 } },
    });
    const explanations = env.projectStore.getAssetsByType("explanation", projectId);
    const models = env.projectStore.getAssetsByType("modelArtifact", projectId);
    const table = featureImpactTable(explanations, models);
    expect(table.id).toBe(LIVE_FEATURE_IMPACT_ID);
    expect(table.headers).toEqual(["model", "feature", "kind", "impact", "spread", "rank", "method", "measured_on", "rows"]);
    const shapRows = table.records.filter((r) => r.kind === "SHAP");
    expect(shapRows.map((r) => [r.feature, r.rank])).toEqual([["tenure", 1], ["charges", 2]]);
    expect(shapRows[0]).toMatchObject({ model: "forest", method: "Tree SHAP (exact)", measured_on: "the chance of Yes", rows: 2 });
    const permutation = table.records.filter((r) => r.kind === "Permutation");
    expect(permutation.map((r) => [r.feature, r.rank, r.spread])).toEqual([["tenure", 1, 0.01], ["charges", 2, 0.02]]);
    expect(permutation[0].measured_on).toBe("drop in ROC-AUC");
  });

  it("offers the table to dashboards even when no model has been scored, and nothing when nothing was explained", async () => {
    const { projectId, asset } = await modelAsset("forest");
    expect(liveModelSources([], [asset], [])).toEqual([]);
    await env.record.saveExplanation(projectId, { model: { id: asset.id, name: asset.name }, shap: shapOf() });
    const sources = liveModelSources([], [asset], env.projectStore.getAssetsByType("explanation", projectId));
    expect(sources.map((s) => s.id)).toEqual([LIVE_FEATURE_IMPACT_ID]);
    expect(sources[0].live).toBe(true);
    expect(sources[0].records).toHaveLength(2);
  });
});
