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

describe("bin by size", () => {
  const t = requireTransform("bin");
  const df = () => dfFromRecords([{ tenure: 0 }, { tenure: 5 }, { tenure: 6 }, { tenure: 14 }, { tenure: 71 }, { tenure: null }, { name: "x" } as never].slice(0, 6));
  const column = (result: { df: { columns: { name: string; values: unknown[] }[] } }, name: string) => result.df.columns.find((c) => c.name === name)!;

  it("writes readable labels to a new column and keeps the original", () => {
    const { result } = t.fitTransform(df(), { columns: ["tenure"], method: "size", bins: 5, binSize: 6, returnType: "label", labelStyle: "range", outputMode: "new" });
    expect(column(result, "tenure").values).toEqual([0, 5, 6, 14, 71, null]);
    expect(column(result, "tenure (bins)").values).toEqual(["0–5", "0–5", "6–11", "12–17", "66–71", null]);
    expect(result.df.columns.map((c) => c.name)).toEqual(["tenure", "tenure (bins)"]);
    expect(result.diagnostics[0]).toMatch(/Binned 1 column into bins of 6, written to tenure \(bins\)/);
  });

  it("can replace the column, as the tool always did", () => {
    const { result } = t.fitTransform(df(), { columns: ["tenure"], method: "size", bins: 5, binSize: 6, returnType: "label", labelStyle: "range", outputMode: "replace" });
    expect(column(result, "tenure").values).toEqual(["0–5", "0–5", "6–11", "12–17", "66–71", null]);
    expect(result.df.columns).toHaveLength(1);
  });

  it("starts where you say, or just below the smallest negative value", () => {
    const given = t.fitTransform(df(), { columns: ["tenure"], method: "size", bins: 5, binSize: 10, start: 5, returnType: "label", labelStyle: "range", outputMode: "new" }).result;
    expect(column(given, "tenure (bins)").values.slice(0, 4)).toEqual(["-5–4", "5–14", "5–14", "5–14"]);
    const negative = dfFromRecords([{ x: -7 }, { x: 3 }]);
    const auto = t.fitTransform(negative, { columns: ["x"], method: "size", bins: 5, binSize: 6, returnType: "label", labelStyle: "range", outputMode: "new" }).result;
    expect(column(auto, "x (bins)").values).toEqual(["-12–-7", "0–5"]);
  });

  it("gives the bin number, labels of other kinds, and a numbered name when asked", () => {
    const ints = t.fitTransform(df(), { columns: ["tenure"], method: "size", bins: 5, binSize: 6, returnType: "integer", outputMode: "new" }).result;
    expect(column(ints, "tenure (bins)").values).toEqual([0, 0, 1, 2, 11, null]);
    const to = t.fitTransform(df(), { columns: ["tenure"], method: "size", bins: 5, binSize: 6, returnType: "label", labelStyle: "to", outputMode: "new" }).result;
    expect(column(to, "tenure (bins)").values[2]).toBe("6 to <12");
    const start = t.fitTransform(df(), { columns: ["tenure"], method: "size", bins: 5, binSize: 6, returnType: "label", labelStyle: "start", outputMode: "new" }).result;
    expect(column(start, "tenure (bins)").values[3]).toBe("12");
  });

  it("checks the size", () => {
    expect(t.validateParams?.({ method: "size", binSize: 0, bins: 5, returnType: "label" })).toMatch(/how wide/);
    expect(t.validateParams?.({ method: "size", binSize: 6, bins: 5, returnType: "label" })).toBeNull();
    expect(t.validateParams?.({ method: "equiwidth", bins: 1, returnType: "label" })).toMatch(/at least 2/);
  });

  it("gives equal-width and equal-count bins readable labels too", () => {
    const wide = dfFromRecords([{ x: 0 }, { x: 25 }, { x: 50 }, { x: 75 }, { x: 100 }]);
    const { result } = t.fitTransform(wide, { columns: ["x"], method: "equiwidth", bins: 4, returnType: "label", labelStyle: "range", outputMode: "new" });
    expect(column(result, "x (bins)").values).toEqual(["0–24", "25–49", "50–74", "75–100", "75–100"]);
  });

  it("keeps a saved recipe working: no new settings means the old behaviour", () => {
    const old = dfFromRecords([{ x: 10 }, { x: 90 }]);
    const { result } = t.fitTransform(old, { columns: ["x"], method: "equiwidth", bins: 2, returnType: "label" });
    expect(column(result, "x").values).toEqual(["bin_0", "bin_1"]);
    expect(result.df.columns).toHaveLength(1);
  });
});

