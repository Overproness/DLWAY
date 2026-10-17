// "What this step changes" (stepChanges.ts) is read off the whole table before and after, so a step that fills 11 cells of 7,043 rows says so.
import { describe, it, expect } from "vitest";
import { nothingChanged, stepChanges } from "../../lib/ml/preprocessing/stepChanges";
import { imputeStatistic } from "../../lib/ml/preprocessing/transforms/cleaning/imputeStatistic";
import type { Column, DataFrame } from "../../lib/ml/preprocessing/types";

const col = (name: string, type: Column["type"], values: Column["values"]): Column => ({ name, type, values });
const table = (...columns: Column[]): DataFrame => ({ columns, rowCount: columns[0]?.values.length ?? 0 });

describe("stepChanges", () => {
  it("says an imputation filled the empty cells, and how that moved the mean", () => {
    const before = table(col("TotalCharges", "float64", [10, null, 30, null, 50]), col("tenure", "int64", [1, 2, 3, 4, 5]));
    const after = imputeStatistic.fitTransform(before, { strategy: "median", columns: ["TotalCharges"] }).result.df;
    const changes = stepChanges(before, after);
    expect(changes.rowsBefore).toBe(5);
    expect(changes.rowsAfter).toBe(5);
    expect(changes.changed.map((c) => c.name)).toEqual(["TotalCharges"]);
    expect(changes.changed[0]).toMatchObject({ cellsChanged: 2, emptyBefore: 2, emptyAfter: 0, meanBefore: 30, meanAfter: 30 });
    expect(nothingChanged(changes)).toBe(false);
  });

  it("skips a column that is handed back untouched without reading it", () => {
    const keep = col("a", "float64", [1, 2, 3]);
    const before = table(keep, col("b", "float64", [1, 2, 3]));
    const after = table(keep, col("b", "float64", [1, 2, 4]));
    expect(stepChanges(before, after).changed.map((c) => c.name)).toEqual(["b"]);
  });

  it("reports nothing when a step rebuilt the cells and they are the same", () => {
    const before = table(col("a", "float64", [1, null, 3]));
    const after = table(col("a", "float64", [1, null, 3]));
    expect(nothingChanged(stepChanges(before, after))).toBe(true);
  });

  it("reports rows removed and columns added or dropped", () => {
    const before = table(col("a", "int64", [1, 2, 3]), col("old", "string", ["x", "y", "z"]));
    const after = table(col("a", "int64", [1, 3]), col("new", "int64", [9, 9]));
    const changes = stepChanges(before, after);
    expect(changes.rowsBefore).toBe(3);
    expect(changes.rowsAfter).toBe(2);
    expect(changes.added).toEqual(["new"]);
    expect(changes.removed).toEqual(["old"]);
    // With rows removed the cells no longer line up, so no cell count is claimed; the mean of "a" moved from 2 to 2 and nothing else did.
    expect(changes.changed).toEqual([]);
  });

  it("reports the empty cells and the mean when rows were removed", () => {
    const before = table(col("a", "float64", [1, null, 100]));
    const after = table(col("a", "float64", [1, 100]));
    const [change] = stepChanges(before, after).changed;
    expect(change).toMatchObject({ name: "a", cellsChanged: null, emptyBefore: 1, emptyAfter: 0, meanBefore: 50.5, meanAfter: 50.5 });
  });

  it("reports a column that changed type", () => {
    const before = table(col("n", "string", ["1", "2"]));
    const after = table(col("n", "int64", [1, 2]));
    const [change] = stepChanges(before, after).changed;
    expect(change).toMatchObject({ typeBefore: "string", typeAfter: "int64" });
  });
});
