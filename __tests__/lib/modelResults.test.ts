import { describe, it, expect } from "vitest";
import { classificationMetrics, regressionMetrics } from "../../lib/ml/metrics";
import { scoreSummary } from "../../lib/ml/scoreMetrics";
import {
  allMetrics,
  buildModelTables,
  comparabilityNotes,
  modelsIn,
  precisionRecallF1,
  splitOf,
  trainVersusValidation,
  trainVersusValidationChart,
  type AssetLike,
} from "../../lib/ml/modelResults";

const classes = ["No", "Yes"];

/** An evaluation record shaped like the ones the Evaluate step writes. */
function evaluation(id: string, modelId: string, partition: string, probs: number[][], actual: number[], createdAt: number, extra: Record<string, unknown> = {}): AssetLike {
  const predicted = probs.map((p) => (p[1] >= 0.5 ? 1 : 0));
  return {
    id,
    name: `${modelId}: ${partition} evaluation`,
    createdAt,
    metadata: {
      partition,
      taskType: "classification",
      targetColumn: "Churn",
      modelAssetId: modelId,
      dataVersionId: "v1",
      rows: { scored: actual.length },
      metrics: classificationMetrics(actual, predicted, classes),
      scores: scoreSummary(probs, actual, classes),
      ...extra,
    },
  };
}

const model = (id: string, name: string, extra: Record<string, unknown> = {}): AssetLike => ({ id, name, createdAt: 1, metadata: extra });

// Eight customers; "Yes" (churn) is the rarer class.
const actual = [0, 0, 0, 0, 0, 1, 1, 1];
const good = [[0.9, 0.1], [0.8, 0.2], [0.85, 0.15], [0.7, 0.3], [0.6, 0.4], [0.2, 0.8], [0.3, 0.7], [0.1, 0.9]];
const weak = [[0.6, 0.4], [0.5, 0.5], [0.4, 0.6], [0.7, 0.3], [0.3, 0.7], [0.45, 0.55], [0.6, 0.4], [0.35, 0.65]];

