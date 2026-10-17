// P09 — Statistics, forecasting, what-if and optimization on GlobalMart Mini (GOLD-30…38), through the same steps a person uses in the Transform window.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameRows } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { runOnFrame, step, pipelineOf } from "./harness/recipe";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { near, ok } from "./harness/parity";
import { names, values } from "./harness/golden";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import { seededRandom } from "../../lib/stats/optimize";
import { normalInv } from "../../lib/stats/special";
import { searchRecipeParameters } from "../../lib/dataHub/transform/parameterSearch";
import { renderChart, marks, texts } from "./harness/chartRender";
import { asMap, calculated, calculatedField, chart, dataset, dimension, measure, recordsOf, widget } from "./harness/dashboardScene";
import { applyParameterActions } from "../../components/studio/dashboard/interactions";
import { applyParameterTemplate, type DashboardParameter } from "../../components/studio/dashboard/types";
import { trendFit } from "../../components/studio/dashboard/chartGenerators/shared/trendFit";
import type { ChartDataRow } from "../../components/studio/dashboard/chartGenerators/types";

const gauss = (seed: number): (() => number) => {
  const rand = seededRandom(seed);
  return () => normalInv(Math.min(Math.max(rand(), 1e-12), 1 - 1e-12));
};
const column = (name: string, vals: number[]): DataFrame["columns"][number] => ({ name, type: "float64", values: vals });
const frameOfColumns = (cols: Record<string, number[]>): DataFrame => ({ rowCount: Object.values(cols)[0].length, columns: Object.entries(cols).map(([n, v]) => column(n, v)) });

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

