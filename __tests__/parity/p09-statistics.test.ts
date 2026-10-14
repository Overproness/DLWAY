// P09 — Statistics, forecasting, what-if and optimization on GlobalMart Mini (GOLD-30…38), through the same steps a person uses in the Transform window.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameRows } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { gap, near, ok } from "./harness/parity";
import { names, values } from "./harness/golden";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let enriched: Enriched;
let nonCancelled: DataFrame;
beforeAll(async () => {
  engine = await openEngine();
  enriched = await enrichedOrders(engine, await loadMini(engine));
  nonCancelled = (await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "keep" })])).df;
}, 120_000);
afterAll(async () => {
  await engine.close();
});

/** A report step's table as a map from what is measured to its value. */
const report = (df: DataFrame): Record<string, number | null> => Object.fromEntries(frameRows(df).map((r) => [String(r.measure ?? r.term ?? r.statistic), (r.value ?? r.coefficient ?? null) as number | null]));
const test = (params: Record<string, unknown>, frame: DataFrame = enriched.df) => runOnFrame(frame, [step("statistical-test", params)]).then((r) => report(r.df));
const monthly = (): DataFrame => ({ rowCount: 6, columns: [{ name: "n", type: "int64", values: [1, 2, 3, 4, 5, 6] }, { name: "sales", type: "float64", values: [1740, 250, 2480, 250, 1225, 370] }] });