describe("the model results table", () => {
  const models = [model("model-aaaa", "Deep net"), model("model-bbbb", "Wide net", { algorithm: "Random forest" })];
  const evaluations = [
    evaluation("e1", "model-aaaa", "val", good, actual, 10),
    evaluation("e2", "model-aaaa", "train", good, actual, 11),
    evaluation("e3", "model-bbbb", "val", weak, actual, 12),
    evaluation("e4", "model-bbbb", "train", good, actual, 13),
  ];
  const tables = buildModelTables(evaluations, models);
  const value = (model: string, split: string, metric: string, cls: string) => tables.results.find((r) => r.model === model && r.split === split && r.metric === metric && r.class === cls)?.value;

  it("has a row for each model, part, class and metric, with the part written out", () => {
    expect(splitOf("val")).toBe("validation");
    expect(splitOf("validation")).toBe("validation");
    expect(splitOf("holdout")).toBeNull();
    expect(new Set(tables.results.map((r) => r.split))).toEqual(new Set(["train", "validation"]));
    expect(modelsIn(tables.results)).toEqual(["Deep net", "Wide net"]);
    const first = tables.results[0];
    expect(first).toMatchObject({ model: "Deep net", modelAssetId: "model-aaaa", algorithm: "Neural network", target: "Churn", dataVersionId: "v1", rows: 8 });
  });

  it("records the algorithm a model says it is", () => {
    expect(tables.results.find((r) => r.model === "Wide net")!.algorithm).toBe("Random forest");
  });

  it("carries precision, recall and F1 for each class and for the averages", () => {
    const m = classificationMetrics(actual, good.map((p) => (p[1] >= 0.5 ? 1 : 0)), classes);
    expect(value("Deep net", "validation", "Precision", "Yes")).toBe(m.perClass[1].precision);
    expect(value("Deep net", "validation", "Recall", "No")).toBe(m.perClass[0].recall);
    expect(value("Deep net", "validation", "F1", "macro")).toBe(m.macro.f1);
    expect(value("Deep net", "validation", "F1", "weighted")).toBe(m.weighted.f1);
    expect(value("Deep net", "validation", "Accuracy", "all")).toBe(m.accuracy);
  });

  it("carries ROC-AUC, PR-AUC and log loss, with the positive class named", () => {
    expect(value("Deep net", "validation", "ROC-AUC", "Yes")).toBe(1);
    expect(value("Deep net", "validation", "ROC-AUC", "macro")).toBe(1);
    expect(value("Deep net", "validation", "PR-AUC", "Yes")).toBe(1);
    expect(value("Deep net", "validation", "Log loss", "all")).toBeGreaterThan(0);
    expect(value("Wide net", "validation", "ROC-AUC", "Yes")!).toBeLessThan(1);
  });

  it("has the curves and the confusion matrix as rows of their own", () => {
    const roc = tables.curves.filter((c) => c.model === "Deep net" && c.split === "validation" && c.curve === "roc");
    expect(roc[0]).toMatchObject({ x: 0, y: 0, threshold: null, class: "Yes" });
    expect(roc[roc.length - 1]).toMatchObject({ x: 1, y: 1 });
    expect(tables.curves.some((c) => c.curve === "pr")).toBe(true);
    const cells = tables.confusion.filter((c) => c.model === "Deep net" && c.split === "validation");
    expect(cells).toHaveLength(4);
    expect(cells.find((c) => c.actual === "Yes" && c.predicted === "Yes")!.count).toBe(3);
    expect(cells.reduce((n, c) => n + c.count, 0)).toBe(8);
  });

  it("keeps only the latest score of a model on a part", () => {
    const rescored = buildModelTables([...evaluations, evaluation("e5", "model-bbbb", "val", good, actual, 99)], models);
    const rows = rescored.results.filter((r) => r.model === "Wide net" && r.split === "validation" && r.metric === "ROC-AUC" && r.class === "Yes");
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe(1);
  });

  it("names two models with the same name apart", () => {
    const twins = buildModelTables(
      [evaluation("e1", "model-1111", "val", good, actual, 1), evaluation("e2", "model-2222", "val", weak, actual, 2)],
      [model("model-1111", "net"), model("model-2222", "net")],
    );
    expect(modelsIn(twins.results)).toEqual(["net (1111)", "net (2222)"]);
  });

  it("names a model with several outputs by the output", () => {
    const multi = buildModelTables([evaluation("e1", "model-aaaa", "val", good, actual, 1, { head: "churn" })], models);
    expect(modelsIn(multi.results)).toEqual(["Deep net [churn]"]);
  });

  it("skips a record with no model or an unknown part, and a model that was deleted still shows by the record's name", () => {
    const skipped = buildModelTables([evaluation("e1", "model-aaaa", "holdout", good, actual, 1), { id: "x", name: "x", createdAt: 1, metadata: { partition: "val" } }], models);
    expect(skipped.results).toEqual([]);
    const orphan = buildModelTables([evaluation("e1", "model-gone", "val", good, actual, 1)], []);
    expect(modelsIn(orphan.results)).toEqual(["model-gone: val evaluation"]);
  });

  it("gives regression models their own metrics", () => {
    const r = regressionMetrics([1, 2, 3, 4], [1.1, 1.9, 3.2, 3.8]);
    const out = buildModelTables([{ id: "e", name: "e", createdAt: 1, metadata: { partition: "test", taskType: "regression", targetColumn: "price", modelAssetId: "model-aaaa", rows: { scored: 4 }, metrics: r } }], models);
    expect(out.results.map((x) => x.metric).sort()).toEqual(["MAE", "MSE", "RMSE", "R²"]);
    expect(out.results.every((x) => x.class === "all" && x.split === "test")).toBe(true);
    expect(out.confusion).toEqual([]);
  });

  it("leaves out a number that cannot be worked out instead of writing 0", () => {
    const flat = buildModelTables([evaluation("e1", "model-aaaa", "val", good.slice(0, 5), actual.slice(0, 5), 1)], models);
    // Every row is "No": ROC-AUC has no positives to rank.
    expect(flat.results.some((r) => r.metric === "ROC-AUC" && r.class === "Yes")).toBe(false);
    expect(flat.results.some((r) => Number.isNaN(r.value))).toBe(false);
  });
});

describe("M1: precision, recall and F1 by model", () => {
  const models = [model("a", "Deep net"), model("b", "Wide net")];
  const { results } = buildModelTables([evaluation("e1", "a", "val", good, actual, 1), evaluation("e2", "b", "val", weak, actual, 2), evaluation("e3", "b", "train", good, actual, 3)], models);

  it("has a row per model with the three numbers, on validation, macro-averaged", () => {
    const { rows, measures } = precisionRecallF1(results);
    expect(measures).toEqual(["Precision", "Recall", "F1"]);
    expect(rows.map((r) => r.name)).toEqual(["Deep net", "Wide net"]);
    expect(rows[0].F1).toBe(results.find((r) => r.model === "Deep net" && r.split === "validation" && r.metric === "F1" && r.class === "macro")!.value);
    expect(Number(rows[1].F1)).toBeLessThan(Number(rows[0].F1));
  });

  it("can be asked for another part or a single class", () => {
    expect(precisionRecallF1(results, "train").rows.map((r) => r.name)).toEqual(["Wide net"]);
    const yes = precisionRecallF1(results, "validation", "Yes");
    expect(yes.rows[0].Recall).toBe(1);
  });
});

