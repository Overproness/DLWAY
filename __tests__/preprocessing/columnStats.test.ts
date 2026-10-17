// The numbers PrepFlow's step forms show about a column (columnStats.ts) must be the numbers the steps use: an imputation that says "fills with 1,397.48" has to fill with that.
import { describe, it, expect } from "vitest";
import { columnStats, columnStatsCached, dataFrameEmptyTotals, emptyCounts, formatStat, quantileOf } from "../../lib/ml/preprocessing/columnStats";
import { imputeStatistic } from "../../lib/ml/preprocessing/transforms/cleaning/imputeStatistic";
import type { Column, DataFrame } from "../../lib/ml/preprocessing/types";

const num = (name: string, values: (number | null)[], type: Column["type"] = "float64"): Column => ({ name, type, values });
const txt = (name: string, values: (string | null)[]): Column => ({ name, type: "string", values });

describe("columnStats", () => {
  it("works out the spread of a number column the way pandas does", () => {
    const stats = columnStats(num("x", [3, 1, 4, 1, 5, 9, 2, 6]));
    expect(stats.numeric).toMatchObject({ n: 8, min: 1, max: 9, median: 3.5, q1: 1.75, q3: 5.25, mean: 3.875 });
    // population std of [3,1,4,1,5,9,2,6]
    expect(stats.numeric!.std).toBeCloseTo(2.6, 1);
    expect(stats.distinct).toBe(7);
    expect(stats.empty).toBe(0);
  });

  it("takes the middle value for an odd count and the mean of the middle two for an even one", () => {
    expect(columnStats(num("x", [10, 30, 20])).numeric!.median).toBe(20);
    expect(columnStats(num("x", [10, 40, 20, 30])).numeric!.median).toBe(25);
  });

  it("leaves empty cells and NaN out of the numbers and counts them", () => {
    const stats = columnStats(num("x", [1, null, 3, Number.NaN, 5]));
    expect(stats.empty).toBe(2);
    expect(stats.numeric).toMatchObject({ n: 3, mean: 3, median: 3 });
    expect(emptyCounts(num("x", [1, null, 3, Number.NaN, 5])).empty).toBe(2);
  });

  it("counts a text cell of only spaces apart from the empty cells", () => {
    const column = txt("TotalCharges", ["29.85", " ", "108.15", null, "  "]);
    const stats = columnStats(column);
    expect(stats.empty).toBe(1);
    expect(stats.blank).toBe(2);
    expect(stats.numeric).toBeUndefined();
    expect(emptyCounts(column)).toEqual({ empty: 1, blank: 2 });
  });

  it("names the most common value, and the first of them when several tie", () => {
    expect(columnStats(txt("c", ["b", "a", "b", "a", "c"])).mode).toEqual({ value: "b", count: 2 });
    expect(columnStats(txt("c", ["x", "y", "y", "z", "z", "z"])).top.map((t) => `${t.value}:${t.count}`)).toEqual(["z:3", "y:2", "x:1"]);
  });

  it("describes a column with one value and a column with none", () => {
    expect(columnStats(num("x", [7, 7, 7])).numeric!.histogram).toEqual([{ from: 7, to: 7, count: 3 }]);
    const none = columnStats(num("x", [null, null]));
    expect(none.numeric).toBeUndefined();
    expect(none.mode).toBeUndefined();
    expect(none.empty).toBe(2);
  });

  it("puts every value in exactly one histogram bin", () => {
    const values = Array.from({ length: 1000 }, (_, i) => (i * 37) % 101);
    const hist = columnStats(num("x", values)).numeric!.histogram;
    expect(hist.reduce((sum, b) => sum + b.count, 0)).toBe(1000);
    expect(hist[0].from).toBe(0);
    expect(hist[hist.length - 1].to).toBe(100);
  });

  it("interpolates quantiles between the two nearest values", () => {
    expect(quantileOf([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(quantileOf([5], 0.9)).toBe(5);
  });

  it("remembers a column's numbers for as long as it is the same column", () => {
    const column = num("x", [1, 2, 3]);
    expect(columnStatsCached(column)).toBe(columnStatsCached(column));
    expect(columnStatsCached(num("x", [1, 2, 3]))).not.toBe(columnStatsCached(column));
  });

  it("totals the empty cells of a table", () => {
    const df: DataFrame = { rowCount: 3, columns: [num("a", [1, null, null]), txt("b", ["x", "y", null]), num("c", [1, 2, 3])] };
    expect(dataFrameEmptyTotals(df)).toEqual({ cells: 3, columns: 2 });
  });
});

describe("what the imputation says it fills with is what it fills with", () => {
  // A skewed column with gaps, so the mean and the median differ.
  const values: (number | null)[] = Array.from({ length: 200 }, (_, i) => (i % 17 === 0 ? null : Math.round(((i * 7919) % 1000) ** 1.3) / 10));
  const df: DataFrame = { rowCount: values.length, columns: [num("amount", values), txt("kind", values.map((_, i) => (i % 13 === 0 ? null : ["a", "b", "b", "c"][i % 4])))] };

  it.each(["mean", "median"] as const)("%s", (strategy) => {
    const shown = columnStats(df.columns[0]).numeric![strategy];
    const used = imputeStatistic.fit(df, { strategy, columns: ["amount"] }).fillValues.amount as number;
    expect(shown).toBeCloseTo(used, 9);
  });

  it("most common", () => {
    expect(columnStats(df.columns[1]).mode!.value).toBe(imputeStatistic.fit(df, { strategy: "mode", columns: ["kind"] }).fillValues.kind);
    expect(columnStats(df.columns[0]).mode!.value).toBe(imputeStatistic.fit(df, { strategy: "mode", columns: ["amount"] }).fillValues.amount);
  });
});

describe("formatStat", () => {
  it("keeps what matters", () => {
    expect(formatStat(2282.3456)).toBe("2,282.35");
    expect(formatStat(64.8)).toBe("64.8");
    expect(formatStat(18)).toBe("18");
    expect(formatStat(0.0004)).toBe("0.0004");
    expect(formatStat(0)).toBe("0");
    expect(formatStat(null)).toBe("-");
    expect(formatStat(Number.NaN)).toBe("-");
  });
});