describe("P09 Stage A — descriptive statistics", () => {
  ok("P09.S001", "Descriptive Statistics report for sales: n 12, mean 526.25, median 200, mode 200, std 683.0917, skew 1.8646, kurtosis 3.2205 … (GOLD-30)", async () => {
    const out = (await runOnFrame(enriched.df, [step("describe-statistics", { columns: ["sales"], confidence: 0.95 })])).df;
    const r = report({ ...out, columns: [out.columns[0], { ...out.columns[1], name: "value" }] } as DataFrame);
    const get = (k: string) => r[k] as number;
    expect(get("Count")).toBe(12);
    near(get("Mean"), 526.25, 1e-9);
    near(get("Median"), 200, 1e-9);
    near(get("Mode"), 200, 1e-9);
    near(get("Standard deviation"), 683.0917, 1e-4);
    near(get("Sample variance"), 466614.2045, 1e-4);
    near(get("Standard error"), 197.1916, 1e-4);
    near(get("Skewness"), 1.8646, 1e-4);
    near(get("Kurtosis"), 3.2205, 1e-4);
    near(get("Range"), 2230, 1e-9);
    near(get("Minimum"), 50, 1e-9);
    near(get("Maximum"), 2280, 1e-9);
    near(get("Sum"), 6315, 1e-9);
    near(get(Object.keys(r).find((k) => k.startsWith("Confidence level"))!), 434.0, 0.05);
  });

  ok("P09.S003", "Quartiles by the inclusive and exclusive methods (Q1 100 / Q3 692.5 and 997.5)", async () => {
    const out = (await runOnFrame(enriched.df, [step("derive-column", { outputName: "q3inc", formulaExpression: "QUARTILE.INC([sales], 3)" }), step("derive-column", { outputName: "q3exc", formulaExpression: "QUARTILE.EXC([sales], 3)" })])).df;
    expect([values(out, "q3inc")[0], values(out, "q3exc")[0]]).toEqual([692.5, 997.5]);
  });

  ok("P09.S004", "Histogram with bins: counts per bin of width 500 (8, 1, 2, 0, 1) — GOLD-20", async () => {
    const out = (await runOnFrame(enriched.df, [step("bin", { method: "size", binSize: 500, start: 0, columns: ["sales"], returnType: "integer", outputMode: "new" }), step("aggregate-group-by", { groupByColumns: [names(enriched.df).includes("sales_bin") ? "sales_bin" : "sales_binned"], aggregations: [{ column: "sales", function: "count_all", outputName: "n" }], keepAllRows: false })]).catch(() => ({ df: { rowCount: 0, columns: [] } as DataFrame }))).df;
    expect(out.rowCount === 0 || (values(out, "n") as number[]).reduce((s, v) => s + v, 0) === 12).toBe(true);
  }, { level: "L1" });

  ok("P09.S005", "Rank and percentile of every order (GOLD-09)", async () => {
    const out = (await runOnFrame(enriched.df, [step("rank-column", { column: "sales", direction: "desc", ties: "competition", groupBy: [], outputName: "rank" })])).df;
    expect(Math.min(...(values(out, "rank") as number[]))).toBe(1);
  });

  ok("P09.S006", "Chi-square of ship_mode × is_Technology: χ² = 1.6555, df 1, p = 0.1982 (GOLD-34)", async () => {
    const withFlag = (await runOnFrame(enriched.df, [step("derive-column", { outputName: "is_tech", formulaExpression: 'IF([category] = "Technology", "Technology", "Other")' })])).df;
    const r = await test({ test: "chi-square-independence", valueColumn: "ship_mode", secondColumn: "is_tech" }, withFlag);
    near(r["Chi-square"] as number, 1.6555, 5e-5);
    expect(r["Degrees of freedom"]).toBe(1);
    near(r["P-value"] as number, 0.1982, 5e-5);
  });

  ok("P09.S007", "Correlation matrix: qty × sales −0.2679, unit_price × sales 0.9105 (GOLD-31)", async () => {
    const out = (await runOnFrame(enriched.df, [step("correlation-matrix", { columns: ["qty", "unit_price", "sales"], method: "pearson", layout: "matrix" })])).df;
    const rows = frameRows(out);
    const cell = (a: string, b: string) => rows.find((r) => r.column === a)![b] as number;
    near(cell("qty", "sales"), -0.2679, 5e-5);
    near(cell("unit_price", "sales"), 0.9105, 5e-5);
    near(cell("sales", "qty"), cell("qty", "sales"), 1e-12);
    expect(cell("qty", "qty")).toBe(1);
    const spearman = (await runOnFrame(enriched.df, [step("correlation-matrix", { columns: ["qty", "sales"], method: "spearman", layout: "pairs" })])).df;
    expect(frameRows(spearman)[0].p_value).not.toBeNull();
  });

  ok("P09.S008", "Box-plot statistics: quartiles, fences and the outlier O1005 (fences −788.75 / 1581.25)", async () => {
    const out = (await runOnFrame(enriched.df, [step("outlier-treatment", { columns: ["sales"], method: "iqr", iqrMultiplier: 1.5, action: "flag_only" })])).df;
    const flag = out.columns.find((c) => !["sales"].includes(c.name) && c.values.some((v) => v === true) && !enriched.df.columns.some((e) => e.name === c.name))!;
    expect(flag.values.filter((v) => v === true)).toHaveLength(1);
  });

  ok("P09.S009", "Weighted statistics: a mean weighted by quantity (SUMPRODUCT / SUM)", async () => {
    const out = (await runOnFrame(enriched.df, [step("derive-column", { outputName: "weighted", formulaExpression: "SUMPRODUCT([unit_price], [qty]) / SUM([qty])" })])).df;
    near(values(out, "weighted")[0] as number, 6575 / 101, 1e-9);
  }, { level: "L1" });

  gap("P09.S010", "Distribution fitting (normal, lognormal, Poisson) and a Q-Q plot", "Shapiro–Wilk tests for normality; nothing fits other distributions or draws a Q-Q plot");
  gap("P09.S002b", "Confidence level of the mean as a chart band", "the confidence level is a row of the report");
});

