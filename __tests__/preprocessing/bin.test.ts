import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("bin", () => {
  const t = requireTransform("bin");

  it("assigns correct equi-width bins", () => {
    const df = dfFromRecords([{ x: 0 }, { x: 25 }, { x: 50 }, { x: 75 }, { x: 100 }]);
    const { result } = t.fitTransform(df, { columns: ["x"], method: "equiwidth", bins: 4, returnType: "integer" });
    const vals = result.df.columns.find(c => c.name === "x")!.values as number[];
    expect(vals[0]).toBe(0); // 0 → first bin
    expect(vals[4]).toBe(3); // 100 → last bin
    // bins are monotonically non-decreasing
    for (let i = 1; i < vals.length; i++) expect(vals[i]).toBeGreaterThanOrEqual(vals[i - 1]);
  });

  it("returns label strings when returnType=label", () => {
    const df = dfFromRecords([{ x: 10 }, { x: 90 }]);
    const labels = ["low", "high"];
    const { result } = t.fitTransform(df, { columns: ["x"], method: "equiwidth", bins: 2, labels, returnType: "label" });
    const vals = result.df.columns.find(c => c.name === "x")!.values;
    expect(typeof vals[0]).toBe("string");
    expect(labels).toContain(vals[0]);
  });
});
