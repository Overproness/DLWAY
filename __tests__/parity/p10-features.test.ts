// P10 Stage A (feature engineering) and Stage B (partitioning & validation) — on a churn table with a known cause (fixtures/mlData.ts), run through the Transform steps and the pipeline runner the way a model is prepared. Numbers
// from scikit-learn / SciPy / NumPy are the references where there is one.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { runOnFrame, step, pipelineOf } from "./harness/recipe";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { audited, near, ok } from "./harness/parity";
import { sorted, table, values } from "./harness/golden";
import { churnFrame, ML_POSITIVE_RATE } from "./fixtures/mlData";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { seededRandom } from "../../lib/stats/optimize";
import { normalInv } from "../../lib/stats/special";
import { rocAuc } from "../../lib/ml/scoreMetrics";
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
  ok("P10.S004b", "Out-of-fold target encoding: a row's own target never reaches its own feature (flip it and its value does not move), an id column does not leak the label, and rows outside the train fold get the full encoding", async () => {
    // An id that is different on every row: the plain encoding of it IS the label; the out-of-fold one knows nothing of it.
    const ids = frame(txt("id", Array.from({ length: 1000 }, (_, i) => `id${i}`)), num("y", Array.from({ length: 1000 }, (_, i) => (i % 3 === 0 ? 1 : 0))));
    const correlation = (a: number[], b: number[]): number => {
      const [ma, mb] = [avg(a), avg(b)];
      return a.reduce((s, v, i) => s + (v - ma) * (b[i] - mb), 0) / Math.sqrt(a.reduce((s, v) => s + (v - ma) ** 2, 0) * b.reduce((s, v) => s + (v - mb) ** 2, 0));
    };
    const plain = nums((await runOnFrame(ids, [step("target-encode", { columns: ["id"], smoothingK: 0, _targetColumn: "y" })])).df, "id");
    const folded = nums((await runOnFrame(ids, [step("target-encode", { columns: ["id"], smoothingK: 0, folds: 5, seed: 7, _targetColumn: "y" })])).df, "id");
    near(correlation(plain, nums(ids, "y")), 1, 1e-9);
    expect(Math.abs(correlation(folded, nums(ids, "y")))).toBeLessThan(0.08);
    // The defining property: change a row's own target and its own value stays put, while the plain encoding moves.
    const bucket = Array.from({ length: 600 }, (_, i) => `b${i % 6}`);
    const base = frame(txt("bucket", bucket), num("y", Array.from({ length: 600 }, (_, i) => ((i * 7) % 5 < (i % 6 < 3 ? 3 : 1) ? 1 : 0))));
    const flipped = frame(txt("bucket", bucket), num("y", nums(base, "y").map((v, i) => (i === 10 ? 1 - v : v))));
    const encode = async (df: DataFrame, folds: number) => nums((await runOnFrame(df, [step("target-encode", { columns: ["bucket"], smoothingK: 5, folds, seed: 3, _targetColumn: "y" })])).df, "bucket");
    const [a, b] = [await encode(base, 5), await encode(flipped, 5)];
    expect(a[10]).toBe(b[10]);
    expect(a.some((v, i) => i !== 10 && v !== b[i])).toBe(true);
    const [pa, pb] = [await encode(base, 0), await encode(flipped, 0)];
    expect(pa[10]).not.toBe(pb[10]);
    // Reproducible for a seed; another seed deals other folds.
    expect(await encode(base, 5)).toEqual(a);
    const other = nums((await runOnFrame(base, [step("target-encode", { columns: ["bucket"], smoothingK: 5, folds: 5, seed: 4, _targetColumn: "y" })])).df, "bucket");
    expect(other).not.toEqual(a);
    // Close to the full encoding on average (each row sees 4/5 of the rows), and always between 0 and 1.
    expect(Math.abs(avg(a) - avg(pa))).toBeLessThan(0.01);
    expect(a.every((v) => v >= 0 && v <= 1)).toBe(true);
    // With a split, the train rows are encoded from the other folds and the test rows from all the train rows.
    const split = await withSplit(frame(...churn.columns.filter((c) => ["region", "churned"].includes(c.name))));
    const trainRows = rowsWhere(split, "train");
    const testRows = rowsWhere(split, "test");
    const out = (await runOnFrame(split, [step("target-encode", { columns: ["region"], smoothingK: 10, folds: 5, _targetColumn: "churned" })]));
    const encoded = nums(out.df, "region");
    const full = nums((await runOnFrame(split, [step("target-encode", { columns: ["region"], smoothingK: 10, _targetColumn: "churned" })])).df, "region");
    for (const i of testRows.slice(0, 40)) near(encoded[i], full[i], 1e-12);
    expect(trainRows.some((i) => Math.abs(encoded[i] - full[i]) > 1e-6)).toBe(true);
    expect(out.log.join(" ")).toMatch(/training rows are encoded from the other 4 of 5 folds/);
  });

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
  ok("P10.S006b", "Supervised binning (MDLP, ChiMerge, CAIM): cut points chosen against the target land on the class boundaries at 30 and 70", async () => {
    const rand = seededRandom(5);
    const x = Array.from({ length: 600 }, () => rand() * 100);
    const noisy = (v: number): string => {
      const own = v < 30 ? "low" : v < 70 ? "mid" : "high";
      return rand() < 0.04 ? ["low", "mid", "high"][Math.floor(rand() * 3)] : own;
    };
    const data = frame(num("x", x), txt("grade", x.map(noisy)));
    const cutsOf = async (supervisedMethod: string, maxBins = 6): Promise<number[]> => {
      const out = (await runOnFrame(data, [step("bin", { method: "supervised", targetColumn: "grade", supervisedMethod, maxBins, returnType: "integer", outputMode: "new" })])).df;
      const bins = nums(out, "x (bins)");
      // Each cut is between the largest x of one bin and the smallest of the next.
      const edges: number[] = [];
      for (let b = 0; b < Math.max(...bins); b++) edges.push((Math.max(...x.filter((_, i) => bins[i] === b)) + Math.min(...x.filter((_, i) => bins[i] === b + 1))) / 2);
      return edges;
    };
    for (const method of ["mdlp", "chimerge", "caim"]) {
      const cuts = await cutsOf(method);
      expect(cuts.length, method).toBeGreaterThanOrEqual(2);
      expect(cuts.some((c) => Math.abs(c - 30) < 4), `${method} cut near 30: ${cuts}`).toBe(true);
      expect(cuts.some((c) => Math.abs(c - 70) < 4), `${method} cut near 70: ${cuts}`).toBe(true);
    }
    // The most bins is a cap: two bins keep the stronger boundary.
    expect((await cutsOf("mdlp", 2))).toHaveLength(1);
    // The bins are purer than equal-width bins of the same count.
    const purer = async (params: Record<string, unknown>): Promise<number> => {
      const bins = nums((await runOnFrame(data, [step("bin", { returnType: "integer", outputMode: "new", ...params })])).df, "x (bins)");
      const labels = col(data, "grade") as string[];
      let right = 0;
      for (const b of new Set(bins)) {
        const members = labels.filter((_, i) => bins[i] === b);
        right += Math.max(...["low", "mid", "high"].map((g) => members.filter((m) => m === g).length));
      }
      return right / labels.length;
    };
    expect(await purer({ method: "supervised", targetColumn: "grade", supervisedMethod: "mdlp", maxBins: 3 })).toBeGreaterThan(await purer({ method: "equiwidth", bins: 3 }) + 0.05);
    // A target with no pattern gives one bin, and a step without a target says so.
    const noise = frame(num("x", x), txt("grade", x.map(() => (rand() < 0.5 ? "a" : "b"))));
    const flat = nums((await runOnFrame(noise, [step("bin", { method: "supervised", targetColumn: "grade", supervisedMethod: "mdlp", returnType: "integer", outputMode: "new" })])).df, "x (bins)");
    expect(Math.max(...flat)).toBeLessThanOrEqual(1);
    expect(getTransform("bin")!.validateParams?.({ method: "supervised" } as never)).toMatch(/target column/);
  });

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
  ok("P10.S010b", "Wrapper selection with a model inside: recursive elimination, forward selection and backward elimination keep the columns the label was made from", async () => {
    const cols = ["tenure_days", "recency_days", "frequency", "monetary", "avg_order_value", "return_rate", "complaints"];
    const kept = async (params: Record<string, unknown>): Promise<string[]> => {
      const out = (await runOnFrame(churn, [step("select-features", { target: "churned", columns: cols, ...params })])).df;
      return cols.filter((c) => out.columns.some((o) => o.name === c));
    };
    // The label was made from recency, frequency, complaints and the return rate (and noise): tenure and the basket columns are not causes.
    const rfe = await kept({ method: "rfe", keepTop: 4 });
    expect(rfe).toHaveLength(4);
    expect(rfe).toEqual(expect.arrayContaining(["recency_days", "complaints", "frequency"]));
    expect(rfe).not.toContain("tenure_days");
    // Forward and backward search by AIC, which lets in a column that is only a little better than noise, so two noise columns are added to see that they do not get in together.
    const noiseRand = seededRandom(31);
    const withNoise = frame(...churn.columns, num("noise_a", churn.columns[0].values.map(() => noiseRand())), num("noise_b", churn.columns[0].values.map(() => noiseRand())));
    for (const method of ["forward", "backward"]) {
      const out = (await runOnFrame(withNoise, [step("select-features", { target: "churned", columns: [...cols, "noise_a", "noise_b"], method })])).df;
      const chosen = [...cols, "noise_a", "noise_b"].filter((c) => out.columns.some((o) => o.name === c));
      expect(chosen, method).toEqual(expect.arrayContaining(["recency_days", "complaints", "frequency"]));
      expect(chosen.filter((c) => c.startsWith("noise")).length, method).toBeLessThanOrEqual(1);
      expect(chosen.length, method).toBeLessThan(cols.length + 2);
    }
    // The steps are told in the log, and the report keeps every column.
    const report = await runOnFrame(churn, [step("select-features", { method: "forward", target: "churned", columns: cols, action: "report" })]);
    expect(report.log.join(" ")).toMatch(/entered at step 1/);
    expect(report.df.columns.length).toBe(churn.columns.length);
    // A number target uses least squares: monetary is what avg_order_value × frequency makes it.
    const regression = await runOnFrame(churn, [step("select-features", { method: "rfe", target: "monetary", columns: ["avg_order_value", "frequency", "tenure_days", "complaints"], keepTop: 2 })]);
    expect(regression.log.join(" ")).toMatch(/least-squares regression/);
    const left = ["avg_order_value", "frequency", "tenure_days", "complaints"].filter((c) => regression.df.columns.some((o) => o.name === c));
    expect(left).toEqual(["avg_order_value", "frequency"]);
    // A target with three classes cannot be fitted by one model here, and says so.
    await expect(runOnFrame(churn, [step("select-features", { method: "forward", target: "segment", columns: cols })])).rejects.toThrow(/two classes/);
  });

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
  ok("P10.S011b", "LDA, t-SNE, UMAP and MDS projections: each makes its columns, keeps the groups together, and is fitted on the train rows only", async () => {
    const rand = seededRandom(3);
    const z = (): number => normalInv(Math.min(Math.max(rand(), 1e-12), 1 - 1e-12));
    const centres = [[0, 0, 0], [4, 4, 0], [0, 4, 4]];
    const groupOf: string[] = [];
    const rows: number[][] = [];
    centres.forEach((c, g) => {
      for (let i = 0; i < 50; i++) {
        rows.push([...c.map((v) => v + z() * 0.8), z(), z(), z()]);
        groupOf.push(["A", "B", "C"][g]);
      }
    });
    const data = frame(...Array.from({ length: 6 }, (_, j) => num(`f${j}`, rows.map((r) => r[j]))), txt("group", groupOf));
    const purity = (df: DataFrame, prefix: string): number => {
      const a = nums(df, `${prefix}_1`);
      const b = nums(df, `${prefix}_2`);
      let same = 0;
      for (let i = 0; i < a.length; i++) {
        const nearest = a.map((_, j) => ({ j, d: j === i ? Infinity : (a[j] - a[i]) ** 2 + (b[j] - b[i]) ** 2 })).sort((p, q) => p.d - q.d).slice(0, 5);
        same += nearest.filter((q) => groupOf[q.j] === groupOf[i]).length / 5;
      }
      return same / a.length;
    };
    for (const [method, floor] of [["lda", 0.97], ["umap", 0.95], ["tsne", 0.95], ["mds", 0.88]] as const) {
      const out = (await runOnFrame(data, [step("project-rows", { method, target: "group", columns: ["f0", "f1", "f2", "f3", "f4", "f5"], components: 2, seed: 2, ...(method === "tsne" ? { perplexity: 20 } : {}) })])).df;
      expect(out.columns.map((c) => c.name).slice(-2), method).toEqual([`${method}_1`, `${method}_2`]);
      expect(out.columns.length, method).toBe(data.columns.length + 2);
      expect(purity(out, method), method).toBeGreaterThan(floor);
    }
    // "Replace" swaps the columns projected for the new ones.
    const replaced = (await runOnFrame(data, [step("project-rows", { method: "mds", columns: ["f0", "f1", "f2", "f3", "f4", "f5"], action: "replace" })])).df;
    expect(replaced.columns.map((c) => c.name)).toEqual(["group", "mds_1", "mds_2"]);
    // LDA with a split: fitted on the train rows only, and it separates the churn label (an AUC from the first axis).
    const split = await withSplit(churn);
    const fitted = await runOnFrame(split, [step("project-rows", { method: "lda", target: "churned", columns: ["tenure_days", "recency_days", "frequency", "monetary", "return_rate", "complaints"], components: 1 })]);
    expect(fitted.log.join(" ")).toMatch(/Fitted on the 2,?100 train rows/);
    const test = rowsWhere(fitted.df, "test");
    const auc = rocAuc(test.map((i) => nums(fitted.df, "lda_1")[i]), test.map((i) => col(fitted.df, "churned")[i] === 1)) as number;
    expect(Math.max(auc, 1 - auc)).toBeGreaterThan(0.8);
    // A table larger than the method can fit is sampled, and says so.
    const big = frame(...Array.from({ length: 3 }, (_, j) => num(`g${j}`, Array.from({ length: 1200 }, () => rand()))));
    const sampled = await runOnFrame(big, [step("project-rows", { method: "tsne", perplexity: 10, columns: ["g0", "g1", "g2"] })]);
    expect(sampled.log.join(" ")).toMatch(/sample of 1000 of 1200 rows/);
    expect(sampled.df.rowCount).toBe(1200);
    expect(getTransform("project-rows")!.validateParams?.({ method: "lda" })).toMatch(/target column/);
  }, { timeout: 120_000 });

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

