// P10 Stage F (tuning & explainability), Stage G (deployment & lifecycle) and Stage H (deep learning and AI building blocks). Real searches run over the classical models, real SHAP and permutation importances are computed
// for a model trained on the churn table (fixtures/mlData.ts), and the lifecycle pieces that can run without a browser are run; those that need a browser, a service or a person are listed as audited.
import "fake-indexeddb/auto";
import { afterEach, beforeAll, beforeEach, describe, expect } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { runOnFrame, step, pipelineOf } from "./harness/recipe";
import { audited, near, ok, outOfScope } from "./harness/parity";
import { churnFrame, rowsOf } from "./fixtures/mlData";
import { churnRows, node, runClassicalScript, type Row as HarnessRow } from "../helpers/classicalHarness";
import { fromOnnx, onnxRefusal, toOnnx } from "../../lib/ml/classical/onnx";
import { fromPmml, toPmml } from "../../lib/ml/classical/pmml";
import { readOp, runOnnx } from "../helpers/onnxInterpreter";
import { promote, slotHistory, championOf, stageOf } from "../../lib/ml/champion";
import { STEP_PALETTE } from "../../lib/pipelines/operations/stepPalette";
import { operationLabel } from "../../lib/pipelines/operations/operationInfo";
import { buildClassicalModelFile, isClassicalModelFile } from "../../lib/ml/classical/file";
import { scoreClassicalRecords } from "../../lib/ml/classical/score";
import { inProcessWorkerFactory } from "../../lib/ml/tune/classicalWorker";
import { bestPatch, runClassicalTune, type ClassicalTuneJob } from "../../lib/ml/tune/run";
import { prepareTrialData } from "../../lib/ml/tune/data";
import { counterfactualsForClassical, explainClassical, limeForClassical, permutationForClassical } from "../../lib/ml/explain/classical";
import { meanAbsShap } from "../../lib/ml/explain/types";
import { partialDependence } from "../../lib/ml/explain/partialDependence";
import { encodeRecord, scoreEncodedRows } from "../../lib/ml/classical/score";
import { fairnessReport } from "../../lib/ml/evaluation";
import { buildModelCard } from "../../lib/ml/modelCard";
import { rocAuc } from "../../lib/ml/scoreMetrics";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import type { ClassicalModelFile, EncodedCell } from "../../lib/ml/classical/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

type Row = Record<string, string | number>;
const NUMERIC = ["tenure_days", "recency_days", "frequency", "monetary", "return_rate", "complaints"];
let rows: Row[];
let logistic: ClassicalModelFile;
let forest: ClassicalModelFile;
let test: Row[];
let train: Row[];

function trainModel(type: string, config: Record<string, string | number>, data: Row[]): ClassicalModelFile {
  const run = runClassicalScript([node(type, config)], data, "churn");
  const built = buildClassicalModelFile(run.payload, { name: type, targetColumn: "churn", trainRows: data.filter((r) => r.split === "train").length });
  if (!built.ok) throw new Error(built.message);
  return JSON.parse(JSON.stringify(built.file)) as ClassicalModelFile;
}

beforeAll(async () => {
  const base = churnFrame({ n: 3000 });
  const split = (await runOnFrame(base, [step("row-split", { mode: "stratified", column: "churned", trainPercent: 60, valPercent: 20, testPercent: 20, seed: 42 })])).df;
  const scaled = (await PipelineRunner.fitTransform(pipelineOf([step("z-score-standardization", { columns: NUMERIC })]), split, { strict: true })).df;
  rows = rowsOf(scaled).map((r) => ({ tenure_days: r.tenure_days, recency_days: r.recency_days, frequency: r.frequency, monetary: r.monetary, return_rate: r.return_rate, complaints: r.complaints, region: r.region, segment: r.segment, churn: r.churned === 1 ? "Yes" : "No", split: r.split }));
  train = rows.filter((r) => r.split === "train");
  test = rows.filter((r) => r.split === "test");
  logistic = trainModel("logistic_regression", { learningRate: 0.1, iterations: 400 }, rows);
  forest = trainModel("random_forest", { numTrees: 20, maxDepth: 5 }, rows);
}, 120_000);

const tuneData = churnRows(240);
const tuneDataset = { name: "churn", headers: Object.keys(tuneData[0]), records: tuneData as HarnessRow[] };
const job = (over: Partial<ClassicalTuneJob> = {}): ClassicalTuneJob => ({
  projectId: "proj-p10",
  nodes: [node("knn", { k: 5 })],
  target: "Churn",
  dataset: tuneDataset,
  method: "random",
  metric: "roc_auc",
  maxTrials: 6,
  plan: { kind: "validation" },
  seed: 5,
  concurrency: 2,
  workerFactory: inProcessWorkerFactory,
  keep: false,
  ...over,
});

