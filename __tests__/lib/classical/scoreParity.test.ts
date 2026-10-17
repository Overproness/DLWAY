import { describe, it, expect } from "vitest";
import { buildClassicalModelFile, isClassicalModelFile } from "../../../lib/ml/classical/file";
import { encodeRecord, scoreClassicalRecords, SCORABLE_ALGORITHMS } from "../../../lib/ml/classical/score";
import type { ClassicalModelFile } from "../../../lib/ml/classical/types";
import { DEFAULT_CLASSICAL_SEED } from "../../../components/studio/builder/classicalCodeGenerator";
import { churnRows, node, planRows, priceRows, runClassicalScript, type Row } from "../../helpers/classicalHarness";

/** Trains the real script, saves its model, and returns both so a test can compare what each says about the same rows. */
function trained(type: string, config: Record<string, string | number>, rows: Row[], target: string, seed?: number) {
  const run = runClassicalScript([node(type, config)], rows, target, seed === undefined ? {} : { seed });
  const built = buildClassicalModelFile(run.payload, { name: type, targetColumn: target, trainRows: rows.filter((r) => r.split === "train").length });
  if (!built.ok) throw new Error(built.message);
  // The file is plain JSON: everything below goes through a round trip, as it does when stored.
  const file = JSON.parse(JSON.stringify(built.file)) as ClassicalModelFile;
  return { run, file, test: rows.filter((r) => r.split === "test"), train: rows.filter((r) => r.split === "train") };
}

const classNames = (scores: ReturnType<typeof scoreClassicalRecords>) => {
  if (scores.task !== "classification") throw new Error("not a classifier");
  return scores.predicted.map((i) => scores.classes[i]);
};

const churn = churnRows();
const plans = planRows();
const prices = priceRows();

interface Case {
  name: string;
  type: string;
  config: Record<string, string | number>;
  rows: Row[];
  target: string;
  algorithm: string;
}

