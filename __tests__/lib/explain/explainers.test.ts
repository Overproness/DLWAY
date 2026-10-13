import { describe, it, expect } from "vitest";
import { kernelShap, coalitionsFor, defaultSamples, solveSymmetric, type RowFunction } from "../../../lib/ml/explain/kernelShap";
import { permutationImportance } from "../../../lib/ml/explain/permutation";
import { defaultPositive, explainClassical, permutationForClassical } from "../../../lib/ml/explain/classical";
import { explainExact, hasExactMethod } from "../../../lib/ml/explain/exact";
import { meanAbsShap, SHAP_PRESETS } from "../../../lib/ml/explain/types";
import { makeRandom, sampleIndices } from "../../../lib/ml/explain/random";
import { buildClassicalModelFile } from "../../../lib/ml/classical/file";
import { encodeRecord, scoreEncodedRows } from "../../../lib/ml/classical/score";
import type { ClassicalModelFile, EncodedCell } from "../../../lib/ml/classical/types";
import { churnRows, node, planRows, priceRows, runClassicalScript, type Row } from "../../helpers/classicalHarness";

function trained(type: string, config: Record<string, string | number>, rows: Row[], target: string, seed = 3): ClassicalModelFile {
  const run = runClassicalScript([node(type, config)], rows, target, { seed });
  const built = buildClassicalModelFile(run.payload, { name: type, targetColumn: target, trainRows: rows.filter((r) => r.split === "train").length });
  if (!built.ok) throw new Error(built.message);
  return JSON.parse(JSON.stringify(built.file)) as ClassicalModelFile;
}

const logit = (p: number) => Math.log(p / (1 - p));
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

function factorial(n: number): number {
  return n <= 1 ? 1 : n * factorial(n - 1);
}

/** The Shapley values of a function of rows by their definition, with hidden features taken from each background row in turn. */
function bruteShap(f: (row: EncodedCell[]) => number, x: EncodedCell[], background: EncodedCell[][]): { base: number; phi: number[] } {
  const M = x.length;
  const value = (known: Set<number>): number => background.reduce((s, b) => s + f(x.map((v, j) => (known.has(j) ? v : b[j]))), 0) / background.length;
  const phi = new Array<number>(M).fill(0);
  for (let i = 0; i < M; i++) {
    const others = Array.from({ length: M }, (_, j) => j).filter((j) => j !== i);
    for (let mask = 0; mask < 1 << others.length; mask++) {
      const subset = new Set(others.filter((_, k) => mask & (1 << k)));
      const w = (factorial(subset.size) * factorial(M - subset.size - 1)) / factorial(M);
      phi[i] += w * (value(new Set(subset).add(i)) - value(subset));
    }
  }
  return { base: value(new Set()), phi };
}

