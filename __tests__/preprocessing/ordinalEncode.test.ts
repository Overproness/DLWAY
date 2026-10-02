import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("ordinal-encode", () => {
  const t = requireTransform("ordinal-encode");

  it("assigns integers in alphabetical order by default", () => {
    const df = dfFromRecords([{ grade: "B" }, { grade: "A" }, { grade: "C" }]);
    const { result } = t.fitTransform(df, { columns: ["grade"], unknownValue: -1 });
    const vals = result.df.columns.find(c => c.name === "grade")!.values;
    // A=0, B=1, C=2
    expect(vals[0]).toBe(1); // B
    expect(vals[1]).toBe(0); // A
    expect(vals[2]).toBe(2); // C
  });

  it("respects user-defined order", () => {
    const df = dfFromRecords([{ size: "L" }, { size: "S" }, { size: "M" }]);
    const { result } = t.fitTransform(df, {
      columns: ["size"],
      unknownValue: -1,
      ordered: { size: ["S", "M", "L"] },
    });
    const vals = result.df.columns.find(c => c.name === "size")!.values;
    expect(vals[0]).toBe(2); // L
    expect(vals[1]).toBe(0); // S
    expect(vals[2]).toBe(1); // M
  });

  it("maps unknown values to unknownValue", () => {
    const train = dfFromRecords([{ x: "a" }, { x: "b" }]);
    const { state } = t.fitTransform(train, { columns: ["x"], unknownValue: -99 });
    const test = dfFromRecords([{ x: "z" }]);
    const result = t.transform(test, { columns: ["x"], unknownValue: -99 }, state);
    expect(result.df.columns.find(c => c.name === "x")!.values[0]).toBe(-99);
  });
});