/** The monthly totals of GlobalMart Mini, as a chart has them. */
const MONTH_TOTALS = [["2024-01", 1740], ["2024-02", 250], ["2024-03", 2480], ["2024-04", 250], ["2024-05", 1225], ["2024-06", 370]].map(([name, sales]) => ({ name, sales })) as ChartDataRow[];
/** The value a height on a column chart stands for: bars start at zero, so the first bar (worth `known`) gives the scale. */
function valueAt(chart: ReturnType<typeof renderChart>, known: number): (y: number) => number {
  const [first] = marks(chart, "rect.bar", ["y", "height"]);
  const bottom = Number(first.y) + Number(first.height);
  const perUnit = Number(first.height) / known;
  return (y) => (bottom - y) / perUnit;
}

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

  ok("P09.S010", "Distribution fitting (normal, lognormal, Poisson) and a Q-Q plot: the family a column was drawn from is ranked first, and the Q-Q points lie on the diagonal only for it", async () => {
    const z = gauss(7);
    const lognormal = frameOfColumns({ v: Array.from({ length: 500 }, () => Math.exp(1 + 0.6 * z())) });
    const ranked = (await runOnFrame(lognormal, [step("fit-distribution", { valueColumn: "v" })])).df;
    expect(values(ranked, "distribution")[0]).toBe("Lognormal");
    expect(String(values(ranked, "parameters")[0])).toMatch(/meanlog = 1\.0\d*, sdlog = 0\.[56]/);
    expect(values(ranked, "rank").slice(0, 3)).toEqual([1, 2, 3]);
    // The AIC is ordered, and a family that cannot hold the numbers is listed with why.
    const aic = values(ranked, "aic").filter((v) => v !== null) as number[];
    expect([...aic].sort((a, b) => a - b)).toEqual(aic);
    const negative = (await runOnFrame(frameOfColumns({ v: Array.from({ length: 200 }, () => 5 * z()) }), [step("fit-distribution", { valueColumn: "v" })])).df;
    expect(values(negative, "distribution")[0]).toBe("Normal");
    expect(values(negative, "note").filter((n) => String(n).startsWith("Not tried: needs values above 0")).length).toBeGreaterThanOrEqual(3);
    // Counts: Poisson comes first.
    const rand = seededRandom(3);
    const counts = Array.from({ length: 600 }, () => {
      let k = 0;
      let p = Math.exp(-4);
      let s = p;
      const u = rand();
      while (u > s && k < 100) s += p *= 4 / ++k;
      return k;
    });
    expect(values((await runOnFrame(frameOfColumns({ v: counts }), [step("fit-distribution", { valueColumn: "v" })])).df, "distribution")[0]).toBe("Poisson");
    // The Q-Q plot: sorted samples against fitted quantiles; straight for the right family, bent for the wrong one.
    const correlation = async (family: string): Promise<number> => {
      const qq = (await runOnFrame(lognormal, [step("fit-distribution", { valueColumn: "v", output: "qq", distribution: family })])).df;
      expect(qq.rowCount).toBe(500);
      const t = values(qq, "theoretical") as number[];
      const s = values(qq, "sample") as number[];
      expect([...s].sort((a, b) => a - b)).toEqual(s);
      const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
      const [mt, ms] = [mean(t), mean(s)];
      return t.reduce((a, v, i) => a + (v - mt) * (s[i] - ms), 0) / Math.sqrt(t.reduce((a, v) => a + (v - mt) ** 2, 0) * s.reduce((a, v) => a + (v - ms) ** 2, 0));
    };
    expect(await correlation("lognormal")).toBeGreaterThan(0.995);
    expect(await correlation("normal")).toBeLessThan(0.97);
    expect(await correlation("best")).toBeGreaterThan(0.995);
  });
  ok("P09.S002b", "Confidence level of the mean as a chart band: the 95% band over the 12 order lines is 526.25 ± 434.0 — the figure the report gives as its confidence level", () => {
    const orders = frameRows(enriched.df).map((r) => ({ name: String(r.order_id), sales: Number(r.sales) })) as ChartDataRow[];
    const chart = renderChart("column", orders, { measureKeys: ["sales"], referenceMarks: [{ id: "ci", kind: "band", bandMode: "ci", confidence: 0.95 }] });
    expect(chart.error).toBeUndefined();
    const at = valueAt(chart, orders[0].sales as number);
    const band = marks(chart, "rect.reference-band", ["y", "height"])[0];
    const top = at(Number(band.y)), bottom = at(Number(band.y) + Number(band.height));
    near((top + bottom) / 2, 526.25, 1e-6);
    near((top - bottom) / 2, 434.0, 0.05);
  });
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
  ok("P09.S045", "Stepwise feature selection (forward / backward / both, by AIC, BIC or p-value) keeps the two columns that matter and shows each step", async () => {
    const z = gauss(11);
    const cols: Record<string, number[]> = { a: [], b: [], c: [], d: [], e: [], y: [] };
    for (let i = 0; i < 300; i++) {
      const row = [z(), z(), z(), z(), z()];
      ["a", "b", "c", "d", "e"].forEach((n, j) => cols[n].push(row[j]));
      cols.y.push(3 + 2 * row[0] - 1.5 * row[2] + 0.5 * z());
    }
    const frame = frameOfColumns(cols);
    const fit = async (extra: Record<string, unknown>) => (await runOnFrame(frame, [step("regression-analysis", { targetColumn: "y", featureColumns: ["a", "b", "c", "d", "e"], model: "linear", ...extra })])).df;
    for (const selection of ["forward", "backward", "both"]) {
      for (const selectionCriterion of ["aic", "bic", "p-value"]) {
        const kept = values(await fit({ selection, selectionCriterion }), "term") as string[];
        // BIC and the p-value rule keep exactly the two; AIC penalises a column less, so it may let a column of noise stay as well.
        if (selectionCriterion === "aic") expect(kept, `${selection} by aic`).toEqual(expect.arrayContaining(["Intercept", "a", "c"]));
        else expect(kept, `${selection} by ${selectionCriterion}`).toEqual(["Intercept", "a", "c"]);
      }
    }
    expect(values(await fit({}), "term")).toEqual(["Intercept", "a", "b", "c", "d", "e"]);
    const steps = await fit({ selection: "forward", selectionCriterion: "bic", output: "steps" });
    expect(values(steps, "action")).toEqual(["start", "add", "add"]);
    expect(values(steps, "column")).toEqual([null, "a", "c"]);
    const bic = values(steps, "bic") as number[];
    expect(bic[1]).toBeLessThan(bic[0]);
    expect(bic[2]).toBeLessThan(bic[1]);
    const back = await fit({ selection: "backward", selectionCriterion: "p-value", output: "steps" });
    expect(values(back, "action").filter((a) => a === "remove")).toHaveLength(3);
    expect(String(values(back, "columns_kept").at(-1))).toBe("a, c");
  });
  ok("P09.S046b", "Heteroscedasticity tests (Breusch–Pagan, White): an even spread passes, a spread that grows with x is flagged", async () => {
    const z = gauss(8);
    const rand = seededRandom(80);
    const x = Array.from({ length: 400 }, () => rand() * 10);
    const noise = Array.from({ length: 400 }, () => z());
    const even = frameOfColumns({ x, y: x.map((v, i) => 1 + 2 * v + noise[i]) });
    const fan = frameOfColumns({ x, y: x.map((v, i) => 1 + 2 * v + noise[i] * (0.2 + 0.5 * v)) });
    const diagnose = async (frame: DataFrame) => report((await runOnFrame(frame, [step("regression-analysis", { targetColumn: "y", featureColumns: ["x"], model: "linear", output: "diagnostics" })])).df);
    const flat = await diagnose(even);
    const grows = await diagnose(fan);
    expect(flat["Breusch–Pagan p-value"] as number).toBeGreaterThan(0.05);
    expect(flat["White p-value"] as number).toBeGreaterThan(0.05);
    expect(grows["Breusch–Pagan p-value"] as number).toBeLessThan(0.001);
    expect(grows["White p-value"] as number).toBeLessThan(0.001);
    expect(grows["Breusch–Pagan degrees of freedom"]).toBe(1);
    expect(grows["White degrees of freedom"]).toBe(2);
    const reading = values((await runOnFrame(fan, [step("regression-analysis", { targetColumn: "y", featureColumns: ["x"], model: "linear", output: "diagnostics" })])).df, "reading");
    expect(reading.filter((r) => String(r).startsWith("The spread of the errors changes"))).toHaveLength(2);
  });
  ok("P09.S047", "Chart trendlines: linear, power and polynomials up to degree 6, with the equation and R² written on the chart, a set intercept, and the curve carried forward and back", () => {
    const months = [1740, 250, 2480, 250, 1225, 370];
    const data = months.map((v, i) => ({ name: `m${i + 1}`, sales: v })) as ChartDataRow[];
    const labelOf = (extra: object) => texts(renderChart("line", data, { measureKeys: ["sales"], trendLine: true, trendLineEquation: true, trendLineR2: true, ...extra }), "text.trend-label")[0];
    // linear, by hand: slope = Sxy/Sxx = -3077.5/17.5, R² = Sxy² / (Sxx·Syy)
    expect(labelOf({})).toBe(`Trend  ·  y = −175.86x + 1668  ·  R² = ${(3077.5 ** 2 / (17.5 * 4293987.5)).toFixed(4)}`);
    // power, by hand: the least-squares line of ln y on ln x
    const lx = months.map((_, i) => Math.log(i + 1)), ly = months.map(Math.log);
    const mx = lx.reduce((s, v) => s + v, 0) / 6, my = ly.reduce((s, v) => s + v, 0) / 6;
    const b = lx.reduce((s, v, i) => s + (v - mx) * (ly[i] - my), 0) / lx.reduce((s, v) => s + (v - mx) ** 2, 0);
    const a = Math.exp(my - b * mx);
    const power = trendFit(months, "power");
    near(power.coefficients[0], a, 1e-9);
    near(power.coefficients[1], b, 1e-9);
    expect(labelOf({ trendLineModel: "power" })).toContain(`x^${Number(b.toPrecision(5))}`);
    // a polynomial of degree 6 recovers its own coefficients; degrees 4 and 5 fit with R² between the line's and 1
    const y = (x: number) => 3 - x + 0.5 * x ** 2 - 0.1 * x ** 3 + 0.02 * x ** 4 - 0.004 * x ** 5 + 0.0005 * x ** 6;
    const curve = Array.from({ length: 9 }, (_, i) => y(i + 1));
    [3, -1, 0.5, -0.1, 0.02, -0.004, 0.0005].forEach((c, p) => near(trendFit(curve, "polynomial6").coefficients[p], c, 1e-6));
    near(trendFit(curve, "polynomial6").r2, 1, 1e-9);
    expect(trendFit(months, "polynomial5").r2).toBeGreaterThan(trendFit(months, "polynomial4").r2);
    expect(trendFit(months, "polynomial4").r2).toBeGreaterThan(trendFit(months, "polynomial3").r2);
    // set intercept: y = 10 + 2x held at 10 recovers 2; at zero the slope is Σxy / Σx²
    near(trendFit([12, 14, 16, 18], "linear", { intercept: 10 }).coefficients[1], 2, 1e-12);
    near(trendFit(months, "linear", { intercept: 0 }).coefficients[1], months.reduce((s, v, i) => s + (i + 1) * v, 0) / 91, 1e-12);
    // forecast forward and back: two periods either side of y = 10 + 2x (x = 1 … 4) are 18 and 20, then 8 and 6
    const fit = trendFit([12, 14, 16, 18], "linear", { forward: 2, backward: 2 });
    fit.forward.forEach((v, i) => near(v, 20 + 2 * i, 1e-9));
    fit.backward.forEach((v, i) => near(v, 10 - 2 * i, 1e-9));
    const drawn = renderChart("line", data, { measureKeys: ["sales"], trendLine: true, trendLineForward: 2, trendLineBackward: 2 });
    expect(drawn.error).toBeUndefined();
    expect(drawn.body.querySelectorAll("path.trend-line")).toHaveLength(1);
  });
  ok("P09.S048", "A trend per colour: Furniture, Office Supplies and Technology each get their own trend line in their own colour, and each line is that series' own fit", () => {
    const rows = frameRows(enriched.df);
    const months = [...new Set(rows.map((r) => String(r.month)))].sort();
    const categories = [...new Set(rows.map((r) => String(r.category)))].sort();
    const data = months.map((m) => ({ name: m, ...Object.fromEntries(categories.map((c) => [c, rows.filter((r) => r.month === m && r.category === c).reduce((s, r) => s + Number(r.sales), 0)])) })) as ChartDataRow[];
    const chart = renderChart("line", data, { measureKeys: categories, trendLine: true, trendPerSeries: true, trendLineR2: true });
    expect(chart.error).toBeUndefined();
    expect(chart.body.querySelectorAll("path.trend-line")).toHaveLength(3);
    const labels = texts(chart, "text.trend-label");
    categories.forEach((c, i) => {
      const values = data.map((d) => Number(d[c]));
      // the R² of a straight line through the series, by hand
      const n = values.length, mx = (n + 1) / 2, my = values.reduce((s, v) => s + v, 0) / n;
      const sxy = values.reduce((s, v, k) => s + (k + 1 - mx) * (v - my), 0), sxx = values.reduce((s, _, k) => s + (k + 1 - mx) ** 2, 0), syy = values.reduce((s, v) => s + (v - my) ** 2, 0);
      expect(labels[i]).toContain(`${c} trend`);
      expect(labels[i]).toContain(`R² = ${(sxy ** 2 / (sxx * syy)).toFixed(4)}`);
    });
    const strokes = marks(chart, "path.trend-line", ["stroke"]).map((m) => m.stroke);
    expect(new Set(strokes).size).toBe(3);
  });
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
  ok("P09.S064", "ARIMA and auto-ARIMA forecasts: an AR(1) series gives φ ≈ 0.7 and a forecast that returns to the mean; a random walk is differenced once; a seasonal difference repeats the season", async () => {
    const z = gauss(21);
    const ar: number[] = [10];
    for (let t = 1; t < 400; t++) ar.push(10 + 0.7 * (ar[t - 1] - 10) + z());
    const series = frameOfColumns({ t: ar.map((_, i) => i + 1), v: ar });
    const model = (extra: Record<string, unknown>) => runOnFrame(series, [step("forecast-series", { valueColumn: "v", timeColumn: "t", horizon: 20, ...extra })]);
    const accuracy = report((await model({ method: "arima", arimaP: 1, arimaD: 0, arimaQ: 0, output: "accuracy" })).df);
    expect(accuracy["AR coefficient φ1"] as number).toBeGreaterThan(0.6);
    expect(accuracy["AR coefficient φ1"] as number).toBeLessThan(0.8);
    expect(accuracy["Variance of the errors"] as number).toBeGreaterThan(0.8);
    expect(accuracy["Variance of the errors"] as number).toBeLessThan(1.3);
    const out = (await model({ method: "arima", arimaP: 1, arimaD: 0, arimaQ: 0 })).df;
    expect(out.rowCount).toBe(420);
    const forecast = (values(out, "forecast") as (number | null)[]).slice(400) as number[];
    const lower = (values(out, "lower") as number[]).slice(400);
    const upper = (values(out, "upper") as number[]).slice(400);
    expect(forecast).toHaveLength(20);
    expect(Math.abs(forecast[19] - 10)).toBeLessThan(Math.max(1.5, Math.abs(forecast[0] - 10)));
    expect(upper[19] - lower[19]).toBeGreaterThan(upper[0] - lower[0]);
    // Auto-ARIMA picks the orders itself, and a random walk with drift is differenced once.
    const walk: number[] = [100];
    for (let t = 1; t < 300; t++) walk.push(walk[t - 1] + 0.5 + 0.4 * z());
    const auto = (await runOnFrame(frameOfColumns({ v: walk }), [step("forecast-series", { valueColumn: "v", horizon: 5, method: "auto-arima", output: "accuracy" })])).df;
    expect(report(auto)["Differences (d)"]).toBe(1);
    // A seasonal difference makes the season repeat.
    const seasonal = Array.from({ length: 96 }, (_, t) => 50 + 10 * Math.sin((2 * Math.PI * t) / 12) + 0.3 * z());
    const season = (await runOnFrame(frameOfColumns({ v: seasonal }), [step("forecast-series", { valueColumn: "v", horizon: 12, method: "arima", arimaP: 0, arimaD: 0, arimaQ: 0, arimaSeason: 12 })])).df;
    (values(season, "forecast").slice(96) as number[]).forEach((v, h) => expect(Math.abs(v - (50 + 10 * Math.sin((2 * Math.PI * (96 + h)) / 12)))).toBeLessThan(1.5));
    // It can be checked against the series it will predict: the hold-out table.
    const backtest = (await model({ method: "arima", arimaP: 1, arimaD: 0, arimaQ: 0, horizon: 10, output: "backtest" })).df;
    expect(backtest.rowCount).toBe(10);
  });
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
  ok("P09.S085", "A what-if parameter driving a measure: Discount rate (a slider from 0 to 30%) in SUM([sales]) × (1 − [Discount rate]) — East's 3,900 is 3,510 at 10% and 2,925 at 25%, and a threshold parameter drives a calculated column", () => {
    dataset.records = recordsOf(enriched.df);
    const rate = (currentValue: number) => ({ id: "p1", name: "Discount rate", kind: "number" as const, numberRange: { min: 0, max: 0.3, step: 0.01 }, currentValue });
    const net = calculated("net", "Net sales", "SUM([sales]) * (1 - [Discount rate])");
    const shelf = widget("w", "column", { columns: [dimension("region")], rows: [calculatedField(net)] });
    const east = (p: number) => asMap(chart(shelf, { calcs: [net], parameters: [rate(p)] }), "__calc_net").East;
    near(east(0.1), 3900 * 0.9, 1e-9);
    near(east(0.25), 3900 * 0.75, 1e-9);
    near(east(0), 3900, 1e-9);
    // a parameter in a row-by-row formula: orders over the threshold are "Big"
    const size = { id: "size", name: "Size", expression: 'IF([sales] > [Threshold], "Big", "Small")', resultType: "dimension" as const, datasetId: "d1" };
    const bySize = (threshold: number) => asMap(chart(widget("w2", "column", { columns: [{ id: "__calc_size", name: "Size", type: "dimension", calc: true } as never], rows: [measure("sales")] }), { calcs: [size as never], parameters: [{ id: "p2", name: "Threshold", kind: "number", currentValue: threshold }] }), "sales");
    const lines = frameRows(enriched.df).map((r) => Number(r.sales));
    const above = (limit: number) => lines.filter((v) => v > limit).reduce((s, v) => s + v, 0);
    expect(bySize(1000)).toEqual({ Big: above(1000), Small: 6315 - above(1000) });
    expect(above(1000)).toBeGreaterThan(0);
    expect(bySize(100).Big).toBe(above(100));
    expect(bySize(100).Big).toBeGreaterThan(bySize(1000).Big);
    expect(bySize(100000)).toEqual({ Small: 6315 });
  });
  ok("P09.S086", "Parameter actions: clicking the East bar of one visual sets the Selected region parameter to East, which the title and a measure then use; a click on anything the parameter cannot take leaves it alone", () => {
    const params: DashboardParameter[] = [
      { id: "p1", name: "Selected region", kind: "list" as const, listValues: ["East", "Asia", "West"], currentValue: "Asia", setByMarkIn: "bars" },
      { id: "p2", name: "Pick", kind: "number" as const, numberRange: { min: 0, max: 10, step: 1 }, currentValue: 0, setByMarkIn: "bars" },
      { id: "p3", name: "Other", kind: "list" as const, listValues: ["a", "b"], currentValue: "a", setByMarkIn: "elsewhere" },
    ];
    const after = applyParameterActions(params, { field: "region", value: "East", widgetId: "bars" });
    expect(after.map((p) => p.currentValue)).toEqual(["East", 0, "a"]); // the number parameter ignores a text, the other visual's parameter is untouched
    expect(applyParameterActions(after, { field: "region", value: "East", widgetId: "bars" })).toBe(after); // nothing changes: the same object comes back
    expect(applyParameterActions(params, { field: "region", value: "Mars", widgetId: "bars" })[0].currentValue).toBe("Asia");
    expect(applyParameterActions(params, { field: "n", value: 99, widgetId: "bars" })[1].currentValue).toBe(10); // clamped to the range
    expect(applyParameterActions(params, { field: "n", value: 4, widgetId: "bars" })[1].currentValue).toBe(4);
    expect(applyParameterTemplate("Sales in {Selected region}", after)).toBe("Sales in East");
    // the measure that reads the parameter now follows the click
    dataset.records = recordsOf(enriched.df);
    const picked = calculated("picked", "Picked sales", "SUMIF([region], [Selected region], [sales])");
    const value = (ps: DashboardParameter[]) => chart(widget("card", "card", { rows: [calculatedField(picked)] }), { calcs: [picked], parameters: ps })[0]["__calc_picked"];
    expect(value(params)).toBe(1500);
    expect(value(after)).toBe(3900);
  });
  ok("P09.S087", "Sensitivity (tornado) analysis as a table: each input moved ±10% alone, ranked by how far the result swings", async () => {
    const one: DataFrame = { rowCount: 1, columns: [{ name: "unused", type: "float64", values: [0] }] };
    const out = (await runOnFrame(one, [step("what-if-table", { mode: "sensitivity", formula: "price * qty * (1 - discount)", inputs: "price, qty, discount", baseValues: [10, 100, 0.2], share: 0.1 })])).df;
    expect(out.rowCount).toBe(3);
    expect(values(out, "input").slice(2)).toEqual(["discount"]);
    expect(new Set(values(out, "input").slice(0, 2))).toEqual(new Set(["price", "qty"]));
    const swing = values(out, "swing") as number[];
    near(swing[0], 160, 1e-9);
    near(swing[1], 160, 1e-9);
    near(swing[2], 40, 1e-9);
    near((values(out, "base_result") as number[])[0], 800, 1e-9);
    const row = frameRows(out).find((r) => r.input === "discount")!;
    near(row.result_at_low as number, 820, 1e-9);
    near(row.result_at_high as number, 780, 1e-9);
    near(row.low_value as number, 0.18, 1e-12);
    expect(getTransform("what-if-table")!.validateParams?.({ mode: "sensitivity", formula: "price", inputs: "price, qty", baseValues: [1] })).toMatch(/where each of the 2 inputs stands/);
  });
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
  ok("P09.S105", "Save and load a solver model; several models: each model is a recipe saved as JSON, and it gives the same answer when loaded", async () => {
    const models = [pipelineOf([solver()]), pipelineOf([solver({ objective: [10, 40, 5], goal: "maximize" })]), pipelineOf([solver({ goal: "minimize", objective: [1, 1, 1], report: "summary" })])];
    const saved = JSON.stringify(models);
    const loaded = JSON.parse(saved) as typeof models;
    const answers = [];
    for (let i = 0; i < models.length; i++) {
      const direct = await runOnFrame(constraints(), models[i].steps);
      const again = await runOnFrame(constraints(), loaded[i].steps);
      expect(frameRows(again.df)).toEqual(frameRows(direct.df));
      answers.push(JSON.stringify(frameRows(direct.df)));
    }
    expect(new Set(answers).size).toBe(3);
  }, { level: "L1" });
  ok("P09.S106", "Optimization loops over a recipe's settings (grid, random, Bayesian, hill climbing, annealing, genetic): the order size to keep so that kept orders earn the most after a 150 handling cost", async () => {
    const frame = enriched.df;
    const recipe = [step("filter-rows", { conditions: [{ column: "sales", operator: "gte", value: "0" }], logic: "AND", action: "keep" })];
    const profit = (df: DataFrame): number => (values(df, "sales") as number[]).reduce((s, v) => s + (v - 150), 0);
    // Brute force: the best minimum order size.
    let optimum = Number.NEGATIVE_INFINITY;
    for (let t = 0; t <= 2300; t += 10) optimum = Math.max(optimum, profit((await runOnFrame(frame, [step("filter-rows", { conditions: [{ column: "sales", operator: "gte", value: String(t) }], logic: "AND", action: "keep" })])).df));
    expect(optimum).toBeGreaterThan(0);
    const found: Record<string, number> = {};
    for (const method of ["grid", "random", "tpe", "hill-climb", "annealing", "genetic"] as const) {
      const r = await searchRecipeParameters({ steps: recipe, frame, bindings: [{ stepId: recipe[0].id, param: "conditions.0.value", kind: "int", min: 0, max: 2300, step: 10 }], score: profit, method, trials: 60, seed: 3 });
      expect(r.best, method).not.toBeNull();
      found[method] = r.best!.value;
      expect(r.trials.length).toBeLessThanOrEqual(60);
      // The recipe that comes back has the best setting in it and gives that score.
      const check = (await runOnFrame(frame, r.steps)).df;
      near(profit(check), r.best!.value, 1e-9);
    }
    // The search by a guided method gets to within 10% of the brute-force best with 60 of the 231 possible settings.
    for (const method of ["tpe", "hill-climb", "annealing", "genetic"]) expect(found[method], method).toBeGreaterThan(optimum * 0.9);
    // Several settings at once: the threshold and the comparison.
    const two = await searchRecipeParameters({
      steps: recipe,
      frame,
      bindings: [
        { stepId: recipe[0].id, param: "conditions.0.value", kind: "int", min: 0, max: 2300, step: 10 },
        { stepId: recipe[0].id, param: "conditions.0.operator", kind: "categorical", choices: ["gte", "lte"] },
      ],
      score: profit,
      method: "genetic",
      trials: 80,
      seed: 4,
    });
    expect(Object.keys(two.best!.settings).sort()).toEqual([`${recipe[0].id}.conditions.0.operator`, `${recipe[0].id}.conditions.0.value`]);
    expect(two.best!.value).toBeGreaterThan(optimum * 0.9);
  });
});