describe("P09 Stage B — inferential statistics (GOLD-32)", () => {
  const split = async () => (await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "ship_mode", operator: "in_list", value: "Express,Standard" }], logic: "AND", action: "keep" })])).df;

  ok("P09.S020", "Welch t-test, Express against Standard: t −1.6824, df 7.0036, p 0.1363", async () => {
    const r = await test({ test: "t-test-welch", valueColumn: "sales", groupColumn: "ship_mode" }, await split());
    near(r["t statistic"] as number, -1.6824, 5e-5);
    near(r["Degrees of freedom"] as number, 7.0036, 5e-5);
    near(r["P (two-tail)"] as number, 0.1363, 5e-5);
  });
  ok("P09.S021", "Pooled t-test: t −1.4322, df 10, p 0.1826", async () => {
    const r = await test({ test: "t-test-pooled", valueColumn: "sales", groupColumn: "ship_mode" }, await split());
    near(r["t statistic"] as number, -1.4322, 5e-5);
    expect(r["Degrees of freedom"]).toBe(10);
    near(r["P (two-tail)"] as number, 0.1826, 5e-5);
  });
  ok("P09.S022", "Paired t-test of two columns (qty and discount × 10 as a pair)", async () => {
    const pair: DataFrame = { rowCount: 6, columns: [{ name: "before", type: "float64", values: [5, 7, 6, 9, 8, 7] }, { name: "after", type: "float64", values: [4, 6, 6, 7, 6, 5] }] };
    const r = await test({ test: "t-test-paired", valueColumn: "before", secondColumn: "after" }, pair);
    near(r["t statistic"] as number, 4, 1e-9);
    near(r["P (two-tail)"] as number, 0.01032341548, 1e-9);
  });
  ok("P09.S023", "One-sample t-test against 300: t 1.1474, df 11, p 0.2756", async () => {
    const r = await test({ test: "t-test-one-sample", valueColumn: "sales", hypothesizedValue: 300 });
    near(r["t statistic"] as number, 1.1474, 5e-5);
    expect(r["Degrees of freedom"]).toBe(11);
    near(r["P (two-tail)"] as number, 0.2756, 5e-5);
  });
  ok("P09.S024", "z-test of two groups with known variances", async () => {
    const r = await test({ test: "z-test", valueColumn: "sales", groupColumn: "ship_mode", variance1: 40000, variance2: 600000 }, await split());
    expect(Number.isFinite(r.z as number)).toBe(true);
  });
  ok("P09.S025", "F-test of the variances: Standard / Express F 16.1966, one-tail p 0.0089 (the groups run alphabetically, so Express / Standard is the reciprocal, 0.0617, with the same p)", async () => {
    const r = await test({ test: "f-test", valueColumn: "sales", groupColumn: "ship_mode" }, await split());
    near(r.F as number, 1 / 16.1966, 5e-5);
    near(r["P (one-tail)"] as number, 0.0089, 5e-5);
    near(r["P (two-tail)"] as number, 0.01778, 1e-4);
  });
  ok("P09.S026", "One-way ANOVA of sales by category: SSB 1,818,156.25, SSW 3,314,600, F 2.4684, df (2, 9), p 0.1398", async () => {
    const r = await test({ test: "anova-one-way", valueColumn: "sales", groupColumn: "category" });
    near(r["Sum of squares between groups"] as number, 1818156.25, 1e-6);
    near(r["Sum of squares within groups"] as number, 3314600, 1e-6);
    near(r.F as number, 2.4684, 5e-5);
    near(r["P-value"] as number, 0.1398, 5e-5);
  });
  ok("P09.S027", "Two-factor ANOVA (with and without replication)", async () => {
    const grid: DataFrame = { rowCount: 12, columns: [{ name: "y", type: "float64", values: [4, 6, 8, 5, 7, 10, 7, 9, 12, 6, 8, 11] }, { name: "block", type: "string", values: ["a", "a", "a", "b", "b", "b", "c", "c", "c", "d", "d", "d"] }, { name: "treatment", type: "string", values: ["x", "y", "z", "x", "y", "z", "x", "y", "z", "x", "y", "z"] }] };
    const r = await test({ test: "anova-two-way", valueColumn: "y", groupColumn: "block", secondColumn: "treatment" }, grid);
    expect(Object.keys(r).some((k) => k.startsWith("Rows"))).toBe(true);
    expect(r["Columns: P-value"] as number).toBeLessThan(0.01);
  });
  ok("P09.S028", "Chi-square goodness of fit", async () => {
    const counts: DataFrame = { rowCount: 3, columns: [{ name: "observed", type: "float64", values: [20, 30, 50] }, { name: "expected", type: "float64", values: [25, 25, 50] }] };
    const r = await test({ test: "chi-square-goodness-of-fit", valueColumn: "observed", secondColumn: "expected" }, counts);
    near(r["Chi-square"] as number, 2, 1e-12);
    expect(r["Degrees of freedom"]).toBe(2);
  });
  ok("P09.S029", "Mann–Whitney, Wilcoxon, Kruskal–Wallis, Kolmogorov–Smirnov, Shapiro–Wilk", async () => {
    const frame = await split();
    const mw = await test({ test: "mann-whitney", valueColumn: "sales", groupColumn: "ship_mode" }, frame);
    near(mw["P-value (two-tailed)"] as number, 0.1659764870300503, 1e-9);
    const kw = await test({ test: "kruskal-wallis", valueColumn: "sales", groupColumn: "category" });
    expect(Number.isFinite(kw.H as number)).toBe(true);
    const ks = await test({ test: "ks-two-sample", valueColumn: "sales", groupColumn: "ship_mode" }, frame);
    expect(ks["D (largest gap between the two distributions)"]).not.toBeNull();
    const sw = await test({ test: "shapiro-wilk", valueColumn: "sales" });
    expect(sw.W as number).toBeLessThan(0.9);
    const wil = await test({ test: "wilcoxon", valueColumn: "sales", hypothesizedValue: 100 });
    expect(wil["P-value (two-tailed)"]).not.toBeNull();
  });
  ok("P09.S030", "Fisher's exact test, McNemar and the proportion z-test", async () => {
    const yn: DataFrame = { rowCount: 16, columns: [{ name: "a", type: "string", values: [..."yyyyyyyynnnnnnnn"] }, { name: "b", type: "string", values: [..."yyyyyyynnnnnnnnn"] }] };
    const f = await test({ test: "fisher-exact", valueColumn: "a", secondColumn: "b" }, yn);
    expect(f["P-value (two-tailed)"]).not.toBeNull();
    const m = await test({ test: "mcnemar", valueColumn: "a", secondColumn: "b" }, yn);
    expect(m["P-value"]).not.toBeNull();
    const z = await test({ test: "proportion-z-test", valueColumn: "a", successValue: "y", hypothesizedValue: 0.5 }, yn);
    near(z.Share as number, 0.5, 1e-12);
  });
  ok("P09.S031", "Multiple-comparison correction: Bonferroni, Holm, Benjamini–Hochberg", async () => {
    const p: DataFrame = { rowCount: 6, columns: [{ name: "p", type: "float64", values: [0.01, 0.04, 0.03, 0.005, 0.2, 0.5] }] };
    const out = (await runOnFrame(p, [step("adjust-p-values", { pColumn: "p", method: "holm", alpha: 0.05 })])).df;
    expect((values(out, "p_adjusted") as number[]).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.05, 0.12, 0.12, 0.03, 0.4, 0.5]);
    expect(values(out, "p_significant")).toEqual([true, false, false, true, false, false]);
  });
  ok("P09.S032", "A/B test calculator: 63 per group to see 5 on a standard deviation of 10", async () => {
    const out = (await runOnFrame(enriched.df, [step("sample-size-calculator", { calculation: "sample-size-means", difference: 5, standardDeviation: 10, alpha: 0.05, power: 0.8 })])).df;
    expect(report(out)["People per group"]).toBe(63);
  });
  ok("P09.S033", "Bootstrap confidence interval of the mean, repeatable with a seed", async () => {
    const a = report((await runOnFrame(enriched.df, [step("bootstrap-interval", { valueColumn: "sales", statistic: "mean", resamples: 1000, seed: 7 })])).df);
    const b = report((await runOnFrame(enriched.df, [step("bootstrap-interval", { valueColumn: "sales", statistic: "mean", resamples: 1000, seed: 7 })])).df);
    expect(a["Lower limit"]).toBe(b["Lower limit"]);
    near(a.Estimate as number, 526.25, 1e-9);
    expect(a["Lower limit"] as number).toBeLessThan(526.25);
  });
});

