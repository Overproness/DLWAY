import { describe, expect, it } from "vitest";
import { rocCurves, type ModelCurveRow, type ModelResultRow } from "../../lib/ml/modelResults";

const curve = (model: string, cls: string, x: number, y: number, split: "validation" | "test" = "validation"): ModelCurveRow =>
  ({ model, modelAssetId: model, split, class: cls, curve: "roc", x, y, threshold: null });
const result = (model: string, cls: string, value: number): ModelResultRow =>
  ({ model, modelAssetId: model, evaluatedAt: 0, dataVersionId: "d", target: "t", split: "validation", class: cls, metric: "ROC-AUC", value, rows: 10 }) as ModelResultRow;

describe("rocCurves", () => {
  it("gives each model its curve on the chosen rows, best first, with the recorded AUC", () => {
    const curves = [curve("a", "yes", 0, 0.5), curve("a", "yes", 1, 1), curve("b", "yes", 0.5, 0.5), curve("b", "yes", 1, 1), curve("a", "yes", 0, 0, "test")];
    const out = rocCurves({ curves, results: [result("a", "yes", 0.9)] }, "validation");
    expect(out.classes).toEqual(["yes"]);
    expect(out.series.map((s) => s.model)).toEqual(["a", "b"]);
    expect(out.series[0].auc).toBe(0.9); // recorded
    expect(out.series[1].auc).toBeCloseTo(0.5); // from its own points, (0,0) → (0.5,0.5) → (1,1): the diagonal
    expect(out.series[0].points).toEqual([{ x: 0, y: 0.5 }, { x: 1, y: 1 }]);
  });
  it("offers each class of a multi-class model, and nothing when there are no curves", () => {
    const curves = [curve("m", "cat", 0, 1), curve("m", "dog", 0, 0.5), curve("m", "dog", 1, 1)];
    expect(rocCurves({ curves, results: [] }, "validation").classes).toEqual(["cat", "dog"]);
    expect(rocCurves({ curves, results: [] }, "validation", "dog").series[0].points.length).toBe(2);
    expect(rocCurves({ curves: [], results: [] }, "test")).toEqual({ classes: [], cls: null, series: [] });
  });
});