const classifiers: Case[] = [
  { name: "logistic regression, two classes", type: "logistic_regression", config: { learningRate: 0.01, iterations: 200 }, rows: churn, target: "Churn", algorithm: "logistic_regression" },
  { name: "logistic regression, three classes (one against the rest)", type: "logistic_regression", config: { learningRate: 0.0005, iterations: 150 }, rows: plans, target: "plan", algorithm: "logistic_regression_ovr" },
  { name: "decision tree, ID3", type: "decision_tree", config: { algorithm: "id3", maxDepth: 5 }, rows: churn, target: "Churn", algorithm: "decision_tree_id3" },
  { name: "decision tree, C4.5 with pruning", type: "decision_tree", config: { algorithm: "c45", criterion: "gini", maxDepth: 6, pruning: "on" }, rows: churn, target: "Churn", algorithm: "decision_tree_c45" },
  { name: "decision tree on three classes", type: "decision_tree", config: { algorithm: "c45", maxDepth: 5 }, rows: plans, target: "plan", algorithm: "decision_tree_c45" },
  { name: "random forest classifier", type: "random_forest", config: { numTrees: 15, maxDepth: 5 }, rows: churn, target: "Churn", algorithm: "random_forest_classifier" },
  { name: "random forest classifier on three classes", type: "random_forest", config: { numTrees: 15, maxDepth: 5 }, rows: plans, target: "plan", algorithm: "random_forest_classifier" },
  { name: "gradient boosting, two classes", type: "gradient_boosting", config: { numTrees: 25, maxDepth: 3, learningRate: 0.2 }, rows: churn, target: "Churn", algorithm: "gradient_boosting" },
  { name: "gradient boosting, three classes (softmax)", type: "gradient_boosting", config: { numTrees: 15, maxDepth: 3, learningRate: 0.3 }, rows: plans, target: "plan", algorithm: "gradient_boosting" },
  { name: "AdaBoost", type: "adaboost", config: { numEstimators: 20 }, rows: churn, target: "Churn", algorithm: "adaboost" },
  { name: "k-nearest neighbours, uniform", type: "knn", config: { k: 5 }, rows: churn, target: "Churn", algorithm: "knn" },
  { name: "k-nearest neighbours, distance weighted, Manhattan", type: "knn", config: { k: 7, metric: "manhattan", weighting: "distance" }, rows: churn, target: "Churn", algorithm: "knn" },
  { name: "k-nearest neighbours, cosine", type: "knn", config: { k: 3, metric: "cosine" }, rows: plans, target: "plan", algorithm: "knn" },
  { name: "naive Bayes, Gaussian", type: "naive_bayes", config: { variant: "gaussian" }, rows: churn, target: "Churn", algorithm: "naive_bayes_gaussian" },
  { name: "naive Bayes, Bernoulli", type: "naive_bayes", config: { variant: "bernoulli", alpha: 1 }, rows: churn, target: "Churn", algorithm: "naive_bayes_bernoulli" },
  { name: "naive Bayes, multinomial, three classes", type: "naive_bayes", config: { variant: "multinomial", alpha: 1 }, rows: plans, target: "plan", algorithm: "naive_bayes_multinomial" },
  { name: "SVM, linear", type: "svm", config: { kernel: "linear", iterations: 150, learningRate: 0.001 }, rows: plans.filter((r) => r.plan !== "plus"), target: "plan", algorithm: "svm" },
  { name: "SVM, linear, three classes", type: "svm", config: { kernel: "linear", iterations: 150, learningRate: 0.001 }, rows: plans, target: "plan", algorithm: "svm_ovr" },
  { name: "SVM, RBF kernel", type: "svm", config: { kernel: "rbf", iterations: 40, learningRate: 0.01, regStrength: 0.1 }, rows: plans.filter((r) => r.plan !== "plus"), target: "plan", algorithm: "svm_rbf" },
  { name: "SVM, RBF kernel, three classes", type: "svm", config: { kernel: "rbf", iterations: 30, learningRate: 0.01, regStrength: 0.1 }, rows: plans, target: "plan", algorithm: "svm_rbf_ovr" },
  { name: "SVM, polynomial kernel", type: "svm", config: { kernel: "poly", degree: 2, iterations: 30, learningRate: 0.01, regStrength: 0.1 }, rows: plans.filter((r) => r.plan !== "plus"), target: "plan", algorithm: "svm_poly" },
  { name: "SVM, polynomial kernel, three classes", type: "svm", config: { kernel: "poly", degree: 2, iterations: 30, learningRate: 0.01, regStrength: 0.1 }, rows: plans, target: "plan", algorithm: "svm_poly_ovr" },
];

describe("a saved classical classifier gives the rows the classes its script gave them", () => {
  for (const c of classifiers) {
    it(c.name, () => {
      const { run, file, test } = trained(c.type, c.config, c.rows, c.target);
      expect(file.algorithm).toBe(c.algorithm);
      expect(isClassicalModelFile(file)).toBe(true);
      const scores = scoreClassicalRecords(file, test);
      // Row for row, not just the totals.
      expect(classNames(scores)).toEqual(run.payload.testPredictions);
      expect((run.payload.testPredictions as string[]).length).toBe(test.length);
      // Every row has a share per class, adding up to one.
      if (scores.task === "classification") {
        expect(scores.probabilities).toHaveLength(test.length);
        for (const row of scores.probabilities) {
          expect(row).toHaveLength(scores.classes.length);
          expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
          expect(row.every((p) => p >= 0 && p <= 1)).toBe(true);
        }
      }
    });
  }

  it("covers every algorithm the module can score", () => {
    const covered = new Set(classifiers.map((c) => c.algorithm));
    for (const algorithm of SCORABLE_ALGORITHMS) {
      if (algorithm === "linear_regression" || algorithm === "random_forest_regressor") continue;
      expect(covered.has(algorithm), `no parity case for ${algorithm}`).toBe(true);
    }
  });
});