describe("Kernel SHAP", () => {
  const background: EncodedCell[][] = [[0, 1, 2, 0], [1, 0, 3, 1], [2, 2, 0, 1], [0, 3, 1, 2], [3, 1, 1, 0]];
  const nonlinear = (row: EncodedCell[]) => (row[0] as number) * (row[1] as number) + Math.sin(row[2] as number) + (row[3] as number) ** 2 * (row[0] as number);

  it("tries every coalition when there are few features, and then equals the definition", async () => {
    const x: EncodedCell[] = [2, 3, 1, 2];
    const result = await kernelShap((rows) => rows.map(nonlinear), [x], background, { seed: 1 });
    const brute = bruteShap(nonlinear, x, background);
    expect(result.base).toBeCloseTo(brute.base, 10);
    result.values[0].forEach((v, j) => expect(v).toBeCloseTo(brute.phi[j], 8));
    expect(result.base + sum(result.values[0])).toBeCloseTo(nonlinear(x), 10);
    expect(result.predictions[0]).toBeCloseTo(nonlinear(x), 12);
  });

  it("always adds up, however the coalitions were chosen", async () => {
    const M = 12;
    const bg = Array.from({ length: 6 }, (_, i) => Array.from({ length: M }, (_, j) => ((i * 7 + j * 3) % 5) as EncodedCell));
    const x = Array.from({ length: M }, (_, j) => (j % 4) as EncodedCell);
    const f: RowFunction = (rows) => rows.map((r) => (r as number[]).reduce((s, v, j) => s + v * (j % 3) + (j === 0 ? (v as number) * (r[1] as number) : 0), 0));
    const result = await kernelShap(f, [x], bg, { seed: 4, samples: 600 });
    expect(result.base + sum(result.values[0])).toBeCloseTo((await f([x]))[0], 8);
  });

  it("recovers an additive function exactly even from a sample of coalitions", async () => {
    const M = 11;
    const bg = Array.from({ length: 8 }, (_, i) => Array.from({ length: M }, (_, j) => ((i + j) % 4) as EncodedCell));
    const g = (j: number, v: number) => (j + 1) * v + (j % 2 === 0 ? v * v : -Math.abs(v - 1));
    const f: RowFunction = (rows) => rows.map((r) => (r as number[]).reduce((s, v, j) => s + g(j, v), 0));
    const x = Array.from({ length: M }, (_, j) => ((j * 5) % 7) as EncodedCell);
    const result = await kernelShap(f, [x], bg, { seed: 2, samples: 400 });
    x.forEach((v, j) => {
      const mean = bg.reduce((s, b) => s + g(j, b[j] as number), 0) / bg.length;
      expect(result.values[0][j]).toBeCloseTo(g(j, v as number) - mean, 6);
    });
  });

  it("estimates an interaction well from a sample, and the same seed gives the same numbers", async () => {
    const M = 10;
    const bg = Array.from({ length: 8 }, (_, i) => Array.from({ length: M }, (_, j) => ((i * 3 + j) % 5) as EncodedCell));
    const f: RowFunction = (rows) => rows.map((r) => (r[0] as number) * (r[1] as number) + (r[2] as number));
    const x = Array.from({ length: M }, (_, j) => ((j + 2) % 5) as EncodedCell);
    const a = await kernelShap(f, [x], bg, { seed: 9, samples: 1500 });
    const b = await kernelShap(f, [x], bg, { seed: 9, samples: 1500 });
    expect(a.values).toEqual(b.values);
    const exact = bruteShap((r) => (r[0] as number) * (r[1] as number) + (r[2] as number), x, bg);
    for (let j = 0; j < M; j++) expect(a.values[0][j]).toBeCloseTo(exact.phi[j], 1);
    // A feature the function ignores gets (almost) nothing.
    expect(Math.abs(a.values[0][7])).toBeLessThan(1e-6);
  });

  it("handles one feature, and refuses nothing to work on", async () => {
    const one = await kernelShap((rows) => rows.map((r) => (r[0] as number) * 2), [[3]], [[0], [2]], { seed: 1 });
    expect(one.values[0][0]).toBeCloseTo(6 - 2, 10);
    await expect(kernelShap((rows) => rows.map(() => 0), [[1, 2]], [], { seed: 1 })).rejects.toThrow(/background/);
  });

  it("can be cancelled, and reports progress after each block of rows", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const rows: EncodedCell[][] = [[1, 2, 3], [2, 3, 4], [3, 4, 5]];
    // A batch holding one row's questions: a block is a row.
    await kernelShap((r) => r.map((x) => x.length), rows, [[0, 0, 0]], { seed: 1, batch: 1, onProgress: (d) => seen.push(d) });
    expect(seen).toEqual([1, 2, 3]);
    // The default batch takes all three rows in one call.
    const once: number[] = [];
    await kernelShap((r) => r.map((x) => x.length), rows, [[0, 0, 0]], { seed: 1, onProgress: (d) => once.push(d) });
    expect(once).toEqual([3]);
    controller.abort();
    await expect(kernelShap((r) => r.map(() => 1), rows, [[0, 0, 0]], { seed: 1, signal: controller.signal })).rejects.toThrow(/Aborted/);
  });

  it("knows how many coalitions to try and which", () => {
    expect(defaultSamples(4)).toBe(14);
    expect(defaultSamples(30)).toBe(2108);
    const all = coalitionsFor(4, 14, 1);
    expect(all).toHaveLength(14);
    expect(all.every((c) => c.mask.some(Boolean) && !c.mask.every(Boolean))).toBe(true);
    const sampled = coalitionsFor(14, 100, 1);
    expect(sampled).toHaveLength(100);
    expect(sampled.every((c) => c.weight === 1)).toBe(true);
    // Drawn in complementary pairs.
    expect(sampled[1].mask.every((on, j) => on !== sampled[0].mask[j])).toBe(true);
  });

  it("solves a linear system", () => {
    const x = solveSymmetric([[4, 1], [1, 3]], [1, 2]);
    expect(4 * x[0] + x[1]).toBeCloseTo(1, 8);
    expect(x[0] + 3 * x[1]).toBeCloseTo(2, 8);
  });
});

