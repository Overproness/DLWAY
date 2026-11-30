// A failure slice's mean |SHAP| beside the overall (M22 §3.5).

import { describe, expect, it } from "vitest";
import { compareSlice, sliceSentence, spread } from "../../../lib/ml/explain/sliceCompare";
import type { ShapExplanation } from "../../../lib/ml/explain/types";

const explanation = (rows: number[][]): ShapExplanation => ({ features: ["tenure", "age"], rows: rows.map((shap) => ({ shap })) }) as unknown as ShapExplanation;

describe("slice against overall", () => {
  it("orders features by their weight in the slice and says which differs most", () => {
    const features = compareSlice(explanation([[0.3, 0.1], [-0.3, 0.1]]), explanation([[0.1, 0.1], [0.1, -0.1]]));
    expect(features.map((f) => [f.feature, Number(f.ratio!.toFixed(2))])).toEqual([["tenure", 3], ["age", 1]]);
    expect(sliceSentence(features)).toBe("In this slice, tenure matters 3.0× more than overall.");
    expect(sliceSentence(compareSlice(explanation([[0.1, 0.1]]), explanation([[0.1, 0.1]])))).toBeNull();
  });

  it("takes rows spread over a large slice", () => {
    expect(spread([1, 2, 3, 4, 5, 6], 3)).toEqual([1, 3, 5]);
    expect(spread([1, 2], 3)).toEqual([1, 2]);
  });
});
