// DLWAY's own explainers held to the Python `shap` library. The reference values in __tests__/fixtures/shap/pythonShapReference.json were produced once by
// scripts/make-shap-fixtures.py from scikit-learn models fitted on a fixed table; each model is rebuilt here in DLWAY's saved format and explained by DLWAY's code, which must give the
// same numbers (and the same base value) as the library.
import { describe, it, expect } from "vitest";
import reference from "../../fixtures/shap/pythonShapReference.json";
import { explainExact } from "../../../lib/ml/explain/exact";
import { classShare, forestShap, leafNumber } from "../../../lib/ml/explain/treeShap";
import { CLASSICAL_FORMAT, CLASSICAL_FORMAT_VERSION, type ClassicalAlgorithm, type ClassicalModelFile, type EncodedCell, type TreeNode } from "../../../lib/ml/classical/types";

type Rows = EncodedCell[][];
const rows = reference.rows as Rows;
const background = reference.background as Rows;
const features = reference.features.length;
const TOLERANCE = 1e-6;

function expectClose(actual: number[][], expected: number[][], tolerance = TOLERANCE) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((row, i) => row.forEach((v, j) => expect(Math.abs(v - expected[i][j])).toBeLessThan(tolerance)));
}

const fileOf = (algorithm: ClassicalAlgorithm, task: "classification" | "regression", model: unknown, classes?: string[]): ClassicalModelFile => ({
  format: CLASSICAL_FORMAT,
  formatVersion: CLASSICAL_FORMAT_VERSION,
  algorithm,
  task,
  name: algorithm,
  seed: 0,
  targetColumn: "y",
  ...(classes ? { classes } : {}),
  encoding: { mode: "numeric", headers: reference.features },
  trainRows: 120,
  model: model as Record<string, unknown>,
});

describe("the Python shap library is the reference", () => {
  it("was made by a shap and scikit-learn we know of", () => {
    expect(reference.versions.shap).toMatch(/^\d/);
    expect(Object.keys(reference.models).sort()).toEqual(["decision_tree", "linear_regression", "logistic_regression", "random_forest_classifier", "random_forest_regressor"]);
  });

  it("linear regression: weight x (value - average value) against the background, and the base value", () => {
    const m = reference.models.linear_regression;
    const out = explainExact(fileOf("linear_regression", "regression", { intercept: m.intercept, coefficients: m.coefficients }), rows, background, 0)!;
    expect(out.method).toBe("linear");
    expectClose(out.values, m.shap);
    expect(Math.abs(out.base - m.base)).toBeLessThan(TOLERANCE);
    out.predictions.forEach((p, i) => expect(Math.abs(p - m.predictions[i])).toBeLessThan(TOLERANCE));
  });

  it("logistic regression: the same, in log-odds of the second class", () => {
    const m = reference.models.logistic_regression;
    const out = explainExact(fileOf("logistic_regression", "classification", { classes: m.classes, intercept: m.intercept, weights: m.weights, threshold: 0.5 }, m.classes), rows, background, 1)!;
    expect(out.target.scale).toBe("log-odds");
    expectClose(out.values, m.shap);
    expect(Math.abs(out.base - m.base)).toBeLessThan(TOLERANCE);
    out.predictions.forEach((p, i) => expect(Math.abs(p - m.logOdds[i])).toBeLessThan(TOLERANCE));
  });

  it("decision tree: Tree SHAP on the chance of the second class", () => {
    const m = reference.models.decision_tree;
    const positive = m.classes[m.classes.length - 1];
    const out = forestShap([m.tree as unknown as TreeNode], rows, features, classShare(positive));
    expectClose(out.values, m.shap);
    expect(Math.abs(out.base - m.base)).toBeLessThan(TOLERANCE);
    out.predictions.forEach((p, i) => expect(Math.abs(p - m.probabilities[i])).toBeLessThan(TOLERANCE));
  });

  it("random forest classifier: Tree SHAP averaged over the trees", () => {
    const m = reference.models.random_forest_classifier;
    const positive = m.classes[m.classes.length - 1];
    const out = forestShap(m.forest as unknown as TreeNode[], rows, features, classShare(positive));
    expectClose(out.values, m.shap);
    expect(Math.abs(out.base - m.base)).toBeLessThan(TOLERANCE);
    out.predictions.forEach((p, i) => expect(Math.abs(p - m.probabilities[i])).toBeLessThan(TOLERANCE));
  });

  it("random forest regressor: Tree SHAP on the predicted number", () => {
    const m = reference.models.random_forest_regressor;
    const out = forestShap(m.forest as unknown as TreeNode[], rows, features, leafNumber);
    expectClose(out.values, m.shap);
    expect(Math.abs(out.base - m.base)).toBeLessThan(TOLERANCE);
    out.predictions.forEach((p, i) => expect(Math.abs(p - m.predictions[i])).toBeLessThan(TOLERANCE));
  });
});
