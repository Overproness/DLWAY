import { describe, expect, it } from "vitest";
import { describeCondition, findFailureSlices, matchesCondition, rowsOfSlice } from "@/lib/ml/errors/slices";
import type { FeatureColumn } from "@/lib/ml/errors/types";
import { makeRandom } from "@/lib/ml/explain/random";

interface Fixture {
  columns: FeatureColumn[];
  errors: number[];
}

/** A table of customers: `region`, `plan`, `age` and `tenure`. `plant` raises the error rate for part of the rows. */
function customers(seed: number, n: number, base: number, plant?: { rate: number; where: (row: { region: string; age: number; plan: string; tenure: number }) => boolean }): Fixture {
  const random = makeRandom(seed);
  const regions = ["north", "south", "east", "west"];
  const plans = ["basic", "plus", "pro"];
  const region: string[] = [];
  const plan: string[] = [];
  const age: number[] = [];
  const tenure: number[] = [];
  const errors: number[] = [];
  for (let i = 0; i < n; i++) {
    const row = { region: regions[Math.floor(random() * 4)], plan: plans[Math.floor(random() * 3)], age: 20 + random() * 50, tenure: random() * 60 };
    region.push(row.region);
    plan.push(row.plan);
    age.push(row.age);
    tenure.push(row.tenure);
    errors.push(random() < (plant?.where(row) ? plant.rate : base) ? 1 : 0);
  }
  return {
    errors,
    columns: [
      { name: "region", kind: "categorical", values: region },
      { name: "plan", kind: "categorical", values: plan },
      { name: "age", kind: "numeric", values: age },
      { name: "tenure", kind: "numeric", values: tenure },
    ],
  };
}

