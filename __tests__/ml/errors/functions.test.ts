import { describe, expect, it } from "vitest";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import { classificationOverview, FEW_ROWS, regressionOverview } from "@/lib/ml/errors/overview";
import { confusionPairs, rowsOfBoundary, rowsOfCell, symmetricPairs } from "@/lib/ml/errors/confusion";
import { confidentMistakes, highestLoss, largestResiduals, uncertainRights } from "@/lib/ml/errors/hardest";
import { classCalibration, costThreshold, describeCalibration, perClassCalibration, thresholdExplorer, topLabelCalibration } from "@/lib/ml/errors/calibration";
import { compareModels } from "@/lib/ml/errors/disagreements";
import { errorByDecile, residualAgainstFeatures, residualPoints, residualSpread } from "@/lib/ml/errors/regression";
import { featureColumns, rowsForKeys } from "@/lib/ml/errors/features";
import { makeRandom } from "@/lib/ml/explain/random";

const CLASSES = ["cat", "dog", "bird"];

/** Rows as [actual, predicted, scores]. */
function classification(rows: [number, number, number[]][], classes = CLASSES) {
  return buildRowPredictions({ task: "classification", classes, keys: rows.map((_, i) => i), actual: rows.map((r) => r[0]), predicted: rows.map((r) => r[1]), scores: rows.map((r) => r[2]) });
}

const one = (k: number, p = 0.9): number[] => CLASSES.map((_, c) => (c === k ? p : (1 - p) / (CLASSES.length - 1)));

/** 10 cats right, 5 cats called dogs, 3 dogs called cats, 12 dogs right, 1 bird called cat, 4 birds right. */
function pets() {
  const rows: [number, number, number[]][] = [];
  for (let i = 0; i < 10; i++) rows.push([0, 0, one(0)]);
  for (let i = 0; i < 5; i++) rows.push([0, 1, one(1, 0.6 + i * 0.05)]);
  for (let i = 0; i < 3; i++) rows.push([1, 0, one(0)]);
  for (let i = 0; i < 12; i++) rows.push([1, 1, one(1)]);
  rows.push([2, 0, one(0)]);
  for (let i = 0; i < 4; i++) rows.push([2, 2, one(2)]);
  return classification(rows);
}

describe("overview", () => {
  it("puts the worst class first, with support, a recall interval, and few-rows marks", () => {
    const o = classificationOverview(pets());
    expect(o.total).toBe(35);
    expect(o.accuracy).toBeCloseTo(26 / 35, 10);
    expect(o.classes[0].label).toBe("cat");
    const byLabel = Object.fromEntries(o.classes.map((c) => [c.label, c]));
    expect(byLabel.cat.support).toBe(15);
    expect(byLabel.cat.recall).toBeCloseTo(10 / 15, 10);
    expect(byLabel.cat.predicted).toBe(14);
    expect(byLabel.bird.support).toBe(5);
    expect(byLabel.bird.fewRows).toBe(true);
    expect(byLabel.dog.support).toBe(15);
    expect(byLabel.dog.fewRows).toBe(FEW_ROWS === 20 && byLabel.dog.support < FEW_ROWS);
    const [lo, hi] = byLabel.cat.recallInterval!;
    expect(lo).toBeLessThan(10 / 15);
    expect(hi).toBeGreaterThan(10 / 15);
    // Worst first: F1 never decreases down the table.
    const f1 = o.classes.map((c) => c.f1);
    expect([...f1].sort((a, b) => a - b)).toEqual(f1);
    expect(o.kappa).not.toBeNull();
    expect(o.mcc).not.toBeNull();
  });

  it("puts a class with no rows last and gives it no interval", () => {
    const o = classificationOverview(classification([[0, 0, one(0)], [1, 0, one(0)], [0, 0, one(0)]]));
    const last = o.classes[o.classes.length - 1];
    expect(last.support).toBe(0);
    expect(last.recallInterval).toBeNull();
  });

  it("summarises a regression model, with its bias", () => {
    const p = buildRowPredictions({ task: "regression", keys: [0, 1, 2, 3], actual: [10, 20, 30, 0], predicted: [12, 18, 33, 1] });
    const o = regressionOverview(p);
    expect(o.mae).toBeCloseTo((2 + 2 + 3 + 1) / 4, 10);
    expect(o.bias).toBeCloseTo((2 - 2 + 3 + 1) / 4, 10);
    expect(o.mape).toBeCloseTo((0.2 + 0.1 + 0.1) / 3, 10); // the row whose true value is 0 has no percentage
  });
});