describe("P10 Stage B (continued) — cross-validation", () => {
  ok("P10.S022", "k-fold cross-validation: 10 folds that each hold the 12% positive rate, every row scored exactly once, and a group kept together", () => {
    const records = rowsOf(churnFrame({ n: 1000 })).map((r) => ({ ...r, split: "train" }));
    const data = prepareTrialData({ records, headers: Object.keys(records[0]), target: "churned", regression: false, seed: 42, plan: { kind: "folds", folds: 10 } });
    expect(data.fits).toHaveLength(10);
    // Each fold's validation part: about a tenth of the rows, with the positive rate of the whole (120 of 1000).
    for (const fit of data.fits) {
      const validation = fit.records.slice(fit.trainRows);
      expect(validation.length).toBe(100);
      near(validation.filter((r) => r.churned === 1).length / validation.length, 0.12, 0.011);
    }
    const scoredOnce = data.fits.flatMap((f) => f.records.slice(f.trainRows).map((r) => r.cust_id));
    expect(new Set(scoredOnce).size).toBe(1000);
    // A customer with several rows lands in one fold.
    const many = records.map((r, i) => ({ ...r, group: `G${i % 50}` }));
    const grouped = prepareTrialData({ records: many, headers: Object.keys(many[0]), target: "churned", regression: false, seed: 42, plan: { kind: "folds", folds: 5 }, groupColumn: "group" });
    const foldOf = new Map<string, number>();
    grouped.fits.forEach((f, k) => f.records.slice(f.trainRows).forEach((r) => foldOf.set(String(r.group), (foldOf.get(String(r.group)) ?? k) === k ? k : -1)));
    expect([...foldOf.values()].every((k) => k >= 0)).toBe(true);
    expect(data.description).toMatch(/10-fold/);
  });
  ok("P10.S022b", "Leave-one-out cross-validation, and a per-fold metrics table: each fold's score, the mean and spread, the score of all folds' predictions together, and one model per row held out in turn", async () => {
    const kfold = await runClassicalTune(job({ plan: { kind: "folds", folds: 5 }, maxTrials: 3 }));
    const cv = kfold.crossValidation!;
    expect(cv.leaveOneOut).toBe(false);
    expect(cv.folds).toHaveLength(5);
    expect(cv.folds.map((x) => x.fold)).toEqual([1, 2, 3, 4, 5]);
    for (const fold of cv.folds) {
      expect(fold.trainRows).toBeGreaterThan(100);
      expect(fold.validationRows).toBeGreaterThan(30);
      expect(fold.score).toBeGreaterThan(0.3);
      expect(fold.score).toBeLessThanOrEqual(1);
    }
    near(cv.mean!, cv.folds.reduce((s, x) => s + (x.score as number), 0) / 5, 1e-12);
    expect(cv.sd).toBeGreaterThan(0);
    expect(cv.pooled).toBeGreaterThan(0.5);
    // The search's own score for those settings is the mean of the same folds.
    near(kfold.best!.value, Math.max(...kfold.trials.map((t) => t.value as number)), 1e-12);
    // Leave-one-out: one fit for every row of the train and validation rows, scored on the one it left out, and pooled into a single score.
    const loo = await runClassicalTune(job({ plan: { kind: "leave-one-out" }, maxTrials: 3, stopEarly: "off" }));
    const rowsLeftOut = loo.crossValidation!;
    expect(rowsLeftOut.leaveOneOut).toBe(true);
    expect(rowsLeftOut.folds.length).toBeGreaterThan(150);
    expect(rowsLeftOut.folds.every((x) => x.validationRows === 1 && (x.score === 0 || x.score === 1))).toBe(true);
    expect(rowsLeftOut.pooled).toBeGreaterThan(0.5);
    expect(loo.validation).toMatch(/leave-one-out/);
    near(loo.best!.value, Math.max(...loo.trials.map((t) => t.value as number)), 1e-12);
    // Too many rows for one model each is refused, with the way out.
    const many = churnRows(700).map((r) => ({ ...r, split: "train" })) as HarnessRow[];
    await expect(runClassicalTune(job({ plan: { kind: "leave-one-out" }, dataset: { name: "big", headers: Object.keys(many[0]), records: many } }))).rejects.toThrow(/too many to search with.*k-fold/);
  }, { timeout: 180_000 });
});

