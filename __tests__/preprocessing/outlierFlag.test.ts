import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("outlier-flag", () => {
  const t = requireTransform("outlier-flag");

  it("flags outliers with z-score method", () => {
    // 100 is a clear outlier in this set
    const df = dfFromRecords([{ x: 1 }, { x: 2 }, { x: 2 }, { x: 1 }, { x: 100 }]);
    const { result } = t.fitTransform(df, { columns: ["x"], method: "zscore", threshold: 2, mode: "flag" });
    const flagCol = result.df.columns.find(c => c.name === "x_is_outlier")!;
    expect(flagCol.values[4]).toBe(true);
    expect(flagCol.values[0]).toBe(false);
  });

  it("removes outlier rows in remove mode", () => {
    const df = dfFromRecords([{ x: 1 }, { x: 2 }, { x: 1 }, { x: 100 }]);
    const { result } = t.fitTransform(df, { columns: ["x"], method: "zscore", threshold: 2, mode: "remove" });
    expect(result.df.rowCount).toBeLessThan(4);
  });

  it("IQR method flags values outside fence", () => {
    const data = [1, 2, 2, 3, 3, 3, 4, 4, 5, 200].map(x => ({ x }));
    const df = dfFromRecords(data);
    const { result } = t.fitTransform(df, { columns: ["x"], method: "iqr", threshold: 1.5, mode: "flag" });
    const flagCol = result.df.columns.find(c => c.name === "x_is_outlier")!;
    expect(flagCol.values[9]).toBe(true); // 200 is the outlier
  });
});
