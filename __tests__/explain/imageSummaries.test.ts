// What a batch of picture explanations says together (M22): the mean per class, and the check against the evaluation.

import { describe, expect, it } from "vitest";
import { averagePerClass, disagreement, evaluatedChances } from "../../lib/ml/explain/image/summaries";
import type { ExplainedImage } from "../../lib/ml/explain/image/run";
import type { RowPredictions } from "../../lib/ml/errors/types";

const image = (ref: string, explained: number, map: number, pixel: number, chances = [0.8, 0.2]): ExplainedImage => ({ index: 0, ref, chances, predicted: explained, explained, pixels: [[[pixel]]], maps: { saliency: { map: [[map]] } } });

describe("the mean per class", () => {
  it("averages the pictures and maps of each explained class, most first", () => {
    const averages = averagePerClass([image("a", 1, 0.2, 0), image("b", 0, 1, 1), image("c", 1, 0.6, 1)], "saliency");
    expect(averages.map((a) => [a.classIndex, a.pictures])).toEqual([[1, 2], [0, 1]]);
    expect(averages[0].map[0][0]).toBeCloseTo(0.4);
    expect(averages[0].pixels[0][0][0]).toBeCloseTo(0.5);
    expect(averagePerClass([image("a", 0, 1, 1)], "gradcam")).toEqual([]);
  });
});

describe("the check against the evaluation", () => {
  const predictions: RowPredictions = { task: "classification", classes: ["cat", "dog"], keyKind: "position", keys: [1, 0], actual: [0, 1], predicted: [0, 1], scores: [[0.8, 0.2], [0.9]], rowsEvaluated: 2 };
  const records = [{ media_ref: "b" }, { media_ref: "a" }];

  it("finds each picture's evaluated chances by its row, reading a single sigmoid as two", () => {
    const found = evaluatedChances(records, predictions, new Set(["a", "b"]));
    expect(found.get("a")).toEqual([0.8, 0.2]);
    expect(found.get("b")![1]).toBeCloseTo(0.9);
  });

  it("says nothing when they agree or the picture was not evaluated, and gives both numbers when they do not", () => {
    expect(disagreement(image("a", 0, 0, 0), [0.805, 0.195])).toBeNull();
    expect(disagreement(image("a", 0, 0, 0), undefined)).toBeNull();
    expect(disagreement(image("a", 0, 0, 0), [0.4, 0.6])).toEqual({ evaluated: 0.4, now: 0.8 });
  });
});
