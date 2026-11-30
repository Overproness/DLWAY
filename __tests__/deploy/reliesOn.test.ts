// "What it relies on" on a model card (M22 §3.8): from the explanations kept with the model, and nothing when there are none.

import { describe, expect, it } from "vitest";
import { reliesOnLines } from "../../lib/deploy/facts";
import type { ExplanationSummary } from "../../lib/ml/explain/summary";

const summary = {
  modelAssetId: "m",
  modelName: "churn",
  hash: "h",
  size: 1,
  savedAt: "",
  shap: { method: "kernel", exact: false, target: "churned", rowsExplained: 200, backgroundRows: 50, impacts: [{ feature: "age", impact: 0.02 }, { feature: "tenure", impact: 0.31 }, { feature: "zero", impact: 0 }] },
  permutation: { metric: "accuracy", baseline: 0.9, rows: 500, repeats: 5, features: [{ feature: "tenure", mean: 0.12, std: 0.01 }] },
} as unknown as ExplanationSummary;

describe("what a card says the model relies on", () => {
  it("names the top features by SHAP and by shuffling, largest first, leaving out features with no effect", () => {
    const lines = reliesOnLines(summary, undefined);
    expect(lines[0]).toBe("**By SHAP** (mean size of each feature's effect on churned, over 200 rows): tenure (0.31), age (0.02)");
    expect(lines[1]).toMatch(/accuracy falls.*over 500 rows\): tenure \(0\.12\)/);
  });

  it("says how a picture model's maps fared, from its newest batch, and nothing when it was never explained", () => {
    expect(reliesOnLines(null, [{ sanity: [{ method: "gradcam", passed: true }, { method: "integrated", passed: false }] }])).toEqual(["**Picture explanations, randomisation check:** Grad-CAM passed, Integrated gradients failed"]);
    expect(reliesOnLines(null, undefined)).toEqual([]);
  });
});
