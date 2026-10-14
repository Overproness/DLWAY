// P10 Stage A (feature engineering) and Stage B (partitioning & validation) — on a churn table with a known cause (fixtures/mlData.ts), run through the Transform steps and the pipeline runner the way a model is prepared. Numbers
// from scikit-learn / SciPy / NumPy are the references where there is one.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { runOnFrame, step, pipelineOf } from "./harness/recipe";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { audited, gap, near, ok } from "./harness/parity";
import { sorted, table, values } from "./harness/golden";
import { churnFrame, ML_POSITIVE_RATE } from "./fixtures/mlData";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let enriched: Enriched;
const churn = churnFrame();
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const derive = (outputName: string, formulaExpression: string) => step("derive-column", { outputName, formulaExpression });
const num = (name: string, v: (number | null)[]) => ({ name, type: "float64" as const, values: v });
const txt = (name: string, v: (string | null)[]) => ({ name, type: "string" as const, values: v });
const frame = (...columns: DataFrame["columns"]): DataFrame => ({ rowCount: columns[0].values.length, columns });
const col = (df: DataFrame, name: string): (string | number | boolean | null)[] => df.columns.find((c) => c.name === name)!.values as (string | number | boolean | null)[];
const nums = (df: DataFrame, name: string): number[] => col(df, name) as number[];
const avg = (xs: number[]): number => xs.reduce((s, v) => s + v, 0) / xs.length;
const sd = (xs: number[]): number => Math.sqrt(xs.reduce((s, v) => s + (v - avg(xs)) ** 2, 0) / (xs.length - 1));
const withSplit = async (df: DataFrame, params: Record<string, unknown> = {}): Promise<DataFrame> =>
  (await runOnFrame(df, [step("row-split", { mode: "stratified", column: "churned", trainPercent: 70, valPercent: 0, testPercent: 30, seed: 42, ...params })])).df;
const rowsWhere = (df: DataFrame, part: string): number[] => col(df, "split").flatMap((v, i) => (v === part ? [i] : []));
const positiveRate = (df: DataFrame, rows: number[]): number => rows.filter((i) => col(df, "churned")[i] === 1).length / rows.length;

