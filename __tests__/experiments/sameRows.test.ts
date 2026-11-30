// The rows two sides of a comparison both answered, and the figures evaluation records add to a run.

import { describe, expect, it } from "vitest";
import { compareRuns } from "../../lib/experiments/compare";
import { figuresByModel, figuresOfEvaluation } from "../../lib/experiments/evaluations";
import type { RunRow } from "../../lib/experiments/index";
import { combineSides, headOfMetric, partOfMetric, sameRowsOf, type Answers, type RowSources } from "../../lib/experiments/sameRows";
import type { RowPredictions } from "../../lib/ml/errors/types";
import type { ProjectAsset } from "../../lib/project-store";

const preds = (keys: number[], predicted: (i: number) => number, classes = ["no", "yes"]): RowPredictions => ({
  task: "classification", classes, keyKind: "position", keys, actual: keys.map((k) => k % 2), predicted: keys.map((k) => predicted(k)), scores: null, rowsEvaluated: keys.length,
});
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const answers = (p: RowPredictions, version = "v1"): Answers => ({ data: { version, shape: "100|y" }, predictions: p });

describe("the rows both sides answered", () => {
  it("keeps only rows every run held out, and answers a side of several runs by majority", () => {
    const a1 = answers(preds(range(0, 30), (k) => k % 2));
    const a2 = answers(preds(range(5, 35), (k) => k % 2));
    const a3 = answers(preds(range(0, 30), () => 0));
    const b = answers(preds(range(0, 20), () => 1));
    const result = combineSides([a1, a2, a3], [b]);
    expect(result.rows).not.toBeNull();
    const rows = result.rows!;
    expect(rows.actual).toHaveLength(15); // rows 5..19
    // two of A's three runs are right on every row
    expect(rows.a).toEqual(rows.actual);
    expect(rows.b.every((v) => v === 1)).toBe(true);
    expect(result.note).toMatch(/15 test rows .* A's 3 runs answer each row by majority/);
  });

  it("matches classes by name, however each run numbers them", () => {
    const a = answers(preds(range(0, 12), (k) => k % 2));
    const flipped: RowPredictions = { ...preds(range(0, 12), () => 0, ["yes", "no"]), actual: range(0, 12).map((k) => (k % 2 === 0 ? 1 : 0)), predicted: range(0, 12).map((k) => (k % 2 === 0 ? 1 : 0)) };
    const result = combineSides([a], [answers(flipped)]);
    expect(result.rows!.a).toEqual(result.rows!.b);
  });

  it("refuses different data, different true values, and too few shared rows, and says why", () => {
    const a = answers(preds(range(0, 30), () => 0));
    expect(combineSides([a], [answers(preds(range(0, 30), () => 0), "v2")]).note).toMatch(/different data/);
    const other = { ...preds(range(0, 30), () => 0), actual: range(0, 30).map(() => 0) };
    expect(combineSides([a], [answers(other)]).note).toMatch(/different true values/);
    expect(combineSides([a], [answers(preds(range(25, 60), () => 0))]).note).toMatch(/only 5 of the test rows/);
  });

  it("averages the numbers a regression side gives", () => {
    const reg = (predicted: number): Answers => answers({ task: "regression", classes: [], keyKind: "position", keys: range(0, 12), actual: range(0, 12), predicted: range(0, 12).map((k) => k + predicted), scores: null, rowsEvaluated: 12 });
    const result = combineSides([reg(1), reg(3)], [reg(0)]);
    expect(result.rows!.a[4]).toBe(6);
    expect(result.rows!.b[4]).toBe(4);
  });

  it("reads which rows and head a figure's name is about", () => {
    expect(["testAccuracy", "test.accuracy", "valLoss", "validation.accuracy", "accuracy", "rmse"].map(partOfMetric)).toEqual(["test", "test", "val", "val", "train", "train"]);
    expect(headOfMetric("testAccuracy.species")).toBe("species");
    expect(headOfMetric("test.accuracy")).toBeNull();
    expect(headOfMetric("valAccuracy")).toBeNull();
  });

  it("finds each run's answers in the evaluation of its model", async () => {
    const run = (id: string): RunRow => ({ id, kind: "builder", name: id, status: "completed", startedAt: 0, finishedAt: 1, durationMs: 1, design: { id: null, name: null }, data: { datasetId: null, name: null, versionId: null, versionNumber: null }, params: {}, metrics: {}, history: [], seed: 1, group: null, tags: [], note: "", starred: false, runtime: null, verified: null, verifies: null, modelAssetId: `m-${id}` });
    const record = (model: string, hash: string): ProjectAsset => ({ id: `e-${model}`, type: "evaluationRun", name: "e", status: "ready", module: "modelBuilder", inputs: [], updatedAt: 1, createdAt: 1, metadata: { modelAssetId: model, partition: "test", predictionsHash: hash, datasetRows: 100, targetColumn: "y" } }) as unknown as ProjectAsset;
    const store: Record<string, RowPredictions> = { right: preds(range(0, 40), (k) => k % 2), wrong: preds(range(0, 40), (k) => (k % 5 === 0 ? 1 - (k % 2) : k % 2)) };
    const sources: RowSources = { assets: [record("m-a", "right"), record("m-b", "wrong")], load: async (m) => store[m.predictionsHash as string], versionOf: () => null, research: async () => null };
    const same = await sameRowsOf("p", [run("a")], [run("b")], "testAccuracy", sources);
    expect(same.rows!.actual).toHaveLength(40);
    const compared = compareRuns({ a: { name: "A", values: [1] }, b: { name: "B", values: [0.8] }, metric: { name: "testAccuracy", direction: "higher" }, rows: same.rows!, resamples: 500 });
    expect(compared.onRows!.discordant).toEqual({ aOnly: 8, bOnly: 0 });
    expect(compared.verdict).toBe("a-better");
    const f1 = compareRuns({ a: { name: "A", values: [1] }, b: { name: "B", values: [0.8] }, metric: { name: "testMacroF1", direction: "higher" }, rows: same.rows!, resamples: 200 });
    expect(f1.onRows!.interval.difference).toBeGreaterThan(0.1);
    // a run with no kept answers: the test is not run on the others
    const missing = await sameRowsOf("p", [run("a")], [run("c")], "testAccuracy", sources);
    expect(missing).toMatchObject({ rows: null });
    expect(compareRuns({ a: { name: "A", values: [1] }, b: { name: "B", values: [0.8] }, metric: { name: "testAccuracy", direction: "higher" }, rowsNote: missing.note }).notes.join(" ")).toMatch(/1 of the 2 runs kept no answers/);
  });
});

describe("what evaluations say about a model", () => {
  it("names the figures as a run's, adds the newest of each part, and leaves out what is not a number", () => {
    expect(figuresOfEvaluation({ partition: "test", metrics: { kind: "classification", accuracy: 0.9, macro: { f1: 0.8 } }, scores: { rocAuc: { macro: 0.95 } } })).toEqual({ testAccuracy: 0.9, testMacroF1: 0.8, testAuc: 0.95 });
    expect(figuresOfEvaluation({ partition: "train", metrics: { kind: "regression", rmse: 2, mae: 1, r2: null } })).toEqual({ rmse: 2, mae: 1 });
    expect(figuresOfEvaluation({ partition: "val", head: "tip size", metrics: { kind: "regression", rmse: 3 } })).toEqual({ "valRmse.tip_size": 3 });
    expect(figuresOfEvaluation({ partition: "holdout", metrics: { kind: "regression", rmse: 3 } })).toEqual({});
    const record = (updatedAt: number, accuracy: number, status = "ready") => ({ type: "evaluationRun", status, updatedAt, metadata: { modelAssetId: "m", partition: "test", metrics: { kind: "classification", accuracy, macro: { f1: accuracy } } } }) as unknown as ProjectAsset;
    expect(figuresByModel([record(2, 0.7), record(1, 0.6), record(3, 0.99, "archived")]).get("m")).toEqual({ testAccuracy: 0.7, testMacroF1: 0.7 });
  });
});