describe("a saved classical regression gives the rows the numbers its script gave them", () => {
  const regressors: Case[] = [
    { name: "linear regression, closed form", type: "linear_regression", config: {}, rows: prices, target: "price", algorithm: "linear_regression" },
    { name: "linear regression, gradient descent", type: "linear_regression", config: { method: "gradient_descent", learningRate: 0.00001, iterations: 200 }, rows: prices, target: "price", algorithm: "linear_regression" },
    { name: "random forest regressor", type: "random_forest", config: { taskType: "regression", numTrees: 12, maxDepth: 5 }, rows: prices, target: "price", algorithm: "random_forest_regressor" },
    { name: "gradient boosting regressor", type: "gradient_boosting", config: { taskType: "regression", numTrees: 30, maxDepth: 3, learningRate: 0.2 }, rows: prices, target: "price", algorithm: "gradient_boosting" },
  ];
  for (const c of regressors) {
    it(c.name, () => {
      const { run, file, test } = trained(c.type, c.config, c.rows, c.target);
      expect(file.algorithm).toBe(c.algorithm);
      expect(file.task).toBe("regression");
      const scores = scoreClassicalRecords(file, test);
      expect(scores.task).toBe("regression");
      if (scores.task === "regression") expect(scores.values).toEqual(run.payload.predicted);
    });
  }
});

describe("seeded runs", () => {
  it("train the same model every time with the same seed", () => {
    const a = runClassicalScript([node("random_forest", { numTrees: 10, maxDepth: 4 })], churn, "Churn", { seed: 5 });
    const b = runClassicalScript([node("random_forest", { numTrees: 10, maxDepth: 4 })], churn, "Churn", { seed: 5 });
    expect(JSON.stringify(a.payload)).toBe(JSON.stringify(b.payload));
  });

  it("train a different forest with another seed", () => {
    const a = runClassicalScript([node("random_forest", { numTrees: 10, maxDepth: 4 })], churn, "Churn", { seed: 5 });
    const b = runClassicalScript([node("random_forest", { numTrees: 10, maxDepth: 4 })], churn, "Churn", { seed: 6 });
    expect(JSON.stringify((a.payload.model as { forest: unknown }).forest)).not.toBe(JSON.stringify((b.payload.model as { forest: unknown }).forest));
  });

  it("report the seed they ran with, and default to a fixed one", () => {
    expect(runClassicalScript([node("random_forest", { numTrees: 3 })], churn, "Churn", { seed: 99 }).payload.seed).toBe(99);
    expect(runClassicalScript([node("random_forest", { numTrees: 3 })], churn, "Churn").payload.seed).toBe(DEFAULT_CLASSICAL_SEED);
    const { file } = trained("random_forest", { numTrees: 3 }, churn, "Churn", 123);
    expect(file.seed).toBe(123);
  });

  it("make the same shuffle-split when the data has no split column", () => {
    // Three balanced plans, so a different shuffle really does put different rows in the test part.
    const noSplit = plans.map((r) => ({ minutes: r.minutes, data: r.data, texts: r.texts, plan: r.plan }));
    const a = runClassicalScript([node("decision_tree", { algorithm: "c45", maxDepth: 4 })], noSplit, "plan", { seed: 3 });
    const b = runClassicalScript([node("decision_tree", { algorithm: "c45", maxDepth: 4 })], noSplit, "plan", { seed: 3 });
    expect(a.payload.testPredictions).toEqual(b.payload.testPredictions);
    const c = runClassicalScript([node("decision_tree", { algorithm: "c45", maxDepth: 4 })], noSplit, "plan", { seed: 4 });
    // Another seed shuffles different rows into the test part, so the predictions are for different rows.
    expect(c.payload.testPredictions).not.toEqual(a.payload.testPredictions);
    expect(a.code).not.toContain("Math.random");
  });
});

describe("train, validation and test stay apart", () => {
  it("scores on the test rows when all three are present, and says how many of each", () => {
    const run = runClassicalScript([node("decision_tree", { maxDepth: 4 })], churn, "Churn");
    const testRows = churn.filter((r) => r.split === "test").length;
    expect((run.payload.testPredictions as string[]).length).toBe(testRows);
    const confusion = run.payload.confusionMatrix as number[][];
    expect(confusion.flat().reduce((a, b) => a + b, 0)).toBe(testRows);
  });

  it("scores on the other partition when only train and one more exist, as before", () => {
    const trainAndVal = churn.filter((r) => r.split !== "test");
    const run = runClassicalScript([node("decision_tree", { maxDepth: 4 })], trainAndVal, "Churn");
    expect((run.payload.testPredictions as string[]).length).toBe(trainAndVal.filter((r) => r.split === "val").length);
  });
});

