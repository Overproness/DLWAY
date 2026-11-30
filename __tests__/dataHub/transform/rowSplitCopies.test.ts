// "Split again so copies stay together": a grouped split with no group column keeps rows with the same features in one part, and an earlier split column
// is never taken for a group.

import { describe, expect, it } from "vitest";
import { rowSplit } from "@/lib/ml/preprocessing/transforms/mlprep/rowSplit";
import { deriveInitialRoles } from "@/lib/dataHub/schema/mlSchema";
import type { DataFrame } from "@/lib/ml/preprocessing/types";

const n = 200;
// Rows 0 to 99 are all different; rows 100 to 199 repeat them.
const df: DataFrame = {
  rowCount: n,
  columns: [
    { name: "id", type: "int64", values: Array.from({ length: n }, (_, i) => i) },
    { name: "a", type: "float64", values: Array.from({ length: n }, (_, i) => (i % 100) / 7) },
    { name: "b", type: "string", values: Array.from({ length: n }, (_, i) => `v${(i % 100) % 13}`) },
  ],
};

describe("a grouped split that keeps copies together", () => {
  const parts = rowSplit.transform(df, { mode: "grouped", identicalOn: ["a", "b"], trainPercent: 70, valPercent: 15, testPercent: 15, seed: 42, keyColumn: "id" }, {}).df.columns.find((c) => c.name === "split")!.values as string[];

  it("puts every row in the same part as its copy", () => {
    for (let i = 0; i < 100; i++) expect(parts[i + 100]).toBe(parts[i]);
  });

  it("still gives each part about its share", () => {
    const count = (part: string) => parts.filter((p) => p === part).length;
    expect(count("train")).toBeGreaterThanOrEqual(136);
    expect(count("val")).toBeGreaterThan(20);
    expect(count("test")).toBeGreaterThan(20);
  });

  it("still asks for a column when neither a column nor the copy columns are given", () => {
    expect(() => rowSplit.transform(df, { mode: "grouped", trainPercent: 70, valPercent: 15, testPercent: 15, seed: 1 }, {})).toThrow(/Choose the column to group by/);
  });
});

describe("the role suggested for a split column", () => {
  const hint = (name: string) => ({ name, type: "string" as const, uniqueRatio: 0.02, missingRatio: 0 });

  it("is split (never a feature, never a group)", () => {
    expect(deriveInitialRoles([hint("split"), hint("data_split"), hint("cohort"), hint("fold")]).map((r) => r.role)).toEqual(["split", "split", "group", "group"]);
  });
});
