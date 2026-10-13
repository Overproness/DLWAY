import { describe, it, expect } from "vitest";
import { classShare, expectedValue, forestShap, hotChild, leafNumber, treeShapValues, treeValue, type LeafValue } from "../../../lib/ml/explain/treeShap";
import { buildClassicalModelFile } from "../../../lib/ml/classical/file";
import { encodeRecord } from "../../../lib/ml/classical/score";
import type { DecisionTreeModel, EncodedCell, ForestModel, TreeNode } from "../../../lib/ml/classical/types";
import { churnRows, node as builderNode, priceRows, runClassicalScript } from "../../helpers/classicalHarness";

/** The definition SHAP is built on, worked out literally: with a feature "known" a row goes its own way at a split on it; with it unknown the row
 *  goes every way, weighted by the training rows that did. */
function conditional(tree: TreeNode, row: readonly EncodedCell[], known: ReadonlySet<number>, value: LeafValue): number {
  if (tree.leaf) return value(tree);
  const children = Object.values(tree.children ?? {});
  if (known.has(tree.featureIdx as number)) return conditional(hotChild(tree, row), row, known, value);
  const cover = children.reduce((s, c) => s + c.samples, 0);
  return children.reduce((s, c) => s + (c.samples / cover) * conditional(c, row, known, value), 0);
}

function factorial(n: number): number {
  return n <= 1 ? 1 : n * factorial(n - 1);
}

/** Shapley values by brute force: every subset of the other features. */
function bruteForce(tree: TreeNode, row: readonly EncodedCell[], features: number, value: LeafValue): number[] {
  const phi = new Array<number>(features).fill(0);
  for (let i = 0; i < features; i++) {
    const others = Array.from({ length: features }, (_, j) => j).filter((j) => j !== i);
    for (let mask = 0; mask < 1 << others.length; mask++) {
      const subset = new Set(others.filter((_, k) => mask & (1 << k)));
      const weight = (factorial(subset.size) * factorial(features - subset.size - 1)) / factorial(features);
      const withI = new Set(subset).add(i);
      phi[i] += weight * (conditional(tree, row, withI, value) - conditional(tree, row, subset, value));
    }
  }
  return phi;
}

const leaf = (yes: number, no: number): TreeNode => ({ leaf: true, prediction: yes >= no ? "Yes" : "No", samples: yes + no, classCounts: { Yes: yes, No: no } });
const split = (featureIdx: number, threshold: number, le: TreeNode, gt: TreeNode): TreeNode => ({
  leaf: false,
  type: "numeric",
  featureIdx,
  threshold,
  samples: le.samples + gt.samples,
  children: { le, gt },
});
const multiway = (featureIdx: number, children: Record<string, TreeNode>): TreeNode => ({
  leaf: false,
  type: "categorical",
  featureIdx,
  samples: Object.values(children).reduce((s, c) => s + c.samples, 0),
  children,
});

const yesShare = classShare("Yes");

describe("Tree SHAP on a hand-built tree", () => {
  // feature 0: tenure (number), 1: contract (month / year / two), 2: calls (number). Tenure is split twice on one path.
  const tree = split(
    0,
    12,
    multiway(1, { month: leaf(40, 10), year: leaf(8, 12), two: leaf(2, 28) }),
    split(2, 4, split(0, 48, leaf(6, 24), leaf(3, 37)), leaf(9, 11)),
  );
  const rows: EncodedCell[][] = [
    [5, "month", 1],
    [5, "two", 7],
    [30, "year", 2],
    [30, "year", 9],
    [60, "month", 2],
    [60, "month", 8],
    [5, null, 3],
    [5, "unseen", 3],
    [null, "month", null],
  ];

  it("gives the values of the definition, for every row", () => {
    for (const row of rows) {
      const fast = treeShapValues(tree, row, 3, yesShare);
      const slow = bruteForce(tree, row, 3, yesShare);
      fast.forEach((v, j) => expect(v, `${JSON.stringify(row)} feature ${j}`).toBeCloseTo(slow[j], 12));
    }
  });

  it("adds up: the base value plus a row's values is what the tree gives that row", () => {
    const base = expectedValue(tree, yesShare);
    for (const row of rows) {
      const sum = treeShapValues(tree, row, 3, yesShare).reduce((a, b) => a + b, 0);
      expect(base + sum).toBeCloseTo(treeValue(tree, row, yesShare), 12);
    }
  });

  it("has a base value that is the average over the training rows", () => {
    // 3 + 0 + ... computed by hand: Yes = 40+8+2+6+3+9, rows = 50+20+30+30+40+20 -> 68 / 190 only if every row went down one branch; the tree's own
    // average weights each branch by its training rows, which is exactly the share of Yes in the training rows.
    const yes = 40 + 8 + 2 + 6 + 3 + 9;
    const total = 50 + 20 + 30 + 30 + 40 + 20;
    expect(expectedValue(tree, yesShare)).toBeCloseTo(yes / total, 12);
  });

  it("gives a feature the tree never splits on no credit", () => {
    const noSplit = split(0, 12, leaf(5, 5), leaf(1, 9));
    expect(treeShapValues(noSplit, [5, "month", 1], 3, yesShare)[1]).toBe(0);
    expect(treeShapValues(noSplit, [5, "month", 1], 3, yesShare)[2]).toBe(0);
  });

  it("explains a tree that is one leaf as nothing", () => {
    expect(treeShapValues(leaf(3, 7), [1], 1, yesShare)).toEqual([0]);
  });

  it("sends a missing value and an unseen category down the largest branch, as scoring does", () => {
    expect(hotChild(tree, [null, "month", 1])).toBe(tree.children!.le);
    const month = multiway(1, { month: leaf(1, 1), year: leaf(30, 1) });
    expect(hotChild(month, [0, "other", 0])).toBe(month.children!.year);
    expect(hotChild(month, [0, null, 0])).toBe(month.children!.year);
  });
});

