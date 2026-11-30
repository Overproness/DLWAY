import { describe, expect, it } from "vitest";
import { clusterFailures } from "@/lib/ml/errors/clusters";
import { featureMatrix } from "@/lib/ml/errors/featureMatrix";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import type { FeatureColumn } from "@/lib/ml/errors/types";

const numeric = (name: string, values: (number | null)[]): FeatureColumn => ({ name, kind: "numeric", values });
const category = (name: string, values: (string | null)[]): FeatureColumn => ({ name, kind: "categorical", values });

describe("the rows' numbers as a table", () => {
  it("keeps numeric columns, fills a gap with the column's mean, and says what it left out", () => {
    const result = featureMatrix([numeric("a", [1, 2, null, 4]), category("region", ["n", "s", "n", "e"]), numeric("flat", [5, 5, 5, 5]), numeric("empty", [null, null, null, null])])!;
    expect(result.names).toEqual(["a"]);
    expect(result.matrix).toEqual([[1], [2], [7 / 3], [4]]);
    expect(result.skipped).toEqual([
      { name: "region", reason: "not a number" },
      { name: "flat", reason: "the same value in every row" },
      { name: "empty", reason: "no values" },
    ]);
  });

  it("is null when there is nothing to group on", () => {
    expect(featureMatrix([category("region", ["a", "b"])])).toBeNull();
    expect(featureMatrix([])).toBeNull();
  });

  it("finds a kind of input the model fails on when grouping by the inputs", () => {
    // Two kinds of row, far apart: the model is nearly always right on one and mostly wrong on the other.
    const n = 120;
    const x: (number | null)[] = [];
    const y: (number | null)[] = [];
    const actual: number[] = [];
    const predicted: number[] = [];
    for (let i = 0; i < n; i++) {
      const hard = i % 2 === 0;
      x.push((hard ? 10 : 0) + (i % 7) * 0.1);
      y.push((hard ? 10 : 0) + (i % 5) * 0.1);
      actual.push(i % 3 === 0 ? 1 : 0);
      predicted.push(hard ? (i % 4 < 3 ? 1 - actual[i] : actual[i]) : actual[i]);
    }
    const p = buildRowPredictions({ task: "classification", classes: ["no", "yes"], keys: Array.from({ length: n }, (_, i) => i), actual, predicted, scores: actual.map(() => [0.5, 0.5]) });
    const m = featureMatrix([numeric("x", x), numeric("y", y)])!;
    const clusters = clusterFailures(p, m.matrix, [numeric("x", x), numeric("y", y)])!;
    expect(clusters.k).toBe(2);
    const worst = clusters.clusters[0];
    expect(worst.errorRate).toBeGreaterThan(0.6);
    expect(clusters.clusters[1].errorRate).toBeLessThan(0.05);
    expect(worst.distinguishing[0].difference).toBeGreaterThan(0.5); // its inputs are the high ones
  });
});
