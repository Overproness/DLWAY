// A step's preview in the node sheet and the graph's own run must agree: both go through runStepOnMainThread, so a step that learns from the data learns from the train rows of a split
// table in both (it used to be fitted on all the rows in the preview, and on the train rows only when the whole graph ran).
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { runStepOnMainThread } from "../../lib/ml/preprocessing/graph/graphRunner";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const split = (values: (number | null)[], parts: string[]): DataFrame => ({
  rowCount: values.length,
  columns: [
    { name: "x", type: "float64", values },
    { name: "split", type: "string", values: parts },
  ],
});

describe("runStepOnMainThread", () => {
  // Train rows hold 10, 20, 30 (median 20); the validation row is 1000, which the median must not see.
  const values = [10, 20, 30, null, 1000, null];
  const parts = ["train", "train", "train", "train", "val", "val"];

  it("fills from the train rows' median and applies it to every row of a split table", async () => {
    const run = await runStepOnMainThread(getTransform("impute-statistic")!, { strategy: "median", columns: ["x"] }, [split(values, parts)]);
    expect(run!.df.columns[0].values).toEqual([10, 20, 30, 20, 1000, 20]);
    expect(run!.log[0]).toMatch(/Fitted on the 4 train rows \(of 6\), applied to all of them/);
  });

  it("uses every row when the table has no split column", async () => {
    const df: DataFrame = { rowCount: 5, columns: [{ name: "x", type: "float64", values: [10, 20, 30, null, 1000] }] };
    const run = await runStepOnMainThread(getTransform("impute-statistic")!, { strategy: "median", columns: ["x"] }, [df]);
    expect(run!.df.columns[0].values).toEqual([10, 20, 30, 25, 1000]);
    expect(run!.log.some((l) => /Fitted on/.test(l))).toBe(false);
  });

  it("says nothing was run when a step that needs two tables has one", async () => {
    const join = getTransform("join")!;
    expect(await runStepOnMainThread(join, {}, [split(values, parts)])).toBeNull();
  });
});
