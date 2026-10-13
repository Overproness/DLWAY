import { describe, it, expect } from "vitest";
import fixtures from "../fixtures/scoreMetrics.json";
import { averagePrecision, defaultPositiveClass, logLoss, MAX_CURVE_POINTS, prCurve, rocAuc, rocCurve, scoreSummary, thinCurve } from "../../lib/ml/scoreMetrics";

const close = (actual: number | null, expected: number, digits = 9) => {
  expect(actual).not.toBeNull();
  expect(actual as number).toBeCloseTo(expected, digits);
};

describe("against scikit-learn", () => {
  it(`uses values from scikit-learn ${fixtures.scikitLearn}`, () => {
    expect(fixtures.binary.length).toBeGreaterThan(4);
    expect(fixtures.multiclass.length).toBeGreaterThan(1);
  });

  for (const c of fixtures.binary) {
    describe(`two classes: ${c.name}`, () => {
      const positive = c.truth.map((t) => t === 1);

      it("ROC-AUC", () => close(rocAuc(c.scores, positive), c.rocAuc));
      it("PR-AUC (average precision)", () => close(averagePrecision(c.scores, positive), c.averagePrecision));
      // Hard 0 / 1 probabilities sit on the clipping limit, where scikit-learn's own number depends on how it rounds 1 - 1e-15 in floating point
      // (the 4th decimal of 11.51); every other case matches to 9 decimals.
      it("log loss", () => close(logLoss(c.scores.map((p) => [1 - p, p]), c.truth), c.logLoss, c.name === "hard probabilities" ? 3 : 9));

      it("ROC curve, point for point", () => {
        const curve = rocCurve(c.scores, positive, Infinity);
        expect(curve.map((p) => p.x)).toHaveLength(c.rocCurve.fpr.length);
        curve.forEach((p, i) => {
          close(p.x, c.rocCurve.fpr[i]);
          close(p.y, c.rocCurve.tpr[i]);
        });
      });

      it("PR curve, point for point (scikit-learn lists it from the lowest threshold up)", () => {
        const curve = prCurve(c.scores, positive, Infinity);
        const precision = [...c.prCurve.precision].reverse();
        const recall = [...c.prCurve.recall].reverse();
        expect(curve).toHaveLength(precision.length);
        curve.forEach((p, i) => {
          close(p.x, recall[i]);
          close(p.y, precision[i]);
        });
      });
    });
  }

  for (const c of fixtures.multiclass) {
    describe(`${c.classes} classes: ${c.name}`, () => {
      const names = Array.from({ length: c.classes }, (_, i) => `c${i}`);
      const summary = scoreSummary(c.probs, c.truth, names);

      it("ROC-AUC, each class against the rest, averaged equally and by class size", () => {
        close(summary.rocAuc.macro, c.rocAucMacro);
        close(summary.rocAuc.weighted, c.rocAucWeighted);
        c.rocAucPerClass.forEach((expected, i) => close(summary.rocAuc.perClass[i], expected));
      });
      it("average precision per class", () => {
        c.averagePrecisionPerClass.forEach((expected, i) => close(summary.prAuc.perClass[i], expected));
      });
      it("log loss", () => close(summary.logLoss, c.logLoss));
      it("gives a curve for every class", () => {
        expect(summary.curves.map((curve) => curve.class)).toEqual(names);
      });
    });
  }
});