describe("P10 Stage F — tuning & explainability", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  ok("P10.S110", "Hyperparameter search: grid, random and Bayesian (TPE) each run, keep the best settings as a table, and the best trial is at least the model's own score", async () => {
    for (const method of ["grid", "random", "tpe"] as const) {
      const study = await runClassicalTune(job({ method, maxTrials: method === "grid" ? 8 : 12 }));
      expect(study.status, method).toBe("done");
      expect(study.trials.length, method).toBeGreaterThan(3);
      expect(study.best?.value, method).toBe(Math.max(...study.trials.map((t) => t.value as number)));
      expect(study.best!.value as number, method).toBeGreaterThanOrEqual(study.baseline!.value as number - 1e-12);
      expect(Object.keys(bestPatch(study) ?? {}).sort(), method).toEqual(expect.arrayContaining(["k"]));
      expect(study.trials.every((t) => t.params.k !== undefined), method).toBe(true);
    }
  }, { timeout: 120_000 });
  ok("P10.S110b", "Hill climbing, simulated annealing and a genetic search tune a real model the same way: each keeps the best settings and is at least the model's own score", async () => {
    for (const method of ["hill-climb", "annealing", "genetic"] as const) {
      const study = await runClassicalTune(job({ method, maxTrials: 12 }));
      expect(study.status, method).toBe("done");
      expect(study.trials.length, method).toBeGreaterThan(3);
      expect(study.method, method).toBe(method);
      expect(study.best?.value, method).toBe(Math.max(...study.trials.map((t) => t.value as number)));
      expect(study.best!.value as number, method).toBeGreaterThanOrEqual((study.baseline!.value as number) - 1e-12);
      expect(Object.keys(bestPatch(study) ?? {}), method).toEqual(expect.arrayContaining(["k"]));
    }
  }, { timeout: 120_000 });

  ok("P10.S111", "Early stopping of a search: patience ends it once the score has stopped improving, and a trial that is clearly behind is stopped early (successive halving)", async () => {
    const patient = await runClassicalTune(job({ method: "random", maxTrials: 40, patience: 3 }));
    expect(patient.trials.length).toBeLessThan(40);
    expect(patient.stopped).toBe("no-improvement");
    const halving = await runClassicalTune(job({ method: "random", maxTrials: 14, stopEarly: "halving" }));
    expect(halving.trials.some((t) => t.state === "pruned")).toBe(true);
  }, { timeout: 120_000 });

  ok("P10.S112", "Global feature importance: permutation importance on rows the model did not train on puts recency first (the cause of the label), and complaints and frequency above the noise columns", async () => {
    const result = await permutationForClassical(logistic, { records: test, repeats: 3, seed: 7, positiveClass: "Yes" });
    expect(result.metric).toBe("ROC-AUC");
    const ranked = [...result.features].sort((a, b) => b.mean - a.mean).map((f) => f.feature);
    expect(ranked[0]).toBe("recency_days");
    expect(ranked.indexOf("complaints")).toBeLessThan(ranked.indexOf("region"));
    expect(ranked.indexOf("frequency")).toBeLessThan(ranked.indexOf("segment"));
    // The drop is the baseline minus the score with the column shuffled, so the most important column has a clearly positive drop.
    expect(result.features.find((f) => f.feature === "recency_days")!.mean).toBeGreaterThan(0.05);
  }, { timeout: 120_000 });

  ok("P10.S113", "Local explanation (SHAP): for one customer the values add up to the model's probability, and the three biggest reasons are named — recency, frequency or complaints for a likely churner", async () => {
    const explanation = await explainClassical(logistic, { records: test, background: train.slice(0, 200), positiveClass: "Yes", rowsAt: [0, 1, 2, 3, 4, 5, 6, 7], seed: 1 });
    expect(explanation.exact).toBe(true);
    for (const r of explanation.rows) near(explanation.baseValue + r.shap.reduce((s, v) => s + v, 0), r.prediction, 1e-8);
    // The customer the model is surest will leave, among the eight explained.
    const likely = [...explanation.rows].sort((a, b) => b.prediction - a.prediction)[0];
    const reasons = explanation.features.map((f, j) => ({ f, v: likely.shap[j] })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 3).map((x) => x.f);
    expect(reasons).toHaveLength(3);
    expect(reasons.some((r) => ["recency_days", "frequency", "complaints"].includes(r))).toBe(true);
    // A forest gets exact tree SHAP; the most important feature on average is recency.
    const treeExplanation = await explainClassical(forest, { records: test, background: train.slice(0, 200), positiveClass: "Yes", rowsAt: Array.from({ length: 30 }, (_, i) => i), seed: 1 });
    expect(treeExplanation.method).toBe("tree-shap");
    expect([...meanAbsShap(treeExplanation)].sort((a, b) => b.impact - a.impact)[0].feature).toBe("recency_days");
  }, { timeout: 120_000 });
  ok("P10.S113b", "LIME and counterfactual explanations: the local surrogate has the signs and order of the model's own weights, and the counterfactuals are the smallest changes that really flip the model's answer", () => {
    // A customer the model gives about a 30% chance of leaving: close enough to the line that a few changes can cross it.
    const chanceOf = (r: Row): number => {
      const s = scoreClassicalRecords(logistic, [r]);
      if (s.task !== "classification") throw new Error("not a classifier");
      return s.probabilities[0][s.classes.indexOf("Yes")];
    };
    const customer = test.find((r) => chanceOf(r) > 0.25 && chanceOf(r) < 0.42)!;
    expect(customer).toBeDefined();
    const background = train.slice(0, 600);
    const lime = limeForClassical(logistic, { record: customer, background, positiveClass: "Yes", samples: 1500, seed: 3 });
    const weightOf = (name: string): number => lime.result.weights[lime.features.indexOf(name)].weight;
    // Signs of the cause: recency up, complaints up and the return rate up raise the chance; frequency up lowers it.
    expect(weightOf("recency_days")).toBeGreaterThan(0);
    expect(weightOf("complaints")).toBeGreaterThan(0);
    expect(weightOf("frequency")).toBeLessThan(0);
    // The two columns that are not causes (text categories the model reads as 0) have next to no weight beside recency.
    expect(Math.abs(weightOf("region"))).toBeLessThan(Math.abs(weightOf("recency_days")) / 4);
    expect(Math.abs(weightOf("recency_days"))).toBe(Math.max(...lime.result.weights.map((w) => Math.abs(w.weight))));
    // A straight line describes a logistic model well near one row (the answer is a curve of the line, so not perfectly), and the surrogate agrees with the model about it.
    expect(lime.result.r2).toBeGreaterThan(0.75);
    near(lime.result.prediction, chanceOf(customer), 1e-12);
    expect(Math.abs(lime.result.surrogate - lime.result.prediction)).toBeLessThan(0.08);
    expect(limeForClassical(logistic, { record: customer, background, positiveClass: "Yes", samples: 1500, seed: 3 }).result.weights).toEqual(lime.result.weights);
    // Counterfactuals: what would take the chance of leaving to 50%?
    const cf = counterfactualsForClassical(logistic, { record: customer, background, positiveClass: "Yes", threshold: 0.5, maxChanges: 3, count: 3 });
    near(cf.original, chanceOf(customer), 1e-12);
    expect(cf.found.length).toBeGreaterThanOrEqual(1);
    for (const c of cf.found) {
      expect(c.changes.length).toBeLessThanOrEqual(3);
      // Really flips: apply the changes to the record and ask the model.
      const changed: Row = { ...customer };
      for (const x of c.changes) changed[cf.features[x.feature]] = x.to as string | number;
      expect(chanceOf(changed)).toBeGreaterThanOrEqual(0.5);
      near(chanceOf(changed), c.probability, 1e-9);
      // Only changes in the direction of the cause.
      for (const x of c.changes) {
        const name = cf.features[x.feature];
        const up = (x.to as number) > (x.from as number);
        if (name === "recency_days" || name === "complaints" || name === "return_rate") expect(up, name).toBe(true);
        else if (name === "frequency") expect(up, name).toBe(false);
      }
      expect(c.changeText[0]).toMatch(/→/);
    }
    // The smallest first.
    expect(cf.found[0].changes.length).toBeLessThanOrEqual(cf.found[cf.found.length - 1].changes.length);
    // Restricted to features the model ignores, nothing can change the answer; a customer already over the line needs no change.
    expect(counterfactualsForClassical(logistic, { record: customer, background, positiveClass: "Yes", mutable: ["region", "segment"] }).found).toEqual([]);
    const leaving = test.find((r) => chanceOf(r) > 0.7)!;
    expect(counterfactualsForClassical(logistic, { record: leaving, background, positiveClass: "Yes" }).found).toEqual([]);
    // Regression models have no class to flip.
    expect(() => counterfactualsForClassical({ ...logistic, task: "regression" }, { record: customer, background })).toThrow(/predicts a number/);
  });

  ok("P10.S114", "Partial dependence and ICE: the churn probability rises with recency (a logistic model) and falls with frequency; each row has its own line", async () => {
    const records = test.slice(0, 200);
    const encoded = records.map((r) => encodeRecord(logistic.encoding, r));
    const predict = (batch: EncodedCell[][]): number[] => {
      const scores = scoreEncodedRows(logistic, batch);
      if (scores.task !== "classification") throw new Error("not a classifier");
      return scores.probabilities.map((p) => p[scores.classes.indexOf("Yes")]);
    };
    const recency = await partialDependence({ features: logistic.encoding.headers, rows: encoded, predict, feature: "recency_days", points: 8, ice: true });
    expect(recency.grid).toHaveLength(8);
    expect(recency.average.every((v, i) => i === 0 || v >= recency.average[i - 1] - 1e-12)).toBe(true);
    expect(recency.ice).toHaveLength(200);
    // The mean of the ICE lines is the partial dependence curve.
    recency.average.forEach((v, g) => near(v, (recency.ice as number[][]).reduce((s, line) => s + line[g], 0) / 200, 1e-12));
    // At the first grid value every row is scored with that value: the definition, checked row by row.
    const g0 = recency.grid[0] as number;
    const again = scoreClassicalRecords(logistic, records.map((r) => ({ ...r, recency_days: g0 })));
    if (again.task !== "classification") throw new Error("not a classifier");
    near(recency.average[0], again.probabilities.reduce((s, p) => s + p[again.classes.indexOf("Yes")], 0) / 200, 1e-12);
    const frequency = await partialDependence({ features: logistic.encoding.headers, rows: encoded, predict, feature: "frequency", points: 6 });
    expect(frequency.average[frequency.average.length - 1]).toBeLessThan(frequency.average[0]);
    const region = await partialDependence({ features: forest.encoding.headers, rows: records.map((r) => encodeRecord(forest.encoding, r)), predict: (b) => {
      const s = scoreEncodedRows(forest, b);
      if (s.task !== "classification") throw new Error("not a classifier");
      return s.probabilities.map((p) => p[s.classes.indexOf("Yes")]);
    }, feature: "region" });
    expect(region.grid).toEqual(["Asia", "East", "Europe", "West"]);
  }, { timeout: 120_000 });

  ok("P10.S115", "Fairness by group: selection rate, recall and false-alarm rate per region, the demographic-parity gap, the four-fifths ratio and equalized odds", () => {
    // 100 customers in A (40 positive) and 100 in B (20 positive). The model calls 30 of A positive (25 right) and 10 of B (6 right).
    const group: string[] = [];
    const actual: boolean[] = [];
    const predicted: boolean[] = [];
    const add = (g: string, n: number, a: boolean, p: boolean): void => {
      for (let i = 0; i < n; i++) {
        group.push(g);
        actual.push(a);
        predicted.push(p);
      }
    };
    add("A", 25, true, true);
    add("A", 15, true, false);
    add("A", 5, false, true);
    add("A", 55, false, false);
    add("B", 6, true, true);
    add("B", 14, true, false);
    add("B", 4, false, true);
    add("B", 76, false, false);
    const report = fairnessReport(group, actual, predicted);
    const a = report.groups[0];
    const b = report.groups[1];
    near(a.selectionRate, 0.3, 1e-12);
    near(b.selectionRate, 0.1, 1e-12);
    near(a.truePositiveRate as number, 25 / 40, 1e-12);
    near(b.truePositiveRate as number, 6 / 20, 1e-12);
    near(a.falsePositiveRate as number, 5 / 60, 1e-12);
    near(b.falsePositiveRate as number, 4 / 80, 1e-12);
    near(report.demographicParityDifference, 0.2, 1e-12);
    near(report.disparateImpactRatio as number, 1 / 3, 1e-12);
    near(report.equalOpportunityDifference as number, 25 / 40 - 6 / 20, 1e-12);
    near(report.equalizedOddsDifference as number, 25 / 40 - 6 / 20, 1e-12);
    // On the model: the same report by region from the logistic model's calls.
    const scores = scoreClassicalRecords(logistic, test);
    if (scores.task !== "classification") throw new Error("not a classifier");
    const yes = scores.classes.indexOf("Yes");
    const byRegion = fairnessReport(test.map((r) => String(r.region)), test.map((r) => r.churn === "Yes"), scores.probabilities.map((p) => p[yes] >= 0.3));
    expect(byRegion.groups.map((g) => g.group)).toEqual(["Asia", "East", "Europe", "West"]);
    expect(byRegion.groups.reduce((s, g) => s + g.rows, 0)).toBe(test.length);
  });

  ok("P10.S116", "Surrogate decision tree: a shallow tree trained on a forest's own predictions reads the forest's logic and agrees with it on most rows", () => {
    const forestScores = scoreClassicalRecords(forest, rows);
    if (forestScores.task !== "classification") throw new Error("not a classifier");
    const surrogateRows = rows.map((r, i) => ({ ...r, churn: forestScores.classes[forestScores.predicted[i]] }));
    const tree = trainModel("decision_tree", { algorithm: "c45", criterion: "gini", maxDepth: 3, pruning: "off" }, surrogateRows);
    const treeScores = scoreClassicalRecords(tree, test);
    if (treeScores.task !== "classification") throw new Error("not a classifier");
    const agree = test.filter((_, i) => treeScores.classes[treeScores.predicted[i]] === forestScores.classes[forestScores.predicted[rows.indexOf(test[i])]]).length / test.length;
    expect(agree).toBeGreaterThan(0.85);
    const top = [...(tree.featureImportance ?? [])].sort((a, b) => b.importance - a.importance)[0];
    expect(top?.feature).toBe("recency_days");
  }, { timeout: 120_000 });
});

