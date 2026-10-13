import { describe, it, expect } from "vitest";
import { classificationMetrics, regressionMetrics } from "@/lib/ml/metrics";
import { evaluateGate, metricValue, type GateCondition } from "@/lib/ml/qualityGate";

const classes = ["a", "b"];
// 8 rows: 6 correct → accuracy 0.75
const cls = (correct: number, total = 8) => {
  const actual = Array.from({ length: total }, (_, i) => i % 2);
  const predicted = actual.map((v, i) => (i < correct ? v : 1 - v));
  return classificationMetrics(actual, predicted, classes);
};
const threshold = (metric: string, op: GateCondition["op"], value: number): GateCondition => ({ metric, op, value, against: "threshold" });
const vsBaseline = (metric: string, op: GateCondition["op"], value: number): GateCondition => ({ metric, op, value, against: "baseline" });

describe("metricValue", () => {
  it("reads classification and regression metrics by id", () => {
    expect(metricValue(cls(6), "accuracy")).toBeCloseTo(0.75);
    expect(metricValue(cls(8), "macroF1")).toBeCloseTo(1);
    const reg = regressionMetrics([1, 2, 3, 4], [1, 2, 3, 5]);
    expect(metricValue(reg, "mae")).toBeCloseTo(0.25);
    expect(metricValue(reg, "rmse")).toBeCloseTo(0.5);
  });

  it("returns null for a metric that does not exist for the task, or has no value", () => {
    expect(metricValue(cls(6), "rmse")).toBeNull();
    expect(metricValue(regressionMetrics([1, 2, 3], [1, 2, 3]), "accuracy")).toBeNull();
    // A constant target has no R².
    expect(metricValue(regressionMetrics([2, 2, 2], [2, 2, 2]), "r2")).toBeNull();
    expect(metricValue(cls(6), "not-a-metric")).toBeNull();
  });
});

describe("evaluateGate, thresholds", () => {
  it("approves when every condition holds", () => {
    const outcome = evaluateGate({ conditions: [threshold("accuracy", ">=", 0.7), threshold("macroF1", ">", 0.5)], metrics: cls(6) });
    expect(outcome.approved).toBe(true);
    expect(outcome.results.every((r) => r.passed)).toBe(true);
    expect(outcome.summary).toContain("All 2 conditions met");
  });

  it("rejects when any condition fails and names the first failure", () => {
    const outcome = evaluateGate({ conditions: [threshold("accuracy", ">=", 0.7), threshold("accuracy", ">=", 0.9)], metrics: cls(6) });
    expect(outcome.approved).toBe(false);
    expect(outcome.results.map((r) => r.passed)).toEqual([true, false]);
    expect(outcome.summary).toContain("1 of 2 conditions not met");
    expect(outcome.summary).toContain("75.0%");
  });

  it("treats the boundary correctly for each operator", () => {
    const m = cls(6); // accuracy exactly 0.75
    const check = (op: GateCondition["op"]) => evaluateGate({ conditions: [threshold("accuracy", op, 0.75)], metrics: m }).approved;
    expect(check(">=")).toBe(true);
    expect(check("<=")).toBe(true);
    expect(check(">")).toBe(false);
    expect(check("<")).toBe(false);
  });

  it("supports lower-is-better regression metrics", () => {
    const reg = regressionMetrics([1, 2, 3, 4], [1, 2, 3, 5]);
    expect(evaluateGate({ conditions: [threshold("rmse", "<=", 0.6)], metrics: reg }).approved).toBe(true);
    expect(evaluateGate({ conditions: [threshold("rmse", "<=", 0.4)], metrics: reg }).approved).toBe(false);
  });

  it("fails a condition whose metric is missing, undefined or not defined for the task, never passes by default", () => {
    const wrongTask = evaluateGate({ conditions: [threshold("rmse", "<=", 100)], metrics: cls(6) });
    expect(wrongTask.approved).toBe(false);
    expect(wrongTask.results[0].actual).toBeNull();
    expect(wrongTask.results[0].detail).toContain("no value");

    const constantTarget = evaluateGate({ conditions: [threshold("r2", ">=", -1000)], metrics: regressionMetrics([2, 2, 2], [2, 2, 2]) });
    expect(constantTarget.approved).toBe(false);
  });

  it("never approves a gate with no conditions", () => {
    const outcome = evaluateGate({ conditions: [], metrics: cls(8) });
    expect(outcome.approved).toBe(false);
    expect(outcome.summary).toBe("The gate has no conditions.");
  });
});

describe("evaluateGate, baseline comparison", () => {
  const cohort = { partition: "test", dataVersionId: "v1" };

  it("compares the change from the baseline", () => {
    const outcome = evaluateGate({
      conditions: [vsBaseline("accuracy", ">=", 0.1)],
      metrics: cls(7),
      cohort,
      baseline: { metrics: cls(6), cohort },
    });
    expect(outcome.approved).toBe(true);
    expect(outcome.results[0].baselineActual).toBeCloseTo(0.75);

    const worse = evaluateGate({ conditions: [vsBaseline("accuracy", ">=", 0)], metrics: cls(5), cohort, baseline: { metrics: cls(6), cohort } });
    expect(worse.approved).toBe(false);
    expect(worse.results[0].detail).toContain("not met");
  });

  it("fails the condition instead of comparing evaluations that measured different things", () => {
    const base = { conditions: [vsBaseline("accuracy", ">=", 0)], metrics: cls(8) };
    const partition = evaluateGate({ ...base, cohort, baseline: { metrics: cls(6), cohort: { ...cohort, partition: "val" } } });
    expect(partition.approved).toBe(false);
    expect(partition.results[0].detail).toContain("different partitions");

    const version = evaluateGate({ ...base, cohort, baseline: { metrics: cls(6), cohort: { ...cohort, dataVersionId: "v2" } } });
    expect(version.results[0].detail).toContain("different dataset versions");

    const rows = evaluateGate({ ...base, cohort, baseline: { metrics: cls(6, 10), cohort } });
    expect(rows.results[0].detail).toContain("different numbers of rows");

    const kind = evaluateGate({ ...base, cohort, baseline: { metrics: regressionMetrics([1, 2], [1, 2]), cohort } });
    expect(kind.results[0].detail).toContain("regression evaluation");

    const otherClasses = evaluateGate({ ...base, cohort, baseline: { metrics: classificationMetrics([0, 1, 0, 1, 0, 1, 0, 1], [0, 1, 0, 1, 0, 1, 0, 1], ["x", "y"]), cohort } });
    expect(otherClasses.results[0].detail).toContain("different classes");
  });

  it("fails a baseline condition when no baseline is connected, but still checks threshold conditions", () => {
    const outcome = evaluateGate({ conditions: [threshold("accuracy", ">=", 0.5), vsBaseline("accuracy", ">=", 0)], metrics: cls(6) });
    expect(outcome.results.map((r) => r.passed)).toEqual([true, false]);
    expect(outcome.results[1].detail).toContain("no baseline evaluation is connected");
    expect(outcome.approved).toBe(false);
  });
});