describe("hand-worked cases", () => {
  it("a perfect ranking is 1, the worst is 0, and a coin flip is 0.5", () => {
    expect(rocAuc([0.1, 0.2, 0.8, 0.9], [false, false, true, true])).toBe(1);
    expect(rocAuc([0.9, 0.8, 0.2, 0.1], [false, false, true, true])).toBe(0);
    expect(rocAuc([0.5, 0.5, 0.5, 0.5], [false, false, true, true])).toBe(0.5);
  });

  it("counts a tie as half a win", () => {
    // positives {0.8, 0.4}, negatives {0.4, 0.2}: 0.8 beats both, 0.4 beats 0.2 and ties 0.4 -> (2 + 1.5) / 4
    expect(rocAuc([0.8, 0.4, 0.4, 0.2], [true, true, false, false])).toBe(0.875);
  });

  it("has no AUC when a group is empty, never 0.5", () => {
    expect(rocAuc([0.1, 0.9], [true, true])).toBeNull();
    expect(rocAuc([0.1, 0.9], [false, false])).toBeNull();
    expect(averagePrecision([0.1, 0.9], [false, false])).toBeNull();
    expect(rocCurve([0.1, 0.9], [true, true])).toEqual([]);
  });

  it("ignores rows with no score", () => {
    expect(rocAuc([0.1, Number.NaN, 0.8, 0.9], [false, true, true, true])).toBe(1);
  });

  it("clips log loss so a confident wrong answer is expensive but not infinite", () => {
    const wrong = logLoss([[0, 1]], [0])!;
    expect(wrong).toBeCloseTo(-Math.log(1e-15), 6);
    expect(Number.isFinite(wrong)).toBe(true);
    const right = logLoss([[1, 0]], [0])!;
    expect(right).toBeGreaterThan(0);
    expect(right).toBeLessThan(2e-15);
    expect(logLoss([], [])).toBeNull();
    expect(logLoss([[Number.NaN, Number.NaN]], [0])).toBeNull();
  });

  it("rejects mismatched lengths", () => {
    expect(() => rocAuc([1], [true, false])).toThrow(/differ in length/);
    expect(() => logLoss([[1]], [0, 0])).toThrow(/differ in length/);
  });
});

describe("curves for drawing", () => {
  it("are thinned to at most 200 points, keeping the ends", () => {
    const n = 5000;
    const scores = Array.from({ length: n }, (_, i) => i / n);
    const positive = Array.from({ length: n }, (_, i) => i % 3 === 0);
    const curve = rocCurve(scores, positive);
    expect(curve.length).toBe(MAX_CURVE_POINTS);
    expect(curve[0]).toEqual({ x: 0, y: 0, threshold: null });
    expect(curve[curve.length - 1].x).toBe(1);
    expect(curve[curve.length - 1].y).toBe(1);
    expect(rocCurve(scores, positive, Infinity)).toHaveLength(n + 1);
    for (let i = 1; i < curve.length; i++) expect(curve[i].x).toBeGreaterThanOrEqual(curve[i - 1].x);
  });

  it("leaves a short curve alone", () => {
    expect(thinCurve([1, 2, 3], 200)).toEqual([1, 2, 3]);
    expect(thinCurve([1, 2, 3, 4, 5, 6], 3)).toEqual([1, 4, 6]);
  });
});

describe("the positive class", () => {
  it("is the rarer of two classes, or the later one when they are equally common", () => {
    expect(defaultPositiveClass([0, 0, 0, 1], 2)).toBe(1);
    expect(defaultPositiveClass([1, 1, 1, 0], 2)).toBe(0);
    expect(defaultPositiveClass([0, 1, 0, 1], 2)).toBe(1);
  });

  it("decides which class the headline AUC is about", () => {
    // Churn is the rare class: scores are P(No), P(Yes).
    const probs = [[0.9, 0.1], [0.8, 0.2], [0.3, 0.7], [0.6, 0.4], [0.95, 0.05], [0.2, 0.8]];
    const actual = [0, 0, 1, 0, 0, 1];
    const summary = scoreSummary(probs, actual, ["No", "Yes"]);
    expect(summary.positiveClass).toBe("Yes");
    expect(summary.rocAuc.value).toBe(1);
    expect(summary.rocAuc.macro).toBe(1);
    expect(summary.curves).toHaveLength(1);
    expect(summary.curves[0].class).toBe("Yes");
    expect(scoreSummary(probs, actual, ["No", "Yes"], 0).positiveClass).toBe("No");
  });
});