describe("confusion pairs", () => {
  const overview = classificationOverview(pets());
  it("ranks the off-diagonal cells by count, with their share of the true class", () => {
    const pairs = confusionPairs(overview.confusion, CLASSES);
    expect(pairs.map((p) => [p.actual, p.predicted, p.count])).toEqual([
      ["cat", "dog", 5],
      ["dog", "cat", 3],
      ["bird", "cat", 1],
    ]);
    expect(pairs[0].shareOfActual).toBeCloseTo(5 / 15, 10);
  });
  it("groups the two directions of a mix-up", () => {
    const [first, second] = symmetricPairs(overview.confusion, CLASSES);
    expect(first).toMatchObject({ a: "cat", b: "dog", aAsB: 5, bAsA: 3, total: 8 });
    expect(first.shareOfBoth).toBeCloseTo(8 / 30, 10);
    expect(second).toMatchObject({ a: "cat", b: "bird", total: 1 });
  });
  it("finds the rows in a cell and on a boundary", () => {
    const p = pets();
    expect(rowsOfCell(p, 0, 1)).toHaveLength(5);
    expect(rowsOfCell(p, 1, 0)).toHaveLength(3);
    expect(rowsOfBoundary(p, 0, 1)).toHaveLength(8);
    expect(rowsOfCell(p, 2, 1)).toEqual([]);
  });
});

describe("hardest rows", () => {
  const p = pets();
  it("lists the mistakes the model was surest of first", () => {
    const list = confidentMistakes(p);
    expect(list).toHaveLength(9);
    for (let i = 1; i < list.length; i++) expect(list[i - 1].confidence!).toBeGreaterThanOrEqual(list[i].confidence!);
    expect(list[0].confidence).toBeCloseTo(0.9, 10);
    expect(list.every((r) => r.actual !== r.predicted)).toBe(true);
  });
  it("lists the right answers with the smallest margin first", () => {
    const list = uncertainRights(p);
    expect(list.every((r) => r.actual === r.predicted)).toBe(true);
    for (let i = 1; i < list.length; i++) expect(list[i - 1].margin!).toBeLessThanOrEqual(list[i].margin!);
  });
  it("ranks by loss: a confident mistake costs more than an uncertain one", () => {
    const list = highestLoss(p, 3);
    expect(list).toHaveLength(3);
    expect(list[0].loss).toBeGreaterThanOrEqual(list[1].loss);
    expect(list.every((r) => r.actual !== r.predicted)).toBe(true);
  });
  it("respects the limit and reports where each row is", () => {
    const list = confidentMistakes(p, 2);
    expect(list).toHaveLength(2);
    expect(p.keys[list[0].at]).toBe(list[0].key);
  });
  it("lists the largest residuals, absolute and relative, for a regression model", () => {
    const r = buildRowPredictions({ task: "regression", keys: [0, 1, 2, 3], actual: [100, 10, 0, 50], predicted: [110, 20, 5, 51] });
    expect(largestResiduals(r, "absolute").map((x) => x.at)).toEqual([0, 1, 2, 3]);
    // Row 2 has a true value of 0, so no relative error and it is left out; row 1 is off by 100%.
    expect(largestResiduals(r, "relative").map((x) => x.at)).toEqual([1, 0, 3]);
    expect(confidentMistakes(r)).toEqual([]);
  });
});