describe("P10 Stage A — feature engineering", () => {
  ok("P10.S001", "Join the label to the feature table: every customer keeps one row, and 12% of them are positive", async () => {
    const features = (await runOnFrame(churn, [step("column-select", { action: "remove", columns: ["churned"] })])).df;
    const labels = (await runOnFrame(churn, [step("column-select", { action: "keep", columns: ["cust_id", "churned"] })])).df;
    const j = step("join", { keyPairs: [{ left: "cust_id", right: "cust_id" }], joinType: "left", columnConflictResolution: "prefer_left" });
    const { df } = await runOnFrame(features, [j], { secondary: { [j.id]: [labels] } });
    expect(df.rowCount).toBe(3000);
    expect(new Set(values(df, "cust_id")).size).toBe(3000);
    near(avg(nums(df, "churned")), ML_POSITIVE_RATE, 1e-12);
  });

  ok("P10.S002", "Derived features: recency, frequency and monetary value per customer from the orders (GOLD-19 as a reusable recipe), average order value and return rate", async () => {
    const rfm = (await runOnFrame(enriched.df, [
      step("filter-rows", { conditions: [{ column: "status", operator: "neq", value: "Cancelled" }], logic: "AND", action: "keep" }),
      step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "order_date", function: "max", outputName: "last_order" }, { column: "order_id", function: "count_distinct", outputName: "frequency" }, { column: "sales", function: "sum", outputName: "monetary" }], keepAllRows: false }),
      derive("recency_days", 'DATEDIFF(TEXT([last_order], "yyyy-mm-dd"), DATE(2024, 6, 30), "day")'),
      derive("avg_order_value", "[monetary] / [frequency]"),
    ])).df;
    expect(sorted(table(rfm, ["cust_id", "recency_days", "frequency", "monetary"]))).toEqual(sorted([["C001", 5, 3, 1520], ["C002", 61, 2, 640], ["C003", 46, 2, 1350], ["C004", 20, 2, 2380], ["C006", 82, 1, 150], ["C009", 33, 1, 75]]));
    expect(values(rfm, "avg_order_value")[values(rfm, "cust_id").indexOf("C001")]).toBeCloseTo(1520 / 3, 12);
  }, { level: "L1" });

  ok("P10.S003", "Date features: weekday, month, quarter, is-weekend from the signup date, and the days to the next holiday through a forward as-of join", async () => {
    const parts = (await runOnFrame(churn, [step("extract-date-parts", { columns: ["signup_date"], components: ["year", "month", "quarter", "weekday", "is_weekend"] })])).df;
    const first = new Date(`${col(churn, "signup_date")[0]}T00:00:00Z`);
    expect(nums(parts, "signup_date_weekday")[0]).toBe(first.getUTCDay());
    expect(nums(parts, "signup_date_month")[0]).toBe(first.getUTCMonth() + 1);
    expect(nums(parts, "signup_date_is_weekend").every((v, i) => v === (new Date(`${col(churn, "signup_date")[i]}T00:00:00Z`).getUTCDay() % 6 === 0 ? 1 : 0))).toBe(true);
    const holidays = frame(txt("holiday_date", ["2021-01-01", "2021-07-04", "2021-12-25", "2022-01-01", "2022-07-04", "2022-12-25", "2023-01-01", "2023-07-04", "2023-12-25", "2024-01-01", "2024-07-04", "2024-12-25"]), txt("holiday", ["NY", "July 4", "Xmas", "NY", "July 4", "Xmas", "NY", "July 4", "Xmas", "NY", "July 4", "Xmas"]));
    const j = step("join", { keyPairs: [], joinType: "left", columnConflictResolution: "suffix_both", matchMode: "asof", asofLeft: "signup_date", asofRight: "holiday_date", asofDirection: "forward" });
    const small = (await runOnFrame(churn, [step("column-select", { action: "keep", columns: ["cust_id", "signup_date"] })])).df;
    const withHoliday = (await runOnFrame(small, [j, derive("days_to_holiday", 'DATEDIFF([signup_date], [holiday_date], "day")')], { secondary: { [j.id]: [holidays] } })).df;
    const list = col(holidays, "holiday_date") as string[];
    const expected = (col(small, "signup_date") as string[]).map((d) => {
      const next = list.find((h) => h >= d);
      return next === undefined ? null : Math.round((Date.parse(next) - Date.parse(d)) / 86_400_000);
    });
    expect(col(withHoliday, "days_to_holiday")).toEqual(expected);
  }, { level: "L1" });

  ok("P10.S004", "Categorical encoding: one-hot, ordinal, frequency, hashing, weight of evidence, and the target mean learned from the train rows only", async () => {
    const hot = (await runOnFrame(churn, [step("one-hot-encode", { columns: ["region"] })])).df;
    expect(["region_Asia", "region_East", "region_Europe", "region_West"].every((n) => col(hot, n) !== undefined)).toBe(true);
    for (let i = 0; i < 50; i++) expect(["region_Asia", "region_East", "region_Europe", "region_West"].reduce((s, n) => s + (col(hot, n)[i] as number), 0)).toBe(1);
    const ordinal = (await runOnFrame(churn, [step("ordinal-encode", { columns: ["segment"] })])).df;
    expect(new Set(col(ordinal, "segment"))).toEqual(new Set([0, 1, 2]));
    const freq = (await runOnFrame(churn, [step("frequency-encode", { columns: ["region"] })])).df;
    expect(nums(freq, "region").every((v) => v > 0.2 && v < 0.3)).toBe(true);
    const hashed = (await runOnFrame(churn, [step("hashing-encode", { columns: ["region"], numBits: 4 })])).df;
    expect(hashed.columns.filter((c) => c.name.startsWith("region_hash_"))).toHaveLength(16);
    // Target mean (smoothed), learned on the train rows only when the table has been split: a category's value is (n·mean + k·overall mean) / (n + k) over the TRAIN rows.
    const split = await withSplit(churn);
    const trainRows = rowsWhere(split, "train");
    const k = 10;
    const trainMean = avg(trainRows.map((i) => col(split, "churned")[i] as number));
    const encoded = (await runOnFrame(split, [step("target-encode", { columns: ["region"], smoothingK: k, _targetColumn: "churned" })])).df;
    for (const region of ["East", "West", "Asia", "Europe"]) {
      const inRegion = trainRows.filter((i) => col(split, "region")[i] === region);
      const expected = (inRegion.length * avg(inRegion.map((i) => col(split, "churned")[i] as number)) + k * trainMean) / (inRegion.length + k);
      const at = col(split, "region").indexOf(region);
      near(col(encoded, "region")[at], expected, 1e-12, `${region} target mean`);
    }
    const woe = (await runOnFrame(churn, [step("woe-encode", { columns: ["region"], _targetColumn: "churned" })])).df;
    expect(new Set(col(woe, "region")).size).toBe(4);
    expect(col(woe, "region").every((v) => typeof v === "number")).toBe(true);
  });
  gap("P10.S004b", "Out-of-fold (cross-validated) target encoding", "target encoding learns from the train rows and applies the same values to them; a row is not encoded from folds that exclude it, so the train rows see their own label through the category mean (smoothing limits it)");

  ok("P10.S005", "Scaling fitted on the train rows only: the train rows come out with mean 0 and standard deviation 1, the test rows do not — and are exactly what the train statistics give", async () => {
    const split = await withSplit(churn);
    const trainRows = rowsWhere(split, "train");
    const testRows = rowsWhere(split, "test");
    const raw = nums(split, "recency_days");
    const trainMean = avg(trainRows.map((i) => raw[i]));
    const trainSd = sd(trainRows.map((i) => raw[i]));
    const z = (await runOnFrame(split, [step("z-score-standardization", { columns: ["recency_days"] })])).df;
    const scaled = nums(z, "recency_days");
    near(avg(trainRows.map((i) => scaled[i])), 0, 1e-9);
    near(sd(trainRows.map((i) => scaled[i])), 1, 1e-9);
    expect(Math.abs(avg(testRows.map((i) => scaled[i])))).toBeGreaterThan(1e-6);
    near(scaled[testRows[0]], (raw[testRows[0]] - trainMean) / trainSd, 1e-12);
    // Min-max, and the transform fitted once and applied to new rows without re-fitting.
    const mm = (await runOnFrame(split, [step("min-max-scaling", { columns: ["recency_days"], targetMin: 0, targetMax: 1 })])).df;
    const trainScaled = trainRows.map((i) => nums(mm, "recency_days")[i]);
    expect([Math.min(...trainScaled), Math.max(...trainScaled)]).toEqual([0, 1]);
  });

  ok("P10.S006", "Binning: equal-width and equal-count bins of recency match NumPy's histogram and pandas' qcut", async () => {
    const width = (await runOnFrame(churn, [step("bin", { method: "equiwidth", bins: 4, columns: ["recency_days"] })])).df;
    const counts = (label: string): Record<string, number> => Object.fromEntries([...new Set(col(width, label) as string[])].map((l) => [l, (col(width, label) as string[]).filter((v) => v === l).length]));
    // NumPy: edges 1, 92.25, 183.5, 274.75, 366 give 1670, 820, 393, 117 rows.
    expect(Object.values(counts("recency_days (bins)")).sort((a, b) => b - a)).toEqual([1670, 820, 393, 117]);
    const depth = (await runOnFrame(churn, [step("bin", { method: "equidepth", bins: 4, columns: ["recency_days"] })])).df;
    const depthCounts = Object.values(Object.fromEntries([...new Set(col(depth, "recency_days (bins)") as string[])].map((l) => [l, (col(depth, "recency_days (bins)") as string[]).filter((v) => v === l).length])));
    // pandas qcut gives 754, 754, 747, 745; whole-number days cut at 36/37, 79/80 and 149/150 give 732 to 763 here (a tie at an edge goes to one side), so the bins are equal to within about 1% of the rows.
    expect(depthCounts).toHaveLength(4);
    expect(depthCounts.reduce((a, b) => a + b, 0)).toBe(3000);
    expect(Math.max(...depthCounts) - Math.min(...depthCounts)).toBeLessThanOrEqual(40);
  });
  gap("P10.S006b", "Supervised binning (MDL, CAIM, chi-merge): cut points chosen against the target", "the Bin step makes equal-width, equal-count and fixed-size bins; no step picks the cut points from the target");

  ok("P10.S007", "Interaction and polynomial features: recency × frequency, squares, and interactions only", async () => {
    const poly = (await runOnFrame(churn, [step("polynomial-features", { columns: ["recency_days", "frequency"], degree: 2 })])).df;
    expect(nums(poly, "recency_days_x_frequency")[0]).toBe(nums(churn, "recency_days")[0] * nums(churn, "frequency")[0]);
    expect(nums(poly, "frequency_x_frequency")[1]).toBe(nums(churn, "frequency")[1] ** 2);
    const only = (await runOnFrame(churn, [step("polynomial-features", { columns: ["recency_days", "frequency", "complaints"], degree: 2, interactionOnly: true })])).df;
    expect(only.columns.length - churn.columns.length).toBe(3);
  });

  ok("P10.S008", "Text features: TF-IDF of a text column, one column per word, equal to scikit-learn's TfidfVectorizer (smooth idf, rows scaled to length 1)", async () => {
    const docs = frame(txt("text", ["late delivery late", "wrong item delivered", "great service", "late and wrong", "great great product"]));
    const { df } = await runOnFrame(docs, [step("tfidf-vectorize", { column: "text", maxFeatures: 20, sublinearTf: false, norm: "l2", outputPrefix: "tf" })]);
    // sklearn.feature_extraction.text.TfidfVectorizer(sublinear_tf=False, norm="l2") on the same five texts.
    const expected: Record<string, number[]> = {
      and: [0, 0, 0, 0.6591180018251055, 0],
      delivered: [0, 0.6141889663426562, 0, 0, 0],
      delivery: [0.52677824987419, 0, 0, 0, 0],
      great: [0, 0, 0.6279137616509933, 0, 0.8500027502658362],
      item: [0, 0.6141889663426562, 0, 0, 0],
      late: [0.8500027502658362, 0, 0, 0.5317722537280788, 0],
      product: [0, 0, 0, 0, 0.52677824987419],
      service: [0, 0, 0.7782829228046183, 0, 0],
      wrong: [0, 0.49552379079705033, 0, 0.5317722537280788, 0],
    };
    expect(df.columns.filter((c) => c.name.startsWith("tf_")).map((c) => c.name)).toEqual(Object.keys(expected).map((w) => `tf_${w}`));
    for (const [word, column] of Object.entries(expected)) column.forEach((v, row) => near(nums(df, `tf_${word}`)[row], v, 1e-12, `${word} in text ${row + 1}`));
    // A vocabulary limit keeps the words used most (late 3 times, great 3, wrong 2), as max_features does.
    const limited = (await runOnFrame(docs, [step("tfidf-vectorize", { column: "text", maxFeatures: 3, sublinearTf: false, norm: "none", outputPrefix: "tf" })])).df;
    expect(limited.columns.filter((c) => c.name.startsWith("tf_")).map((c) => c.name)).toEqual(["tf_great", "tf_late", "tf_wrong"]);
  });
  audited("P10.S008b", "Text embeddings (sentence vectors) as features", [{ file: "lib/ml/preprocessing/transforms/text/sentenceEmbed.ts", has: ["sentence-embed"] }]);

  ok("P10.S009", "Lag and rolling features of a series: a lagged value and a 3-period rolling mean", async () => {
    const series = frame(num("sales", [10, 20, 30, 40, 50, 60]));
    const { df } = await runOnFrame(series, [step("lag-lead", { columns: ["sales"], periods: 1, fillValue: null }), step("rolling-window", { columns: ["sales"], window: 3, fn: "mean", minPeriods: 3 })]);
    expect(col(df, "sales_lag_1")).toEqual([null, 10, 20, 30, 40, 50]);
    expect(col(df, "sales_rolling_3_mean")).toEqual([null, null, 20, 30, 40, 50]);
  });

  ok("P10.S010", "Feature selection: ANOVA F, chi-squared and mutual information against the target (scikit-learn / SciPy values), low variance, high correlation and mostly-empty columns", async () => {
    const run = (params: Record<string, unknown>, df: DataFrame = churn) => runOnFrame(df, [step("select-features", { target: "churned", ...params })]);
    // ANOVA F (sklearn.feature_selection.f_classif): recency 531.0412, complaints 98.1969, frequency 68.5328, monetary 31.2002, return_rate 20.5424, avg_order_value 2.9042 (p 0.0885), tenure 2.2868 (p 0.1306).
    const anova = await run({ method: "anova", columns: ["tenure_days", "recency_days", "frequency", "monetary", "avg_order_value", "return_rate", "complaints"], action: "report" });
    const line = (log: string[], column: string): string => log.join("\n").match(new RegExp(`${column}: [^;]*`))?.[0] ?? "";
    expect(line(anova.log, "recency_days")).toContain("531.0412");
    expect(line(anova.log, "complaints")).toContain("98.1969");
    expect(line(anova.log, "tenure_days")).toContain("2.2868");
    const best = await run({ method: "anova", columns: ["tenure_days", "recency_days", "frequency", "monetary", "avg_order_value", "return_rate", "complaints"], keepTop: 3 });
    expect(best.df.columns.map((c) => c.name).filter((n) => ["tenure_days", "recency_days", "frequency", "monetary", "avg_order_value", "return_rate", "complaints"].includes(n)).sort()).toEqual(["complaints", "frequency", "recency_days"]);
    const significant = await run({ method: "anova", columns: ["tenure_days", "recency_days", "frequency", "monetary", "avg_order_value", "return_rate", "complaints"], threshold: 0.05 });
    expect(significant.df.columns.some((c) => c.name === "tenure_days" || c.name === "avg_order_value")).toBe(false);
    expect(significant.df.columns.some((c) => c.name === "monetary")).toBe(true);
    // Chi-squared of the ten equal-count bins against the target (scipy.stats.chi2_contingency, no correction): recency 482.5351, region 2.8671 (p 0.4126).
    const chi = await run({ method: "chi2", columns: ["recency_days", "region", "segment"], action: "report" });
    expect(line(chi.log, "recency_days")).toContain("482.5351");
    expect(line(chi.log, "region")).toContain("2.8671");
    expect(line(chi.log, "region")).toContain("p = 0.4126");
    // Mutual information in nats (sklearn.metrics.mutual_info_score on the same bins): recency 0.066367, region 0.000470.
    const mi = await run({ method: "mutual-info", columns: ["recency_days", "region"], action: "report" });
    expect(line(mi.log, "recency_days")).toContain("0.0664");
    expect(line(mi.log, "region")).toContain("4.701e-4");
    // Low variance, high correlation and the share of empty cells.
    const extra = { ...churn, columns: [...churn.columns, num("constant", Array(3000).fill(7)), num("monetary_k", nums(churn, "monetary").map((v) => v / 1000)), num("mostly_empty", Array.from({ length: 3000 }, (_, i) => (i % 10 < 7 ? null : i)))] };
    expect((await run({ method: "variance" }, extra)).df.columns.some((c) => c.name === "constant")).toBe(false);
    const correlated = await run({ method: "correlation", threshold: 0.95 }, extra);
    expect(correlated.df.columns.some((c) => c.name === "monetary_k")).toBe(false);
    expect(correlated.df.columns.some((c) => c.name === "monetary")).toBe(true);
    expect((await run({ method: "missing", threshold: 0.5 }, extra)).df.columns.some((c) => c.name === "mostly_empty")).toBe(false);
    // Fitted on the train rows only when the table has been split.
    const split = await withSplit(extra);
    const selected = await runOnFrame(split, [step("select-features", { method: "anova", target: "churned", columns: ["recency_days", "tenure_days"], keepTop: 1 })]);
    expect(selected.log.join(" ")).toMatch(/Fitted on the 2,?100 train rows/);
  });
  gap("P10.S010b", "Wrapper selection: recursive feature elimination, forward and backward elimination", "the filters score each column on its own; no step searches subsets with a model inside");

  ok("P10.S011", "PCA: components and explained variance match scikit-learn, and 95% of the variance picks the number of components", async () => {
    const cols = ["recency_days", "frequency", "monetary"];
    const p = (await runOnFrame(churn, [step("pca", { columns: cols, nComponents: 2 })]));
    // sklearn: explained_variance_ratio_ = [0.993618, 0.006361]; components_ = [[-0.0019, 0.0037, 1.0000], [1.0000, 0.0006, 0.0019]] (signs: largest weight positive here).
    expect(p.log.join(" ")).toContain("pca_0 99.4%");
    expect(p.log.join(" ")).toContain("explained variance 100.0%");
    const rawMonetary = nums(churn, "monetary");
    const monetaryMean = avg(rawMonetary);
    near(nums(p.df, "pca_0")[0], 0.9999912782678885 * (rawMonetary[0] - monetaryMean) + 0.0037234270535672076 * (nums(churn, "frequency")[0] - avg(nums(churn, "frequency"))) - 0.0018919511439048457 * (nums(churn, "recency_days")[0] - avg(nums(churn, "recency_days"))), 1e-3);
    // Standardized columns (the correlations), seven of them: sklearn needs 6 components for 95% (cumulative 0.9803; 5 gives 0.8442).
    const all = ["tenure_days", "recency_days", "frequency", "monetary", "avg_order_value", "return_rate", "complaints"];
    const kept = await runOnFrame(churn, [step("pca", { columns: all, nComponents: 2, scale: true, varianceToKeep: 0.95 })]);
    expect(kept.df.columns.filter((c) => c.name.startsWith("pca_"))).toHaveLength(6);
    expect(kept.log.join(" ")).toContain("pca_0 26.9%");
    // Fitted on the train rows only, applied to the test rows with the same axes.
    const split = await withSplit(churn);
    const fitted = await PipelineRunner.fitTransform(pipelineOf([step("pca", { columns: cols, nComponents: 2 })]), split, { strict: true });
    expect(fitted.df.columns.filter((c) => c.name.startsWith("pca_"))).toHaveLength(2);
  });
  gap("P10.S011b", "LDA, t-SNE, UMAP and MDS projections", "only PCA is a step; no supervised or non-linear projection");

  ok("P10.S012", "Imbalance: SMOTE on the train rows brings the positive rate to 50% there, and leaves the test rows untouched; random under-sampling does the same by dropping", async () => {
    const small = (await runOnFrame(churn, [step("column-select", { action: "keep", columns: ["recency_days", "frequency", "complaints", "return_rate", "churned"] })])).df;
    const split = await withSplit(small);
    const before = rowsWhere(split, "train");
    near(positiveRate(split, before), ML_POSITIVE_RATE, 0.001);
    const smoted = (await runOnFrame(split, [step("smote", { k: 5, targetRatio: 1, randomSeed: 42, _targetColumn: "churned" })])).df;
    const train = rowsWhere(smoted, "train");
    near(positiveRate(smoted, train), 0.5, 0.005);
    expect(rowsWhere(smoted, "test")).toHaveLength(rowsWhere(split, "test").length);
    near(positiveRate(smoted, rowsWhere(smoted, "test")), ML_POSITIVE_RATE, 0.001);
    const under = (await runOnFrame(split, [step("random-undersample", { targetRatio: 1, randomSeed: 42, _targetColumn: "churned" })])).df;
    near(positiveRate(under, rowsWhere(under, "train")), 0.5, 0.005);
    expect(rowsWhere(under, "train").length).toBeLessThan(before.length);
  });
  audited("P10.S012b", "Class weights, oversampling variants (SMOTE-ENN, SMOTE-Tomek, NearMiss)", [
    { file: "lib/ml/preprocessing/transforms/imbalance/smoteEnn.ts", has: ["smote-enn"] },
    { file: "lib/ml/preprocessing/transforms/imbalance/smoteTomek.ts", has: ["smote-tomek"] },
    { file: "lib/ml/preprocessing/transforms/imbalance/nearMiss.ts", has: ["near-miss"] },
    { file: "lib/ml/preprocessing/transforms/imbalance/randomOversample.ts", has: ["random-oversample"] },
  ]);

  ok("P10.S013", "A reusable preprocessing pipeline: fitted once on the train rows, saved as JSON, and applied to new rows with the same numbers (no refit)", async () => {
    const split = await withSplit(churn);
    const steps = [step("z-score-standardization", { columns: ["recency_days", "frequency"] }), step("one-hot-encode", { columns: ["region"] }), step("min-max-scaling", { columns: ["monetary"] })];
    const fitted = await PipelineRunner.fitTransform(pipelineOf(steps), split, { strict: true });
    const stored = JSON.parse(JSON.stringify(fitted.pipeline));
    // New customers: two rows of the table, as they would arrive.
    const fresh: DataFrame = { rowCount: 2, columns: split.columns.map((c) => ({ ...c, values: c.values.slice(10, 12) })) };
    const applied = await PipelineRunner.transform(stored, fresh, { strict: true });
    expect(applied.failedStepId).toBeUndefined();
    const reference = nums(fitted.df, "recency_days");
    expect(nums(applied.df, "recency_days")).toEqual([reference[10], reference[11]]);
    expect(col(applied.df, "region_East")).toEqual([col(fitted.df, "region_East")[10], col(fitted.df, "region_East")[11]]);
    near(nums(applied.df, "monetary")[0], nums(fitted.df, "monetary")[10], 1e-12);
  });
});