describe("M2: train against validation ROC-AUC, and overfitting", () => {
  const models = [model("a", "Steady"), model("b", "Overfit"), model("c", "Only validation")];
  const { results } = buildModelTables(
    [
      evaluation("e1", "a", "train", good, actual, 1),
      evaluation("e2", "a", "val", good, actual, 2),
      evaluation("e3", "b", "train", good, actual, 3),
      evaluation("e4", "b", "val", weak, actual, 4),
      evaluation("e5", "c", "val", good, actual, 5),
    ],
    models,
  );

  it("lists each model's two numbers and the gap between them", () => {
    const { rows } = trainVersusValidation(results);
    const steady = rows.find((r) => r.model === "Steady")!;
    expect(steady).toMatchObject({ train: 1, validation: 1, gap: 0, likelyOverfitting: false });
    const overfit = rows.find((r) => r.model === "Overfit")!;
    expect(overfit.train).toBe(1);
    expect(overfit.gap).toBeCloseTo(1 - overfit.validation!, 12);
    expect(overfit.likelyOverfitting).toBe(true);
  });

  it("has no gap, and no verdict, for a model with only one of the two", () => {
    const only = trainVersusValidation(results).rows.find((r) => r.model === "Only validation")!;
    expect(only).toMatchObject({ train: null, validation: 1, gap: null, likelyOverfitting: false });
  });

  it("uses the threshold it is given", () => {
    const strict = trainVersusValidation(results, "ROC-AUC", "macro", 0.9).rows.find((r) => r.model === "Overfit")!;
    expect(strict.likelyOverfitting).toBe(false);
  });

  it("reads a metric where smaller is better the other way round", () => {
    const loss = trainVersusValidation(results, "Log loss", "all").rows.find((r) => r.model === "Overfit")!;
    // Validation log loss is higher than train log loss, so the gap (validation - train) is positive: bad.
    expect(loss.gap!).toBeGreaterThan(0);
  });

  it("turns into chart rows with a Train and a Validation value", () => {
    const { rows, measures } = trainVersusValidationChart(trainVersusValidation(results));
    expect(measures).toEqual(["Train", "Validation"]);
    expect(rows.find((r) => r.name === "Steady")).toEqual({ name: "Steady", Train: 1, Validation: 1 });
    expect(rows.find((r) => r.name === "Only validation")).toEqual({ name: "Only validation", Validation: 1 });
  });
});

describe("all metrics, and whether the comparison is fair", () => {
  const models = [model("a", "A"), model("b", "B")];
  const { results } = buildModelTables([evaluation("e1", "a", "val", good, actual, 1), evaluation("e2", "b", "val", weak, actual, 2)], models);

  it("marks the best value in each metric, the smallest for a loss", () => {
    const table = allMetrics(results);
    expect(table.metrics).toEqual(expect.arrayContaining(["Accuracy", "F1", "ROC-AUC", "Log loss"]));
    const a = table.rows.find((r) => r.model === "A")!;
    const b = table.rows.find((r) => r.model === "B")!;
    expect(a.best.has("ROC-AUC")).toBe(true);
    expect(b.best.has("ROC-AUC")).toBe(false);
    expect(a.best.has("Log loss")).toBe(true);
    expect(b.best.has("Log loss")).toBe(false);
  });

  it("marks nothing when every model ties", () => {
    const tie = buildModelTables([evaluation("e1", "a", "val", good, actual, 1), evaluation("e2", "b", "val", good, actual, 2)], models);
    expect(allMetrics(tie.results).rows.every((r) => r.best.size === 0)).toBe(true);
  });

  it("warns when the models were scored on different data or different targets", () => {
    expect(comparabilityNotes(results)).toEqual([]);
    const mixed = buildModelTables([evaluation("e1", "a", "val", good, actual, 1), evaluation("e2", "b", "val", weak, actual, 2, { dataVersionId: "v2", targetColumn: "Plan" })], models);
    const notes = comparabilityNotes(mixed.results);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(/different versions of the data/);
    expect(notes[1]).toMatch(/different columns \(Churn, Plan\)/);
  });
});
