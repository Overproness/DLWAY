// A transform that learns from the rows learns from the train rows when the table has a split column, and is applied to all of them: nothing about the
// validation or test rows may reach what the transform has learned.
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform, getAllTransforms } from "../../lib/ml/preprocessing/registry";
import { trainRowsOf } from "../../lib/ml/preprocessing/trainRows";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import type { NodeResult } from "../../lib/ml/preprocessing/graph/types";

const split = (...rows: Record<string, unknown>[]) => dfFromRecords(rows);

/** Runs one step on a table through the graph runner, as PrepFlow does, and gives back the table and the log it made. */
async function through(df: DataFrame, transformId: string, params: Record<string, unknown>) {
  const nodes = [
    { id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "d", datasetName: "d" } },
    { id: "step", type: "default", position: { x: 0, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } },
  ];
  const results: Record<string, NodeResult> = {};
  await runGraph(nodes as never, [{ id: "e", source: "src", target: "step" }], { src: { status: "ok", df, log: [] } }, { onNodeResult: (id, result) => { results[id] = result; }, onNodeStatus: () => {} });
  const out = results.step as Extract<NodeResult, { status: "ok" }>;
  return { df: out.df, log: out.log };
}
const values = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;

describe("finding the train rows", () => {
  it("gives the train rows of a split table, counted", () => {
    const t = trainRowsOf(split({ x: 1, split: "train" }, { x: 2, split: "val" }, { x: 3, split: "train" }, { x: 4, split: "test" }))!;
    expect(t.trainCount).toBe(2);
    expect(t.totalCount).toBe(4);
    expect(values(t.train, "x")).toEqual([1, 3]);
  });

  it("reads the word however it is written", () => {
    expect(trainRowsOf(split({ x: 1, split: " Train " }, { x: 2, split: "TEST" }))!.trainCount).toBe(1);
    expect(trainRowsOf(split({ x: 1, split: "training" }, { x: 2, split: "val" }))!.trainCount).toBe(1);
  });

  it("is null when there is nothing to leave out: no split column, no train rows, or nothing but train rows", () => {
    expect(trainRowsOf(split({ x: 1 }, { x: 2 }))).toBeNull();
    expect(trainRowsOf(split({ x: 1, split: "val" }, { x: 2, split: "test" }))).toBeNull();
    expect(trainRowsOf(split({ x: 1, split: "train" }, { x: 2, split: "train" }))).toBeNull();
    expect(trainRowsOf({ columns: [{ name: "split", type: "string", values: [] }], rowCount: 0 })).toBeNull();
  });
});

describe("a scaler in a graph", () => {
  const table = () => split(
    { x: 10, split: "train" }, { x: 20, split: "train" }, { x: 30, split: "train" }, { x: 1000, split: "val" }, { x: -500, split: "test" },
  );

  it("learns its mean and spread from the train rows and applies them to all rows", async () => {
    const { df, log } = await through(table(), "z-score-standardization", { columns: ["x"] });
    // Train mean 20, sample standard deviation 10: the train rows come out at -1, 0, 1; the others use the same numbers.
    expect(values(df, "x")).toEqual([-1, 0, 1, 98, -52]);
    expect(log[0]).toBe("Fitted on the 3 train rows (of 5), applied to all of them");
  });

  it("learns from every row when the table has no split column", async () => {
    const { df, log } = await through(dfFromRecords([{ x: 10 }, { x: 20 }, { x: 30 }]), "z-score-standardization", { columns: ["x"] });
    expect(values(df, "x")).toEqual([-1, 0, 1]);
    expect(log.some((l) => l.startsWith("Fitted on"))).toBe(false);
  });

  it("learns from every row when no row is train: there is nothing to learn from otherwise", async () => {
    const { df } = await through(split({ x: 10, split: "val" }, { x: 30, split: "test" }), "z-score-standardization", { columns: ["x"] });
    expect(values(df, "x").map((v) => Math.round(Number(v) * 1000) / 1000)).toEqual([-0.707, 0.707]);
  });

  it("min-max scaling takes its range from the train rows, so another row can fall outside 0 to 1", async () => {
    const { df } = await through(table(), "min-max-scaling", { columns: ["x"] });
    const v = values(df, "x") as number[];
    expect(v.slice(0, 3)).toEqual([0, 0.5, 1]);
    expect(v[3]).toBeGreaterThan(1);
    expect(v[4]).toBeLessThan(0);
  });
});

