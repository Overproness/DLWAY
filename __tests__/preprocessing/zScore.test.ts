import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("z-score-standardization", () => {
  const t = requireTransform("z-score-standardization");

  it("produces zero mean and unit variance for known data", () => {
    const df = dfFromRecords([
      { x: 0 }, { x: 2 }, { x: 4 }, { x: 6 }, { x: 8 },
    ]);
    const params = { columns: ["x"], withMean: true, withStd: true };
    const { result, state } = t.fitTransform(df, params);
    const col = result.df.columns.find(c => c.name === "x")!;
    const mean = (state as { params: Record<string, { mean: number; std: number }> }).params["x"].mean;
    const std = (state as { params: Record<string, { mean: number; std: number }> }).params["x"].std;
    expect(mean).toBeCloseTo(4, 5);
    expect(std).toBeCloseTo(Math.sqrt(10), 4);
    const values = col.values as number[];
    const outMean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(outMean).toBeCloseTo(0, 10);
  });

  it("handles zero-variance column without throwing", () => {
    const df = dfFromRecords([{ x: 5 }, { x: 5 }, { x: 5 }]);
    const { result, state } = t.fitTransform(df, { columns: ["x"] });
    const s = state as { params: Record<string, { std: number }> };
    expect(s.params["x"].std).toBe(1);
    expect(result.diagnostics.some(d => d.includes("zero variance"))).toBe(true);
  });

  it("inference produces same result as fit state", () => {
    const trainDf = dfFromRecords([{ x: 1 }, { x: 3 }, { x: 5 }]);
    const { state } = t.fitTransform(trainDf, { columns: ["x"] });
    const testDf = dfFromRecords([{ x: 3 }]);
    const result = t.transform(testDf, { columns: ["x"] }, state);
    const v = (result.df.columns.find(c => c.name === "x")!.values[0] as number);
    expect(v).toBeCloseTo(0, 5); // 3 is the mean → z-score = 0
  });

  it("passes nulls through unchanged", () => {
    const df = dfFromRecords([{ x: 2 }, { x: null }, { x: 4 }]);
    const { result } = t.fitTransform(df, { columns: ["x"] });
    const col = result.df.columns.find(c => c.name === "x")!;
    expect(col.values[1]).toBeNull();
  });
});