describe("P10 Stage G — deployment & lifecycle", () => {
  ok("P10.S130", "Predictor: a saved model applied to new rows gives the class and a probability for each class, the same every time", () => {
    const fresh = test.slice(0, 5).map((r) => ({ ...r }));
    const a = scoreClassicalRecords(forest, fresh);
    const b = scoreClassicalRecords(forest, fresh);
    expect(a).toEqual(b);
    if (a.task !== "classification") throw new Error("not a classifier");
    expect(a.classes).toEqual(["No", "Yes"]);
    a.probabilities.forEach((p) => near(p.reduce((s, v) => s + v, 0), 1, 1e-12));
    // The same model scores a row that arrives as text from a file (numbers as text, a blank cell).
    const asText = scoreClassicalRecords(logistic, [{ ...fresh[0], recency_days: String(fresh[0].recency_days), region: "" }]);
    expect(asText.task).toBe("classification");
  });

  ok("P10.S131", "Save and load a model: the file is plain JSON, comes back as a valid model and gives the same predictions after the round trip", () => {
    const text = JSON.stringify(forest);
    const back = JSON.parse(text) as unknown;
    expect(isClassicalModelFile(back)).toBe(true);
    expect(scoreClassicalRecords(back as ClassicalModelFile, test.slice(0, 50))).toEqual(scoreClassicalRecords(forest, test.slice(0, 50)));
    expect(isClassicalModelFile({ ...forest, format: "something-else" })).toBe(false);
    expect(text.length).toBeLessThan(5_000_000);
  });
  audited("P10.S131b", "Models saved in the project (the browser's storage or a folder) and listed in a registry", [
    { file: "lib/ml/modelRegistry.ts", has: ["listSavedModels"] },
    { file: "lib/ml/modelArtifactStore.ts", has: ["saveModelArtifact"] },
  ]);

  ok("P10.S132", "PMML and ONNX export and import: the logistic regression, the forest and a boosted model are written, read back and score the same rows the same way; ONNX runs by its operators' definitions; what neither can say is refused", async () => {
    const sameScores = (a: ClassicalModelFile, b: ClassicalModelFile, records: Row[], tolerance: number): void => {
      const x = scoreClassicalRecords(a, records);
      const y = scoreClassicalRecords(b, records);
      if (x.task !== "classification" || y.task !== "classification") throw new Error("not classifiers");
      x.probabilities.forEach((row, i) => x.classes.forEach((c, k) => expect(Math.abs(row[k] - y.probabilities[i][y.classes.indexOf(c)])).toBeLessThan(tolerance)));
    };
    // PMML: both models, with the text columns the forest splits on.
    for (const model of [logistic, forest]) {
      const xml = toPmml(model);
      expect(xml).toContain('<PMML xmlns="http://www.dmg.org/PMML-4_4" version="4.4">');
      sameScores(model, await fromPmml(xml), test, 1e-9);
    }
    // ONNX: the logistic regression reads numbers only (its two text columns are read as 0), so it is written; the forest splits on text and is refused with the way out.
    const bytes = toOnnx(logistic);
    expect(readOp(bytes).type).toBe("LinearClassifier");
    const matrix = test.map((r) => encodeRecord(logistic.encoding, r).map(Number));
    const out = runOnnx(bytes, matrix);
    const own = scoreClassicalRecords(logistic, test);
    if (own.task !== "classification") throw new Error("not a classifier");
    out.probabilities!.forEach((p, i) => own.classes.forEach((c, k) => expect(Math.abs(p[(readOp(bytes).attrs.classlabels_strings as string[]).indexOf(c)] - own.probabilities[i][k])).toBeLessThan(2e-3)));
    sameScores(logistic, fromOnnx(bytes, { featureNames: logistic.encoding.headers }), test, 2e-3);
    expect(onnxRefusal(forest)).toMatch(/reads text columns/);
    // A boosted model on the numeric columns: trees, weights and the logistic transform in the file.
    const numeric = rows.map((r) => ({ tenure_days: r.tenure_days, recency_days: r.recency_days, frequency: r.frequency, monetary: r.monetary, return_rate: r.return_rate, complaints: r.complaints, churn: r.churn, split: r.split })) as Row[];
    const boosted = trainModel("gradient_boosting", { numTrees: 40, maxDepth: 3, learningRate: 0.2 }, numeric);
    const boostedBytes = toOnnx(boosted);
    expect(readOp(boostedBytes).type).toBe("TreeEnsembleClassifier");
    expect(readOp(boostedBytes).attrs.post_transform).toBe("LOGISTIC");
    const numericTest = numeric.filter((r) => r.split === "test").slice(0, 200);
    const run = runOnnx(boostedBytes, numericTest.map((r) => encodeRecord(boosted.encoding, r).map(Number)));
    const boostedOwn = scoreClassicalRecords(boosted, numericTest);
    if (boostedOwn.task !== "classification") throw new Error("not a classifier");
    run.probabilities!.forEach((p, i) => boostedOwn.classes.forEach((c, k) => expect(Math.abs(p[(readOp(boostedBytes).attrs.classlabels_strings as string[]).indexOf(c)] - boostedOwn.probabilities[i][k])).toBeLessThan(2e-3)));
    sameScores(boosted, fromOnnx(boostedBytes, { featureNames: boosted.encoding.headers }), numericTest, 2e-3);
    const back = scoreClassicalRecords(fromOnnx(boostedBytes, { featureNames: boosted.encoding.headers }), numericTest);
    if (back.task !== "classification") throw new Error("not a classifier");
    const yes = back.classes.indexOf("Yes");
    expect(rocAuc(back.probabilities.map((p) => p[yes]), numericTest.map((r) => r.churn === "Yes")) as number).toBeGreaterThan(0.75);
  });
  outOfScope("P10.S133", "A model as a REST service", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  audited("P10.S134", "Batch scoring as a pipeline step, so a schedule runs it", [
    { file: "lib/pipelines/adapters/batchPredictAdapter.ts" },
    { file: "lib/pipelines/adapters/index.ts", has: ["registerOperationAdapter(batchPredictAdapter)"] },
  ]);
  audited("P10.S135", "Scoring inside a dashboard: the predictions are written to a table the dashboard reads", [
    { file: "lib/pipelines/adapters/batchPredictAdapter.ts" },
    { file: "lib/ml/modelTables.ts" },
  ], { level: "L1" });
  audited("P10.S136", "Model registry with versions, and the evaluation records kept for each model", [
    { file: "lib/ml/modelRegistry.ts" },
    { file: "lib/ml/runHistory.ts" },
  ], { level: "L1" });
  ok("P10.S136b", "Champion / challenger: a model the quality gate approves over the current one becomes the champion of its slot and the old one is retired; one that loses leaves the champion alone; the step is in the palette", async () => {
    const store = await import("../../lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("p-champion");
    store.ensureProject("p-champion", "p-champion");
    const model = (name: string) => store.upsertAsset({ type: "modelArtifact", name, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "p-champion")!;
    const [a, b, c] = [model("churn v1"), model("churn v2"), model("churn v3")];
    expect(championOf("p-champion", "churn")).toBeNull();
    expect(promote("p-champion", a.id, "churn", { approved: true }).result).toBe("first");
    // A challenger that wins replaces the champion; the two point at each other and the events are kept.
    const second = promote("p-champion", b.id, "churn", { approved: true, id: "gate-1" });
    expect(second.result).toBe("promoted");
    expect(second.retired?.id).toBe(a.id);
    expect(championOf("p-champion", "churn")?.id).toBe(b.id);
    expect(stageOf(store.getAsset(a.id, "p-champion"))).toBe("retired");
    expect(store.getAsset(a.id, "p-champion")?.metadata.replacedBy).toBe(b.id);
    expect((store.getAsset(b.id, "p-champion")?.metadata.stageHistory as { decisionId?: string }[]).at(-1)?.decisionId).toBe("gate-1");
    // A challenger that loses leaves the champion where it is.
    expect(promote("p-champion", c.id, "churn", { approved: false, summary: "accuracy 0.71 is below the champion's 0.78" }).result).toBe("kept");
    expect(championOf("p-champion", "churn")?.id).toBe(b.id);
    expect(slotHistory("p-champion", "churn").map((m) => stageOf(m))).toEqual(["champion", "challenger", "retired"]);
    // Another slot has its own champion.
    expect(promote("p-champion", c.id, "price", { approved: true }).result).toBe("first");
    expect(championOf("p-champion", "churn")?.id).toBe(b.id);
    // A step in the palette and the pipeline editor's labels.
    expect(STEP_PALETTE.find((s) => s.operationId === "ml.promoteModel")?.defaultConfig("p-champion")).toEqual({ projectId: "p-champion", slot: "" });
    expect(operationLabel("ml.promoteModel")).toBe("Promote Model");
  });

  ok("P10.S137", "Drift monitoring: PSI of the incoming rows against the training rows — under 0.1 for the same distribution, over 0.2 for a shifted one, which fails the step and so stops a pipeline (the retraining trigger)", async () => {
    const reference = churnFrame({ n: 3000, seed: 1 });
    const same = churnFrame({ n: 3000, seed: 2 });
    const shifted: DataFrame = { ...same, columns: same.columns.map((c) => (c.name === "recency_days" ? { ...c, values: (c.values as number[]).map((v) => v + 60) } : c.name === "region" ? { ...c, values: (c.values as string[]).map((v, i) => (i % 3 === 0 ? "West" : v)) } : c)) };
    const fitted = await PipelineRunner.fitTransform(pipelineOf([step("drift-detection", { columns: ["recency_days", "frequency", "monetary", "region"], method: "psi", bins: 10, threshold: 0.2 })]), reference, { strict: true });
    const stable = await PipelineRunner.transform(fitted.pipeline, same, { strict: true });
    const stableLog = stable.log.join("\n");
    expect(stableLog).not.toContain("DRIFT");
    for (const column of ["recency_days", "frequency", "monetary", "region"]) {
      const value = Number(new RegExp(`"${column}" PSI=([0-9.]+)`).exec(stableLog)?.[1]);
      expect(value, column).toBeLessThan(0.1);
    }
    const moved = await PipelineRunner.transform(fitted.pipeline, shifted, { strict: true });
    const movedLog = moved.log.join("\n");
    expect(movedLog).toMatch(/DRIFT: "recency_days" PSI=/);
    expect(movedLog).toMatch(/DRIFT: "region" PSI=/);
    expect(movedLog).toContain("Assertion failed");
    expect(Number(/"recency_days" PSI=([0-9.]+)/.exec(movedLog)![1])).toBeGreaterThan(0.2);
  }, { timeout: 120_000 });

  ok("P10.S138", "Model card: a page that says what the model is, what it relies on, how well it does on unseen rows, how it treats each group and what it should not be used for", () => {
    const scores = scoreClassicalRecords(forest, test);
    if (scores.task !== "classification") throw new Error("not a classifier");
    const yes = scores.classes.indexOf("Yes");
    const auc = rocAuc(scores.probabilities.map((p) => p[yes]), test.map((r) => r.churn === "Yes")) as number;
    const report = fairnessReport(test.map((r) => String(r.segment)), test.map((r) => r.churn === "Yes"), scores.probabilities.map((p) => p[yes] >= 0.3));
    const card = buildModelCard({ file: forest, intendedUse: "Rank customers by the chance they stop buying so retention offers go to the likeliest.", dataset: { name: "GlobalMart churn", rows: 3000 }, metrics: { "ROC AUC": auc, "Rows scored": test.length }, evaluatedOn: "the 600 test rows", fairness: { column: "segment", report }, limitations: ["Trained on one year of orders.", "Not for decisions about individual customers without review."] });
    expect(card).toMatch(/^# Model card: random_forest/);
    expect(card).toContain("## Intended use");
    expect(card).toContain("recency_days");
    expect(card).toContain("| ROC AUC |");
    expect(card).toContain("## Fairness across segment");
    expect(card).toContain("- Not for decisions about individual customers without review.");
  });
});

describe("P10 Stage H — deep learning & AI building blocks", () => {
  audited("P10.S150", "A network editor with layer nodes (dense, convolution, recurrent, attention…)", [
    { file: "components/studio/builder/layerRegistry.ts", has: ["dense"] },
    { file: "components/studio/builder/nodeMeta.ts" },
  ]);
  audited("P10.S151", "Image classification and transfer learning: image loading, resizing, normalizing and augmentation, and heads on a pretrained encoder", [
    { file: "lib/ml/preprocessing/transforms/imaging/imageIO.ts" },
    { file: "lib/ml/preprocessing/transforms/imaging/imageAugment.ts" },
    { file: "lib/fineTune/head/encoderSupport.ts" },
  ]);
  audited("P10.S152", "LLM calls with provider settings, and sentence embeddings (the AI client; no vector store, RAG or agent nodes)", [
    { file: "lib/ai/client.ts" },
    { file: "lib/ml/preprocessing/transforms/text/sentenceEmbed.ts" },
  ], { level: "L1" });
  audited("P10.S153", "Fine-tune a small model from a table: recipes, datasets, a training run and a head", [
    { file: "lib/fineTune/run.ts" },
    { file: "lib/ml/fineTuneRecipes.ts" },
  ]);
});