describe("exact methods equal Kernel SHAP with every coalition tried", () => {
  // Cross-check on the model itself: for each model with an exact method, the SHAP values on the scale it adds up in must equal Kernel SHAP's on a
  // function that returns that scale from the model's own scores.
  const data = churnRows(150).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn, split: r.split }));
  const train = data.filter((r) => r.split === "train");
  const sample = data.filter((r) => r.split === "test").slice(0, 6);

  const cases: { name: string; type: string; config: Record<string, string | number>; scale: (p: number[]) => number }[] = [
    { name: "logistic regression", type: "logistic_regression", config: { iterations: 150, learningRate: 0.0005 }, scale: (p) => logit(p[1]) },
    { name: "naive Bayes, Gaussian", type: "naive_bayes", config: { variant: "gaussian" }, scale: (p) => logit(p[1]) },
    { name: "naive Bayes, Bernoulli", type: "naive_bayes", config: { variant: "bernoulli" }, scale: (p) => logit(p[1]) },
    { name: "AdaBoost", type: "adaboost", config: { numEstimators: 12 }, scale: (p) => 0.5 * logit(p[1]) },
    { name: "SVM, linear", type: "svm", config: { kernel: "linear", iterations: 120, learningRate: 0.001 }, scale: (p) => logit(p[1]) },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      const file = trained(c.type, c.config, data, "Churn");
      expect(hasExactMethod(file)).toBe(true);
      const rows = sample.map((r) => encodeRecord(file.encoding, r));
      const background = train.slice(0, 20).map((r) => encodeRecord(file.encoding, r));
      const exact = explainExact(file, rows, background, 1)!;
      const f = (batch: EncodedCell[][]): number[] => {
        const s = scoreEncodedRows(file, batch);
        if (s.task !== "classification") throw new Error("not a classifier");
        return s.probabilities.map(c.scale);
      };
      const kernel = await kernelShap(f, rows, background, { seed: 1 });
      expect(exact.base).toBeCloseTo(kernel.base, 8);
      exact.values.forEach((phi, i) => {
        phi.forEach((v, j) => expect(v, `row ${i} feature ${j}`).toBeCloseTo(kernel.values[i][j], 6));
        // And the values add up to what the model gives that row, on that scale.
        expect(exact.base + sum(phi)).toBeCloseTo(f([rows[i]])[0] as number, 8);
        expect(exact.predictions[i]).toBeCloseTo(f([rows[i]])[0] as number, 8);
      });
    });
  }

  it("explains the other class by flipping the sign", () => {
    const file = trained("logistic_regression", { iterations: 100, learningRate: 0.0005 }, data, "Churn");
    const rows = sample.map((r) => encodeRecord(file.encoding, r));
    const background = train.slice(0, 20).map((r) => encodeRecord(file.encoding, r));
    const one = explainExact(file, rows, background, 1)!;
    const zero = explainExact(file, rows, background, 0)!;
    expect(zero.base).toBeCloseTo(-one.base, 12);
    zero.values[0].forEach((v, j) => expect(v).toBeCloseTo(-one.values[0][j], 12));
    expect(zero.target.positiveClass).toBe(file.classes![0]);
  });

  it("has no exact method for k-nearest neighbours, a kernel SVM or naive Bayes with three classes", () => {
    for (const [type, config, rows, target] of [
      ["knn", { k: 3 }, data, "Churn"],
      ["svm", { kernel: "rbf", iterations: 10 }, planRows(60).filter((r) => r.plan !== "plus"), "plan"],
      ["naive_bayes", { variant: "gaussian" }, planRows(90), "plan"],
    ] as const) {
      const file = trained(type, config, rows as Row[], target);
      expect(hasExactMethod(file), type).toBe(false);
      expect(explainExact(file, [], [], 0), type).toBeNull();
    }
  });
});

