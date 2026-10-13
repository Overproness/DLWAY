// The distribution-free tests, count and proportion tests, corrections and bootstrap, against scipy and statsmodels (values computed outside this repository).
import { describe, expect, it } from "vitest";
import * as np from "../../lib/stats/nonparametric";

const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol);

describe("rank tests", () => {
  const express = [540, 50, 100, 75, 270];
  const standard = [1200, 200, 2280, 200, 150, 1150, 100];
  const a2 = [1.1, 2.3, 3.2, 4.8, 5.1, 6.7];
  const b2 = [2.2, 3.9, 7.4, 8.1, 9.3, 10.5, 11.8];
  it("Mann–Whitney: asymptotic with ties, exact without", () => {
    const asym = np.mannWhitney(express, standard);
    expect(asym.method).toBe("asymptotic");
    near(asym.statistic, 8.5);
    near(asym.p, 0.1659764870300503, 1e-12);
    const exact = np.mannWhitney(a2, b2);
    expect(exact.method).toBe("exact");
    near(exact.statistic, 8);
    near(exact.p, 0.07342657342657342, 1e-12);
  });
  it("Wilcoxon signed-rank: exact, and approximate with a zero dropped and a tie", () => {
    const exact = np.wilcoxonSignedRank([1.5, -0.3, 2.2, 0.8, -1.1, 3.4, 0.6, 2.9, -0.2, 1.7]);
    expect(exact.method).toBe("exact");
    near(exact.statistic, 8);
    near(exact.p, 0.048828125, 1e-12);
    const approx = np.wilcoxonSignedRank([1.5, -0.3, 2.2, 0.8, -1.1, 3.4, 0.6, 2.9, -0.2, 1.7, 0, 2.2]);
    expect(approx.method).toBe("asymptotic");
    near(approx.p, 0.026157182329284684, 1e-9);
  });
  it("Kruskal–Wallis", () => {
    const r = np.kruskalWallis([[27, 2, 4, 18, 7, 9], [20, 8, 14, 36, 21, 22], [34, 31, 3, 23, 30, 6]]);
    near(r.h, 2.853801169590639, 1e-10);
    near(r.p, 0.240051790590007, 1e-10);
    expect(r.df).toBe(2);
  });
  it("two-sample Kolmogorov–Smirnov, exact for small samples (scipy's exact method)", () => {
    const r = np.ksTwoSample(a2, b2);
    expect(r.method).toBe("exact");
    near(r.d, 0.7142857142857143, 1e-12);
    near(r.p, 0.038461538461538464, 1e-12);
    const x = [2.0409, -2.5557, 0.4181, -0.5678, -0.4526, -0.2156, -2.02, -0.2319, -0.8652, 3.323, 0.2258, -0.3526, -0.2813, -0.668, -1.0552, -0.3908, 0.4819, -0.2386, 0.9578, -0.1998, 0.0243, 1.5458, 0.5451, -0.5052, -0.1828];
    const y = [1.0405, 2.4351, 0.2304, 0.2564, 1.5023, -0.3865, 0.2083, 1.3825, 1.0804, 0.5915, 1.1701, -2.3282, 1.5213, -0.4596, -1.1686, 0.7764, 1.2005, 0.0552, -0.5764, 0.5261, 0.4473, 1.9056, 1.2474, 0.6938, 1.6116, 0.2945, -0.4259, 1.0841, 1.0825, 0.2852];
    const big = np.ksTwoSample(x, y);
    near(big.d, 0.48, 1e-9);
    near(big.p, 0.0022786429868491844, 1e-9);
  });
  it("midranks", () => expect(np.ranks([10, 20, 20, 30]).ranks).toEqual([1, 2.5, 2.5, 4]));
});