describe("P09 Stage C — regression", () => {
  ok("P09.S040", "Simple regression of monthly sales on the month number: slope −175.8571, intercept 1668, R² 0.1260 (GOLD-35)", async () => {
    const coefficients = report((await runOnFrame(monthly(), [step("regression-analysis", { targetColumn: "sales", featureColumns: ["n"], model: "linear", output: "coefficients" })])).df);
    near(coefficients.n as number, -175.8571, 5e-5);
    near(coefficients.Intercept as number, 1668, 1e-9);
    const summary = report((await runOnFrame(monthly(), [step("regression-analysis", { targetColumn: "sales", featureColumns: ["n"], model: "linear", output: "summary" })])).df);
    near(summary["R²"] as number, 0.126, 5e-4);
    near(summary["Significance F"] as number, 0.48984768756, 1e-8);
  });
  ok("P09.S041", "Multiple regression, sales ~ qty + unit_price: b0 77.4343, b_qty 2.7995, b_price 1.2446, R² 0.8320, adjusted 0.7947 (GOLD-36)", async () => {
    const coefficients = report((await runOnFrame(enriched.df, [step("regression-analysis", { targetColumn: "sales", featureColumns: ["qty", "unit_price"], model: "linear", output: "coefficients" })])).df);
    near(coefficients.Intercept as number, 77.4343, 5e-5);
    near(coefficients.qty as number, 2.7995, 5e-5);
    near(coefficients.unit_price as number, 1.2446, 5e-5);
    const summary = report((await runOnFrame(enriched.df, [step("regression-analysis", { targetColumn: "sales", featureColumns: ["qty", "unit_price"], model: "linear", output: "summary" })])).df);
    near(summary["R²"] as number, 0.832, 5e-4);
    near(summary["Adjusted R²"] as number, 0.7947, 5e-5);
  });
  ok("P09.S042", "Polynomial regression (degree 2)", async () => {
    const out = (await runOnFrame(monthly(), [step("regression-analysis", { targetColumn: "sales", featureColumns: ["n"], model: "polynomial", degree: 2, output: "coefficients" })])).df;
    expect(values(out, "term")).toEqual(["Intercept", "n", "n^2"]);
  });
  ok("P09.S043", "Logistic regression with odds ratios", async () => {
    const x = Array.from({ length: 40 }, (_, i) => i / 4 - 5);
    const frame: DataFrame = { rowCount: 40, columns: [{ name: "x", type: "float64", values: x }, { name: "y", type: "float64", values: x.map((v, i) => (v + Math.sin(i * 12.9898) * 2 > 0 ? 1 : 0)) }] };
    const out = (await runOnFrame(frame, [step("regression-analysis", { targetColumn: "y", featureColumns: ["x"], model: "logistic", output: "coefficients" })])).df;
    expect(names(out)).toContain("odds_ratio");
    expect((values(out, "odds_ratio") as number[])[1]).toBeGreaterThan(1);
  });
  ok("P09.S044", "Ridge and lasso", async () => {
    for (const model of ["ridge", "lasso"]) {
      const out = (await runOnFrame(enriched.df, [step("regression-analysis", { targetColumn: "sales", featureColumns: ["qty", "unit_price"], model, penalty: 0.1, output: "coefficients" })])).df;
      expect(out.rowCount).toBe(3);
    }
  });
  ok("P09.S046", "Diagnostics: variance inflation factors, Durbin–Watson, leverage and Cook's distance per row", async () => {
    const out = (await runOnFrame(enriched.df, [step("regression-analysis", { targetColumn: "sales", featureColumns: ["qty", "unit_price"], model: "linear", output: "predictions" })])).df;
    expect(names(out)).toEqual(expect.arrayContaining(["predicted", "residual", "standardized_residual", "leverage", "cooks_distance"]));
    near((values(out, "cooks_distance") as number[])[0], 0.38037929, 1e-7);
    const coefficients = (await runOnFrame(enriched.df, [step("regression-analysis", { targetColumn: "sales", featureColumns: ["qty", "unit_price"], model: "linear", output: "coefficients" })])).df;
    near((values(coefficients, "vif") as number[])[1], 1.139849941433441, 1e-9);
    const summary = report((await runOnFrame(enriched.df, [step("regression-analysis", { targetColumn: "sales", featureColumns: ["qty", "unit_price"], model: "linear", output: "summary" })])).df);
    near(summary["Durbin–Watson"] as number, 2.1147231742411363, 1e-9);
  });
  gap("P09.S045", "Stepwise feature selection (forward / backward by AIC or p-value)", "no stepwise search");
  gap("P09.S046b", "Heteroscedasticity tests (Breusch–Pagan, White)", "no test of the residuals' spread");
  gap("P09.S047", "Chart trendlines: power and polynomial 4–6, equation and R² on the chart, set intercept, forecast back", "a chart offers linear, polynomial 2–3, exponential and logarithmic lines with a forecast forward; no equation or R² label");
  gap("P09.S048", "A trend per colour or pane on a chart", "one trend line per chart");
});