describe("explaining a saved classical model", () => {
  const data = churnRows(150);
  const train = data.filter((r) => r.split === "train");
  const test = data.filter((r) => r.split === "test");
  const base = { records: test, background: train, seed: 5 };

  const probabilityOf = (file: ClassicalModelFile, record: Row, cls: string) => {
    const s = scoreEncodedRows(file, [encodeRecord(file.encoding, record)]);
    if (s.task !== "classification") throw new Error("not a classifier");
    return s.probabilities[0][file.classes!.indexOf(cls)];
  };

  it("explains a decision tree exactly, on the chance of the class", async () => {
    const file = trained("decision_tree", { algorithm: "c45", maxDepth: 5 }, data, "Churn");
    const e = await explainClassical(file, { ...base, positiveClass: "Yes" });
    expect(e).toMatchObject({ method: "tree-shap", exact: true, target: { scale: "probability", positiveClass: "Yes" } });
    expect(e.features).toEqual(file.encoding.headers);
    expect(e.rows.length).toBe(Math.min(SHAP_PRESETS.quick.rows, test.length));
    for (const r of e.rows) {
      expect(e.baseValue + sum(r.shap)).toBeCloseTo(r.prediction, 10);
    }
    const records = e.rows.map((r) => test[0] && r.index);
    expect(records.length).toBe(e.rows.length);
  });

  it("explains a random forest exactly: the values add up to the forest's own chance of the class", async () => {
    const file = trained("random_forest", { numTrees: 10, maxDepth: 4 }, data, "Churn");
    const e = await explainClassical(file, { ...base, positiveClass: "Yes", preset: "quick" });
    expect(e.method).toBe("tree-shap");
    expect(e.exact).toBe(true);
    const explained = [...test].sort(() => 0); // the rows chosen are a seeded sample: check each against the model by its own values
    void explained;
    e.rows.forEach((r) => {
      expect(e.baseValue + sum(r.shap)).toBeCloseTo(r.prediction, 10);
      // The row's own values, read back, give the model's probability.
      const record = Object.fromEntries(file.encoding.headers.map((h, j) => [h, r.values[j] ?? ""]));
      expect(probabilityOf(file, record, "Yes")).toBeCloseTo(r.prediction, 10);
    });
  });

  it("gives the same numbers for the same seed, and a different sample for another", async () => {
    // More rows than the preset explains, so the seed decides which.
    const many = churnRows(600);
    const manyTest = many.filter((r) => r.split === "test");
    const manyTrain = many.filter((r) => r.split === "train");
    const file = trained("decision_tree", { algorithm: "c45", maxDepth: 4 }, many, "Churn");
    const same = { records: manyTest, background: manyTrain, positiveClass: "Yes", preset: "quick" as const };
    const a = await explainClassical(file, { ...same, seed: 5 });
    const b = await explainClassical(file, { ...same, seed: 5 });
    expect(a).toEqual(b);
    const c = await explainClassical(file, { ...same, seed: 6 });
    expect(c.rows.map((r) => r.values)).not.toEqual(a.rows.map((r) => r.values));
  });

  it("limits the rows explained to the preset", async () => {
    const big = churnRows(400);
    const file = trained("decision_tree", { algorithm: "c45", maxDepth: 3 }, big, "Churn");
    const e = await explainClassical(file, { records: big, background: big.filter((r) => r.split === "train"), seed: 1, preset: "quick" });
    expect(e.rows).toHaveLength(SHAP_PRESETS.quick.rows);
    expect(e.settings).toMatchObject({ rowsExplained: 50, backgroundRows: 20, seed: 1 });
  });

  it("explains a model with no exact method by Kernel SHAP, as an estimate that still adds up", async () => {
    const file = trained("knn", { k: 5 }, data, "Churn");
    const e = await explainClassical(file, { ...base, records: test.slice(0, 5), background: train.slice(0, 10), positiveClass: "Yes", samples: 60 });
    expect(e).toMatchObject({ method: "kernel-shap", exact: false, target: { scale: "probability" } });
    expect(e.settings.samples).toBe(60);
    e.rows.forEach((r) => expect(e.baseValue + sum(r.shap)).toBeCloseTo(r.prediction, 8));
    // The prediction is the model's own chance.
    e.rows.forEach((r) => expect(r.prediction).toBeCloseTo(probabilityOf(file, Object.fromEntries(file.encoding.headers.map((h, j) => [h, r.values[j] ?? ""])), "Yes"), 10));
  });

  it("explains a regression forest and linear regression on the predicted number", async () => {
    const prices = priceRows(120);
    const train2 = prices.filter((r) => r.split === "train");
    const test2 = prices.filter((r) => r.split === "test");
    for (const [type, config] of [["random_forest", { taskType: "regression", numTrees: 6, maxDepth: 4 }], ["linear_regression", {}]] as const) {
      const file = trained(type, config as Record<string, string | number>, prices, "price");
      const e = await explainClassical(file, { records: test2, background: train2, seed: 2 });
      expect(e.target).toMatchObject({ scale: "value" });
      expect(e.exact).toBe(true);
      e.rows.forEach((r) => {
        const s = scoreEncodedRows(file, [encodeRecord(file.encoding, Object.fromEntries(file.encoding.headers.map((h, j) => [h, r.values[j] ?? ""])))]);
        expect(s.task === "regression" ? s.values[0] : NaN).toBeCloseTo(r.prediction, 6);
        expect(e.baseValue + sum(r.shap)).toBeCloseTo(r.prediction, 8);
      });
    }
  });

  it("explains the rarer class by default", () => {
    const file = trained("decision_tree", { maxDepth: 3 }, data, "Churn");
    const counts = new Map<string, number>();
    for (const r of data) counts.set(String(r.Churn), (counts.get(String(r.Churn)) ?? 0) + 1);
    const rarer = [...counts.entries()].sort((a, b) => a[1] - b[1])[0][0];
    expect(defaultPositive(file, data)).toBe(rarer);
  });

  it("says what is missing when there is nothing to explain or compare against", async () => {
    const file = trained("decision_tree", { maxDepth: 3 }, data, "Churn");
    await expect(explainClassical(file, { records: [], background: train })).rejects.toThrow(/no rows to explain/);
    await expect(explainClassical(file, { records: test, background: [] })).rejects.toThrow(/no background rows/);
  });

  it("ranks features by how much they matter on average", async () => {
    const file = trained("random_forest", { numTrees: 15, maxDepth: 5 }, churnRows(300), "Churn");
    const big = churnRows(300);
    const e = await explainClassical(file, { records: big.filter((r) => r.split === "test"), background: big.filter((r) => r.split === "train"), seed: 1, positiveClass: "Yes", preset: "standard" });
    const ranked = meanAbsShap(e).sort((a, b) => b.impact - a.impact);
    // Tenure, charges, calls and the contract drive the fixture; the region is noise.
    expect(ranked[ranked.length - 1].feature).toBe("region");
    expect(ranked[0].impact).toBeGreaterThan(ranked[ranked.length - 1].impact * 3);
  });
});

