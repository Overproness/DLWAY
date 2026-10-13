import { describe, it, expect } from "vitest";
import { classificationMetrics, classificationMetricsFromConfusion, regressionMetrics } from "../../../lib/ml/metrics";

describe("lib/ml/metrics.ts, classification", () => {
  it("scores a binary problem: accuracy, per-class precision/recall/F1 and the confusion matrix", () => {
    // actual:    0 0 0 0 1 1 1 1 1 1
    // predicted: 0 0 0 1 1 1 1 1 0 0
    const actual = [0, 0, 0, 0, 1, 1, 1, 1, 1, 1];
    const predicted = [0, 0, 0, 1, 1, 1, 1, 1, 0, 0];
    const m = classificationMetrics(actual, predicted, ["neg", "pos"]);

    expect(m.total).toBe(10);
    expect(m.accuracy).toBeCloseTo(0.7);
    expect(m.confusion).toEqual([
      [3, 1],
      [2, 4],
    ]);
    const [neg, pos] = m.perClass;
    expect(neg).toMatchObject({ label: "neg", support: 4 });
    expect(neg.precision).toBeCloseTo(3 / 5);
    expect(neg.recall).toBeCloseTo(3 / 4);
    expect(pos.precision).toBeCloseTo(4 / 5);
    expect(pos.recall).toBeCloseTo(4 / 6);
    expect(pos.f1).toBeCloseTo((2 * (4 / 5) * (4 / 6)) / (4 / 5 + 4 / 6));
    expect(m.macro.recall).toBeCloseTo((3 / 4 + 4 / 6) / 2);
    expect(m.weighted.recall).toBeCloseTo((3 / 4) * 0.4 + (4 / 6) * 0.6); // support-weighted: recall equals accuracy
    expect(m.weighted.recall).toBeCloseTo(m.accuracy!);
  });

  it("handles multiclass, including a class that is never predicted", () => {
    const m = classificationMetrics([0, 1, 2, 2, 2], [0, 1, 1, 1, 2], ["a", "b", "c"]);
    expect(m.accuracy).toBeCloseTo(3 / 5);
    expect(m.confusion).toEqual([
      [1, 0, 0],
      [0, 1, 0],
      [0, 2, 1],
    ]);
    expect(m.perClass[2].recall).toBeCloseTo(1 / 3);
    expect(m.perClass[1].precision).toBeCloseTo(1 / 3);
  });

  it("reports 0, not NaN, for a class with no predictions and no support, and leaves it out of the macro mean", () => {
    const m = classificationMetrics([0, 0, 1], [0, 0, 1], ["a", "b", "unused"]);
    expect(m.perClass[2]).toEqual({ label: "unused", precision: 0, recall: 0, f1: 0, support: 0 });
    expect(m.macro.f1).toBeCloseTo(1); // mean over a and b only
    expect(Number.isNaN(m.weighted.f1)).toBe(false);
  });

  it("returns a null accuracy for no rows, and rejects mismatched or out-of-range input", () => {
    expect(classificationMetrics([], [], ["a", "b"]).accuracy).toBeNull();
    expect(() => classificationMetrics([0], [0, 1], ["a", "b"])).toThrow(/differ in length/);
    expect(() => classificationMetrics([0], [2], ["a", "b"])).toThrow(/out of range/);
  });
});

describe("lib/ml/metrics.ts, regression", () => {
  it("computes MAE, MSE, RMSE and R²", () => {
    const m = regressionMetrics([3, -0.5, 2, 7], [2.5, 0, 2, 8]);
    expect(m.mae).toBeCloseTo(0.5);
    expect(m.mse).toBeCloseTo(0.375);
    expect(m.rmse).toBeCloseTo(Math.sqrt(0.375));
    expect(m.r2).toBeCloseTo(0.9486081370449679); // the scikit-learn documentation example
  });

  it("gives R² of 1 for a perfect fit", () => {
    expect(regressionMetrics([1, 2, 3], [1, 2, 3]).r2).toBeCloseTo(1);
  });

  it("leaves R² undefined for a constant target, or a single row", () => {
    expect(regressionMetrics([5, 5, 5], [4, 5, 6]).r2).toBeNull();
    expect(regressionMetrics([5], [4]).r2).toBeNull();
  });

  it("returns nulls for no rows", () => {
    expect(regressionMetrics([], [])).toEqual({ kind: "regression", total: 0, mae: null, mse: null, rmse: null, r2: null });
  });
});

describe("lib/ml/metrics.ts, from a confusion matrix", () => {
  it("gives exactly what scoring the same predictions would", () => {
    const actual = [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2];
    const predicted = [0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 2, 1];
    const fromRows = classificationMetrics(actual, predicted, ["a", "b", "c"]);
    const fromMatrix = classificationMetricsFromConfusion(fromRows.confusion, ["a", "b", "c"]);
    expect(fromMatrix).toEqual(fromRows);
  });

  it("scores a 2x2 matrix as counts", () => {
    // tn = 3, fp = 1, fn = 2, tp = 4
    const m = classificationMetricsFromConfusion([[3, 1], [2, 4]], ["neg", "pos"]);
    expect(m.total).toBe(10);
    expect(m.accuracy).toBeCloseTo(0.7);
    expect(m.perClass[1].precision).toBeCloseTo(4 / 5);
    expect(m.perClass[1].recall).toBeCloseTo(4 / 6);
  });

  it("returns a null accuracy for an empty matrix, and refuses one that isn't a square of counts", () => {
    expect(classificationMetricsFromConfusion([[0, 0], [0, 0]], ["a", "b"]).accuracy).toBeNull();
    expect(() => classificationMetricsFromConfusion([[1, 2]], ["a", "b"])).toThrow(/square/);
    expect(() => classificationMetricsFromConfusion([[1, 2, 3], [1, 2, 3]], ["a", "b"])).toThrow(/square/);
    expect(() => classificationMetricsFromConfusion([[1, -1], [0, 2]], ["a", "b"])).toThrow(/non-negative/);
    expect(() => classificationMetricsFromConfusion([[1, Number.NaN], [0, 2]], ["a", "b"])).toThrow(/non-negative/);
  });
});
