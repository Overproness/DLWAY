// Distribution fitting and Q-Q points, stepwise selection, heteroscedasticity tests and ARIMA: each against data whose answer is known (drawn from a seeded generator).
import { describe, expect, it } from "vitest";
import { DISTRIBUTIONS, fitDistribution, fitDistributions, qqCorrelation, qqPoints } from "../../lib/stats/fit";
import { stepwiseSelect } from "../../lib/stats/stepwise";
import { breuschPagan, whiteTest } from "../../lib/stats/heteroscedasticity";
import { autoArima, chooseDifferences, fitArima, kpss } from "../../lib/stats/arima";
import { normalInv } from "../../lib/stats/special";
import { seededRandom } from "../../lib/stats/optimize";

const normal = (rand: () => number): number => normalInv(Math.min(Math.max(rand(), 1e-12), 1 - 1e-12));

describe("distribution fitting", () => {
  const rand = seededRandom(7);
  const gauss = Array.from({ length: 800 }, () => 50 + 8 * normal(rand));
  const lognormal = Array.from({ length: 800 }, () => Math.exp(1 + 0.6 * normal(rand)));
  const gammaLike = Array.from({ length: 800 }, () => -Math.log(1 - rand()) * 3 - Math.log(1 - rand()) * 3); // gamma(2, 3)
  const counts = Array.from({ length: 800 }, () => {
    let k = 0;
    let p = Math.exp(-4);
    let s = p;
    const u = rand();
    while (u > s && k < 100) s += (p *= 4 / ++k);
    return k;
  });

  it("recovers the parameters and ranks the true family first", () => {
    const n = fitDistribution("normal", gauss);
    expect(n.parameters.mean).toBeCloseTo(50, 0);
    expect(n.parameters.sd).toBeGreaterThan(7.5);
    expect(n.parameters.sd).toBeLessThan(8.5);
    expect(fitDistributions(gauss).fits[0].distribution).toBe("normal");
    expect(fitDistributions(lognormal).fits[0].distribution).toBe("lognormal");
    const g = fitDistribution("gamma", gammaLike);
    expect(g.parameters.shape).toBeGreaterThan(1.7);
    expect(g.parameters.shape).toBeLessThan(2.4);
    expect(g.parameters.scale).toBeGreaterThan(2.5);
    expect(g.parameters.scale).toBeLessThan(3.6);
    expect(fitDistributions(gammaLike).fits[0].distribution).toBe("gamma");
    const poisson = fitDistributions(counts);
    expect(poisson.fits[0].distribution).toBe("poisson");
    expect(poisson.fits[0].parameters.lambda).toBeGreaterThan(3.7);
    // A number below zero rules the positive-only families out, with the reason.
    expect(fitDistributions(gauss.map((v) => v - 60)).refused.map((r) => r.distribution)).toEqual(expect.arrayContaining(["lognormal", "exponential", "gamma", "weibull", "poisson"]));
    expect(DISTRIBUTIONS.length).toBe(6);
  });

  it("fits a Weibull by maximum likelihood", () => {
    const r = seededRandom(3);
    const x = Array.from({ length: 1500 }, () => 20 * (-Math.log(1 - r())) ** (1 / 1.8));
    const w = fitDistribution("weibull", x);
    expect(w.parameters.shape).toBeGreaterThan(1.7);
    expect(w.parameters.shape).toBeLessThan(1.9);
    expect(w.parameters.scale).toBeGreaterThan(19);
    expect(w.parameters.scale).toBeLessThan(21);
  });

  it("draws a Q-Q table whose points lie on the diagonal for the right family and bend for the wrong one", () => {
    const right = qqPoints(gauss, "normal");
    const wrong = qqPoints(lognormal, "normal");
    expect(right).toHaveLength(800);
    expect(right[0].sample).toBeLessThan(right[799].sample);
    expect(qqCorrelation(right)).toBeGreaterThan(0.998);
    expect(qqCorrelation(wrong)).toBeLessThan(0.97);
    // The middle of a normal sample sits at the mean.
    expect(right[399].theoretical).toBeCloseTo(fitDistribution("normal", gauss).parameters.mean, 0);
  });
});

describe("stepwise selection", () => {
  const rand = seededRandom(11);
  const n = 300;
  const x = Array.from({ length: n }, () => [normal(rand), normal(rand), normal(rand), normal(rand), normal(rand)]);
  const y = x.map((r) => 3 + 2 * r[0] - 1.5 * r[2] + 0.5 * normal(rand));
  const names = ["a", "b", "c", "d", "e"];

  it("finds the two predictors that matter, forward, backward and both ways, by AIC", () => {
    for (const direction of ["forward", "backward", "both"] as const) {
      const r = stepwiseSelect(x, y, names, { direction, criterion: "aic" });
      expect(r.predictors, direction).toEqual([0, 2]);
    }
  });

  it("records each step with its score, and the scores improve", () => {
    const r = stepwiseSelect(x, y, names, { direction: "forward", criterion: "bic" });
    expect(r.steps[0].action).toBe("start");
    expect(r.steps.slice(1).map((s) => s.name)).toEqual(["a", "c"]);
    expect(r.steps[2].bic).toBeLessThan(r.steps[1].bic);
    expect(r.steps[1].bic).toBeLessThan(r.steps[0].bic);
  });

  it("by p-value enters at 0.05 and leaves above 0.1", () => {
    const r = stepwiseSelect(x, y, names, { direction: "both", criterion: "p-value" });
    expect(r.predictors).toEqual([0, 2]);
    expect(r.steps.slice(1).every((s) => (s.p ?? 1) < 0.05)).toBe(true);
    const back = stepwiseSelect(x, y, names, { direction: "backward", criterion: "p-value" });
    expect(back.predictors).toEqual([0, 2]);
    expect(back.steps.filter((s) => s.action === "remove").map((s) => s.name).sort()).toEqual(["b", "d", "e"]);
  });

  it("keeps a predictor the caller insists on", () => {
    expect(stepwiseSelect(x, y, names, { direction: "backward", criterion: "aic", keep: [4] }).predictors).toEqual([0, 2, 4]);
  });
});

