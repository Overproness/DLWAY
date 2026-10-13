import { describe, it, expect } from "vitest";
import { seedStepsForIssue } from "../../../lib/dataHub/profile/quickFix";
import type { ColumnProfile } from "../../../lib/dataHub/eda";

const numericProfile = (header: string, mean: number, std: number): ColumnProfile => ({
  header,
  kind: "numeric",
  count: 100,
  missing: 0,
  distinct: 50,
  numeric: { min: 0, max: 1000, mean, median: mean, std, histogram: [] },
});

describe("seedStepsForIssue", () => {
  it("outliers -> a filter-rows step keeping the column within [mean-3σ, mean+3σ]", () => {
    const steps = seedStepsForIssue({ kind: "outliers", column: "age", count: 3 }, numericProfile("age", 40, 10));
    expect(steps).toEqual([
      {
        transformId: "filter-rows",
        params: { conditions: [{ column: "age", operator: "between", value: "10", valueTo: "70" }] },
        label: "Keep age within 3σ",
      },
    ]);
  });

  it("outliers -> nothing when the column has no numeric profile to derive bounds from", () => {
    expect(seedStepsForIssue({ kind: "outliers", column: "age", count: 3 }, null)).toEqual([]);
    expect(seedStepsForIssue({ kind: "outliers", column: "age", count: 3 }, { header: "age", kind: "categorical", count: 1, missing: 0, distinct: 1 })).toEqual([]);
  });

  it("constant-column -> a drop-constant-columns step", () => {
    const steps = seedStepsForIssue({ kind: "constant-column", column: "country", count: 100 }, undefined);
    expect(steps).toEqual([{ transformId: "drop-constant-columns", params: { ignoreColumns: [] }, label: "Drop constant columns" }]);
  });

  it("mixed-type -> a cast-type step casting that one column to float64, failures -> null", () => {
    const steps = seedStepsForIssue({ kind: "mixed-type", column: "zip", count: 2 }, undefined);
    expect(steps).toEqual([
      {
        transformId: "cast-type",
        params: { columns: { zip: { targetType: "float64", onFailure: "null" } } },
        label: "Cast zip to number",
      },
    ]);
  });

  it("duplicate-rows -> a deduplicate-rows step keeping the first occurrence", () => {
    const steps = seedStepsForIssue({ kind: "duplicate-rows", count: 5 }, undefined);
    expect(steps).toEqual([{ transformId: "deduplicate-rows", params: { keepFirst: true }, label: "Remove duplicate rows" }]);
  });

  it("rounds ugly float bounds to a clean string", () => {
    const steps = seedStepsForIssue({ kind: "outliers", column: "x", count: 1 }, numericProfile("x", 47.2, 15.8));
    const cond = (steps[0].params as { conditions: { value: string; valueTo: string }[] }).conditions[0];
    expect(cond.value).toBe("-0.2");
    expect(cond.valueTo).toBe("94.6");
  });
});

describe("seedStepsForIssue, IQR outliers", () => {
  const issue = { kind: "outliers-iqr" as const, column: "price", count: 4, below: 1, above: 3, q1: 10, q3: 20, lower: -5, upper: 35 };

  it("seeds a filter-rows step that keeps rows inside the fences, for the user to review", () => {
    expect(seedStepsForIssue(issue, undefined)).toEqual([
      {
        transformId: "filter-rows",
        params: { conditions: [{ column: "price", operator: "between", value: "-5", valueTo: "35" }] },
        label: "Remove price outliers (1.5 x IQR)",
      },
    ]);
  });
});
