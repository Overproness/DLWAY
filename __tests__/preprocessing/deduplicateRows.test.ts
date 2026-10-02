import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("deduplicate-rows", () => {
  const t = requireTransform("deduplicate-rows");

  it("keepFirst:true keeps the first occurrence of each duplicate", () => {
    const df = dfFromRecords([{ id: 1, k: "a" }, { id: 2, k: "b" }, { id: 3, k: "a" }]);
    const { result } = t.fitTransform(df, { columns: ["k"], keepFirst: true });
    const ids = result.df.columns.find(c => c.name === "id")!.values;
    expect(ids).toEqual([1, 2]);
  });

  it("keepFirst:false keeps the last occurrence of each duplicate", () => {
    const df = dfFromRecords([{ id: 1, k: "a" }, { id: 2, k: "b" }, { id: 3, k: "a" }]);
    const { result } = t.fitTransform(df, { columns: ["k"], keepFirst: false });
    const ids = result.df.columns.find(c => c.name === "id")!.values;
    expect(ids).toEqual([2, 3]);
  });
});
