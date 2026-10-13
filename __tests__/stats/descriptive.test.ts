// The descriptive statistics and hypothesis tests, held to the golden numbers of GOLD-30…34 and to scipy for what the Mini data does not cover.
import { describe, expect, it } from "vitest";
import * as d from "../../lib/stats/descriptive";
import * as t from "../../lib/stats/tests";

const sales = [1200, 540, 200, 50, 2280, 200, 150, 100, 1150, 75, 100, 270];
const qty = [1, 4, 10, 2, 2, 50, 1, 5, 1, 3, 20, 2];
const express = [540, 50, 100, 75, 270];
const standard = [1200, 200, 2280, 200, 150, 1150, 100];
const near = (actual: number, expected: number, tolerance = 1e-4) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance);

describe("GOLD-30 descriptive statistics of sales", () => {
  const sorted = d.sortedCopy(sales);
  it("moments", () => {
    near(d.sum(sales), 6315);
    near(d.mean(sales), 526.25);
    near(d.stdev(sales), 683.0917);
    near(d.stdev(sales, true), 654.0105);
    near(d.variance(sales), 466614.2045);
    near(d.variance(sales, true), 427729.6875);
    near(d.standardError(sales), 197.1916);
    near(d.skewness(sales), 1.8646);
    near(d.kurtosis(sales), 3.2205);
    near(d.skewnessPopulation(sales), 1.623, 5e-4);
    near(d.averageDeviation(sales), 510.8333);
    near(d.trimmedMean(sales, 0.2), 398.5);
  });
  it("mode is the value met first when two tie", () => expect(d.modeFirst(sales)).toBe(200));
  it("quartiles and percentiles under both methods", () => {
    near(d.quartileInc(sorted, 1), 100);
    near(d.quartileInc(sorted, 3), 692.5);
    near(d.quartileExc(sorted, 1), 100);
    near(d.quartileExc(sorted, 3), 997.5);
    near(d.percentileInc(sorted, 0.9), 1195);
    near(d.percentileExc(sorted, 0.9), 1956);
    expect(d.percentileExc(sorted, 0.99)).toBeNaN();
  });
  it("rank and percent rank", () => {
    expect(d.rankEq(sales, 200)).toBe(6);
    expect(d.rankAvg(sales, 200)).toBe(6.5);
    expect(d.percentRank(sales, 200)).toBe(0.454);
    near(d.percentRank(sales, 200, true), 0.461, 1e-9);
    expect(d.kth(sales, 3, true)).toBe(1150);
    expect(d.kth(sales, 2, false)).toBe(75);
  });
  it("geometric, harmonic and squared sums of qty", () => {
    near(d.geometricMean(qty), 3.6039);
    near(d.harmonicMean(qty), 2.2005);
    expect(d.sumOfSquares(qty)).toBe(3065);
    near(d.sumOfSquaredDeviations(sales), 5132756.25);
  });
});

describe("regression functions on the monthly series (GOLD-35)", () => {
  const monthly = [1740, 250, 2480, 250, 1225, 370];
  const p = d.pairsOf(monthly, [1, 2, 3, 4, 5, 6]);
  it("matches", () => {
    near(d.slope(p), -175.8571);
    near(d.intercept(p), 1668);
    near(d.rSquared(p), 0.126, 5e-4);
    near(d.standardErrorOfEstimate(p), 968.6056);
    near(d.forecastLinear(7, p), 437);
  });
  it("correlation and covariance of qty and sales (GOLD-31)", () => {
    const q = d.pairsOf(sales, qty);
    near(d.pearson(q), -0.2679);
    near(d.covariance(q), -2596.9318);
    near(d.covariance(q, true), -2380.5208);
  });
});

describe("GOLD-32 two-sample and one-sample tests", () => {
  it("Welch", () => {
    const r = t.tTestUnequalVariance(express, standard);
    near(r.t, -1.6824);
    near(r.df, 7.0036);
    near(r.pTwoTail, 0.1363);
  });
  it("pooled", () => {
    const r = t.tTestEqualVariance(express, standard);
    near(r.t, -1.4322);
    expect(r.df).toBe(10);
    near(r.pTwoTail, 0.1826);
  });
  it("one-sample against 300", () => {
    const r = t.tTestOneSample(sales, 300);
    near(r.t, 1.1474);
    expect(r.df).toBe(11);
    near(r.pTwoTail, 0.2756);
  });
  it("F test of the variances", () => {
    const r = t.fTest(standard, express);
    near(r.f, 16.1966);
    near(r.pOneTail, 0.0089);
    near(r.pTwoTail, 0.01778, 1e-4);
  });
  it("one-way ANOVA of sales by category", () => {
    const r = t.anovaOneWay([
      { name: "Furniture", values: [540, 50, 150, 75, 270] },
      { name: "Office Supplies", values: [200, 100] },
      { name: "Technology", values: [1200, 200, 2280, 100, 1150] },
    ]);
    near(r.ssBetween, 1818156.25);
    near(r.ssWithin, 3314600);
    near(r.f, 2.4684);
    expect([r.dfBetween, r.dfWithin]).toEqual([2, 9]);
    near(r.p, 0.1398);
  });
  it("chi-square of ship_mode × is_Technology (GOLD-34)", () => {
    const r = t.chiSquareIndependence([[1, 4], [4, 3]]);
    near(r.chiSquare, 1.6555);
    expect(r.df).toBe(1);
    near(r.p, 0.1982);
  });
});

describe("against scipy", () => {
  it("paired t-test", () => {
    // scipy.stats.ttest_rel([5,7,6,9,8,7],[4,6,6,7,6,5]) → t=4.0, p=0.010323415
    const r = t.tTestPaired([5, 7, 6, 9, 8, 7], [4, 6, 6, 7, 6, 5]);
    near(r.t, 4, 1e-9);
    near(r.pTwoTail, 0.01032341548083145, 1e-9);
  });
  it("two-factor ANOVA without replication", () => {
    // the textbook table: rows are blocks, columns are treatments
    const rows = t.anovaTwoWay([[[4], [6], [8]], [[5], [7], [10]], [[7], [9], [12]], [[6], [8], [11]]]);
    expect(rows.map((r) => r.source)).toEqual(["Rows", "Columns", "Error", "Total"]);
    near(rows[3].ss, rows[0].ss + rows[1].ss + rows[2].ss, 1e-9);
    expect(rows[1].p).toBeLessThan(0.01);
  });
});
