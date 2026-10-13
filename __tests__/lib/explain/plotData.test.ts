import { describe, it, expect } from "vitest";
import { beeswarmLane, colourScale, formatShap, niceTicks, rankFeatures, waterfallSteps } from "../../../lib/ml/explain/plotData";
import type { ShapExplanation } from "../../../lib/ml/explain/types";

const explanation: ShapExplanation = {
  method: "tree-shap",
  exact: true,
  target: { label: "the chance of Yes", scale: "probability", positiveClass: "Yes" },
  features: ["a", "b", "c"],
  baseValue: 0.4,
  rows: [
    { index: 0, values: [1, "x", 10], shap: [0.2, -0.05, 0.01], prediction: 0.56 },
    { index: 1, values: [2, "y", 20], shap: [-0.3, 0.1, 0.0], prediction: 0.2 },
    { index: 2, values: [3, "x", 30], shap: [0.1, 0.0, -0.01], prediction: 0.49 },
  ],
  settings: { rowsExplained: 3, backgroundRows: 5, seed: 1 },
};

describe("explain plot data", () => {
  it("ranks features by their mean absolute value, keeping their position", () => {
    const ranked = rankFeatures(explanation);
    expect(ranked.map((r) => r.feature)).toEqual(["a", "b", "c"]);
    expect(ranked[0]).toMatchObject({ index: 0 });
    expect(ranked[0].impact).toBeCloseTo((0.2 + 0.3 + 0.1) / 3);
  });

  it("colours low to high and leaves words uncoloured", () => {
    expect(colourScale([1, 2, 3, 4, 5])).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(colourScale(["a", "b"])).toEqual([null, null]);
    expect(colourScale([5, 5, 5])).toEqual([0.5, 0.5, 0.5]);
    // One extreme outlier does not squash the rest into one colour.
    const values = [...Array.from({ length: 99 }, (_, i) => i), 1_000_000];
    const scaled = colourScale(values);
    expect(scaled[50]).toBeGreaterThan(0.3);
    expect(scaled[99]).toBe(1);
  });

  it("places a dot per row, with the same jitter every time", () => {
    const first = beeswarmLane(explanation, 0);
    expect(first.map((d) => d.shap)).toEqual([0.2, -0.3, 0.1]);
    expect(beeswarmLane(explanation, 0)).toEqual(first);
    expect(first.every((d) => Math.abs(d.jitter) <= 0.5)).toBe(true);
    expect(new Set(first.map((d) => d.jitter)).size).toBe(3);
    expect(beeswarmLane(explanation, 1).map((d) => d.colour)).toEqual([null, null, null]);
  });

  it("walks one row from the base value to its prediction, folding the small features into one step", () => {
    const steps = waterfallSteps(explanation.rows[0], explanation.features, explanation.baseValue, 2);
    expect(steps.map((s) => s.label)).toEqual(["a", "b", "1 other feature"]);
    expect(steps[0]).toMatchObject({ from: 0.4, delta: 0.2, value: 1 });
    expect(steps[steps.length - 1].to).toBeCloseTo(explanation.rows[0].prediction, 12);
    const all = waterfallSteps(explanation.rows[0], explanation.features, explanation.baseValue, 9);
    expect(all).toHaveLength(3);
    expect(all[2].to).toBeCloseTo(0.56, 12);
  });

  it("picks round tick values", () => {
    expect(niceTicks(-0.3, 0.3, 5)).toEqual([-0.2, 0, 0.2]);
    expect(niceTicks(-0.3, 0.3, 10)).toEqual([-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]);
    expect(niceTicks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(2, 2)).toEqual([2]);
  });

  it("writes SHAP values without trailing noise", () => {
    expect(formatShap(0)).toBe("0");
    expect(formatShap(0.123456)).toBe("0.123");
    expect(formatShap(12.3456)).toBe("12.35");
    expect(formatShap(12345.6)).toBe("12346");
    expect(formatShap(-0.0004567)).toBe("-0.000457");
  });
});