describe("calibration", () => {
  const rows = (confidence: number, n: number, right: number): [number, number, number[]][] =>
    Array.from({ length: n }, (_, i) => [i < right ? 0 : 1, 0, [confidence, 1 - confidence, 0]] as [number, number, number[]]);

  it("finds a well-calibrated model calibrated", () => {
    const c = topLabelCalibration(classification(rows(0.9, 200, 180)))!;
    expect(c.ece).toBeCloseTo(0, 10);
    expect(c.reading).toMatch(/^Well calibrated/);
  });

  it("says where an over-confident model claims more than it delivers", () => {
    const c = topLabelCalibration(classification([...rows(0.95, 100, 70), ...rows(0.6, 100, 60)]))!;
    expect(c.ece).toBeCloseTo((0.25 * 100 + 0) / 200, 10);
    expect(c.reading).toMatch(/Over-confident from about 60%|Over-confident from about 95%/);
    expect(c.reading).toMatch(/95%/);
  });

  it("says when a model is under-confident, and when there is too little to judge", () => {
    expect(describeCalibration([{ predicted: 0.6, observed: 0.9, rows: 100 }], 0.3)).toMatch(/^Under-confident/);
    expect(describeCalibration([{ predicted: 0.6, observed: 0.9, rows: 3 }], 0.3)).toMatch(/^Too few rows/);
  });

  it("gives one curve per class and a positive-class curve for two classes", () => {
    expect(perClassCalibration(pets())).toHaveLength(3);
    const two = classification(rows(0.9, 100, 90), ["a", "b", "c"].slice(0, 3));
    expect(classCalibration(two, 0, 10, "positive-class")!.kind).toBe("positive-class");
  });

  it("computes the multi-class Brier score and log loss", () => {
    const p = classification([[0, 0, [1, 0, 0]], [1, 1, [0, 1, 0]]]);
    const c = topLabelCalibration(p)!;
    expect(c.brier).toBeCloseTo(0, 10);
    expect(c.logLoss).toBeCloseTo(0, 6);
    const wrong = topLabelCalibration(classification([[0, 1, [0, 1, 0]]]))!;
    expect(wrong.brier).toBeCloseTo(2, 10);
  });

  it("needs scores", () => {
    expect(topLabelCalibration(buildRowPredictions({ task: "classification", classes: CLASSES, keys: [0], actual: [0], predicted: [0] }))).toBeNull();
  });
});

describe("threshold explorer", () => {
  const two = () => {
    const rowsOut: [number, number, number[]][] = [];
    const random = makeRandom(5);
    for (let i = 0; i < 400; i++) {
      const positive = i % 4 === 0 ? 1 : 0;
      const score = Math.min(0.99, Math.max(0.01, (positive ? 0.7 : 0.3) + (random() - 0.5) * 0.5));
      rowsOut.push([positive, score >= 0.5 ? 1 : 0, [1 - score, score]]);
    }
    return classification(rowsOut, ["no", "yes"]);
  };

  it("lays out precision, recall and counts at every cut-off and marks today's 0.5", () => {
    const explorer = thresholdExplorer(two())!;
    expect(explorer.positiveClass).toBe("yes");
    expect(explorer.points).toHaveLength(101);
    expect(explorer.points[0].recall).toBe(1);
    expect(explorer.points[100].tp).toBe(0);
    expect(explorer.current.threshold).toBe(0.5);
    for (const pt of explorer.points) expect(pt.tp + pt.fp + pt.tn + pt.fn).toBe(400);
    expect(explorer.best.f1!.value).toBeGreaterThan(0.8);
  });

  it("moves the cut-off to cut the costlier mistake", () => {
    const p = two();
    const missCosts = costThreshold(p, 1, { falsePositive: 1, falseNegative: 10 })!;
    const alarmCosts = costThreshold(p, 1, { falsePositive: 10, falseNegative: 1 })!;
    expect(missCosts.threshold).toBeLessThanOrEqual(alarmCosts.threshold);
  });

  it("is only for two classes with both present", () => {
    expect(thresholdExplorer(pets())).toBeNull();
    expect(thresholdExplorer(classification([[1, 1, [0.1, 0.9]], [1, 1, [0.2, 0.8]]], ["no", "yes"]))).toBeNull();
  });
});

describe("two models", () => {
  const a = classification([[0, 0, one(0)], [1, 1, one(1)], [0, 1, one(1)], [1, 0, one(0)], [0, 0, one(0)]]);
  const b = classification([[0, 0, one(0)], [1, 0, one(0)], [0, 0, one(0)], [1, 0, one(0)]]);
  it("splits the shared rows into the four cells and counts rows only one scored", () => {
    const d = compareModels(a, b)!;
    expect(d.rows).toBe(4);
    expect(d.unmatched).toBe(1);
    expect(d.bothRight).toEqual([0]);
    expect(d.aOnly).toEqual([1]);
    expect(d.bOnly).toEqual([2]);
    expect(d.bothWrong).toEqual([3]);
    expect(d.bIndexOfA.get(2)).toBe(2);
    // One pair changed each way: no evidence either model is better (the continuity-corrected p is about 0.48).
    expect(d.mcnemar.p).toBeGreaterThan(0.4);
  });
  it("does not compare regression models", () => {
    const r = buildRowPredictions({ task: "regression", keys: [0], actual: [1], predicted: [1] });
    expect(compareModels(r, r)).toBeNull();
  });
});