describe("Tree SHAP on a regression tree", () => {
  const regLeaf = (value: number, n: number): TreeNode => ({ leaf: true, prediction: value, samples: n, value });
  const tree: TreeNode = { leaf: false, type: "numeric", featureIdx: 0, threshold: 10, samples: 100, children: { le: { leaf: false, type: "numeric", featureIdx: 1, threshold: 5, samples: 60, children: { le: regLeaf(10, 20), gt: regLeaf(30, 40) } }, gt: regLeaf(100, 40) } };

  it("matches the definition and adds up to the prediction", () => {
    for (const row of [[3, 2], [3, 8], [20, 1], [null, 8]] as EncodedCell[][]) {
      const fast = treeShapValues(tree, row, 2, leafNumber);
      const slow = bruteForce(tree, row, 2, leafNumber);
      fast.forEach((v, j) => expect(v).toBeCloseTo(slow[j], 12));
      expect(expectedValue(tree, leafNumber) + fast.reduce((a, b) => a + b, 0)).toBeCloseTo(treeValue(tree, row, leafNumber), 12);
    }
    expect(expectedValue(tree, leafNumber)).toBeCloseTo((20 * 10 + 40 * 30 + 40 * 100) / 100, 12);
  });
});

describe("Tree SHAP on the trees the scripts build", () => {
  function train(type: string, config: Record<string, string | number>, rows: ReturnType<typeof churnRows>, target: string, seed = 5) {
    const run = runClassicalScript([builderNode(type, config)], rows, target, { seed });
    const built = buildClassicalModelFile(run.payload, { name: type, targetColumn: target, trainRows: 0 });
    if (!built.ok) throw new Error(built.message);
    return JSON.parse(JSON.stringify(built.file)) as ReturnType<typeof buildClassicalModelFile> extends infer R ? (R extends { ok: true; file: infer F } ? F : never) : never;
  }

  // Few features, so the brute-force check is quick: tenure, charges, calls, contract (with blanks), region.
  const rows = churnRows(120);

  it("explains a decision tree exactly, including rows with a blank cell", () => {
    const file = train("decision_tree", { algorithm: "c45", maxDepth: 4 }, rows, "Churn");
    const model = file.model as unknown as DecisionTreeModel;
    const features = file.encoding.headers.length;
    const positive = model.classes[0];
    const value = classShare(positive);
    const blanks = rows.filter((r) => r.contract === "").slice(0, 3);
    const sample = [...rows.filter((_, i) => i % 11 === 0), ...blanks];
    expect(blanks.length).toBeGreaterThan(0);
    for (const record of sample) {
      const encoded = encodeRecord(file.encoding, record);
      const fast = treeShapValues(model.tree, encoded, features, value);
      const slow = bruteForce(model.tree, encoded, features, value);
      fast.forEach((v, j) => expect(v).toBeCloseTo(slow[j], 10));
      expect(expectedValue(model.tree, value) + fast.reduce((a, b) => a + b, 0)).toBeCloseTo(treeValue(model.tree, encoded, value), 10);
    }
  });

  it("explains a random forest exactly: the trees' values averaged", () => {
    const file = train("random_forest", { numTrees: 6, maxDepth: 3 }, rows, "Churn");
    const model = file.model as unknown as ForestModel;
    const features = file.encoding.headers.length;
    const value = classShare(model.classes![1]);
    const sample = rows.filter((_, i) => i % 17 === 0).map((r) => encodeRecord(file.encoding, r));
    const { base, values, predictions } = forestShap(model.forest, sample, features, value);
    sample.forEach((row, i) => {
      const brute = new Array<number>(features).fill(0);
      for (const tree of model.forest) bruteForce(tree, row, features, value).forEach((v, j) => (brute[j] += v / model.forest.length));
      values[i].forEach((v, j) => expect(v).toBeCloseTo(brute[j], 10));
      expect(base + values[i].reduce((a, b) => a + b, 0)).toBeCloseTo(predictions[i], 10);
    });
  });

  it("explains a regression forest, and the prediction is the model's own", () => {
    const priceData = priceRows(100);
    const file = train("random_forest", { taskType: "regression", numTrees: 5, maxDepth: 3 }, priceData, "price");
    const model = file.model as unknown as ForestModel;
    const features = file.encoding.headers.length;
    const sample = priceData.filter((_, i) => i % 13 === 0).map((r) => encodeRecord(file.encoding, r));
    const { base, values, predictions } = forestShap(model.forest, sample, features, leafNumber);
    sample.forEach((row, i) => expect(base + values[i].reduce((a, b) => a + b, 0)).toBeCloseTo(predictions[i], 8));
    // The base value is the average of the trees' averages, close to the average price.
    const meanPrice = priceData.reduce((s, r) => s + Number(r.price), 0) / priceData.length;
    expect(Math.abs(base - meanPrice) / meanPrice).toBeLessThan(0.35);
  });
});
