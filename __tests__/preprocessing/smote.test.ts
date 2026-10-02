import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("smote", () => {
  const t = requireTransform("smote");

  const majority = Array.from({ length: 20 }, (_, i) => ({ x: i * 0.5, y: i * 0.3, label: "A" }));
  const minority = [
    { x: 100, y: 100, label: "B" },
    { x: 101, y: 101, label: "B" },
    { x: 99, y: 102, label: "B" },
  ];
  const records = [...majority, ...minority];

  it("generates synthetic minority samples", () => {
    const df = dfFromRecords(records);
    const params = { k: 2, targetRatio: 0.5, randomSeed: 42, _targetColumn: "label" };
    const { result, state } = t.fitTransform(df, params);
    const s = state as { minorityClass: string; syntheticCount: number };
    expect(s.minorityClass).toBe("B");
    expect(result.df.rowCount).toBeGreaterThan(records.length);
  });

  it("synthetic samples are convex combinations of real minority samples", () => {
    const df = dfFromRecords(records);
    const params = { k: 2, targetRatio: 1.0, randomSeed: 1, _targetColumn: "label" };
    const { result } = t.fitTransform(df, params);

    // Find synthetic rows (rows added after original data)
    const synRows = Array.from({ length: result.df.rowCount - records.length }, (_, i) => i + records.length);
    const xCol = result.df.columns.find(c => c.name === "x")!.values;
    const yCol = result.df.columns.find(c => c.name === "y")!.values;

    // Synthetic samples should be in the bounding box of minority class [99-101, 99-102]
    for (const idx of synRows.slice(0, 3)) {
      const x = xCol[idx] as number;
      const y = yCol[idx] as number;
      expect(x).toBeGreaterThanOrEqual(99 - 0.01);
      expect(x).toBeLessThanOrEqual(101 + 0.01);
      expect(y).toBeGreaterThanOrEqual(100 - 0.01);
      expect(y).toBeLessThanOrEqual(102 + 0.01);
    }
  });
});
