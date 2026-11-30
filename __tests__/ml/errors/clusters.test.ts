import { describe, expect, it } from "vitest";
import { clusterFailures, standardise } from "@/lib/ml/errors/clusters";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import { analyseErrors, analysisHighlights } from "@/lib/ml/errors/analyze";
import { makeRandom } from "@/lib/ml/explain/random";
import type { FeatureColumn } from "@/lib/ml/errors/types";

interface Planted {
  embeddings: number[][];
  predictions: ReturnType<typeof buildRowPredictions>;
  contrast: FeatureColumn;
  subtype: number[];
}

/** Three kinds of input in an embedding: ordinary, bright, and a dark low-contrast kind the model is wrong on four times in ten. */
function planted(seed: number, perKind = 400): Planted {
  const random = makeRandom(seed);
  const gauss = () => {
    let s = 0;
    for (let i = 0; i < 6; i++) s += random();
    return (s - 3) / 0.7;
  };
  const centres = [[0, 0, 0], [8, 0, 0], [0, 8, 8]];
  const embeddings: number[][] = [];
  const subtype: number[] = [];
  const actual: number[] = [];
  const predicted: number[] = [];
  const contrast: (number | null)[] = [];
  for (let kind = 0; kind < 3; kind++) {
    for (let i = 0; i < perKind; i++) {
      embeddings.push(centres[kind].map((c) => c + gauss() * 0.8));
      subtype.push(kind);
      const label = random() < 0.5 ? 0 : 1;
      actual.push(label);
      const wrong = random() < (kind === 2 ? 0.4 : 0.05);
      predicted.push(wrong ? 1 - label : label);
      contrast.push(kind === 2 ? 0.1 + random() * 0.1 : 0.6 + random() * 0.3);
    }
  }
  return {
    embeddings,
    subtype,
    contrast: { name: "contrast", kind: "numeric", values: contrast },
    predictions: buildRowPredictions({ task: "classification", classes: ["a", "b"], keys: actual.map((_, i) => i), actual, predicted, scores: predicted.map((p) => (p === 1 ? [0.2, 0.8] : [0.8, 0.2])) }),
  };
}

describe("failure clusters", () => {
  it("recovers the planted subtype as the cluster with the highest error rate", () => {
    const { embeddings, predictions, subtype, contrast } = planted(1);
    const result = clusterFailures(predictions, embeddings, [contrast])!;
    expect(result.k).toBe(3);
    expect(result.silhouette!).toBeGreaterThan(0.5);
    const worst = result.clusters[0];
    expect(worst.errorRate).toBeGreaterThan(0.3);
    expect(worst.errorRate).toBeGreaterThan(worst.overallErrorRate);
    expect(result.clusters[1].errorRate).toBeLessThan(0.12);
    // Almost every row of the planted subtype is in that cluster, and almost nothing else.
    const inWorst = result.assignments.filter((a) => a.cluster === worst.id);
    const fromSubtype = inWorst.filter((a) => subtype[a.at] === 2).length;
    expect(fromSubtype / inWorst.length).toBeGreaterThan(0.95);
    expect(fromSubtype / subtype.filter((s) => s === 2).length).toBeGreaterThan(0.95);
    // The cluster says what sets it apart: dark, low contrast.
    expect(worst.distinguishing[0].feature).toBe("contrast");
    expect(worst.distinguishing[0].difference).toBeLessThan(-1);
    expect(worst.commonConfusion).not.toBeNull();
    expect(worst.examples).toHaveLength(6);
    expect(worst.examples.every((at) => subtype[at] === 2)).toBe(true);
    expect(worst.interval[0]).toBeLessThan(worst.errorRate);
  });

  it("is repeatable with the same seed", () => {
    const { embeddings, predictions } = planted(2, 200);
    expect(clusterFailures(predictions, embeddings, [], { seed: 5 })).toEqual(clusterFailures(predictions, embeddings, [], { seed: 5 }));
  });

  it("clusters a sample above the cap and says so", () => {
    const { embeddings, predictions } = planted(3, 300);
    const result = clusterFailures(predictions, embeddings, [], { maxRows: 400 })!;
    expect(result.rowsAvailable).toBe(900);
    expect(result.rowsClustered).toBe(400);
    expect(result.assignments).toHaveLength(400);
  });

  it("returns null for too few rows, regression, or mismatched embeddings", () => {
    const { embeddings, predictions } = planted(4, 200);
    expect(clusterFailures(predictions, embeddings.slice(0, 5))).toBeNull();
    const tiny = buildRowPredictions({ task: "classification", classes: ["a", "b"], keys: [0, 1, 2], actual: [0, 1, 0], predicted: [0, 1, 1] });
    expect(clusterFailures(tiny, [[0], [1], [2]])).toBeNull();
    const reg = buildRowPredictions({ task: "regression", keys: [0], actual: [1], predicted: [1] });
    expect(clusterFailures(reg, [[0]])).toBeNull();
  });

  it("standardises columns to zero mean and unit spread, and leaves a constant column at zero", () => {
    const out = standardise([[1, 5], [3, 5], [5, 5]]);
    expect(out.map((r) => r[0])).toEqual([expect.closeTo(-1.2247, 3), 0, expect.closeTo(1.2247, 3)]);
    expect(out.every((r) => r[1] === 0)).toBe(true);
  });
});

describe("the whole analysis", () => {
  it("pulls the pieces together and says what stands out", () => {
    const random = makeRandom(21);
    const n = 3000;
    const region = Array.from({ length: n }, () => (random() < 0.25 ? "north" : "other"));
    const actual = region.map(() => (random() < 0.5 ? 1 : 0));
    const predicted = actual.map((a, i) => (random() < (region[i] === "north" ? 0.4 : 0.06) ? 1 - a : a));
    const p = buildRowPredictions({ task: "classification", classes: ["no", "yes"], keys: actual.map((_, i) => i), actual, predicted, scores: predicted.map((v) => (v ? [0.1, 0.9] : [0.9, 0.1])) });
    const analysis = analyseErrors(p, [{ name: "region", kind: "categorical", values: region }]);
    expect(analysis.rows).toEqual({ analysed: n, evaluated: n, sampled: false });
    expect(analysis.overview.kind).toBe("classification");
    expect(analysis.confusion!.pairs).toHaveLength(2);
    expect(analysis.hardest.confidentMistakes.length).toBeGreaterThan(0);
    expect(analysis.calibration!.topLabel!.ece).toBeGreaterThan(0.03);
    expect(analysis.threshold).not.toBeNull();
    expect(analysis.slices!.slices[0].label).toBe("region = north");
    expect(analysis.regression).toBeNull();
    const highlights = analysisHighlights(analysis);
    expect(highlights).toContain("1 failure slice");
    // The record is plain data: it survives JSON.
    expect(JSON.parse(JSON.stringify(analysis))).toEqual(analysis);
  });

  it("analyses a regression model with no features and without slices", () => {
    const n = 200;
    const actual = Array.from({ length: n }, (_, i) => i);
    const p = buildRowPredictions({ task: "regression", keys: actual, actual, predicted: actual.map((v) => v + 1) });
    const analysis = analyseErrors(p);
    expect(analysis.overview.kind).toBe("regression");
    expect(analysis.slices).toBeNull();
    expect(analysis.confusion).toBeNull();
    expect(analysis.calibration).toBeNull();
    expect(analysis.regression!.byDecile).toHaveLength(10);
    expect(analysis.hardest.largestResiduals.length).toBe(50);
  });
});