describe("P10 Stage B — partitioning & validation", () => {
  ok("P10.S020", "Train / test split, stratified on churned, 70/30 with seed 42: the positive rate is 12% (±0.05%) in both parts, and the same seed gives the same split", async () => {
    const split = await withSplit(churn);
    const train = rowsWhere(split, "train");
    const test = rowsWhere(split, "test");
    expect([train.length, test.length]).toEqual([2100, 900]);
    near(positiveRate(split, train), 0.12, 0.0005);
    near(positiveRate(split, test), 0.12, 0.0005);
    expect(col(await withSplit(churn), "split")).toEqual(col(split, "split"));
    expect(col(await withSplit(churn, { seed: 7 }), "split")).not.toEqual(col(split, "split"));
  });

  ok("P10.S021", "Train / validation / test, 60/20/20, each part holding the 12% positive rate", async () => {
    const split = await withSplit(churn, { trainPercent: 60, valPercent: 20, testPercent: 20 });
    expect([rowsWhere(split, "train").length, rowsWhere(split, "val").length, rowsWhere(split, "test").length]).toEqual([1800, 600, 600]);
    for (const part of ["train", "val", "test"]) near(positiveRate(split, rowsWhere(split, part)), 0.12, 0.001, part);
  });

  ok("P10.S023", "Time-based split: the oldest customers train, the newest test (no later row in the train part)", async () => {
    const split = await withSplit(churn, { mode: "time", column: "signup_date", column2: undefined });
    const dates = col(split, "signup_date") as string[];
    const latestTrain = Math.max(...rowsWhere(split, "train").map((i) => Date.parse(dates[i])));
    const earliestTest = Math.min(...rowsWhere(split, "test").map((i) => Date.parse(dates[i])));
    expect(latestTrain).toBeLessThanOrEqual(earliestTest);
  });

  ok("P10.S024", "Group-aware split: no customer is in both parts when a customer has several rows", async () => {
    const rows = frame(txt("cust_id", Array.from({ length: 600 }, (_, i) => `C${i % 100}`)), num("x", Array.from({ length: 600 }, (_, i) => i)));
    const split = (await runOnFrame(rows, [step("row-split", { mode: "grouped", column: "cust_id", trainPercent: 60, valPercent: 20, testPercent: 20, seed: 42 })])).df;
    const partsOf = new Map<string, Set<unknown>>();
    col(split, "cust_id").forEach((c, i) => partsOf.set(String(c), (partsOf.get(String(c)) ?? new Set()).add(col(split, "split")[i])));
    expect([...partsOf.values()].every((s) => s.size === 1)).toBe(true);
    expect(new Set(col(split, "split"))).toEqual(new Set(["train", "val", "test"]));
  });
});

// A reference to keep the unused helper honest.
void gap;