describe("heteroscedasticity tests", () => {
  const rand = seededRandom(5);
  const n = 400;
  const x = Array.from({ length: n }, () => [rand() * 10, normal(rand)]);
  const flat = x.map((r) => 1 + 2 * r[0] + r[1] + normal(rand));
  const fan = x.map((r) => 1 + 2 * r[0] + r[1] + normal(rand) * (0.2 + r[0] * 0.5));
  const bowl = x.map((r) => 1 + 2 * r[0] + r[1] + normal(rand) * (0.5 + 0.08 * (r[0] - 5) ** 2));

  it("Breusch–Pagan flags a spread that grows with a predictor and passes an even one", () => {
    expect(breuschPagan(x, flat).p).toBeGreaterThan(0.05);
    const r = breuschPagan(x, fan);
    expect(r.p).toBeLessThan(0.001);
    expect(r.df).toBe(2);
    expect(r.statistic).toBeGreaterThan(20);
  });

  it("White's test also finds a spread that bends (which Breusch–Pagan misses)", () => {
    expect(whiteTest(x, flat).p).toBeGreaterThan(0.05);
    expect(whiteTest(x, fan).p).toBeLessThan(0.001);
    expect(whiteTest(x, bowl).p).toBeLessThan(0.001);
    expect(breuschPagan(x, bowl).p).toBeGreaterThan(whiteTest(x, bowl).p);
    expect(whiteTest(x, fan).df).toBe(5);
  });
});

describe("ARIMA", () => {
  it("recovers an AR(1) coefficient and forecasts back toward the mean", () => {
    const rand = seededRandom(21);
    const y: number[] = [10];
    for (let t = 1; t < 600; t++) y.push(10 + 0.7 * (y[t - 1] - 10) + normal(rand));
    const fit = fitArima(y, { p: 1, d: 0, q: 0 });
    expect(fit.ar[0]).toBeGreaterThan(0.62);
    expect(fit.ar[0]).toBeLessThan(0.78);
    expect(fit.mean).toBeCloseTo(10, 0);
    expect(fit.sigma2).toBeGreaterThan(0.8);
    expect(fit.sigma2).toBeLessThan(1.25);
    const f = fit.forecast(30);
    expect(f).toHaveLength(30);
    expect(Math.abs(f[29].value - fit.mean)).toBeLessThan(Math.abs(f[0].value - fit.mean) + 0.5);
    // The band widens, and settles at the spread of the series.
    expect(f[29].upper - f[29].lower).toBeGreaterThan(f[0].upper - f[0].lower);
  });

  it("recovers an MA(1) coefficient", () => {
    const rand = seededRandom(33);
    const e = Array.from({ length: 800 }, () => normal(rand));
    const y = e.map((v, t) => v + (t > 0 ? 0.6 * e[t - 1] : 0));
    const fit = fitArima(y, { p: 0, d: 0, q: 1 });
    expect(fit.ma[0]).toBeGreaterThan(0.5);
    expect(fit.ma[0]).toBeLessThan(0.7);
  });

  it("differences a random walk with drift once (KPSS) and continues the drift", () => {
    const rand = seededRandom(9);
    const y: number[] = [100];
    for (let t = 1; t < 300; t++) y.push(y[t - 1] + 0.5 + 0.4 * normal(rand));
    expect(kpss(y)).toBeGreaterThan(0.463);
    expect(chooseDifferences(y)).toBe(1);
    const auto = autoArima(y, { maxP: 2, maxQ: 2 });
    expect(auto.best.d).toBe(1);
    expect(auto.tried[0].aic).toBeLessThanOrEqual(auto.tried[auto.tried.length - 1].aic);
    const f = fitArima(y, { p: 0, d: 1, q: 0 }).forecast(5);
    // A pure random walk is flat from the last value: the forecast starts where the series ended.
    expect(f[0].value).toBeCloseTo(y[y.length - 1], 6);
    expect(f[4].upper - f[4].lower).toBeGreaterThan((f[0].upper - f[0].lower) * 2);
  });

  it("repeats a season with a seasonal difference", () => {
    const rand = seededRandom(4);
    const y = Array.from({ length: 96 }, (_, t) => 50 + 10 * Math.sin((2 * Math.PI * t) / 12) + 0.3 * normal(rand));
    const fit = fitArima(y, { p: 0, d: 0, q: 0 }, { seasonalPeriod: 12 });
    const f = fit.forecast(12);
    f.forEach((point, h) => expect(Math.abs(point.value - (50 + 10 * Math.sin((2 * Math.PI * (96 + h)) / 12)))).toBeLessThan(1.5));
  });

  it("refuses a series that is too short", () => {
    expect(() => fitArima([1, 2, 3], { p: 1, d: 0, q: 1 })).toThrow(/too short/);
  });
});