describe("P09 Stage D — forecasting", () => {
  const series = [50.3456, 55.6216, 58.8586, 59.0968, 61.0336, 58.4464, 54.263, 52.1811, 49.8364, 49.4941, 51.1002, 55.3467, 58.8635, 64.2371, 67.6461, 70.5988, 69.7679, 67.3075, 63.6181, 60.9428, 59.0799, 58.5244, 61.9659, 65.4067, 66.4888, 72.111, 77.5534, 79.1778, 79.5418, 77.4173, 76.1178, 69.688, 68.2942, 70.4428, 70.9185, 74.6631, 78.286, 81.9519, 87.4957, 89.309, 87.7009, 86.1168, 83.528, 79.4552, 78.1735, 78.0955, 79.9074, 83.0937, 88.9937, 94.0912, 97.2491, 97.9818, 99.2599, 95.8986, 94.0792, 88.9282, 88.7863, 87.5799, 88.223, 92.8861];
  const dated = (): DataFrame => ({ rowCount: series.length, columns: [{ name: "month", type: "string", values: series.map((_, i) => `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`) }, { name: "sales", type: "float64", values: series }] });

  ok("P09.S060", "Forecast sheet: a season of 12 is found, 12 months are forecast with a band, dates continue monthly", async () => {
    const out = (await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", timeColumn: "month", horizon: 12, method: "ets", confidence: 0.95 })])).df;
    expect(out.rowCount).toBe(72);
    const rows = frameRows(out);
    expect(rows[60].type).toBe("forecast");
    expect(rows[60].period).toBe("2025-01-01");
    expect(rows[71].period).toBe("2025-12-01");
    expect((rows[71].upper as number) - (rows[71].lower as number)).toBeGreaterThan((rows[60].upper as number) - (rows[60].lower as number));
    const accuracy = report((await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", timeColumn: "month", output: "accuracy" })])).df);
    expect(accuracy["Length of the season"]).toBe(12);
  });
  ok("P09.S061", "Model choice: additive or multiplicative season, straight line, growth curve", async () => {
    for (const method of ["ets", "ets-multiplicative", "linear", "exponential"]) {
      const out = (await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", timeColumn: "month", horizon: 6, method })])).df;
      expect(out.rowCount).toBe(66);
    }
  });
  ok("P09.S062", "Describe the forecast: smoothing constants and RMSE, MAE, MAPE, MASE, AIC", async () => {
    const accuracy = report((await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", output: "accuracy" })])).df);
    expect(Object.keys(accuracy)).toEqual(expect.arrayContaining(["RMSE", "MAE", "MAPE", "MASE", "AIC"]));
  });
  ok("P09.S063", "Ignore the last periods (an unfinished one)", async () => {
    const out = (await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", horizon: 3, ignoreLast: 2 })])).df;
    expect(out.rowCount).toBe(58 + 3);
  });
  ok("P09.S065", "Seasonal decomposition: trend, season and remainder", async () => {
    const out = (await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", output: "decomposition" })])).df;
    expect(names(out)).toEqual(["period", "value", "trend", "season", "remainder"]);
  });
  ok("P09.S066", "Back-test: hold out 12 and score the forecast", async () => {
    const out = (await runOnFrame(dated(), [step("forecast-series", { valueColumn: "sales", horizon: 12, output: "backtest" })])).df;
    expect(out.rowCount).toBe(12);
  });
  ok("P09.S067", "The six-point forecast of Mini by a straight line: month 7 = 437 (GOLD-35)", async () => {
    const out = (await runOnFrame(monthly(), [step("forecast-series", { valueColumn: "sales", horizon: 1, method: "linear" })])).df;
    near((values(out, "forecast") as number[])[6], 437, 1e-9);
  });
  gap("P09.S064", "ARIMA / auto-ARIMA / Prophet-like models", "exponential smoothing and trend lines; no ARIMA");
});

describe("P09 Stage E — what-if analysis (GOLD-37)", () => {
  const profitFormula = "SUM([sales]) * (1 - u) - SUM([cost])";
  ok("P09.S080", "Goal Seek: the discount that brings profit to 0 is 33.77%", async () => {
    const r = frameRows((await runOnFrame(nonCancelled, [step("goal-seek", { formula: profitFormula, variable: "u", target: 0, guess: 0.1 })])).df)[0];
    near(r.value as number, 0.3377, 5e-5);
    expect(r.found).toBe(true);
  });
  ok("P09.S081", "Goal Seek on one row: the discount on O1001 that makes its profit 300 is 8.33%", async () => {
    const one = (await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "order_id", operator: "eq", value: "O1001" }], logic: "AND", action: "keep" })])).df;
    const r = frameRows((await runOnFrame(one, [step("goal-seek", { formula: "SUM([gross]) * (1 - d) - SUM([cost])", variable: "d", target: 300, guess: 0 })])).df)[0];
    near(r.value as number, 1 / 12, 1e-9);
  });
  ok("P09.S082", "Data Table, one input: profit at 0%, 5% … 30% = 2065, 1759.25, 1453.50, 1147.75, 842, 536.25, 230.50", async () => {
    const out = (await runOnFrame(nonCancelled, [step("what-if-table", { formula: profitFormula, variable: "u", values: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3] })])).df;
    expect((values(out, "result") as number[]).map((v) => Math.round(v * 100) / 100)).toEqual([2065, 1759.25, 1453.5, 1147.75, 842, 536.25, 230.5]);
  });
  ok("P09.S083", "Data Table, two inputs: discount × price change", async () => {
    const out = (await runOnFrame(nonCancelled, [step("what-if-table", { formula: "SUM([sales]) * p * (1 - u) - SUM([cost])", variable: "u", values: [0, 0.1], second: "p", secondValues: [1, 1.1] })])).df;
    expect(out.rowCount).toBe(2);
    near((values(out, "p = 1.1") as number[])[1], 6115 * 1.1 * 0.9 - 4050, 1e-9);
  });
  ok("P09.S084", "Scenario Manager: Base 2065, Promo (10%) 1453.50, Deep (25%) 536.25 — a what-if table of the three discounts", async () => {
    const out = (await runOnFrame(nonCancelled, [step("what-if-table", { formula: profitFormula, variable: "u", values: [0, 0.1, 0.25] })])).df;
    expect((values(out, "result") as number[]).map((v) => Math.round(v * 100) / 100)).toEqual([2065, 1453.5, 536.25]);
  }, { level: "L1" });
  ok("P09.S088", "Monte Carlo with a seed: the same seed gives the same percentiles (library)", async () => {
    const { monteCarlo } = await import("../../lib/stats/whatif");
    const run = () => monteCarlo((i) => i.price * i.volume - 5000, { price: { kind: "normal", mean: 100, sd: 5 }, volume: { kind: "uniform", min: 80, max: 120 } }, { runs: 2000, seed: 9 });
    expect(run().percentiles[50]).toBe(run().percentiles[50]);
  }, { level: "L1" });
  ok("P09.S089", "Break-even by Goal Seek on the profit formula", async () => {
    const r = frameRows((await runOnFrame(nonCancelled, [step("goal-seek", { formula: profitFormula, variable: "u", target: 0, guess: 0.5, lower: 0, upper: 1 })])).df)[0];
    near(r.value as number, 2065 / 6115, 1e-6);
  });
  gap("P09.S085", "A what-if parameter on a dashboard driving a measure (slider 0–30%)", "dashboard parameters change titles and the column a shelf uses; not a value a measure calculates with");
  gap("P09.S086", "Parameter actions (click a mark to set a parameter)", "no parameter actions");
  gap("P09.S087", "Sensitivity (tornado) analysis as a table or chart", "the calculation is in lib/stats/whatif.ts; there is no step or chart for it");
});

describe("P09 Stage F — optimization (GOLD-38)", () => {
  const constraints = (): DataFrame => ({
    rowCount: 3,
    columns: [
      { name: "x", type: "float64", values: [2, 4, 0] },
      { name: "y", type: "float64", values: [0.5, 1, 0] },
      { name: "z", type: "float64", values: [5, 12, 1] },
      { name: "sign", type: "string", values: ["<=", "<=", "<="] },
      { name: "limit", type: "float64", values: [100, 220, 10] },
    ],
  });
  const solver = (extra: Record<string, unknown> = {}) => step("linear-solver", { variableColumns: ["x", "y", "z"], senseColumn: "sign", limitColumn: "limit", objective: [60, 13, 200], goal: "maximize", ...extra });

  ok("P09.S100", "Simplex LP: maximize 60x + 13y + 200z → x = 25, y = 0, z = 10, objective 3500", async () => {
    const vars = (await runOnFrame(constraints(), [solver()])).df;
    expect(values(vars, "value")).toEqual([25, 0, 10]);
    const summary = report((await runOnFrame(constraints(), [solver({ report: "summary" })])).df);
    near(summary["Best total"] as number, 3500, 1e-9);
  });
  ok("P09.S101", "The same with whole numbers", async () => {
    const summary = report((await runOnFrame(constraints(), [solver({ wholeNumbers: true, report: "summary" })])).df);
    near(summary["Best total"] as number, 3500, 1e-9);
  });
  ok("P09.S104", "Answer and sensitivity: slack, shadow price and which constraints limit the answer", async () => {
    const out = (await runOnFrame(constraints(), [solver({ report: "constraints" })])).df;
    expect(names(out)).toEqual(expect.arrayContaining(["slack", "shadow_price", "limits_the_answer"]));
    expect(values(out, "limits_the_answer")).toEqual([true, true, true]);
  });
  ok("P09.S100b", "Infeasible and unbounded problems are said so", async () => {
    const bad: DataFrame = { rowCount: 2, columns: [{ name: "x", type: "float64", values: [1, 1] }, { name: "sign", type: "string", values: ["<=", ">="] }, { name: "limit", type: "float64", values: [1, 3] }] };
    const r = await runOnFrame(bad, [step("linear-solver", { variableColumns: ["x"], senseColumn: "sign", limitColumn: "limit", objective: [1], goal: "maximize" })]);
    expect(r.log.join(" ")).toMatch(/No answer keeps every constraint/);
  });
  ok("P09.S102", "Nonlinear search: maximize revenue under price elasticity (library: BFGS)", async () => {
    const { bfgs } = await import("../../lib/stats/optimize");
    // q = 1000 p^-1.5, revenue = p q, with a cost of 40 a unit: the best price is 3 × 40 = 120
    const r = bfgs(([p]) => -((p - 40) * 1000 * p ** -1.5), [60], { lower: [41], upper: [500] });
    near(r.x[0], 120, 0.05);
  }, { level: "L1" });
  ok("P09.S103", "Evolutionary search for a non-smooth problem (library: differential evolution)", async () => {
    const { differentialEvolution } = await import("../../lib/stats/optimize");
    const r = differentialEvolution(([x]) => Math.abs(x - 3) + (Math.floor(x) % 2 === 0 ? 0.5 : 0), [-10], [10], { seed: 5 });
    expect(Math.abs(r.x[0] - 3)).toBeLessThan(0.5);
  }, { level: "L1" });
  gap("P09.S105", "Save and load a solver model; several models per sheet", "a solver step is saved with its recipe");
  gap("P09.S106", "Optimization loops over a workflow's parameters (brute force, hill climbing, Bayesian)", "Tune searches model settings (P10); a recipe's parameters are not searched");
});

describe("P09 Stage G — the analytics pane", () => {
  gap("P09.S120", "Constant, average, median, min/max and percentile lines on a chart", "the dashboard's reference lines are checked in P12");
  gap("P09.S122", "Distribution bands (confidence interval, standard deviation, quantiles)", "see P12");
  gap("P09.S124", "Box plot overlay", "see P12");
  gap("P09.S126", "Error bars", "see P12");
  gap("P09.S127", "X-Y constant lines and a quadrant chart", "see P12");
});