describe("an imputer and an encoder in a graph", () => {
  it("fills a missing value with the median of the train rows, not of all rows", async () => {
    const df = split({ x: 1, split: "train" }, { x: 3, split: "train" }, { x: 5, split: "train" }, { x: null, split: "val" }, { x: 1000, split: "test" }, { x: 1000, split: "test" });
    const { df: out } = await through(df, "impute-statistic", { strategy: "median", columns: ["x"] });
    expect(values(out, "x")[3]).toBe(3);
  });

  it("makes columns only for the categories the train rows have", async () => {
    const df = split({ colour: "red", split: "train" }, { colour: "blue", split: "train" }, { colour: "green", split: "val" });
    const { df: out } = await through(df, "one-hot-encode", { columns: ["colour"], handleUnknown: "all-zeros", dropFirst: false });
    const made = out.columns.map((c) => c.name).filter((n) => n.startsWith("colour"));
    expect(made.some((n) => /green/.test(n))).toBe(false);
    expect(made.length).toBe(2);
  });
});

describe("a saved pipeline", () => {
  it("fits its steps the same way: on the train rows, with the state it keeps being the train rows' state", async () => {
    const { PipelineRunner } = await import("../../lib/ml/preprocessing/pipeline");
    const df = split({ x: 10, split: "train" }, { x: 20, split: "train" }, { x: 30, split: "train" }, { x: 1000, split: "val" });
    const pipeline = {
      id: "p", name: "p", version: 1, createdAt: 0, updatedAt: 0, fittedStates: {},
      steps: [{ id: "s1", transformId: "z-score-standardization", params: { columns: ["x"] }, enabled: true }],
    };
    const run = await PipelineRunner.fitTransform(pipeline as never, df);
    expect(values(run.df, "x")).toEqual([-1, 0, 1, 98]);
    expect((run.pipeline.fittedStates.s1.state as { params: { x: { mean: number } } }).params.x.mean).toBe(20);
    expect(run.stepNotes!.s1.messages[0]).toBe("Fitted on the 3 train rows (of 4), applied to all of them");
  });

  it("is unchanged when the table is not split", async () => {
    const { PipelineRunner } = await import("../../lib/ml/preprocessing/pipeline");
    const pipeline = {
      id: "p", name: "p", version: 1, createdAt: 0, updatedAt: 0, fittedStates: {},
      steps: [{ id: "s1", transformId: "z-score-standardization", params: { columns: ["x"] }, enabled: true }],
    };
    const run = await PipelineRunner.fitTransform(pipeline as never, split({ x: 10 }, { x: 20 }, { x: 30 }));
    expect(values(run.df, "x")).toEqual([-1, 0, 1]);
    expect(run.stepNotes!.s1.messages.some((m) => m.startsWith("Fitted on"))).toBe(false);
  });
});

describe("which transforms do this", () => {
  it("the ones that learn from values are marked, and ones that learn nothing from them are not", () => {
    const marked = getAllTransforms().filter((t) => t.fitsOnTrainRows).map((t) => t.id);
    for (const id of ["z-score-standardization", "min-max-scaling", "pca", "impute-statistic", "outlier-treatment", "frequency-encode", "one-hot-encode", "ordinal-encode", "target-encode", "woe-encode"]) {
      expect(marked, id).toContain(id);
    }
    for (const id of ["column-select", "rename-column", "sort-rows", "filter-rows", "hash-encode", "hashing-encode"]) {
      expect(marked, id).not.toContain(id);
    }
    expect(getTransform("z-score-standardization")!.fitsOnTrainRows).toBe(true);
  });

  it("a step that is not marked is fitted as before, whatever the table holds", async () => {
    const df = split({ x: 3, split: "train" }, { x: 1, split: "val" }, { x: 2, split: "test" });
    const { df: out, log } = await through(df, "sort-rows", { columns: [{ column: "x", direction: "asc" }] });
    expect(values(out, "x")).toEqual([1, 2, 3]);
    expect(log.some((l) => l.startsWith("Fitted on"))).toBe(false);
  });
});