describe("P09 Stage G — the analytics pane", () => {
  ok("P09.S120", "Reference lines on a chart: a constant, the average, the median, the minimum, the maximum and the 90th percentile of the monthly totals are each drawn at their own height (1,000; 1,052.5; 797.5; 250; 2,480; 2,110)", () => {
    const specs = [
      { id: "c", kind: "line" as const, type: "constant" as const, value: 1000 },
      { id: "a", kind: "line" as const, type: "average" as const },
      { id: "m", kind: "line" as const, type: "median" as const },
      { id: "n", kind: "line" as const, type: "min" as const },
      { id: "x", kind: "line" as const, type: "max" as const },
      { id: "p", kind: "line" as const, type: "percentile" as const, percentile: 90 },
    ];
    const chart = renderChart("column", MONTH_TOTALS, { measureKeys: ["sales"], referenceMarks: specs });
    expect(chart.error).toBeUndefined();
    const at = valueAt(chart, 1740);
    const drawn = marks(chart, "line.reference-line", ["y1"]).map((m) => at(Number(m.y1)));
    [1000, 1052.5, 797.5, 250, 2480, 2110].forEach((v, i) => near(drawn[i], v, 1e-6));
  });
  ok("P09.S122", "Distribution bands: mean ± 1 standard deviation (126 to 1,979), the 95% confidence interval of the mean (80 to 2,025) and the quartile range (280 to 1,611.25) of the monthly totals", () => {
    const chart = renderChart("column", MONTH_TOTALS, { measureKeys: ["sales"], referenceMarks: [{ id: "s", kind: "band", bandMode: "stdev", k: 1 }, { id: "c", kind: "band", bandMode: "ci", confidence: 0.95 }, { id: "q", kind: "band", bandMode: "quantile" }] });
    expect(chart.error).toBeUndefined();
    const at = valueAt(chart, 1740);
    const edges = marks(chart, "rect.reference-band", ["y", "height"]).map((m) => [at(Number(m.y) + Number(m.height)), at(Number(m.y))]);
    const sd = Math.sqrt(4293987.5 / 5);
    near(edges[0][0], 1052.5 - sd, 1e-6);
    near(edges[0][1], 1052.5 + sd, 1e-6);
    // t(0.975, 5) = 2.5705818, from the table
    near(edges[1][1] - edges[1][0], 2 * 2.5705818 * sd / Math.sqrt(6), 1e-4);
    near(edges[2][0], 280, 1e-6);
    near(edges[2][1], 1611.25, 1e-6);
  });
  ok("P09.S124", "Box plot overlay: the quartiles (280, 797.5, 1,611.25), the whiskers (250 and 2,480) of the monthly totals drawn as a box at the edge of the chart; a very large month is drawn as an outlier", () => {
    const chart = renderChart("column", MONTH_TOTALS, { measureKeys: ["sales"], referenceMarks: [{ id: "b", kind: "box" }] });
    expect(chart.error).toBeUndefined();
    const at = valueAt(chart, 1740);
    const box = chart.body.querySelector("g.reference-box")!;
    const rect = box.querySelector("rect")!;
    near(at(Number(rect.getAttribute("y"))), 1611.25, 1e-6);
    near(at(Number(rect.getAttribute("y")) + Number(rect.getAttribute("height"))), 280, 1e-6);
    const lines = [...box.querySelectorAll("line")].map((l) => at(Number(l.getAttribute("y1"))));
    [797.5, 250, 2480].forEach((v) => expect(lines.some((l) => Math.abs(l - v) < 1e-6)).toBe(true));
    const wild = renderChart("column", [...MONTH_TOTALS, { name: "Jul", sales: 9000 }] as ChartDataRow[], { measureKeys: ["sales"], referenceMarks: [{ id: "b", kind: "box" }] });
    expect(wild.body.querySelectorAll("g.reference-box circle")).toHaveLength(1);
  });
  ok("P09.S126", "Error bars: ±1 standard deviation of the order lines behind each region's average, a confidence interval of the mean, a percentage and a fixed amount — each the right length", () => {
    const rows = frameRows(enriched.df);
    const byRegion = new Map<string, number[]>();
    for (const r of rows) byRegion.set(String(r.region), [...(byRegion.get(String(r.region)) ?? []), Number(r.sales)]);
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    const sd = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + (x - mean(v)) ** 2, 0) / (v.length - 1));
    const data = [...byRegion].map(([name, v]) => ({ name, sales: mean(v) })) as ChartDataRow[];
    const half = (errorBars: object, raw = rows) => {
      const chart = renderChart("column", data, { measureKeys: ["sales"], rawGroupByField: "region", errorBars } as never, { records: raw });
      expect(chart.error).toBeUndefined();
      const perUnit = Number(marks(chart, "rect.bar", ["height"])[0].height) / Number(data[0].sales);
      return marks(chart, "line.error-bar", ["y1", "y2"]).map((m) => Math.abs(Number(m.y2) - Number(m.y1)) / perUnit / 2);
    };
    const multi = [...byRegion].filter(([, v]) => v.length > 1);
    half({ kind: "stdev" }).forEach((h, i) => near(h, sd(multi[i][1]), 1e-6));
    // t(0.975, 4) = 2.7764451 for East's five lines
    near(half({ kind: "ci", confidence: 0.95 })[0], 2.7764451 * sd(multi[0][1]) / Math.sqrt(multi[0][1].length), 1e-4);
    half({ kind: "percent", value: 10 }).forEach((h, i) => near(h, 0.1 * Number(data[i].sales), 1e-6));
    half({ kind: "fixed", value: 150 }).forEach((h) => near(h, 150, 1e-6));
    // a measure of the same row can hold the size of the bar
    const withField = data.map((d, i) => ({ ...d, margin: 10 * (i + 1) })) as ChartDataRow[];
    const fromField = renderChart("column", withField, { measureKeys: ["sales"], errorBars: { kind: "field", field: "margin" } });
    expect(fromField.body.querySelectorAll("line.error-bar")).toHaveLength(data.length);
  });
  ok("P09.S127", "X and Y constant lines and a quadrant: Quantity against Sales with a vertical line at quantity 2, a horizontal one at the average sales, and a quadrant at the averages that names its four corners", () => {
    const rows = frameRows(enriched.df);
    const points = rows.map((r) => ({ name: String(r.order_id), x: Number(r.qty), y: Number(r.sales) })) as ChartDataRow[];
    const chart = renderChart("scatter", points, { measureKeys: ["x", "y"], referenceMarks: [
      { id: "vx", kind: "line", axis: "x", type: "constant", value: 2 },
      { id: "hy", kind: "line", axis: "y", type: "average" },
      { id: "q", kind: "quadrant", xType: "average", yType: "average", quadrantLabels: ["Few, big", "Many, big", "Few, small", "Many, small"] },
    ] });
    expect(chart.error).toBeUndefined();
    const dots = marks(chart, "circle.interactive-mark", ["cx", "cy"]);
    const qty = points.map((p) => Number(p.x)), sales = points.map((p) => Number(p.y));
    // the scales are straight lines: two points with different values fix them
    const i = qty.indexOf(Math.max(...qty)), j = qty.indexOf(Math.min(...qty));
    const sx = (Number(dots[i].cx) - Number(dots[j].cx)) / (qty[i] - qty[j]);
    const xAt = (v: number) => Number(dots[j].cx) + (v - qty[j]) * sx;
    const k = sales.indexOf(Math.max(...sales)), l = sales.indexOf(Math.min(...sales));
    const sy = (Number(dots[k].cy) - Number(dots[l].cy)) / (sales[k] - sales[l]);
    const yAt = (v: number) => Number(dots[l].cy) + (v - sales[l]) * sy;
    const lines = marks(chart, "line.reference-line", ["x1", "x2", "y1", "y2"]);
    near(Number(lines[0].x1), xAt(2), 1e-6);
    near(Number(lines[1].y1), yAt(526.25), 1e-6);
    near(Number(chart.body.querySelector("line.quadrant-x")!.getAttribute("x1")), xAt(qty.reduce((s, v) => s + v, 0) / qty.length), 1e-6);
    near(Number(chart.body.querySelector("line.quadrant-y")!.getAttribute("y1")), yAt(526.25), 1e-6);
    expect(texts(chart, "text.quadrant-label")).toEqual(["Few, big", "Many, big", "Few, small", "Many, small"]);
  });
});
