import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("min-max-scaling", () => {
  const t = requireTransform("min-max-scaling");

  it("scales [0, 10] to [0, 1]", () => {
    const df = dfFromRecords([{ x: 0 }, { x: 5 }, { x: 10 }]);
    const { result } = t.fitTransform(df, { targetMin: 0, targetMax: 1 });
    const vals = result.df.columns.find(c => c.name === "x")!.values as number[];
    expect(vals[0]).toBeCloseTo(0);
    expect(vals[1]).toBeCloseTo(0.5);
    expect(vals[2]).toBeCloseTo(1);
  });

  it("handles constant column gracefully", () => {
    const df = dfFromRecords([{ x: 7 }, { x: 7 }, { x: 7 }]);
    const { result } = t.fitTransform(df, { targetMin: 0, targetMax: 1 });
    const vals = result.df.columns.find(c => c.name === "x")!.values as number[];
    vals.forEach(v => expect(v).toBe(0));
    expect(result.diagnostics.some(d => d.includes("constant") || d.includes("targetMin"))).toBe(true);
  });

  it("inference applies same bounds as training", () => {
    const trainDf = dfFromRecords([{ x: 0 }, { x: 100 }]);
    const { state } = t.fitTransform(trainDf, { targetMin: 0, targetMax: 1 });
    const testDf = dfFromRecords([{ x: 50 }]);
    const result = t.transform(testDf, {}, state);
    const v = result.df.columns.find(c => c.name === "x")!.values[0] as number;
    expect(v).toBeCloseTo(0.5);
  });
});
