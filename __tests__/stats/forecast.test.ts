// Trendlines against numpy, and the exponential-smoothing forecast against what it is meant to find: a known trend plus a known season.
import { describe, expect, it } from "vitest";
import { backtestHoldout, backtestRolling, decompose, detectSeasonality, fitEts, fitTrendline, forecastSheet, mase, movingAverage } from "../../lib/stats/forecast";
import { ols, logistic, ridge, elasticNet, predictLogistic } from "../../lib/stats/regression";

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol);

describe("trendlines (numpy)", () => {
  const x = [1, 2, 3, 4, 5, 6, 7, 8];
  const y = [2.1, 3.9, 8.2, 15.8, 31.0, 64.5, 126.0, 255.0];
  it("exponential: a e^(bx) with R² of the log fit, as Excel reports", () => {
    const t = fitTrendline(x, y, "exponential");
    near(t.coefficients[0], 1.0201402968773774, 1e-9);
    near(t.coefficients[1], 0.6884926267277324, 1e-9);
    near(t.r2, 0.9997889190226941, 1e-9);
    expect(t.equation).toMatch(/e\^/);
  });
  it("logarithmic and power and polynomial", () => {
    const x2 = [1, 2, 3, 4, 5, 6];
    const l = fitTrendline(x2, [3.0, 7.1, 9.9, 12.2, 13.8, 15.5], "logarithmic");
    near(l.coefficients[0], 2.6305383793548374, 1e-9);
    near(l.coefficients[1], 6.948628081021934, 1e-9);
    const p = fitTrendline(x2, [2.0, 5.7, 10.4, 16.0, 22.4, 29.4], "power");
    near(p.coefficients[0], 2.0054573984574553, 1e-9);
    near(p.coefficients[1], 1.4990810074410537, 1e-9);
    const q = fitTrendline(x2, [2.0, 5.7, 10.4, 16.0, 22.4, 29.4], "polynomial", 2);
    near(q.coefficients[2], 0.41607142857142854, 1e-9);
    near(q.r2, 0.999944529849459, 1e-9);
  });
  it("linear trendline of the monthly sales (GOLD-35)", () => {
    const t = fitTrendline([1, 2, 3, 4, 5, 6], [1740, 250, 2480, 250, 1225, 370], "linear");
    near(t.coefficients[1], -175.8571428, 1e-6);
    near(t.predict(7), 437, 1e-9);
    near(t.r2, 0.126, 5e-4);
  });
  it("moving average", () => expect(movingAverage([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]));
});

const series = [50.3456, 55.6216, 58.8586, 59.0968, 61.0336, 58.4464, 54.263, 52.1811, 49.8364, 49.4941, 51.1002, 55.3467, 58.8635, 64.2371, 67.6461, 70.5988, 69.7679, 67.3075, 63.6181, 60.9428, 59.0799, 58.5244, 61.9659, 65.4067, 66.4888, 72.111, 77.5534, 79.1778, 79.5418, 77.4173, 76.1178, 69.688, 68.2942, 70.4428, 70.9185, 74.6631, 78.286, 81.9519, 87.4957, 89.309, 87.7009, 86.1168, 83.528, 79.4552, 78.1735, 78.0955, 79.9074, 83.0937, 88.9937, 94.0912, 97.2491, 97.9818, 99.2599, 95.8986, 94.0792, 88.9282, 88.7863, 87.5799, 88.223, 92.8861];
// 50 + 0.8 t + 8 sin(2π t / 12) + noise (seed 1), 60 monthly points

describe("exponential smoothing and the season", () => {
  it("finds a season of 12 in monthly data, and none in a trend alone", () => {
    expect(detectSeasonality(series)).toBe(12);
    expect(detectSeasonality(Array.from({ length: 48 }, (_, i) => 10 + 2 * i))).toBe(1);
  });

  it("forecasts the next year close to the true curve, with a band that holds it", () => {
    const history = series.slice(0, 48);
    const truth = Array.from({ length: 12 }, (_, h) => 50 + 0.8 * (48 + h) + 8 * Math.sin((2 * Math.PI * (48 + h)) / 12));
    const { fit, period, points } = forecastSheet(history, 12);
    expect(period).toBe(12);
    const error = Math.sqrt(truth.reduce((s, v, i) => s + (v - points[i].value) ** 2, 0) / 12);
    expect(error).toBeLessThan(2.5);
    const inside = truth.filter((v, i) => v >= points[i].lower && v <= points[i].upper).length;
    expect(inside).toBeGreaterThanOrEqual(10);
    expect(points[11].upper - points[11].lower).toBeGreaterThan(points[0].upper - points[0].lower);
    expect(fit.alpha).toBeGreaterThanOrEqual(0);
    expect(fit.alpha).toBeLessThanOrEqual(1);
    expect(fit.rmse).toBeLessThan(2);
  });

  it("is repeatable and beats the naive forecast in a holdout test", () => {
    const a = fitEts(series.slice(0, 48), { period: 12, trend: "additive", seasonal: "additive" });
    const b = fitEts(series.slice(0, 48), { period: 12, trend: "additive", seasonal: "additive" });
    expect(a.alpha).toBe(b.alpha);
    const result = backtestHoldout(series, 12, (history, steps) => fitEts(history, { period: 12 }).forecast(steps).map((p) => p.value));
    const naive = backtestHoldout(series, 12, (history, steps) => Array.from({ length: steps }, () => history[history.length - 1]));
    expect(result.rmse).toBeLessThan(naive.rmse);
    expect(result.mase).toBeLessThan(naive.mase);
  });

  it("multiplicative season and damped trend run and give sensible numbers", () => {
    const positive = series.map((v) => v + 100);
    const m = fitEts(positive.slice(0, 48), { period: 12, seasonal: "multiplicative", trend: "damped" });
    const first = m.forecast(3);
    expect(first[0].value).toBeGreaterThan(100);
    expect(first[2].value).toBeLessThan(400);
  });

  it("rolling-origin back-test", () => {
    const r = backtestRolling(series, 6, 36, (h, s) => fitEts(h, { period: 12 }).forecast(s).map((p) => p.value), 6);
    expect(r.actual.length).toBe(24);
    expect(Number.isFinite(r.mape)).toBe(true);
  });

  it("classical decomposition recovers the trend and a season of size 8", () => {
    const d = decompose(series, 12);
    const indices = d.indices;
    near(indices.reduce((s, v) => s + v, 0), 0, 1e-9);
    // the season peaks where sin peaks: around month 3 (index 2)
    expect(indices.indexOf(Math.max(...indices))).toBeGreaterThanOrEqual(2);
    expect(Math.max(...indices)).toBeGreaterThan(6);
    expect(Math.max(...indices)).toBeLessThan(10);
    expect(d.trend[0]).toBeNull();
  });

  it("MASE is relative to the naive step", () => expect(mase([3], [2], [1, 2, 3], 1)).toBe(1));
});

describe("regression (statsmodels / GOLD-36)", () => {
  const qty = [1, 4, 10, 2, 2, 50, 1, 5, 1, 3, 20, 2];
  const price = [1200, 150, 20, 25, 1200, 5, 150, 20, 1150, 25, 5, 150];
  const sales = [1200, 540, 200, 50, 2280, 200, 150, 100, 1150, 75, 100, 270];
  it("GOLD-36: sales ~ qty + unit_price", () => {
    const fit = ols(qty.map((q, i) => [q, price[i]]), sales, { names: ["qty", "unit_price"] });
    near(fit.coefficients[0], 77.4343, 1e-4);
    near(fit.coefficients[1], 2.7995, 1e-4);
    near(fit.coefficients[2], 1.2446, 1e-4);
    near(fit.r2, 0.832, 5e-4);
    near(fit.adjustedR2, 0.7947, 5e-4);
    expect(fit.names).toEqual(["Intercept", "qty", "unit_price"]);
    expect(fit.dfResidual).toBe(9);
    expect(fit.vif.length).toBe(2);
    near(fit.residuals.reduce((s, v) => s + v, 0), 0, 1e-8);
    near(fit.pValues[2], 1.27847401e-4, 1e-9);
    near(fit.standardErrors[0], 136.64329008, 1e-6);
    // the variance counts as a parameter, as R's AIC does (statsmodels counts the coefficients only: 174.24 and 175.70)
    near(fit.aic, 174.2408957199085 + 2, 1e-6);
    near(fit.bic, 175.6956156692725 + Math.log(12), 1e-6);
    near(fit.vif[0], 1.139849941433441, 1e-9);
    near(fit.durbinWatson, 2.1147231742411363, 1e-9);
    near(fit.cooksDistance[0], 0.38037929, 1e-7);
  });
  it("simple regression of the monthly sales on the month number (GOLD-35), with Excel's Regression tool output", () => {
    const fit = ols([[1], [2], [3], [4], [5], [6]], [1740, 250, 2480, 250, 1225, 370]);
    near(fit.coefficients[1], -175.8571428, 1e-6);
    near(fit.coefficients[0], 1668, 1e-9);
    near(fit.standardError, 968.6055883, 1e-5);
    near(fit.pValues[1], 0.48984769, 1e-7);
    near(fit.standardErrors[1], 231.54102206, 1e-6);
    near(fit.f, 0.5768516428, 1e-8);
    near(fit.fP, 0.48984768756, 1e-8);
    near(fit.ciLow[0], -835.58365865, 1e-5);
    near(fit.ciHigh[1], 467.0037945, 1e-5);
  });
  it("rejects a predictor that is a copy of another", () => {
    expect(() => ols([[1, 2], [2, 4], [3, 6], [4, 8], [5, 10]], [1, 2, 3, 5, 4])).toThrow(/move together/);
  });
  it("ridge shrinks, and with lambda 0 is the least-squares line", () => {
    const x = qty.map((q, i) => [q, price[i]]);
    const plain = ols(x, sales);
    const r0 = ridge(x, sales, 0);
    near(r0.intercept, plain.coefficients[0], 1e-6);
    near(r0.coefficients[1], plain.coefficients[2], 1e-8);
    const big = ridge(x, sales, 10);
    expect(Math.abs(big.coefficients[1])).toBeLessThan(Math.abs(r0.coefficients[1]));
  });
  it("lasso sets a useless predictor to zero", () => {
    const noise = qty.map((_, i) => ((i * 7919) % 13) / 13);
    const fit = elasticNet(qty.map((q, i) => [price[i], noise[i]]), sales, 60, 1);
    expect(fit.coefficients[1]).toBe(0);
    expect(fit.coefficients[0]).toBeGreaterThan(0);
  });
  it("logistic regression recovers the direction and gives odds ratios", () => {
    const x = Array.from({ length: 40 }, (_, i) => [i / 4 - 5]);
    const yb = x.map((r, i) => (r[0] + Math.sin(i * 12.9898) * 2 > 0 ? 1 : 0));
    const fit = logistic(x, yb, { names: ["x"] });
    expect(fit.converged).toBe(true);
    expect(fit.coefficients[1]).toBeGreaterThan(0);
    near(fit.oddsRatios[1], Math.exp(fit.coefficients[1]), 1e-12);
    expect(fit.pseudoR2).toBeGreaterThan(0.3);
    expect(predictLogistic(fit, [[-5]])[0]).toBeLessThan(0.2);
    expect(predictLogistic(fit, [[5]])[0]).toBeGreaterThan(0.8);
  });
});
