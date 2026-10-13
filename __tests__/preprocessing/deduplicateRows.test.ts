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

  it("gives one real example: which values repeat, how often, and which one stays", () => {
    const df = dfFromRecords([{ id: 1, k: "a" }, { id: 2, k: "b" }, { id: 3, k: "a" }, { id: 4, k: "a" }]);
    const first = t.fitTransform(df, { columns: ["k"], keepFirst: true }).result;
    expect(first.diagnostics).toContain("Removed 2 duplicate rows");
    expect(first.diagnostics).toContain("For example “a” appears 3 times; the first is kept.");
    const last = t.fitTransform(df, { columns: ["k"], keepFirst: false }).result;
    expect(last.diagnostics).toContain("For example “a” appears 3 times; the last is kept.");
    // Several columns are shown together; nothing to remove gives no example.
    const two = dfFromRecords([{ a: "x", b: null }, { a: "x", b: null }]);
    expect(t.fitTransform(two, { columns: [], keepFirst: true }).result.diagnostics.join(" ")).toContain("“x” · (empty) appears 2 times");
    expect(t.fitTransform(dfFromRecords([{ id: 1 }, { id: 2 }]), { columns: ["id"], keepFirst: true }).result.diagnostics).toEqual(["Removed 0 duplicate rows"]);
  });
});