describe("failure slices", () => {
  it("finds a planted slice and ranks it first", () => {
    // The error rate is five times higher (6% → 30%) for northern customers under 30.
    const { errors, columns } = customers(1, 6000, 0.06, { rate: 0.3, where: (r) => r.region === "north" && r.age < 30 });
    const result = findFailureSlices(errors, columns, "error-rate");
    expect(result.slices.length).toBeGreaterThan(0);
    const first = result.slices[0];
    expect(first.conditions.map((c) => c.column).sort()).toEqual(["age", "region"]);
    expect(first.label).toMatch(/region = north/);
    expect(first.label).toMatch(/age < /);
    expect(first.rate).toBeGreaterThan(0.25);
    expect(first.rate).toBeLessThan(0.36);
    expect(first.restRate).toBeLessThan(0.09);
    expect(first.pAdjusted).toBeLessThan(0.05);
    expect(first.interval[0]).toBeLessThan(first.rate);
    expect(first.interval[1]).toBeGreaterThan(first.rate);
    expect(first.errors).toBe(Math.round(first.rate * first.support));
    expect(first.lift).toBeGreaterThan(3);
    // Every slice beats its overall rate and the list is in ranking order.
    for (const s of result.slices) expect(s.rate).toBeGreaterThan(result.overall);
    for (let i = 1; i < result.slices.length; i++) expect(result.slices[i - 1].score).toBeGreaterThanOrEqual(result.slices[i].score);
  });

  it("finds a tripled error rate too, among the slices", () => {
    const { errors, columns } = customers(2, 8000, 0.08, { rate: 0.24, where: (r) => r.plan === "pro" && r.tenure < 12 });
    const result = findFailureSlices(errors, columns, "error-rate");
    expect(result.slices.some((s) => s.conditions.some((c) => c.column === "plan" && c.value === "pro") && s.conditions.some((c) => c.column === "tenure"))).toBe(true);
  });

  it("opens the rows of a slice", () => {
    const { errors, columns } = customers(3, 4000, 0.05, { rate: 0.4, where: (r) => r.region === "south" });
    const slice = findFailureSlices(errors, columns, "error-rate").slices[0];
    const rows = rowsOfSlice(slice, columns);
    expect(rows).toHaveLength(slice.support);
    expect(rows.every((i) => columns[0].values[i] === "south")).toBe(true);
  });

  it("finds nothing on data where the errors have nothing to do with the columns (at most 5% of repeats)", () => {
    let falseAlarms = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const { errors, columns } = customers(1000 + seed, 1500, 0.12);
      if (findFailureSlices(errors, columns, "error-rate").slices.length > 0) falseAlarms++;
    }
    expect(falseAlarms).toBeLessThanOrEqual(5);
  });

  it("does not report a slice smaller than the floor, however bad", () => {
    const n = 3000;
    const flag = Array.from({ length: n }, (_, i) => (i < 12 ? "rare" : "common"));
    const errors = flag.map((f) => (f === "rare" ? 1 : 0));
    const result = findFailureSlices(errors, [{ name: "flag", kind: "categorical", values: flag }], "error-rate");
    expect(result.slices).toEqual([]);
  });

  it("keeps a pair only when it beats both of its parents", () => {
    // The error is all in region = north; age adds nothing. Pairs of north with an age band do not beat the plain north slice by much,
    // and no pair may be reported that is not above both of its parents.
    const { errors, columns } = customers(5, 6000, 0.05, { rate: 0.3, where: (r) => r.region === "north" });
    const result = findFailureSlices(errors, columns, "error-rate");
    expect(result.slices[0].conditions).toHaveLength(1);
    expect(result.slices[0].label).toBe("region = north");
    for (const pair of result.slices.filter((s) => s.conditions.length === 2)) {
      const parents = pair.conditions.map((c) => result.slices.find((s) => s.conditions.length === 1 && s.label === describeCondition(c)));
      for (const parent of parents) if (parent) expect(pair.rate).toBeGreaterThan(parent.rate);
    }
  });

  it("finds where the residuals are large for a regression model", () => {
    const random = makeRandom(9);
    const n = 3000;
    const region = Array.from({ length: n }, () => (random() < 0.3 ? "far" : "near"));
    const errors = region.map((r) => Math.abs((random() - 0.5) * (r === "far" ? 20 : 4)));
    const result = findFailureSlices(errors, [{ name: "distance", kind: "categorical", values: region }], "mean-absolute-residual");
    expect(result.measure).toBe("mean-absolute-residual");
    expect(result.slices[0].label).toBe("distance = far");
    expect(result.slices[0].errors).toBeNull();
    expect(result.slices[0].rate).toBeGreaterThan(result.slices[0].restRate * 3);
  });

  it("returns nothing when there are no errors, too few rows, or no usable columns", () => {
    expect(findFailureSlices(new Array(500).fill(0), customers(1, 500, 0).columns, "error-rate").slices).toEqual([]);
    expect(findFailureSlices([1, 0, 1], [{ name: "a", kind: "categorical", values: ["x", "y", "x"] }], "error-rate").slices).toEqual([]);
    expect(findFailureSlices(customers(1, 500, 0.2).errors, [], "error-rate").slices).toEqual([]);
  });

  it("is repeatable", () => {
    const a = customers(4, 3000, 0.07, { rate: 0.3, where: (r) => r.age > 60 });
    const first = findFailureSlices(a.errors, a.columns, "error-rate");
    const second = findFailureSlices(a.errors, a.columns, "error-rate");
    expect(second).toEqual(first);
    expect(first.candidatesTested).toBeGreaterThan(10);
  });
});

describe("conditions", () => {
  it("are described in words and matched against values", () => {
    expect(describeCondition({ column: "age", kind: "range", low: null, high: 30 })).toBe("age < 30");
    expect(describeCondition({ column: "age", kind: "range", low: 60.123, high: null })).toBe("age ≥ 60.1");
    expect(describeCondition({ column: "age", kind: "range", low: 30, high: 40 })).toBe("30 ≤ age < 40");
    expect(describeCondition({ column: "plan", kind: "equals", value: "pro" })).toBe("plan = pro");
    expect(matchesCondition({ column: "age", kind: "range", low: 30, high: 40 }, 30)).toBe(true);
    expect(matchesCondition({ column: "age", kind: "range", low: 30, high: 40 }, 40)).toBe(false);
    expect(matchesCondition({ column: "plan", kind: "equals", value: "pro" }, "pro")).toBe(true);
    expect(matchesCondition({ column: "x", kind: "equals", value: "1" }, 1)).toBe(true);
    expect(matchesCondition({ column: "plan", kind: "equals", value: "pro" }, null)).toBe(false);
  });
});