describe("reading a row the way the script did", () => {
  const { file, run } = trained("decision_tree", { algorithm: "c45", maxDepth: 4 }, churn, "Churn");

  it("treats a blank cell as missing, a number column as numbers and a text column as text", () => {
    const encoding = file.encoding;
    expect(encoding.mode).toBe("mixed");
    const row = encodeRecord(encoding, { tenure: "12", charges: 55.5, calls: 3, contract: "", region: "north" });
    expect(row[encoding.headers.indexOf("tenure")]).toBe(12);
    expect(row[encoding.headers.indexOf("contract")]).toBeNull();
    expect(row[encoding.headers.indexOf("region")]).toBe("north");
    expect(encoding.isNumeric).toEqual(encoding.headers.map((h) => ["tenure", "charges", "calls"].includes(h)));
  });

  it("reads every column of a regression model as a number, 0 where it is not one", () => {
    const { file: linear } = trained("linear_regression", {}, prices, "price");
    expect(linear.encoding.mode).toBe("numeric");
    expect(encodeRecord(linear.encoding, { size: "x", age: "7", area: "a" })).toEqual([0, 7, 0]);
  });

  it("never includes the target or the split column as a feature", () => {
    expect(file.encoding.headers).not.toContain("Churn");
    expect(file.encoding.headers).not.toContain("split");
    expect(run.payload.featureImportance).toBeTruthy();
    expect(file.featureImportance?.length).toBe(file.encoding.headers.length);
  });
});

describe("building and checking the saved file", () => {
  const { run, file } = trained("logistic_regression", { iterations: 50, learningRate: 0.01 }, churn, "Churn");

  it("keeps what the model needs and where it came from", () => {
    expect(file).toMatchObject({ format: "dlway-classical-model", formatVersion: 1, algorithm: "logistic_regression", task: "classification", targetColumn: "Churn", seed: DEFAULT_CLASSICAL_SEED });
    expect(file.classes).toHaveLength(2);
    expect(file.trainRows).toBe(churn.filter((r) => r.split === "train").length);
  });

  it("refuses a report that has no model, an unknown algorithm or no classes", () => {
    const meta = { name: "m", targetColumn: "Churn", trainRows: 10 };
    expect(buildClassicalModelFile(null, meta).ok).toBe(false);
    expect(buildClassicalModelFile({ ...run.payload, model: undefined }, meta)).toMatchObject({ ok: false, message: expect.stringMatching(/did not hand back its fitted model/) });
    expect(buildClassicalModelFile({ ...run.payload, algorithm: "kmeans" }, meta)).toMatchObject({ ok: false, message: expect.stringMatching(/not a model DLWAY can save/) });
    expect(buildClassicalModelFile({ ...run.payload, model: { ...(run.payload.model as object), classes: ["only"] } }, meta).ok).toBe(false);
    expect(buildClassicalModelFile({ ...run.payload, model: { classes: ["a", "b"] } }, meta)).toMatchObject({ ok: false, message: expect.stringMatching(/how it read the columns/) });
  });

  it("recognises a valid file and nothing else", () => {
    expect(isClassicalModelFile(file)).toBe(true);
    expect(isClassicalModelFile({ ...file, formatVersion: 2 })).toBe(false);
    expect(isClassicalModelFile({ ...file, algorithm: "kmeans" })).toBe(false);
    expect(isClassicalModelFile({ ...file, encoding: { mode: "mixed", headers: ["a"] } })).toBe(false);
    expect(isClassicalModelFile(null)).toBe(false);
    expect(isClassicalModelFile({ format: "dlway-model" })).toBe(false);
  });
});