describe("Shapiro–Wilk (scipy)", () => {
  it("n = 11, 5 and 3", () => {
    const a = np.shapiroWilk([148, 154, 158, 160, 161, 162, 166, 170, 182, 195, 236]);
    near(a.w, 0.7888146948353875, 1e-9);
    near(a.p, 0.006703814056502984, 1e-8);
    const b = np.shapiroWilk([2.1, 3.4, 4.0, 5.5, 9.9]);
    near(b.w, 0.8940035848324793, 1e-9);
    near(b.p, 0.3776358564278237, 1e-6);
    const c = np.shapiroWilk([1.0, 2.5, 4.0]);
    near(c.w, 1, 1e-9);
    near(c.p, 1, 1e-9);
  });
  it("n = 40 normal and n = 30 exponential", () => {
    const normal = [8.396, 7.351, 9.503, 10.841, 12.272, 10.219, 8.895, 8.43, 11.497, 13.27, 10.546, 7.533, 8.083, 13.2, 10.406, 6.536, 9.833, 7.674, 8.741, 9.024, 8.573, 11.107, 9.874, 8.821, 10.819, 11.66, 6.714, 9.487, 8.039, 9.654, 7.421, 10.041, 9.924, 9.391, 7.904, 9.208, 7.817, 7.29, 10.45, 7.781];
    const r = np.shapiroWilk(normal);
    near(r.w, 0.9697456671488416, 1e-9);
    near(r.p, 0.3532888978452031, 1e-6);
    const skewed = [2.948, 0.73, 0.752, 0.614, 4.234, 2.677, 0.025, 1.133, 0.187, 2.496, 2.027, 1.561, 1.199, 2.833, 0.649, 0.808, 5.179, 2.554, 2.648, 0.253, 1.657, 0.778, 0.24, 2.988, 4.303, 1.83, 4.916, 0.24, 1.775, 4.361];
    const e = np.shapiroWilk(skewed);
    near(e.w, 0.9171248864267612, 1e-9);
    near(e.p, 0.02260335594489453, 1e-6);
  });
});

describe("counts and proportions", () => {
  it("Fisher's exact test", () => {
    const a = np.fisherExact([[8, 2], [1, 5]]);
    near(a.p, 0.034965034965034975, 1e-12);
    near(a.oddsRatio, 20, 1e-12);
    near(np.fisherExact([[3, 7], [9, 2]]).p, 0.02997312285237981, 1e-12);
  });
  it("McNemar, with the correction and exact", () => {
    const c = np.mcnemar(12, 4);
    near(c.statistic, 3.0625, 1e-12);
    near(c.p, 0.08011831372763421, 1e-9);
    near(np.mcnemar(12, 4, true).p, 0.076812744140625, 1e-12);
  });
  it("proportion z-tests and Wilson interval", () => {
    const one = np.proportionZTest(45, 100, 0.5);
    near(one.z, -1, 1e-12);
    near(one.p, 0.31731050786291415, 1e-12);
    const two = np.proportionZTest(45, 100, undefined, 60, 110);
    near(two.z, -1.3816985594155142, 1e-9);
    near(two.p, 0.16706427691489423, 1e-9);
    const w = np.wilsonInterval(45, 100);
    near(w[0], 0.35614537979511973, 1e-9);
    near(w[1], 0.5475539700255787, 1e-9);
  });
});

describe("many tests, sample size, bootstrap", () => {
  const p = [0.01, 0.04, 0.03, 0.005, 0.2, 0.5];
  it("adjusted p-values", () => {
    expect(np.adjustPValues(p, "bonferroni").map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.06, 0.24, 0.18, 0.03, 1, 1]);
    expect(np.adjustPValues(p, "holm").map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.05, 0.12, 0.12, 0.03, 0.4, 0.5]);
    expect(np.adjustPValues(p, "benjamini-hochberg").map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.03, 0.06, 0.06, 0.03, 0.24, 0.5]);
    expect(np.adjustPValues(p, "benjamini-yekutieli").map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.0735, 0.147, 0.147, 0.0735, 0.588, 1]);
  });
  it("sample sizes and power", () => {
    expect(np.sampleSizeTwoMeans(5, 10)).toBe(63);
    expect(np.sampleSizeTwoProportions(0.1, 0.15)).toBe(686);
    near(np.powerTwoMeans(5, 10, 63), 0.8, 0.01);
    near(np.minimumDetectableEffect(63, 10), 5, 0.05);
  });
  it("bootstrap interval of the mean holds the estimate and repeats with a seed", () => {
    const data = [540, 50, 100, 75, 270, 1200, 200, 2280, 150, 1150, 100, 200];
    const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
    const a = np.bootstrapCI(data, mean, { seed: 11, resamples: 1000 });
    const b = np.bootstrapCI(data, mean, { seed: 11, resamples: 1000 });
    expect(a.low).toBe(b.low);
    expect(a.low).toBeLessThan(a.estimate);
    expect(a.high).toBeGreaterThan(a.estimate);
    near(a.estimate, 526.25, 1e-9);
  });
});
