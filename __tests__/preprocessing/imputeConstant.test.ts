import { describe, expect, it } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const frame: DataFrame = {
  rowCount: 3,
  columns: [
    { name: "n", type: "float64", values: [1.5, null, 3] },
    { name: "i", type: "int64", values: [1, null, 3] },
    { name: "s", type: "string", values: ["a", null, "c"] },
    { name: "b", type: "boolean", values: [true, null, false] },
  ],
};
const run = (fillValue: string, columns: string[]) => {
  const t = getTransform("impute-constant")!;
  return t.fitTransform(frame, { fillValue, columns }).result;
};

describe("impute-constant gives each column a value of its own kind", () => {
  it("puts the number 0, not the text \"0\", into a number column", () => {
    const out = run("0", ["n", "i", "s"]).df;
    expect(out.columns[0].values).toEqual([1.5, 0, 3]);
    expect(out.columns[1].values).toEqual([1, 0, 3]);
    expect(out.columns[1].type).toBe("int64");
    expect(out.columns[2].values).toEqual(["a", "0", "c"]);
  });

  it("makes a whole-number column decimal when the fill has a fraction", () => {
    const out = run("2.5", ["i"]).df;
    expect(out.columns[1].values).toEqual([1, 2.5, 3]);
    expect(out.columns[1].type).toBe("float64");
  });

  it("leaves a number or true/false column alone, and says so, when the fill cannot be one", () => {
    const result = run("Unknown", ["n", "b", "s"]);
    expect(result.df.columns[0].values).toEqual([1.5, null, 3]);
    expect(result.df.columns[3].values).toEqual([true, null, false]);
    expect(result.df.columns[2].values).toEqual(["a", "Unknown", "c"]);
    expect(result.diagnostics.join(" ")).toMatch(/"n", "b" were left as they were/);
  });

  it("reads true and false for a true/false column", () => {
    expect(run("TRUE", ["b"]).df.columns[3].values).toEqual([true, true, false]);
  });
});
