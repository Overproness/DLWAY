// A step that evens out the classes (SMOTE, over- and under-sampling) works on the train rows of a split table and leaves the validation and test rows as they were; a step that
// learns from the rows and runs in a worker (cluster features, TF-IDF) is given the train rows to learn from. Otherwise a synthetic row built from a validation row, a test row
// thrown away, or a vocabulary that has seen the test text would make the score on those rows meaningless.
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getAllTransforms } from "../../lib/ml/preprocessing/registry";
import { runGraph, type GraphWorkerDispatch } from "../../lib/ml/preprocessing/graph/graphRunner";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { appendRowsByName, trainRowsOf } from "../../lib/ml/preprocessing/trainRows";
import { dfFromRecords, deserializeDataFrame, serializeDataFrame, type DataFrame } from "../../lib/ml/preprocessing/types";
import type { NodeResult } from "../../lib/ml/preprocessing/graph/types";

const rows = (...records: Record<string, unknown>[]) => dfFromRecords(records);
const values = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;

/** Ten train rows (two of the minority class), a validation row and a test row of the minority class, and a test row of the majority. */
function imbalanced(): DataFrame {
  const train = Array.from({ length: 10 }, (_, i) => ({ id: i, x: i < 2 ? 10 + i : i, label: i < 2 ? "rare" : "common", split: "train" }));
  return rows(...train, { id: 100, x: 500, label: "rare", split: "val" }, { id: 101, x: 600, label: "rare", split: "test" }, { id: 102, x: 700, label: "common", split: "test" });
}