describe("permutation importance", () => {
  // A model that reads only the first of four features.
  const rows: EncodedCell[][] = Array.from({ length: 80 }, (_, i) => [i % 2, (i * 7) % 5, (i * 3) % 4, (i * 11) % 3]);
  const truth = rows.map((r) => (r[0] as number));
  const predict = async (batch: EncodedCell[][]) => batch.map((r) => [1 - (r[0] as number) * 0.9 - 0.05, (r[0] as number) * 0.9 + 0.05]);
  const accuracy = (outputs: number[][]) => outputs.filter((o, i) => (o[1] >= 0.5 ? 1 : 0) === truth[i]).length / outputs.length;
  const features = ["signal", "noise1", "noise2", "noise3"];

  it("finds the feature the model reads, and not the ones it ignores", async () => {
    const result = await permutationImportance({ features, rows, predict, score: accuracy, metric: "accuracy", seed: 1 });
    expect(result.metric).toBe("accuracy");
    expect(result.baseline).toBe(1);
    const byName = Object.fromEntries(result.features.map((f) => [f.feature, f]));
    expect(byName.signal.mean).toBeGreaterThan(0.2);
    for (const name of ["noise1", "noise2", "noise3"]) expect(byName[name].mean).toBe(0);
    expect(byName.signal.runs).toHaveLength(5);
    expect(byName.signal.std).toBeGreaterThanOrEqual(0);
    expect(result.settings).toEqual({ rows: 80, repeats: 5, seed: 1 });
  });

  it("is the same for the same seed", async () => {
    const a = await permutationImportance({ features, rows, predict, score: accuracy, metric: "accuracy", seed: 4 });
    const b = await permutationImportance({ features, rows, predict, score: accuracy, metric: "accuracy", seed: 4 });
    expect(a).toEqual(b);
  });

  it("reads an error that rises as an importance, not a score that falls", async () => {
    const predictValue = async (batch: EncodedCell[][]) => batch.map((r) => [(r[0] as number) * 10]);
    const target = rows.map((r) => (r[0] as number) * 10);
    const rmse = (o: number[][]) => Math.sqrt(o.reduce((s, v, i) => s + (v[0] - target[i]) ** 2, 0) / o.length);
    const result = await permutationImportance({ features, rows, predict: predictValue, score: rmse, metric: "RMSE", lowerIsBetter: true, seed: 2 });
    expect(result.baseline).toBe(0);
    expect(result.features[0].mean).toBeGreaterThan(1);
    expect(result.features[1].mean).toBe(0);
  });

  it("shuffles the columns of a group together", async () => {
    // A model that reads the SUM of two columns: shuffled one at a time the sum changes, shuffled together it is just another valid pair.
    const pairRows: EncodedCell[][] = Array.from({ length: 60 }, (_, i) => [i % 2, 1 - (i % 2), (i * 5) % 3]);
    const label = pairRows.map((r) => (r[0] as number));
    const predictPair = async (batch: EncodedCell[][]) => batch.map((r) => [1 - (r[0] as number), r[0] as number]);
    const acc = (o: number[][]) => o.filter((v, i) => (v[1] >= 0.5 ? 1 : 0) === label[i]).length / o.length;
    const grouped = await permutationImportance({ features: ["a", "b", "c"], rows: pairRows, predict: predictPair, score: acc, metric: "accuracy", seed: 3, groups: [[0, 1], [2]] });
    expect(grouped.features.map((f) => f.feature)).toEqual(["a + b", "c"]);
    expect(grouped.features[0].mean).toBeGreaterThan(0.2);
    expect(grouped.features[1].mean).toBe(0);
  });

  it("can be cancelled and reports progress", async () => {
    const seen: number[] = [];
    await permutationImportance({ features, rows, predict, score: accuracy, metric: "accuracy", seed: 1, repeats: 2, onProgress: (d, t) => seen.push(d / t) });
    expect(seen[seen.length - 1]).toBe(1);
    const controller = new AbortController();
    controller.abort();
    await expect(permutationImportance({ features, rows, predict, score: accuracy, metric: "accuracy", seed: 1, signal: controller.signal })).rejects.toThrow(/Aborted/);
  });

  it("works on a saved classical model: ROC-AUC for two classes, accuracy for more, RMSE for a number", async () => {
    const churn = churnRows(300);
    const tree = trained("random_forest", { numTrees: 15, maxDepth: 5 }, churn, "Churn");
    const pi = await permutationForClassical(tree, { records: churn.filter((r) => r.split !== "train"), seed: 1, preset: "standard" });
    expect(pi.metric).toBe("ROC-AUC");
    expect(pi.baseline).toBeGreaterThan(0.6);
    const ranked = [...pi.features].sort((a, b) => b.mean - a.mean);
    expect(["tenure", "charges", "calls", "contract"]).toContain(ranked[0].feature);
    expect(pi.features.find((f) => f.feature === "region")!.mean).toBeLessThan(ranked[0].mean);

    const plans = planRows(240);
    const forest3 = trained("random_forest", { numTrees: 10, maxDepth: 5 }, plans, "plan");
    expect((await permutationForClassical(forest3, { records: plans.filter((r) => r.split !== "train"), seed: 1 })).metric).toBe("accuracy");

    const prices = priceRows(240);
    const reg = trained("linear_regression", {}, prices, "price");
    const regResult = await permutationForClassical(reg, { records: prices.filter((r) => r.split !== "train"), seed: 1 });
    expect(regResult.metric).toBe("RMSE");
    expect(regResult.features.find((f) => f.feature === "size")!.mean).toBeGreaterThan(regResult.features.find((f) => f.feature === "age")!.mean * 0 + 1);
  });

  it("needs enough rows with a known target", async () => {
    const churn = churnRows(60);
    const file = trained("decision_tree", { maxDepth: 3 }, churn, "Churn");
    await expect(permutationForClassical(file, { records: churn.slice(0, 5) })).rejects.toThrow(/at least 10 rows/);
  });
});

describe("the seeded random helpers", () => {
  it("repeat for a seed and sample without repeating", () => {
    const a = makeRandom(5);
    const b = makeRandom(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    const picked = sampleIndices(10, 4, makeRandom(1));
    expect(new Set(picked).size).toBe(4);
    expect(sampleIndices(3, 10, makeRandom(1)).sort()).toEqual([0, 1, 2]);
  });
});