describe("regression views", () => {
  const random = makeRandom(11);
  // Errors that grow with the prediction.
  const n = 600;
  const actual = Array.from({ length: n }, (_, i) => 10 + (i / n) * 90);
  const predicted = actual.map((v) => v + (random() - 0.5) * v * 0.3);
  const p = buildRowPredictions({ task: "regression", keys: actual.map((_, i) => i), actual, predicted });

  it("says the errors grow with the prediction when they do, and not when they don't", () => {
    const spread = residualSpread(p)!;
    expect(spread.changes).toBe(true);
    expect(spread.slope).toBeGreaterThan(0);
    expect(spread.reading).toMatch(/grow/);
    const flat = buildRowPredictions({ task: "regression", keys: actual.map((_, i) => i), actual, predicted: actual.map((v) => v + (random() - 0.5) * 4) });
    expect(residualSpread(flat)!.changes).toBe(false);
  });

  it("reports error by tenth of the true value, worst where the errors are", () => {
    const deciles = errorByDecile(p);
    expect(deciles).toHaveLength(10);
    expect(deciles[9].meanAbsoluteError).toBeGreaterThan(deciles[0].meanAbsoluteError);
    expect(deciles.reduce((s, d) => s + d.rows, 0)).toBe(n);
  });

  it("samples points for the residual plot", () => {
    expect(residualPoints(p, 100)).toHaveLength(100);
    expect(residualPoints(p, 10_000)).toHaveLength(n);
    expect(residualPoints(pets())).toEqual([]);
  });

  it("finds the feature the error goes with", () => {
    const columns = [
      { name: "size", kind: "numeric" as const, values: actual },
      { name: "noise", kind: "numeric" as const, values: actual.map(() => random()) },
      { name: "colour", kind: "categorical" as const, values: actual.map(() => "red") },
    ];
    const found = residualAgainstFeatures(p, columns);
    expect(found.map((f) => f.name)).toEqual(["size", "noise"]);
    expect(found[0].association).toBeGreaterThan(0.3);
  });
});

describe("feature columns", () => {
  const records = [
    { id: "a", age: "34", plan: "basic", notes: "x1", split: "test" },
    { id: "b", age: 51, plan: "pro", notes: "x2", split: "test" },
    { id: "c", age: "", plan: "basic", notes: "x3", split: "train" },
  ];
  it("finds rows by position and by id", () => {
    expect(rowsForKeys(records, [2, 0, 9], "position").map((r) => r?.id ?? null)).toEqual(["c", "a", null]);
    expect(rowsForKeys(records, ["b", "zz"], "id", "id").map((r) => r?.id ?? null)).toEqual(["b", null]);
    expect(rowsForKeys(records, ["b"], "id").map((r) => r)).toEqual([null]);
  });
  it("types the columns, leaves out the excluded ones and the ones no slice could use", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ id: `row-${i}`, age: i, plan: i % 2 ? "a" : "b", target: "yes" }));
    const cols = featureColumns(many, ["id", "age", "plan", "target"], { exclude: ["target"] });
    expect(cols.map((c) => [c.name, c.kind])).toEqual([["age", "numeric"], ["plan", "categorical"]]);
    expect(featureColumns(records, ["age"])[0].values).toEqual([34, 51, null]);
  });
});

describe("identifier columns", () => {
  it("are left out, whether text or numbers, but a numeric column that merely repeats is kept", () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ customer_id: i, uuid: `u-${i}`, id: i, tenure: i % 7, key: i % 3 }));
    const cols = featureColumns(rows, ["customer_id", "uuid", "id", "tenure", "key"]);
    expect(cols.map((c) => c.name)).toEqual(["tenure", "key"]);
  });
});