async function through(df: DataFrame, transformId: string, params: Record<string, unknown>, workerDispatch?: GraphWorkerDispatch) {
  const nodes = [
    { id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
    { id: "step", type: "default", position: { x: 0, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } },
  ];
  const results: Record<string, NodeResult> = {};
  await runGraph(nodes as never, [{ id: "e", source: "src", target: "step" }], { src: { status: "ok", df, log: [] } }, { onNodeResult: (id, result) => { results[id] = result; }, onNodeStatus: () => {} }, ["label"], workerDispatch);
  const out = results.step as Extract<NodeResult, { status: "ok" }>;
  if (out.status !== "ok") throw new Error(JSON.stringify(results.step));
  return { df: out.df, log: out.log };
}

/** A worker, stood in for by the transforms themselves, that remembers what it was asked to learn from. */
function fakeWorker() {
  const calls: { transformId: string; rows: number; fitRows: number | null }[] = [];
  const dispatch: GraphWorkerDispatch = {
    ready: true,
    runTransformStep: async (transformId, df, params, fitDf) => {
      calls.push({ transformId, rows: df.rowCount, fitRows: fitDf ? fitDf.rowCount : null });
      const transform = requireTransform(transformId);
      const result = fitDf ? transform.transform(df, params as never, transform.fit(fitDf, params as never)) : transform.fitTransform(df, params as never).result;
      // through the same serialisation a real worker uses
      return { dataFrame: serializeDataFrame(result.df), diagnostics: result.diagnostics, assertionPassed: result.assertionPassed };
    },
  };
  return { dispatch, calls };
}

describe("resampling a split table", () => {
  it.each(["random-oversample", "smote", "smote-enn", "smote-tomek", "near-miss", "random-undersample"])("%s works on the train rows and leaves the other rows as they were", async (id) => {
    const { df, log } = await through(imbalanced(), id, { targetRatio: 1, k: 1, randomSeed: 7 });
    const split = values(df, "split") as string[];
    const ids = values(df, "id") as number[];
    // the validation and test rows are all still there, once, untouched, after the resampled train rows
    expect(ids.slice(-3)).toEqual([100, 101, 102]);
    expect(split.slice(-3)).toEqual(["val", "test", "test"]);
    expect(ids.filter((i) => i >= 100)).toHaveLength(3);
    expect(values(df, "x").slice(-3)).toEqual([500, 600, 700]);
    // everything made or kept before them is train
    expect(split.slice(0, -3).every((s) => s === "train")).toBe(true);
    expect(log[0]).toBe("Resampled the 10 train rows (of 13); the validation and test rows are left as they are");
  });

  it("evens out the classes of the train rows, counted without the others", async () => {
    const { df } = await through(imbalanced(), "random-oversample", { targetRatio: 1, randomSeed: 3 });
    const label = values(df, "label") as string[];
    const split = values(df, "split") as string[];
    const trainLabels = label.filter((_, i) => split[i] === "train");
    expect(trainLabels.filter((l) => l === "rare")).toHaveLength(8); // 8 common rows in the train rows, so 8 rare ones; the val and test rare rows are not counted
    expect(trainLabels.filter((l) => l === "common")).toHaveLength(8);
  });

  it("undersampling never throws away a validation or test row", async () => {
    const { df } = await through(imbalanced(), "random-undersample", { targetRatio: 1, randomSeed: 3 });
    expect(df.rowCount).toBe(2 + 2 + 3); // 2 rare + 2 common train rows kept, plus the 3 others
    expect((values(df, "id") as number[]).slice(-3)).toEqual([100, 101, 102]);
  });

  it("makes new rows from train rows only: a synthetic row is train and its neighbours are train rows", async () => {
    const { df } = await through(imbalanced(), "smote", { k: 1, targetRatio: 1, randomSeed: 5 });
    const x = values(df, "x") as number[];
    const split = values(df, "split") as string[];
    const label = values(df, "label") as string[];
    const syntheticRare = x.filter((_, i) => label[i] === "rare" && split[i] === "train");
    // the rare train rows sit at 10 and 11: every synthetic one lies between them, never near the val/test rare rows at 500 and 600
    expect(Math.max(...syntheticRare)).toBeLessThanOrEqual(11);
    expect(Math.min(...syntheticRare)).toBeGreaterThanOrEqual(10);
  });

  it("is unchanged when the table is not split, and when no row is train", async () => {
    const plain = rows(...Array.from({ length: 10 }, (_, i) => ({ x: i, label: i < 2 ? "rare" : "common" })));
    const { df, log } = await through(plain, "random-oversample", { targetRatio: 1, randomSeed: 1 });
    expect(df.rowCount).toBe(16);
    expect(log.some((l) => l.startsWith("Resampled the"))).toBe(false);
    const noTrain = rows(...Array.from({ length: 10 }, (_, i) => ({ x: i, label: i < 2 ? "rare" : "common", split: i < 5 ? "val" : "test" })));
    expect((await through(noTrain, "random-oversample", { targetRatio: 1, randomSeed: 1 })).df.rowCount).toBe(16);
  });

  it("a saved pipeline resamples the same way", async () => {
    const pipeline = { id: "p", name: "p", version: 1, createdAt: 0, updatedAt: 0, fittedStates: {}, targetColumns: ["label"], steps: [{ id: "s", transformId: "random-oversample", params: { targetRatio: 1, randomSeed: 3 }, enabled: true }] };
    const run = await PipelineRunner.fitTransform(pipeline as never, imbalanced());
    expect((values(run.df, "id") as number[]).slice(-3)).toEqual([100, 101, 102]);
    expect(run.stepNotes!.s.messages[0]).toBe("Resampled the 10 train rows (of 13); the validation and test rows are left as they are");
  });
});

describe("a step that learns from the rows and runs in a worker", () => {
  const text = () => rows(
    { id: 1, doc: "red apple", split: "train" }, { id: 2, doc: "green apple", split: "train" }, { id: 3, doc: "red cherry", split: "train" },
    { id: 4, doc: "purple zebra", split: "val" }, { id: 5, doc: "quick zebra", split: "test" },
  );

  it("is given the train rows to learn from and every row to apply it to", async () => {
    const worker = fakeWorker();
    const { df, log } = await through(text(), "tfidf-vectorize", { column: "doc", maxFeatures: 20 }, worker.dispatch);
    expect(worker.calls).toEqual([{ transformId: "tfidf-vectorize", rows: 5, fitRows: 3 }]);
    expect(df.rowCount).toBe(5);
    expect(log[0]).toBe("Fitted on the 3 train rows (of 5), applied to all of them");
    // the train rows hold four words (red, apple, green, cherry); "purple", "quick" and "zebra" are only in the validation and test rows, and are not in what it learned
    expect(df.columns.filter((c) => c.name.startsWith("tfidf_"))).toHaveLength(4);
  });

  it("is told nothing extra when the table is not split", async () => {
    const worker = fakeWorker();
    await through(rows({ doc: "red apple" }, { doc: "green apple" }), "tfidf-vectorize", { column: "doc", maxFeatures: 20 }, worker.dispatch);
    expect(worker.calls).toEqual([{ transformId: "tfidf-vectorize", rows: 2, fitRows: null }]);
  });

  it("a resampling step in a worker is given the train rows alone, and the others are put back after it", async () => {
    const worker = fakeWorker();
    const { df } = await through(imbalanced(), "smote", { k: 1, targetRatio: 1, randomSeed: 5 }, worker.dispatch);
    expect(worker.calls).toEqual([{ transformId: "smote", rows: 10, fitRows: null }]);
    expect((values(df, "id") as number[]).slice(-3)).toEqual([100, 101, 102]);
  });

  it("cluster features learn their centres from the train rows", async () => {
    const worker = fakeWorker();
    const table = rows(...Array.from({ length: 8 }, (_, i) => ({ a: i, b: i * 2, split: i < 5 ? "train" : "val" })));
    await through(table, "cluster-features", { columns: ["a", "b"], k: 2, randomSeed: 1 }, worker.dispatch);
    expect(worker.calls).toEqual([{ transformId: "cluster-features", rows: 8, fitRows: 5 }]);
  });
});

describe("which steps do this", () => {
  it("the resampling steps and the worker steps that learn from values are marked", () => {
    const resample = getAllTransforms().filter((t) => t.resamplesRows).map((t) => t.id).sort();
    expect(resample).toEqual(["near-miss", "random-oversample", "random-undersample", "smote", "smote-enn", "smote-tomek"]);
    const learn = getAllTransforms().filter((t) => t.fitsOnTrainRows && t.workerRequired).map((t) => t.id).sort();
    expect(learn).toEqual(["cluster-features", "tfidf-vectorize"]);
  });

  it("rows added below a table are matched to its columns by name", () => {
    const top = rows({ a: 1, b: "x" });
    const below = dfFromRecords([{ b: "y", a: 2 }, { b: "z", a: 3 }]);
    const joined = appendRowsByName(top, below);
    expect(values(joined, "a")).toEqual([1, 2, 3]);
    expect(values(joined, "b")).toEqual(["x", "y", "z"]);
    expect(trainRowsOf(imbalanced())!.rest.rowCount).toBe(3);
    expect(deserializeDataFrame(serializeDataFrame(top)).rowCount).toBe(1);
  });
});
