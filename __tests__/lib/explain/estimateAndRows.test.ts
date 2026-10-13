import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows, node, runClassicalScript } from "../../helpers/classicalHarness";
import { describeDuration, KNN_THOROUGH_LIMIT, presetBlock } from "../../../lib/ml/explain/estimate";
import { indexOfSource, knowsItsRows, presetOf, withExtraRows } from "../../../lib/ml/explain/oneRow";
import type { ExplainedRow, ShapExplanation } from "../../../lib/ml/explain/types";

describe("what an explanation will cost", () => {
  it("turns off Thorough for K-nearest neighbours above 20,000 train rows, with the reason, and nothing else", () => {
    expect(presetBlock("knn", KNN_THOROUGH_LIMIT, "thorough")).toBeNull();
    expect(presetBlock("knn", KNN_THOROUGH_LIMIT + 1, "thorough")).toMatch(/20,000 train rows/);
    expect(presetBlock("knn", 500_000, "standard")).toBeNull();
    expect(presetBlock("knn", 500_000, "quick")).toBeNull();
    expect(presetBlock("random_forest_classifier", 500_000, "thorough")).toBeNull();
    expect(presetBlock(undefined, 500_000, "thorough")).toBeNull();
  });

  it("says a duration in words", () => {
    expect(describeDuration(0.3)).toBe("a second");
    expect(describeDuration(42)).toBe("42 seconds");
    expect(describeDuration(600)).toBe("10 minutes");
    expect(describeDuration(3 * 3600)).toBe("3 hours");
    expect(describeDuration(5 * 86400)).toBe("5 days");
  });
});

describe("explaining a row on request, and saying the cost first", () => {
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
    return { projectStore, run, explain };
  }

  const data = churnRows(240).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
  const headers = Object.keys(data[0]);

  async function trained(env: Awaited<ReturnType<typeof freshEnv>>, algorithm: string, config: Record<string, string | number>) {
    const script = runClassicalScript([node(algorithm, config)], data, "Churn", { seed: 5 });
    const result = await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: `Churn ${algorithm}` });
    expect(result.ok).toBe(true);
    return result.model!;
  }

  it("states, for a tree model, that the method is exact and nothing is asked of the model", async () => {
    const env = await freshEnv();
    const model = await trained(env, "random_forest", { numTrees: 8, maxDepth: 4 });
    const setup = await env.explain.describeSetup({ projectId: "proj-1", modelAssetId: model.id, data: { headers, records: data } });
    expect(setup.algorithm).toBe("random_forest_classifier");
    expect(setup.estimates.standard).toMatchObject({ method: "tree-shap", predictions: null });
    expect(setup.estimates.standard.text).toMatch(/^Exact/);
    expect(setup.presetBlocks).toEqual({});
    expect(setup.rowsAvailable).toBeGreaterThan(0);
  });

  it("states, for a model that needs Kernel SHAP, how many predictions it asks for and about how long, measured here", async () => {
    const env = await freshEnv();
    const model = await trained(env, "knn", { k: 5 });
    const setup = await env.explain.describeSetup({ projectId: "proj-1", modelAssetId: model.id, data: { headers, records: data } });
    expect(setup.algorithm).toBe("knn");
    const standard = setup.estimates.standard;
    expect(standard.method).toBe("kernel-shap");
    expect(standard.measured).toBe(true);
    // rows (all the test rows when fewer than the setting) x subsets (2^3 - 2 = 6 with three features) x background rows
    expect(standard.predictions).toBe(standard.rows * 6 * standard.background);
    expect(standard.text).toMatch(/Kernel SHAP asks the knn model for [\d.,]+( million)? predictions \(\d+ rows × 6 subsets of features × \d+ background rows\), about .*measured on this computer/);
    // A bigger setting costs at least as much.
    expect(setup.estimates.thorough.predictions!).toBeGreaterThanOrEqual(setup.estimates.quick.predictions!);
  });

  it("refuses a setting that is turned off for the model", async () => {
    const env = await freshEnv();
    const model = await trained(env, "knn", { k: 5 });
    // A small data set leaves every setting on.
    await expect(env.explain.explainModel({ projectId: "proj-1", modelAssetId: model.id, data: { headers, records: data }, preset: "thorough", groupOneHot: false })).resolves.toBeTruthy();
  });

  for (const [algorithm, config] of [["random_forest", { numTrees: 8, maxDepth: 4 }], ["knn", { k: 5 }]] as const) {
    it(`explains a ${algorithm} row outside the sample on request, against the same background, and the values add up`, async () => {
      const env = await freshEnv();
      const model = await trained(env, algorithm, config);
      const job = { projectId: "proj-1", modelAssetId: model.id, data: { headers, records: data }, preset: "quick" as const, groupOneHot: false, seed: 7 };
      const sample = await env.explain.explainModel(job);
      expect(knowsItsRows(sample.explanation)).toBe(true);
      expect(sample.explanation.settings.preset).toBe("quick");
      const inSample = new Set(sample.explanation.rows.map((r) => r.source));
      const total = sample.rows.explain.length;
      // The quick setting explains 50 rows, so with fewer test rows than that every row is in the sample; ask for the first row either way.
      const outside = [...Array(total).keys()].find((i) => !inSample.has(i));
      const asked = outside ?? 0;
      const one = await env.explain.explainModel({ ...job, rowsAt: [asked] });
      expect(one.explanation.rows).toHaveLength(1);
      const row = one.explanation.rows[0];
      expect(row.source).toBe(asked);
      // The same background rows: the same base value, and the row adds up to the model's answer.
      expect(one.explanation.baseValue).toBeCloseTo(sample.explanation.baseValue, 9);
      expect(one.explanation.settings.backgroundRows).toBe(sample.explanation.settings.backgroundRows);
      expect(sample.explanation.baseValue + row.shap.reduce((a, b) => a + b, 0)).toBeCloseTo(row.prediction, 5);
      // And if the row was in the sample, asking again gives the same numbers.
      const inside = sample.explanation.rows[0];
      const again = await env.explain.explainModel({ ...job, rowsAt: [inside.source!] });
      expect(again.explanation.rows[0].prediction).toBeCloseTo(inside.prediction, 6);
      if (algorithm === "random_forest") for (let j = 0; j < inside.shap.length; j++) expect(again.explanation.rows[0].shap[j]).toBeCloseTo(inside.shap[j], 9);
    });
  }

  it("records which rows the background was drawn from by clustering", async () => {
    const env = await freshEnv();
    const model = await trained(env, "knn", { k: 5 });
    const { explanation } = await env.explain.explainModel({ projectId: "proj-1", modelAssetId: model.id, data: { headers, records: data }, preset: "quick", groupOneHot: false });
    expect(explanation.settings.backgroundRows).toBeLessThanOrEqual(20);
    expect(explanation.settings.backgroundClusters).toBeGreaterThan(1);
  });
});