describe("bin on numbers written as text", () => {
  const t = requireTransform("bin");
  const df = () => dfFromRecords([{ tenure: "0" }, { tenure: " 7 " }, { tenure: "1,200" }, { tenure: "12.5" }, { tenure: "abc" }, { tenure: "" }, { tenure: null }, { tenure: "0x10" }]);

  it("bins a text column that is named, reading the numbers the way a formula does", () => {
    const { result } = t.fitTransform(df(), { columns: ["tenure"], method: "size", binSize: 6, returnType: "label", labelStyle: "range", outputMode: "new" });
    const bins = result.df.columns.find((c) => c.name === "tenure (bins)")!;
    // "abc", empty, null and hex are not numbers, so they have no bin
    expect(bins.values).toEqual(["0–5", "6–11", "1200–1205", "12–17", null, null, null, null]);
    // the text is kept as it was
    expect(result.df.columns.find((c) => c.name === "tenure")!.values).toEqual(["0", "7", "1,200", "12.5", "abc", "", null, "0x10"]);
  });

  it("leaves a text column alone when no column is named: only number columns are picked then", () => {
    const { result } = t.fitTransform(df(), { method: "size", binSize: 6, returnType: "label", outputMode: "new" });
    expect(result.df.columns.map((c) => c.name)).toEqual(["tenure"]);
  });

  it("starts the bins at the smallest value's multiple when there are negatives, in text too", () => {
    const negative = dfFromRecords([{ v: "-7" }, { v: "3" }, { v: "-0.5" }]);
    const { result } = t.fitTransform(negative, { columns: ["v"], method: "size", binSize: 5, returnType: "integer", outputMode: "new" });
    expect(result.df.columns.find((c) => c.name === "v (bins)")!.values).toEqual([0, 2, 1]); // the first bin starts at -10: -7 is in it, 3 is 13 above it, -0.5 is 9.5 above
  });
});

describe("equal-count bins and equal values", () => {
  const t = requireTransform("bin");
  const df = () => dfFromRecords([{ x: 1 }, { x: 1 }, { x: 1 }, { x: 2 }, { x: 2 }, { x: 3 }, { x: null }]);
  const binsOf = (params: Record<string, unknown>) => {
    const { result } = t.fitTransform(df(), { columns: ["x"], method: "equidepth", bins: 3, returnType: "integer", ...params });
    return result.df.columns.find((c) => c.name === "x")!.values;
  };

  it("keeps equal values in one bin by default, so the bins can be uneven (here one is empty)", () => {
    expect(binsOf({})).toEqual([0, 0, 0, 2, 2, 2, null]);
    expect(binsOf({ ties: "together" })).toEqual(binsOf({}));
  });

  it("splits equal values across bins when asked, so each bin holds the same number", () => {
    expect(binsOf({ ties: "split" })).toEqual([0, 0, 1, 1, 2, 2, null]);
  });

  it("gives every bin its share even when all the values are equal", () => {
    const flat = dfFromRecords([{ x: 5 }, { x: 5 }, { x: 5 }, { x: 5 }]);
    const { result } = t.fitTransform(flat, { columns: ["x"], method: "equidepth", bins: 2, returnType: "integer", ties: "split" });
    expect(result.df.columns[0].values).toEqual([0, 0, 1, 1]);
  });
});
