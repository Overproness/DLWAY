import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { classificationMetrics } from "../../lib/ml/metrics";
import { scoreSummary } from "../../lib/ml/scoreMetrics";
import { buildModelTables, type AssetLike } from "../../lib/ml/modelResults";
import {
  LIVE_MODEL_CONFUSION_ID,
  LIVE_MODEL_CURVES_ID,
  LIVE_MODEL_RESULTS_ID,
  liveModelSources,
  liveTableCsv,
  modelConfusionTable,
  modelCurvesTable,
  modelResultsTable,
  stampOf,
} from "../../lib/ml/modelTables";
import { buildCompareModelsPage, COMPARE_MODELS_PAGE_ID, COMPARE_SLICER_IDS, compareInputFrom, OVERFIT_GAP_FIELD_ID, overfittingGapField } from "../../lib/ml/compareModelsPage";
import { computeWidgetChartData, effectiveConditionsFor, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import type { DashboardWidget, FilterCondition } from "../../components/studio/dashboard/types";

const classes = ["No", "Yes"];
const actual = [0, 0, 0, 0, 0, 1, 1, 1];
const good = [[0.9, 0.1], [0.8, 0.2], [0.85, 0.15], [0.7, 0.3], [0.6, 0.4], [0.2, 0.8], [0.3, 0.7], [0.1, 0.9]];
const weak = [[0.6, 0.4], [0.5, 0.5], [0.4, 0.6], [0.7, 0.3], [0.3, 0.7], [0.45, 0.55], [0.6, 0.4], [0.35, 0.65]];

function evaluation(id: string, modelId: string, partition: string, probs: number[][], at: number, target = "Churn"): AssetLike {
  const predicted = probs.map((p) => (p[1] >= 0.5 ? 1 : 0));
  return {
    id,
    name: `${modelId}: ${partition}`,
    createdAt: at,
    metadata: {
      partition,
      taskType: "classification",
      targetColumn: target,
      modelAssetId: modelId,
      dataVersionId: "v1",
      rows: { scored: actual.length },
      metrics: classificationMetrics(actual, predicted, classes),
      scores: scoreSummary(probs, actual, classes),
    },
  };
}
const model = (id: string, name: string): AssetLike => ({ id, name, createdAt: 1, metadata: {} });

const models = [model("a", "Steady"), model("b", "Overfit")];
const evaluations = [evaluation("e1", "a", "train", good, 1), evaluation("e2", "a", "val", good, 2), evaluation("e3", "b", "train", good, 3), evaluation("e4", "b", "val", weak, 4)];

describe("the live model tables", () => {
  const tables = buildModelTables(evaluations, models);

  it("has the results as one row per model, part, class and metric", () => {
    const t = modelResultsTable(tables);
    expect(t.id).toBe(LIVE_MODEL_RESULTS_ID);
    expect(t.headers).toEqual(["model", "algorithm", "trained_at", "dataset", "target", "split", "class", "metric", "value", "rows"]);
    expect(t.records).toHaveLength(tables.results.length);
    const auc = t.records.find((r) => r.model === "Steady" && r.split === "validation" && r.metric === "ROC-AUC" && r.class === "macro")!;
    expect(auc.value).toBe(1);
    expect(auc.algorithm).toBe("Neural network");
    expect(auc.trained_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("numbers the points of each curve so a chart can keep them all", () => {
    const t = modelCurvesTable(tables);
    expect(t.id).toBe(LIVE_MODEL_CURVES_ID);
    const one = t.records.filter((r) => r.model === "Steady" && r.split === "validation" && r.curve === "roc");
    expect(one.map((r) => r.point)).toEqual(one.map((_, i) => i));
    expect(one[0]).toMatchObject({ x: 0, y: 0, threshold: null });
    // Another curve starts again at 0.
    expect(t.records.find((r) => r.model === "Overfit" && r.curve === "pr")!.point).toBe(0);
  });

  it("has the confusion matrices as one row per cell", () => {
    const t = modelConfusionTable(tables);
    expect(t.id).toBe(LIVE_MODEL_CONFUSION_ID);
    const cells = t.records.filter((r) => r.model === "Steady" && r.split === "validation");
    expect(cells).toHaveLength(4);
    expect(cells.reduce((n, r) => n + Number(r.count), 0)).toBe(8);
  });

  it("is offered to dashboards as inline sources, only once something has been scored", () => {
    expect(liveModelSources([], [])).toEqual([]);
    const sources = liveModelSources(evaluations, models);
    expect(sources.map((s) => s.id)).toEqual([LIVE_MODEL_RESULTS_ID, LIVE_MODEL_CURVES_ID, LIVE_MODEL_CONFUSION_ID]);
    for (const s of sources) {
      expect(s).toMatchObject({ access: "inline", live: true, kind: "tabular" });
      expect(s.rows).toHaveLength(s.records.length);
      expect(s.rows[0]).toEqual(s.headers.map((h) => s.records[0][h]));
    }
  });

  it("changes its version stamp when the rows change, so an open dashboard reads them again", () => {
    const a = liveModelSources(evaluations, models)[0];
    const same = liveModelSources(evaluations, models)[0];
    expect(a.versionId).toBe(same.versionId);
    const more = liveModelSources([...evaluations, evaluation("e5", "a", "test", good, 5)], models)[0];
    expect(more.versionId).not.toBe(a.versionId);
    expect(stampOf([])).toMatch(/^live-0-/);
  });

  it("writes a table as CSV, quoting what needs it", () => {
    const csv = liveTableCsv({ headers: ["model", "value"], records: [{ model: 'a, "quoted"', value: 0.5 }, { model: "plain", value: null }] });
    expect(csv).toBe('model,value\n"a, ""quoted""",0.5\nplain,');
  });
});

describe("the Compare models page", () => {
  const { page, calculatedFields } = buildCompareModelsPage({ models: ["Steady", "Overfit"] });
  const widget = (id: string) => page.widgets.find((w) => w.id === id)!;
  const filtersOf = (id: string) => page.filterConditions.filter((c) => c.widgetId === id);

  it("has the two lab charts, the overfitting gap, all the metrics, the ROC curves and a confusion matrix", () => {
    expect(page.id).toBe(COMPARE_MODELS_PAGE_ID);
    expect(page.name).toBe("Compare models");
    expect(page.widgets.map((w) => [w.id, w.chartType])).toEqual([
      [COMPARE_SLICER_IDS.dataset, "slicer"],
      [COMPARE_SLICER_IDS.target, "slicer"],
      [COMPARE_SLICER_IDS.split, "slicer"],
      ["compare-m1", "clustered-column"],
      ["compare-m2", "clustered-column"],
      ["compare-gap", "bar"],
      ["compare-all", "matrix"],
      ["compare-roc", "scatter"],
      ["compare-confusion", "heatmap"],
    ]);
    expect(widget("compare-m1").datasetId).toBe(LIVE_MODEL_RESULTS_ID);
    expect(widget("compare-roc").datasetId).toBe(LIVE_MODEL_CURVES_ID);
    expect(widget("compare-confusion").datasetId).toBe(LIVE_MODEL_CONFUSION_ID);
    expect(calculatedFields).toEqual([overfittingGapField()]);
  });

  it("puts M1 and M2 as the lab describes them", () => {
    const m1 = widget("compare-m1");
    expect(m1.shelves.columns.map((f) => f.id)).toEqual(["model"]);
    expect(m1.shelves.color.map((f) => f.id)).toEqual(["metric"]);
    expect(m1.shelves.rows.map((f) => f.id)).toEqual(["value"]);
    expect(m1.marks.valueFormat).toMatchObject({ kind: "percentage", percentageStored: "fraction" });
    // The part (validation or test) comes from the slicer, not from a filter fixed on the chart.
    expect(filtersOf("compare-m1").map((c) => [c.field, c.values])).toEqual([["class", ["macro"]], ["metric", ["Precision", "Recall", "F1"]]]);
    const m2 = widget("compare-m2");
    expect(m2.shelves.color.map((f) => f.id)).toEqual(["split"]);
    expect(filtersOf("compare-m2").map((c) => [c.field, c.values])).toEqual([["metric", ["ROC-AUC"]], ["class", ["macro"]], ["split", ["train", "validation"]]]);
  });

  it("has slicers for the dataset version, the target and the part of the data, the part starting on validation", () => {
    const slicers = page.widgets.filter((w) => w.chartType === "slicer");
    expect(slicers.map((w) => w.shelves.columns[0].id)).toEqual(["dataset", "target", "split"]);
    expect(widget(COMPARE_SLICER_IDS.split).sliceSelection).toEqual(["validation"]);
    // With one target and one dataset version nothing is picked: there is nothing to tell apart.
    expect(widget(COMPARE_SLICER_IDS.target).sliceSelection).toEqual([]);
    const several = buildCompareModelsPage({ models: ["a", "b"], targets: ["Churn", "Plan"], datasets: ["v1", "v2"] }).page;
    expect(several.widgets.find((w) => w.id === COMPARE_SLICER_IDS.target)!.sliceSelection).toEqual(["Churn"]);
    expect(several.widgets.find((w) => w.id === COMPARE_SLICER_IDS.dataset)!.sliceSelection).toEqual(["v1"]);
  });

  it("a chart that sets train against validation ignores the part slicer, and the others follow it", () => {
    expect(widget("compare-m2").slicerExclusions).toEqual([COMPARE_SLICER_IDS.split]);
    expect(widget("compare-gap").slicerExclusions).toEqual([COMPARE_SLICER_IDS.split]);
    expect(widget("compare-m1").slicerExclusions).toBeUndefined();
    const ctxFor = (w: DashboardWidget) => effectiveConditionsFor(w, { page: { filterConditions: page.filterConditions, crossFilter: null }, globalFilters: [], widgets: page.widgets, datasetCache: {} });
    expect(ctxFor(widget("compare-m1")).some((c) => c.field === "split" && (c.values ?? []).includes("validation"))).toBe(true);
    expect(ctxFor(widget("compare-m2")).some((c) => c.id.startsWith("__slicer_") && c.field === "split")).toBe(false);
  });

  it("draws regression charts for a number target, and the classification ones only when something is a category", () => {
    const regression = buildCompareModelsPage({ models: ["a", "b"], kinds: { classification: false, regression: true } }).page.widgets.map((w) => w.id);
    expect(regression).toEqual(expect.arrayContaining(["compare-regression-errors", "compare-regression-train-validation"]));
    expect(regression).not.toContain("compare-m1");
    const both = buildCompareModelsPage({ models: ["a"], kinds: { classification: true, regression: true } }).page.widgets.map((w) => w.id);
    expect(both).toEqual(expect.arrayContaining(["compare-m1", "compare-regression-errors"]));
    const input = compareInputFrom([
      { model: "r", modelAssetId: "r", algorithm: "linear", evaluatedAt: 0, dataVersionId: "v1", target: "price", split: "validation", class: "all", metric: "RMSE", value: 1, rows: 3 },
      { model: "r", modelAssetId: "r", algorithm: "linear", evaluatedAt: 0, dataVersionId: "v1", target: "price", split: "validation", class: "all", metric: "R²", value: 0.5, rows: 3 },
    ]);
    expect(input.kinds).toEqual({ classification: false, regression: true });
    expect(input.targets).toEqual(["price"]);
  });

  it("draws the Feature impact chart only when an Explain run has left some, and its slicers do not narrow it", () => {
    expect(buildCompareModelsPage({ models: ["a"] }).page.widgets.some((w) => w.id === "compare-feature-impact")).toBe(false);
    const withImpact = buildCompareModelsPage({ models: ["a"], hasFeatureImpact: true }).page;
    const chart = withImpact.widgets.find((w) => w.id === "compare-feature-impact")!;
    expect(chart.datasetId).toBe("live:feature-impact");
    expect(chart.slicerExclusions).toEqual(Object.values(COMPARE_SLICER_IDS));
    expect(withImpact.filterConditions.find((c) => c.widgetId === "compare-feature-impact")).toMatchObject({ field: "rank", op: "lte", numValue: 10 });
  });

  it("starts the confusion matrix on the first model", () => {
    expect(filtersOf("compare-confusion").find((c) => c.field === "model")?.values).toEqual(["Steady"]);
    expect(widget("compare-confusion").marks.title).toContain("Steady");
    expect(buildCompareModelsPage({ models: [] }).page.filterConditions.some((c) => c.field === "model")).toBe(false);
  });

  // Draw the page's own charts from the live tables, as the dashboard would, and check the numbers.
  const sources = liveModelSources(evaluations, models);
  const ctx = (): WidgetChartContext => ({
    parameters: [],
    sources,
    datasetCache: Object.fromEntries(sources.map((s) => [s.id, { name: s.name, headers: s.headers, rows: s.rows, records: s.records } as never])),
    aggregateCache: {},
    calculatedFields,
    // As the dashboard does: the chart's own filters, and the page's slicers (the part of the data, the target, the dataset version).
    conditionsFor: (w: DashboardWidget): FilterCondition[] =>
      effectiveConditionsFor(w, {
        page: { filterConditions: page.filterConditions, crossFilter: null },
        globalFilters: [],
        widgets: page.widgets,
        datasetCache: Object.fromEntries(sources.map((s) => [s.id, { headers: s.headers }])),
      }),
  });
  const draw = (id: string) => computeWidgetChartData(widget(id), ctx());

  it("M1 draws each model's precision, recall and F1 on the validation rows, macro-averaged", () => {
    const result = draw("compare-m1");
    expect(result.hasConfig).toBe(true);
    const tables = buildModelTables(evaluations, models);
    const expected = (modelName: string, metric: string) => tables.results.find((r) => r.model === modelName && r.split === "validation" && r.class === "macro" && r.metric === metric)!.value;
    const steady = result.chartData.find((d) => d.name === "Steady")!;
    expect(steady.Precision).toBeCloseTo(expected("Steady", "Precision"), 12);
    expect(steady.Recall).toBeCloseTo(expected("Steady", "Recall"), 12);
    expect(steady.F1).toBeCloseTo(expected("Steady", "F1"), 12);
    const overfit = result.chartData.find((d) => d.name === "Overfit")!;
    expect(overfit.F1).toBeCloseTo(expected("Overfit", "F1"), 12);
    expect(Number(overfit.F1)).toBeLessThan(Number(steady.F1));
  });

  it("M2 draws train and validation ROC-AUC for each model", () => {
    const result = draw("compare-m2");
    const steady = result.chartData.find((d) => d.name === "Steady")!;
    expect(steady).toMatchObject({ train: 1, validation: 1 });
    const overfit = result.chartData.find((d) => d.name === "Overfit")!;
    expect(overfit.train).toBe(1);
    expect(Number(overfit.validation)).toBeLessThan(1);
  });

  it("the gap chart gives each model's own train minus validation, computed per bar", () => {
    const result = draw("compare-gap");
    const key = `__calc_${OVERFIT_GAP_FIELD_ID}`;
    const gap = (name: string) => Number(result.chartData.find((d) => d.name === name)![key]);
    expect(gap("Steady")).toBeCloseTo(0, 12);
    const tables = buildModelTables(evaluations, models);
    const val = tables.results.find((r) => r.model === "Overfit" && r.split === "validation" && r.metric === "ROC-AUC" && r.class === "macro")!.value;
    expect(gap("Overfit")).toBeCloseTo(1 - val, 12);
    expect(widget("compare-gap").marks.referenceMarks?.[0]).toMatchObject({ kind: "line", type: "constant", value: 0.05 });
  });

  it("the confusion matrix shows one model's counts, and the ROC chart keeps every point of each curve", () => {
    const confusion = draw("compare-confusion");
    expect(confusion.hasConfig).toBe(true);
    expect(confusion.chartData.map((d) => d.name).sort()).toEqual(["No", "Yes"]);
    const total = confusion.chartData.reduce((n, d) => n + Object.values(d).reduce<number>((s, v) => (typeof v === "number" ? s + v : s), 0), 0);
    expect(total).toBe(8);
    const roc = draw("compare-roc");
    const points = buildModelTables(evaluations, models).curves.filter((c) => c.split === "validation" && c.curve === "roc");
    expect(roc.chartData).toHaveLength(points.length);
  });

  it("All metrics has a row per model with a column per metric", () => {
    const result = draw("compare-all");
    expect(result.hasConfig).toBe(true);
    expect(result.chartData.map((d) => d.name).sort()).toEqual(["Overfit", "Steady"]);
    expect(result.measureKeys).toEqual(expect.arrayContaining(["Accuracy", "F1", "ROC-AUC", "Log loss"]));
  });
});

describe("adding the page to a project's dashboard", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function freshEnv() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const page = await import("../../lib/ml/compareModelsPage");
    const dashboard = await import("../../lib/dashboard-store");
    const seed = (assets: AssetLike[], type: "evaluationRun" | "modelArtifact") =>
      assets.forEach((a) => projectStore.upsertAsset({ id: a.id, type, name: a.name, module: "modelBuilder", status: "ready", metadata: a.metadata }, "proj-1"));
    seed(models, "modelArtifact");
    seed(evaluations, "evaluationRun");
    return { projectStore, page, dashboard };
  }

  it("adds the page once two models have something to compare, with the measure it needs", async () => {
    const env = await freshEnv();
    expect(env.page.hasModelsToCompare("proj-1")).toBe(true);
    expect(env.page.maybeAddCompareModelsPage("proj-1")).toBe("added");
    const doc = env.dashboard.loadDashboardDocument("proj-1")!;
    expect(doc.pages.map((p) => p.id)).toEqual([COMPARE_MODELS_PAGE_ID]);
    expect(doc.pages[0].widgets).toHaveLength(9);
    expect(doc.calculatedFields.map((c) => c.id)).toEqual([OVERFIT_GAP_FIELD_ID]);
    expect(doc.activePageId).toBe(COMPARE_MODELS_PAGE_ID);
    // Never again on its own, even if the person deletes it.
    expect(env.page.maybeAddCompareModelsPage("proj-1")).toBe("nothing-to-compare");
  });

  it("keeps the page a person changed, and rebuilds it only when asked", async () => {
    const env = await freshEnv();
    env.page.ensureCompareModelsPage("proj-1");
    const doc = env.dashboard.loadDashboardDocument("proj-1")!;
    const edited = { ...doc, pages: doc.pages.map((p) => ({ ...p, widgets: p.widgets.slice(0, 2) })) };
    // The person edits the page in the open dashboard (which publishes its newest state as the draft) and it autosaves.
    env.dashboard.clearDashboardDraft("proj-1");
    env.dashboard.saveDashboardDocument(edited, "proj-1");
    expect(env.page.ensureCompareModelsPage("proj-1")).toBe("exists");
    expect(env.dashboard.loadDashboardDocument("proj-1")!.pages[0].widgets).toHaveLength(2);
    expect(env.page.ensureCompareModelsPage("proj-1", { reset: true })).toBe("reset");
    expect(env.dashboard.loadDashboardDocument("proj-1")!.pages[0].widgets).toHaveLength(9);
  });

  it("rebuilds the page for real when asked, also while the dashboard holds a newer state of its own (the draft)", async () => {
    const env = await freshEnv();
    // The first call leaves a draft behind, as it does with the dashboard open, and the person then changes the page.
    env.page.ensureCompareModelsPage("proj-1");
    const doc = env.dashboard.loadDashboardDocument("proj-1")!;
    const edited = { ...doc, pages: doc.pages.map((p) => ({ ...p, widgets: p.widgets.slice(0, 2) })) };
    env.dashboard.publishDashboardDraft("proj-1", edited);
    env.dashboard.saveDashboardDocument(edited, "proj-1");
    expect(env.page.ensureCompareModelsPage("proj-1")).toBe("exists");
    expect(env.page.ensureCompareModelsPage("proj-1", { reset: true })).toBe("reset");
    // what is saved in the project, and what the open dashboard would draw, are both the rebuilt page
    expect(env.dashboard.loadDashboardDocument("proj-1")!.pages[0].widgets).toHaveLength(9);
    expect(env.dashboard.currentDashboardDocument("proj-1")!.pages[0].widgets).toHaveLength(9);
  });

  it("leaves the person's other pages and measures alone", async () => {
    const env = await freshEnv();
    const mine = { id: "mine", name: "Sales", widgets: [], filters: {}, filterConditions: [], crossFilter: null } as never;
    env.dashboard.saveDashboardDocument({ pages: [mine], activePageId: "mine", globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [{ id: "x", name: "X", expression: "1", resultType: "measure", datasetId: "d" }], fieldTypeOverrides: {} }, "proj-1");
    env.page.ensureCompareModelsPage("proj-1");
    const doc = env.dashboard.loadDashboardDocument("proj-1")!;
    expect(doc.pages.map((p) => p.id)).toEqual(["mine", COMPARE_MODELS_PAGE_ID]);
    expect(doc.activePageId).toBe("mine");
    expect(doc.calculatedFields.map((c) => c.id)).toEqual(["x", OVERFIT_GAP_FIELD_ID]);
  });

  it("does nothing with no scored model, and does not count one model as something to compare", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const page = await import("../../lib/ml/compareModelsPage");
    expect(page.ensureCompareModelsPage("proj-1")).toBe("nothing-to-compare");
    projectStore.upsertAsset({ id: "m", type: "modelArtifact", name: "Only", module: "modelBuilder", status: "ready", metadata: {} }, "proj-1");
    projectStore.upsertAsset({ id: "e", type: "evaluationRun", name: "e", module: "modelBuilder", status: "ready", metadata: evaluation("e", "m", "val", good, 1).metadata }, "proj-1");
    expect(page.hasModelsToCompare("proj-1")).toBe(false);
    expect(page.maybeAddCompareModelsPage("proj-1")).toBe("nothing-to-compare");
  });

  it("does not compare models that predict different columns", async () => {
    const env = await freshEnv();
    env.projectStore.upsertAsset({ id: "e1", type: "evaluationRun", name: "e1", module: "modelBuilder", status: "ready", metadata: evaluation("e1", "a", "val", good, 2, "Plan").metadata }, "proj-1");
    env.projectStore.upsertAsset({ id: "e2", type: "evaluationRun", name: "e2", module: "modelBuilder", status: "ready", metadata: evaluation("e2", "a", "train", good, 1, "Plan").metadata }, "proj-1");
    // Steady now predicts Plan; Overfit predicts Churn: still two targets with one model each.
    env.projectStore.upsertAsset({ id: "e3", type: "evaluationRun", name: "e3", module: "modelBuilder", status: "ready", metadata: evaluation("e3", "a", "val", good, 2, "Plan").metadata }, "proj-1");
    expect(env.page.hasModelsToCompare("proj-1")).toBe(false);
  });
});

describe("matrix totals", () => {
  it("can be turned off, which the all-metrics table does, since a sum of scores means nothing", async () => {
    const { buildMatrixCode } = await import("../../components/studio/dashboard/chartGenerators/matrix/render");
    const data = [{ name: "A", F1: 0.5, Recall: 0.4 }];
    const base = { measureKeys: ["F1", "Recall"], palette: ["#111"] } as never;
    const withTotals = buildMatrixCode(data as never, base);
    const without = buildMatrixCode(data as never, { ...(base as object), showTotals: false } as never);
    expect(withTotals).toContain("const showTotals = true;");
    expect(withTotals).toContain("const showRowTotal = true;");
    expect(without).toContain("const showTotals = false;");
    expect(without).toContain("const showRowTotal = false;");
    for (const code of [withTotals, without]) expect(() => new Function("d3", "svg", "width", "height", "window", "document", "navigator", code)).not.toThrow();
    expect(buildCompareModelsPage({ models: [] }).page.widgets.find((w) => w.id === "compare-all")!.marks.showTotals).toBe(false);
  });
});