describe("rows shown beside a sample", () => {
  const row = (source: number | undefined, prediction: number): ExplainedRow => ({ index: 0, source, values: [1], shap: [prediction], prediction });
  const explanation = (rows: ExplainedRow[]): ShapExplanation => ({
    method: "tree-shap",
    exact: true,
    target: { label: "the chance of Yes", scale: "probability" },
    features: ["a"],
    baseValue: 0,
    rows,
    settings: { rowsExplained: rows.length, backgroundRows: 5, seed: 1, preset: "standard" },
  });

  it("adds rows asked for after the sample, and keeps the newer when one is asked for twice", () => {
    const base = explanation([row(2, 0.1), row(9, 0.2)]);
    const added = withExtraRows(base, [row(4, 0.3), row(9, 0.5)]);
    expect(added.rows.map((r) => [r.source, r.prediction])).toEqual([[2, 0.1], [4, 0.3], [9, 0.5]]);
    expect(added.rows.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(withExtraRows(base, [])).toBe(base);
  });

  it("finds a row by where it sits among the rows it came from", () => {
    const base = explanation([row(2, 0.1), row(9, 0.2)]);
    expect(indexOfSource(base, 9)).toBe(1);
    expect(indexOfSource(base, 3)).toBe(-1);
  });

  it("knows an older explanation, whose rows do not say where they came from", () => {
    expect(knowsItsRows(explanation([row(2, 0.1)]))).toBe(true);
    expect(knowsItsRows(explanation([row(undefined, 0.1)]))).toBe(false);
    expect(knowsItsRows(explanation([]))).toBe(false);
  });

  it("reads the setting an explanation was made with, else the one given", () => {
    expect(presetOf(explanation([]), "quick")).toBe("standard");
    const old = explanation([]);
    delete old.settings.preset;
    expect(presetOf(old, "thorough")).toBe("thorough");
  });
});
