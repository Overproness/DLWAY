// The classical models the deployment tests use: one of each family the Builder trains, small enough to write by hand.

import type { ClassicalModelFile, TreeNode } from "../../lib/ml/classical/types";

const base = (algorithm: ClassicalModelFile["algorithm"], model: Record<string, unknown>, over: Partial<ClassicalModelFile> = {}): ClassicalModelFile => ({
  format: "dlway-classical-model", formatVersion: 1, algorithm, task: "classification", name: algorithm, seed: 1, targetColumn: "label", classes: ["no", "yes"],
  encoding: { mode: "numeric", headers: ["a", "b"] }, trainRows: 10, model, ...over,
});

const leaf = (prediction: string, counts: Record<string, number>): TreeNode => ({ leaf: true, prediction, samples: Object.values(counts).reduce((x, y) => x + y, 0), classCounts: counts });
const split = (featureIdx: number, threshold: number, le: TreeNode, gt: TreeNode): TreeNode => ({ leaf: false, samples: le.samples + gt.samples, type: "numeric", featureIdx, threshold, children: { le, gt } });
const tree = split(0, 0.5, leaf("no", { no: 8, yes: 2 }), split(1, -0.2, leaf("yes", { yes: 6 }), leaf("no", { no: 3, yes: 1 })));
const categorical: TreeNode = { leaf: false, samples: 6, type: "categorical", featureIdx: 1, children: { red: leaf("yes", { yes: 3 }), blue: leaf("no", { no: 3 }) } };

export const MODELS: ClassicalModelFile[] = [
  base("linear_regression", { intercept: 0.5, coefficients: [2, -1] }, { task: "regression", classes: undefined }),
  base("logistic_regression", { classes: ["no", "yes"], intercept: -0.1, weights: [1.4, -0.9], threshold: 0.7 }),
  base("logistic_regression_ovr", { classes: ["a", "b", "c"], byClass: [{ class: "a", intercept: 0, weights: [1, 0] }, { class: "b", intercept: 0.1, weights: [0, 1] }, { class: "c", intercept: -0.2, weights: [-1, -1] }] }, { classes: ["a", "b", "c"] }),
  base("decision_tree_c45", { classes: ["no", "yes"], tree }),
  base("random_forest_classifier", { classes: ["no", "yes"], forest: [tree, split(1, 0.1, leaf("yes", { yes: 4, no: 1 }), leaf("no", { no: 4 })), tree] }),
  base("random_forest_regressor", { forest: [split(0, 0, { leaf: true, prediction: 1.5, samples: 3 }, { leaf: true, prediction: 3, samples: 4 })] }, { task: "regression", classes: undefined }),
  base("adaboost", { classes: ["no", "yes"], stumps: [{ type: "numeric", featureIdx: 0, threshold: 0, polarity: 1 }, { type: "numeric", featureIdx: 1, threshold: 0.3, polarity: -1 }], alphas: [0.8, 0.4] }),
  base("gradient_boosting", { loss: "logistic", initial: [0.1], learningRate: 0.3, rounds: 2, classes: ["no", "yes"], trees: [[split(0, 0, { leaf: true, value: -1, samples: 1 }, { leaf: true, value: 1, samples: 1 })], [split(1, 0, { leaf: true, value: 0.5, samples: 1 }, { leaf: true, value: -0.5, samples: 1 })]] }),
  base("knn", { classes: ["no", "yes"], k: 3, metric: "euclidean", p: 2, weighting: "distance", rows: [[0, 0], [1, 1], [-1, 0.5], [0.4, -0.8], [0.9, 0.1]], labels: ["no", "yes", "no", "yes", "yes"] }),
  base("naive_bayes_gaussian", { classes: ["no", "yes"], variant: "gaussian", numericIdxs: [0, 1], params: [{ class: "no", prior: 0.4, means: [0, 0], vars: [1, 1] }, { class: "yes", prior: 0.6, means: [1, -0.5], vars: [0.5, 2] }] }),
  base("svm_rbf", { classes: ["no", "yes"], kernel: "rbf", gamma: 0.7, bias: -0.1, vectors: [[0, 0], [1, 1]], coefs: [-1, 1] }),
  base("decision_tree_id3", { classes: ["no", "yes"], tree: categorical }, { encoding: { mode: "mixed", headers: ["a", "colour"], isNumeric: [true, false] } }),
];
