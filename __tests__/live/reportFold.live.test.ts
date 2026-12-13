// Opt-in: the steps that turn a table into a report from the few columns they read (lib/dataHub/transform/foldReport.ts: Descriptive Statistics, Statistical Test, Regression, Fit Distribution,
// Bootstrap interval, Autocorrelation, Forecast, Linear Solver, Resample) fold into SQL by reading just those columns, running the step's OWN code on them, and writing the report into the query as
// values. They give the table and the note of the step in memory on a REAL DuckDB, with columns in the table that the step must not read (a text, a date, a flag, a number column it was not told to
// use), and they stay in memory for what the step would refuse, a column the table lacks, a report SQL cannot say, and a table of too many values to read.
// Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, pipelineOf, sameFrame, staysInMemory, step, type ColumnSpec } from "../helpers/foldParity";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { MAX_READ_CELLS, MAX_READ_ROWS, MAX_REPORT_CELLS, reportSql } from "../../lib/dataHub/transform/foldReport";
import { WHOLE_READ_MAX_ROWS } from "../../lib/dataHub/cursor";
import type { CellValue, DataFrame } from "../../lib/ml/preprocessing/types";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "grp", sql: "VARCHAR", type: "string" },
  { name: "g2", sql: "VARCHAR", type: "string" },
  { name: "x", sql: "DOUBLE", type: "float64" },
  { name: "y", sql: "DOUBLE", type: "float64" },
  { name: "z", sql: "DOUBLE", type: "float64" },
  { name: "n", sql: "INTEGER", type: "int64" },
  { name: "flag", sql: "BOOLEAN", type: "boolean" },
  { name: "flag2", sql: "BOOLEAN", type: "boolean" },
  { name: "day", sql: "VARCHAR", type: "string" },
  { name: "d", sql: "DATE", type: "datetime" },
  { name: "note", sql: "VARCHAR", type: "string" },
  // text that is all numbers: the step counts it as a number column, so the fold must read it when no column is named
  { name: "code", sql: "VARCHAR", type: "string" },
];

// 36 rows: three groups by two levels (six combinations of six rows), numbers that are not all round, empty cells, a series with a trend and a season of 4
function rows(): CellValue[][] {
  let s = 20261212;
  const next = () => {
    s = (Math.imul(1103515245, s) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  return Array.from({ length: 36 }, (_, i) => {
    const grp = ["a", "b", "c"][i % 3];
    const g2 = ["u", "v"][Math.floor(i / 3) % 2];
    const x = Math.round((10 + (i % 3) * 2 + next() * 6) * 100) / 100;
    const y = Math.round((x * 0.8 + next() * 4) * 100) / 100;
    const z = Math.round((50 + i * 1.5 + [3, -2, -4, 3][i % 4] + next()) * 1000) / 1000;
    const day = `2024-${String(1 + Math.floor(i / 6)).padStart(2, "0")}-${String(1 + ((i * 5) % 28)).padStart(2, "0")}`;
    return [i + 1, grp, g2, i % 11 === 5 ? null : x, i % 13 === 7 ? null : y, z, i % 9 === 4 ? null : i % 5, i % 2 === 0 ? true : i % 7 === 0 ? null : false, i % 3 === 0 || i % 5 === 1 ? true : i % 11 === 2 ? null : false, day, `2024-01-${String(1 + (i % 28)).padStart(2, "0")}`, i % 10 === 0 ? null : `note ${i}`, i % 8 === 2 ? "" : String(i * 3 + 100)];
  });
}

// a table of constraints for the Linear Solver: 3a + 2b best, a + b <= 40, 2a + b <= 60, a >= 2
const SOLVER: ColumnSpec[] = [
  { name: "a", sql: "DOUBLE", type: "float64" },
  { name: "b", sql: "DOUBLE", type: "float64" },
  { name: "sign", sql: "VARCHAR", type: "string" },
  { name: "limit", sql: "DOUBLE", type: "float64" },
  { name: "label", sql: "VARCHAR", type: "string" },
];
const SOLVER_ROWS: CellValue[][] = [
  [1, 1, "<=", 40, "labour"],
  [2, 1, "<=", 60, "material"],
  [1, 0, ">=", 2, "minimum of a"],
  [0, 1, "<=", 30, "market of b"],
];

describe.skipIf(!DUCKDB_ENABLED)("a report step folds into SQL by reading only the columns it names", { timeout: 300_000 }, () => {
  it("Descriptive Statistics: named columns, every number column, both layouts, the confidence level, with a text, a date and a flag in the table", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    await equalFold(engine, t, "describe-statistics", { columns: ["x", "y"] }, "two columns", { notes: true });
    await equalFold(engine, t, "describe-statistics", { columns: ["z"], confidence: 0.9, layout: "columns-down" }, "one column, one row each", { notes: true });
    await equalFold(engine, t, "describe-statistics", { columns: ["n", "x"], layout: "columns-down" }, "a whole-number column and a decimal one", { notes: true });
    await equalFold(engine, t, "describe-statistics", { columns: [] }, "every number column", { notes: true });
    await equalFold(engine, t, "describe-statistics", {}, "no settings", { notes: true });
    // a date among the columns named is left out by the step, which describes the others
    await equalFold(engine, t, "describe-statistics", { columns: ["d", "x"] }, "a date among the columns named", { notes: true });
  });

  it("Descriptive Statistics stays in memory for a column the table lacks, no number column, and a report whose columns would share a name", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    await staysInMemory(engine, t, "describe-statistics", { columns: ["nothing"] }, "a column the table lacks");
    const words = await foldTable(engine, [{ name: "a", sql: "VARCHAR", type: "string" }, { name: "b", sql: "VARCHAR", type: "string" }], [["p", "q"], ["r", null]]);
    await staysInMemory(engine, words, "describe-statistics", {}, "no number column");
    await staysInMemory(engine, t, "describe-statistics", { columns: ["d"] }, "only a date");
    // the report has a column called "statistic" of its own, so a column of that name would make two of them
    const same = await foldTable(engine, [{ name: "statistic", sql: "DOUBLE", type: "float64" }], [[1], [2], [4]]);
    await staysInMemory(engine, same, "describe-statistics", { columns: ["statistic"] }, "a column named like the report's");
    // the rows are numbered under _rn, so a column of that name keeps every report step in memory
    const named = await foldTable(engine, [{ name: "_rn", sql: "DOUBLE", type: "float64" }, { name: "v", sql: "DOUBLE", type: "float64" }], [[1, 2], [2, 4], [3, 9]]);
    await staysInMemory(engine, named, "describe-statistics", { columns: ["v"] }, "a column named _rn");
  });

  it("Statistical Test: the tests that read one, two or three columns", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    for (const [label, params] of [
      ["Welch", { test: "t-test-welch", valueColumn: "x", secondColumn: "y" }],
      ["Welch by group", { test: "t-test-welch", valueColumn: "x", groupColumn: "g2" }],
      ["pooled", { test: "t-test-pooled", valueColumn: "x", secondColumn: "y", alpha: 0.1 }],
      ["paired", { test: "t-test-paired", valueColumn: "x", secondColumn: "y" }],
      ["one sample", { test: "t-test-one-sample", valueColumn: "x", hypothesizedValue: 11 }],
      ["F", { test: "f-test", valueColumn: "x", secondColumn: "y" }],
      ["one-way ANOVA", { test: "anova-one-way", valueColumn: "x", groupColumn: "grp" }],
      ["two-way ANOVA", { test: "anova-two-way", valueColumn: "z", groupColumn: "grp", secondColumn: "g2" }],
      ["chi-square", { test: "chi-square-independence", valueColumn: "grp", secondColumn: "g2" }],
      ["Mann-Whitney", { test: "mann-whitney", valueColumn: "x", groupColumn: "g2" }],
      ["Wilcoxon", { test: "wilcoxon", valueColumn: "x", secondColumn: "y" }],
      ["Kruskal-Wallis", { test: "kruskal-wallis", valueColumn: "x", groupColumn: "grp" }],
      ["Kolmogorov-Smirnov", { test: "ks-two-sample", valueColumn: "x", groupColumn: "g2" }],
      ["Shapiro-Wilk", { test: "shapiro-wilk", valueColumn: "z" }],
      ["share of a flag", { test: "proportion-z-test", valueColumn: "flag", successValue: "true", hypothesizedValue: 0.5 }],
      ["z-test", { test: "z-test", valueColumn: "x", secondColumn: "y", variance1: 9, variance2: 4 }],
      ["z-test, the samples' variances", { test: "z-test", valueColumn: "x", groupColumn: "g2" }],
      ["chi-square, goodness of fit", { test: "chi-square-goodness-of-fit", valueColumn: "n", secondColumn: "id" }],
      ["Fisher", { test: "fisher-exact", valueColumn: "g2", secondColumn: "flag" }],
      ["McNemar", { test: "mcnemar", valueColumn: "flag", secondColumn: "flag2", exact: true }],
    ] as const) await equalFold(engine, t, "statistical-test", params, label, { notes: true });
  });

  it("Statistical Test stays in memory when the step would refuse", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    await staysInMemory(engine, t, "statistical-test", { test: "t-test-welch", valueColumn: "x", secondColumn: "nothing" }, "a second column the table lacks");
    await staysInMemory(engine, t, "statistical-test", { test: "anova-one-way", valueColumn: "x" }, "a test that needs a group column, given none");
    await staysInMemory(engine, t, "statistical-test", { test: "t-test-welch", valueColumn: "" }, "no column");
    const few = await foldTable(engine, [{ name: "v", sql: "DOUBLE", type: "float64" }], [[1], [2]]);
    await staysInMemory(engine, few, "statistical-test", { test: "shapiro-wilk", valueColumn: "v" }, "too few values");
  });

  it("Regression: every report, every model, with columns it must not use in the table, and the predictions as columns of the table", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    for (const output of ["coefficients", "summary", "diagnostics"]) {
      await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x"], output }, `linear ${output}`, { notes: true });
      await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x", "z"], output }, `two predictors ${output}`, { notes: true });
    }
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x", "z", "n"], selection: "forward", output: "steps" }, "forward selection steps", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x"], model: "polynomial", degree: 3, output: "coefficients" }, "a cubic", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x", "z"], model: "ridge", penalty: 0.5, output: "summary" }, "ridge", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x", "z"], model: "lasso", penalty: 0.2, output: "coefficients" }, "lasso", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "n", featureColumns: ["x", "y"], model: "glm", family: "poisson", output: "coefficients" }, "Poisson", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "n", featureColumns: ["x"], model: "glm", family: "poisson", exposureColumn: "z", weightsColumn: "id", output: "summary" }, "Poisson with exposure and weights", { notes: true });
    // the predictions are columns written into the table (the last ones), the rows with a missing value in what the model reads getting an empty cell
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x"], output: "predictions" }, "the table with the fitted columns", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x", "z"], model: "ridge", penalty: 0.5, output: "predictions" }, "the table with the fitted columns (ridge)", { notes: true });
    await equalFold(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x"], model: "glm", family: "poisson", output: "predictions" }, "the table with the fitted columns (glm)", { notes: true });
    // a column of the name of a fitted one, which the step in memory takes out of the table and writes at the end again, and which it did not read
    const old = await foldTable(engine, [...COLUMNS, { name: "predicted", sql: "DOUBLE", type: "float64" }], rows().map((row, i) => [...row, i]));
    await staysInMemory(engine, old, "regression-analysis", { targetColumn: "y", featureColumns: ["x"], output: "predictions" }, "a column of the name of a fitted one");
    await staysInMemory(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["nothing"] }, "a predictor the table lacks");
    await staysInMemory(engine, t, "regression-analysis", { targetColumn: "y", featureColumns: ["x", "z"], model: "polynomial" }, "a polynomial of two predictors, which the step refuses");
  });

  it("Fit Distribution, Bootstrap interval and Autocorrelation", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    await equalFold(engine, t, "fit-distribution", { valueColumn: "x" }, "the ranking", { notes: true });
    await equalFold(engine, t, "fit-distribution", { valueColumn: "z", output: "ranking" }, "the ranking of a series", { notes: true });
    await equalFold(engine, t, "fit-distribution", { valueColumn: "x", output: "qq", distribution: "best" }, "Q-Q of the best", { notes: true });
    await equalFold(engine, t, "fit-distribution", { valueColumn: "z", output: "qq", distribution: "normal" }, "Q-Q against the normal", { notes: true });
    await equalFold(engine, t, "fit-distribution", { valueColumn: "n" }, "counts", { notes: true });
    for (const statistic of ["mean", "median", "standard-deviation", "sum"]) await equalFold(engine, t, "bootstrap-interval", { valueColumn: "x", statistic, resamples: 300, confidence: 0.9, seed: 7 }, `bootstrap of the ${statistic}`, { notes: true });
    await equalFold(engine, t, "bootstrap-interval", { valueColumn: "z" }, "bootstrap with the defaults", { notes: true });
    await equalFold(engine, t, "autocorrelation", { column: ["z"], lags: 8 }, "autocorrelation of a series", { notes: true });
    await equalFold(engine, t, "autocorrelation", { column: "x" }, "autocorrelation with the defaults, a column with empty cells", { notes: true });
    await staysInMemory(engine, t, "fit-distribution", { valueColumn: "grp" }, "text for numbers");
    await staysInMemory(engine, t, "autocorrelation", { column: ["id", "z"] }, "two columns");
    const short = await foldTable(engine, [{ name: "v", sql: "DOUBLE", type: "float64" }], [[1], [2]]);
    await staysInMemory(engine, short, "fit-distribution", { valueColumn: "v" }, "two numbers");
    await staysInMemory(engine, short, "bootstrap-interval", { valueColumn: "v" }, "two numbers to resample");
    await staysInMemory(engine, short, "autocorrelation", { column: ["v"] }, "a series of two");
  });

  it("Forecast: every method and result, by the row order and by a time column", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    for (const output of ["forecast", "accuracy", "decomposition", "backtest"]) {
      await equalFold(engine, t, "forecast-series", { valueColumn: "z", horizon: 6, seasonLength: 4, output }, `ETS ${output}`, { notes: true });
    }
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", horizon: 5, method: "linear" }, "a straight line", { notes: true });
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", horizon: 5, method: "exponential", confidence: 0.9 }, "a growth curve", { notes: true });
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", horizon: 4, method: "arima", arimaP: 1, arimaD: 1, arimaQ: 0 }, "ARIMA", { notes: true });
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", horizon: 4, method: "ets-multiplicative", seasonLength: 4, ignoreLast: 2 }, "multiplicative, the last periods left out", { notes: true });
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", timeColumn: "id", horizon: 3, method: "linear" }, "by a column of numbers", { notes: true });
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", timeColumn: "day", horizon: 3, method: "linear" }, "by a column of dates written as text", { notes: true });
    // a time column the engine holds as a date: the report holds dates, written as the dates they are (D-65), the forecast days included
    const byDate = await equalFold(engine, t, "forecast-series", { valueColumn: "z", timeColumn: "d", horizon: 3, method: "linear" }, "a time column that is a date", { notes: true });
    expect(byDate.sql!.columns.find((c) => c.name === "period")!.type, "the periods are a column of dates").toMatch(/^Date|^Timestamp/);
    await staysInMemory(engine, t, "forecast-series", { valueColumn: "grp" }, "text for values");
  });

  it("Linear Solver: the three reports, whole numbers, upper limits, an answer that does not exist", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, SOLVER, SOLVER_ROWS);
    const base = { variableColumns: ["a", "b"], senseColumn: "sign", limitColumn: "limit", objective: [3, 2] };
    for (const report of ["variables", "constraints", "summary"]) await equalFold(engine, t, "linear-solver", { ...base, report }, `the ${report}`, { notes: true });
    await equalFold(engine, t, "linear-solver", { ...base, goal: "minimize" }, "minimize", { notes: true });
    await equalFold(engine, t, "linear-solver", { ...base, wholeNumbers: true, upperLimits: [15, 25] }, "whole numbers under upper limits", { notes: true });
    const infeasible = await foldTable(engine, SOLVER, [[1, 1, "<=", 10, "x"], [1, 1, ">=", 20, "y"]]);
    await equalFold(engine, infeasible, "linear-solver", base, "no answer keeps every constraint", { notes: true });
    await staysInMemory(engine, t, "linear-solver", { ...base, objective: [3] }, "an objective of the wrong length");
    await staysInMemory(engine, t, "linear-solver", { ...base, senseColumn: "label" }, "no row has a sign");
  });

  it("Resample: the periods with no rows, groups, every fill, the aggregations' columns read from inside the setting", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    const aggregations = [{ column: "x", function: "avg", outputName: "mean x" }, { column: "n", function: "sum", outputName: "total n" }, { column: "id", function: "count", outputName: "rows" }];
    for (const period of ["day", "week", "month"]) await equalFold(engine, t, "resample-series", { dateColumn: "day", period, aggregations }, `by ${period}`, { notes: true });
    for (const fill of ["none", "zero", "previous", "next"]) await equalFold(engine, t, "resample-series", { dateColumn: "day", period: "week", aggregations, fill }, `a gap filled with ${fill}`, { notes: true });
    const measures = aggregations.slice(0, 2);
    await equalFold(engine, t, "resample-series", { dateColumn: "day", period: "week", aggregations: measures, fill: "linear" }, "a gap filled in a straight line", { notes: true });
    // a straight line between two counts is a fraction, which the step puts in a column it types as whole numbers: the query cannot say that table
    await staysInMemory(engine, t, "resample-series", { dateColumn: "day", period: "week", aggregations, fill: "linear" }, "a gap filled in a straight line in a column of counts");
    await equalFold(engine, t, "resample-series", { dateColumn: "d", period: "week", aggregations: measures }, "a date column, read as the page reads one", { notes: true });
    await equalFold(engine, t, "resample-series", { dateColumn: "day", period: "month", aggregations, groupByColumns: ["grp"], periodColumn: "month" }, "each group on its own", { notes: true });
    await staysInMemory(engine, t, "resample-series", { dateColumn: "day", period: "month", aggregations: [{ column: "nothing", function: "sum", outputName: "s" }] }, "an aggregation of a column the table lacks");
    await staysInMemory(engine, t, "resample-series", { dateColumn: "day", period: "month", aggregations: [] }, "no aggregation");
  });

  it("Graph Analysis and Shortest Paths: the ties of a graph", async () => {
    const engine = await realEngine();
    const ties: CellValue[][] = [
      ["a", "b", 1, "x", 1], ["b", "c", 2, "x", 2], ["c", "a", 1, "y", 3], ["c", "d", 5, "y", 4], ["d", "e", 1, "x", 5], ["e", "f", 2, "y", 6], ["f", "d", 1, "x", 7],
      ["a", null, 1, "y", 8], [null, "b", 1, "x", 9], ["g", "h", null, "y", 10], ["h", "g", 3, "x", 11], ["e", "c", 4, "y", 12],
    ];
    const t = await foldTable(engine, [{ name: "src", sql: "VARCHAR", type: "string" }, { name: "dst", sql: "VARCHAR", type: "string" }, { name: "w", sql: "DOUBLE", type: "float64" }, { name: "tag", sql: "VARCHAR", type: "string" }, { name: "n", sql: "INTEGER", type: "int64" }], ties);
    const base = { sourceColumn: ["src"], targetColumn: ["dst"] };
    await equalFold(engine, t, "graph-analysis", base, "centralities of the graph", { notes: true });
    await equalFold(engine, t, "graph-analysis", { ...base, weightColumn: ["w"], directed: true, distances: true }, "directed, weighted", { notes: true });
    await equalFold(engine, t, "graph-analysis", { ...base, resolution: 2 }, "communities of another size", { notes: true });
    await equalFold(engine, t, "shortest-paths", { ...base, from: "a" }, "routes from a", { notes: true });
    await equalFold(engine, t, "shortest-paths", { ...base, weightColumn: ["w"], from: "a", distances: true, directed: true }, "distances from a", { notes: true });
    // a number column is read as the nodes it holds, as text, in the step and in the fold
    await equalFold(engine, t, "graph-analysis", { sourceColumn: ["n"], targetColumn: ["w"] }, "numbers as nodes", { notes: true });
    await staysInMemory(engine, t, "shortest-paths", { ...base, from: "nowhere" }, "a starting node the graph lacks");
    await staysInMemory(engine, t, "graph-analysis", { sourceColumn: ["src"], targetColumn: ["missing"] }, "a column the table lacks");
  });

  it("Association Rules, Event Paths and Time Windows: baskets, sequences, a log and its windows", async () => {
    const engine = await realEngine();
    const items = ["milk", "bread", "eggs", "jam", "tea"];
    const baskets: CellValue[][] = [];
    for (let b = 0; b < 14; b++) for (let k = 0; k < 1 + (b % 4); k++) baskets.push([`o${b}`, items[(b + k * (1 + (b % 2))) % items.length], 1 + (k % 3), baskets.length]);
    baskets.push(["o3", null, 1, baskets.length]);
    const bt = await foldTable(engine, [{ name: "basket", sql: "VARCHAR", type: "string" }, { name: "item", sql: "VARCHAR", type: "string" }, { name: "qty", sql: "INTEGER", type: "int64" }, { name: "pos", sql: "INTEGER", type: "int64" }], baskets);
    const rules = { mode: "baskets", transactionColumn: ["basket"], itemColumn: ["item"], minSupport: 0.1 };
    await equalFold(engine, bt, "association-rules", rules, "the rules", { notes: true });
    await equalFold(engine, bt, "association-rules", { ...rules, output: "itemsets", maxLength: 2 }, "the item sets", { notes: true });
    await equalFold(engine, bt, "association-rules", { ...rules, mode: "sequences", orderColumn: ["pos"] }, "sequences in an order", { notes: true });
    await equalFold(engine, bt, "association-rules", { ...rules, mode: "sequences" }, "sequences in the row order", { notes: true });
    await staysInMemory(engine, bt, "association-rules", { ...rules, itemColumn: ["nothing"] }, "an item column the table lacks");

    const pages = ["home", "search", "item", "cart", "pay", "help"];
    const events: CellValue[][] = [];
    for (let sess = 0; sess < 12; sess++) for (let k = 0; k < 3 + (sess % 3); k++) events.push([`s${sess}`, 100 * sess + ((k * 7 + sess) % 13) * 10, pages[(sess + k * (1 + (sess % 3))) % pages.length], k]);
    const et = await foldTable(engine, [{ name: "session", sql: "VARCHAR", type: "string" }, { name: "ts", sql: "INTEGER", type: "int64" }, { name: "page", sql: "VARCHAR", type: "string" }, { name: "k", sql: "INTEGER", type: "int64" }], events);
    const paths = { sessionColumn: ["session"], timeColumn: ["ts"], eventColumn: ["page"] };
    await equalFold(engine, et, "event-paths", paths, "the transitions", { notes: true });
    await equalFold(engine, et, "event-paths", { ...paths, output: "paths", top: 5, maxSteps: 4, collapseRepeats: false }, "the paths", { notes: true });

    const log: CellValue[][] = Array.from({ length: 40 }, (_, i) => [i * 37 % 600, ["u", "v", "w"][i % 3], (i % 7) * 1.5, `2024-03-01 10:${String((i * 3) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`]);
    const lt = await foldTable(engine, [{ name: "sec", sql: "INTEGER", type: "int64" }, { name: "who", sql: "VARCHAR", type: "string" }, { name: "amount", sql: "DOUBLE", type: "float64" }, { name: "at", sql: "VARCHAR", type: "string" }], log);
    await equalFold(engine, lt, "event-windows", { timeColumn: ["sec"], unit: "seconds", size: 60 }, "tumbling windows of seconds", { notes: true });
    await equalFold(engine, lt, "event-windows", { timeColumn: ["sec"], keyColumns: ["who"], unit: "seconds", size: 120, kind: "hopping", hop: 60, valueColumns: ["amount"], functions: ["sum", "avg", "max"], empty: "zero" }, "hopping windows for each person", { notes: true });
    await equalFold(engine, lt, "event-windows", { timeColumn: ["at"], keyColumns: ["who"], unit: "minutes", size: 10, valueColumns: ["amount"] }, "windows of a time written as text", { notes: true });
    await staysInMemory(engine, lt, "event-windows", { timeColumn: ["sec"], size: 0 }, "a window of no length");
  });

  it("Cluster Quality: the columns named, and every number column when none is", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    const base = { kMin: 2, kMax: 4, seed: 3, restarts: 3 };
    await equalFold(engine, t, "cluster-quality", { ...base, columns: ["x", "y"] }, "k-means on two columns", { notes: true });
    await equalFold(engine, t, "cluster-quality", { ...base, columns: ["x", "y", "z"], algorithm: "hierarchical" }, "hierarchical", { notes: true });
    await equalFold(engine, t, "cluster-quality", { ...base, columns: ["y", "z"], algorithm: "gmm", standardize: false }, "a mixture, not standardized", { notes: true });
    await equalFold(engine, t, "cluster-quality", { ...base, columns: [] }, "every number column", { notes: true });
    await staysInMemory(engine, t, "cluster-quality", { ...base, columns: ["x"], kMin: 5, kMax: 3 }, "the highest k below the lowest");
    await staysInMemory(engine, t, "cluster-quality", { ...base, columns: ["nothing"] }, "a column the table lacks");
  });

  it("Topic Model: the words of each topic are a report, the topic of each text is columns of the table", async () => {
    const engine = await realEngine();
    const reviews = [
      "the battery lasts long and the screen is bright", "great screen and a fast processor", "battery drains fast, poor battery life", "the camera takes sharp photos in low light",
      "photos are sharp and the camera is fast", "terrible battery and a dim screen", "love the bright screen and the camera", "the processor is fast but the battery is poor",
      "shipping was quick and the box was neat", "the courier was late and the box was damaged", "quick delivery, neat packaging", "damaged box and late delivery again",
      "the packaging was neat and delivery quick", "late courier, damaged parcel", null, "",
    ];
    const t = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }, { name: "review", sql: "VARCHAR", type: "string" }], reviews.map((r, i) => [i, r]));
    await equalFold(engine, t, "topic-model", { column: ["review"], topics: 2, words: 4, seed: 5, iterations: 40, output: "terms", minCount: 1 }, "the words of each topic", { notes: true });
    await equalFold(engine, t, "topic-model", { column: ["review"], topics: 2, seed: 5, iterations: 40, minCount: 1 }, "the topic of each text, as columns of the table", { notes: true });
    const taken = await foldTable(engine, [...[{ name: "id", sql: "INTEGER", type: "int64" }, { name: "review", sql: "VARCHAR", type: "string" }] as ColumnSpec[], { name: "topic", sql: "INTEGER", type: "int64" }], reviews.map((r, i) => [i, r, i]));
    await staysInMemory(engine, taken, "topic-model", { column: ["review"], topics: 2, seed: 5, iterations: 40, minCount: 1 }, "a column called topic, which the step in memory writes over at the end");
  });

  it("Spectrum, Spectrogram and Window features: a recording cut by session, time and label, named or by the usual column names", async () => {
    const engine = await realEngine();
    const samples: CellValue[][] = [];
    for (const [session, offset] of [["s1", 0], ["s2", 50]] as const) {
      for (let i = 0; i < 160; i++) {
        const t = offset + i / 20;
        samples.push([session, t, Math.sin(2 * Math.PI * 2 * t) + 0.2 * Math.sin(2 * Math.PI * 7 * t), i % 17 === 9 ? null : Math.cos(2 * Math.PI * 3 * t), i < 80 ? "walk" : i < 130 ? "run" : null, `junk ${i}`, i]);
      }
    }
    const spec: ColumnSpec[] = [
      { name: "session", sql: "VARCHAR", type: "string" },
      { name: "t", sql: "DOUBLE", type: "float64" },
      { name: "ax", sql: "DOUBLE", type: "float64" },
      { name: "ay", sql: "DOUBLE", type: "float64" },
      { name: "label", sql: "VARCHAR", type: "string" },
      { name: "junk", sql: "VARCHAR", type: "string" },
      { name: "idx", sql: "INTEGER", type: "int64" },
    ];
    const t = await foldTable(engine, spec, samples);
    // the settings name no session and no time: the columns called `session` and `t` are the recording's, and the fold must read them
    await equalFold(engine, t, "signal-spectrum", { columns: ["ax"], segmentSamples: 64 }, "Welch, by the usual columns", { notes: true });
    await equalFold(engine, t, "signal-spectrum", { columns: ["ax", "ay"], method: "amplitude", scale: "db", maxFrequencyHz: 8 }, "amplitude, decibels, two channels", { notes: true });
    await equalFold(engine, t, "signal-spectrum", { columns: ["ax"], sessionColumn: ["session"], timeColumn: ["t"] }, "the same columns named", { notes: true });
    await equalFold(engine, t, "signal-spectrum", { columns: ["ax"], sampleRateHz: 20, sessionColumn: [] }, "a rate given, one recording", { notes: true });
    await equalFold(engine, t, "signal-spectrogram", { columns: ["ax"], segmentSamples: 32, overlap: 0.5, scale: "linear" }, "a spectrogram", { notes: true });
    await equalFold(engine, t, "signal-window-features", { columns: ["ax", "ay"], windowSeconds: 2, hopSeconds: 1, features: ["mean", "std", "rms"] }, "window features with the label column by its usual name", { notes: true });
    await equalFold(engine, t, "signal-window-features", { columns: ["ax"], windowSeconds: 1, hopSeconds: 1, features: ["mean", "max"], bands: "0.5-3, 3-8", labelRule: "last", onlyLabeled: true }, "bands, the last label, only labelled windows", { notes: true });
    await equalFold(engine, t, "signal-window-features", { columns: ["ax"], windowSeconds: 2, hopSeconds: 2, features: ["mean"], labelColumn: ["junk"] }, "another column as the label", { notes: true });
    await staysInMemory(engine, t, "signal-spectrum", { columns: ["ax"], timeColumn: ["nothing"] }, "a time column the table lacks");
    await staysInMemory(engine, t, "signal-spectrum", { columns: [] }, "no channel");
    // a recording with no column called session or t and no rate: the step says what is missing
    const bare = await foldTable(engine, [{ name: "ax", sql: "DOUBLE", type: "float64" }], samples.slice(0, 40).map((r) => [r[2]]));
    await staysInMemory(engine, bare, "signal-spectrum", { columns: ["ax"] }, "no time and no rate");
    await equalFold(engine, bare, "signal-spectrum", { columns: ["ax"], sampleRateHz: 20, segmentSamples: 16 }, "no time, a rate given", { notes: true });
  });

  it("the table the step reads is what the flow before it made, in order, and the steps after it go on in SQL", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows());
    const steps = [
      step("filter-rows", { conditions: [{ column: "z", operator: "gt", value: "60" }], logic: "AND" }, "a"),
      step("derive-column", { outputName: "w", formulaExpression: "[z] * 2 - [id]" }, "b"),
      step("autocorrelation", { column: ["w"], lags: 5 }, "c"),
      step("filter-rows", { conditions: [{ column: "acf", operator: "gt", value: "0" }], logic: "AND" }, "d"),
    ];
    let sql = `SELECT * FROM ${t.name}`;
    for (const s of steps) {
      const folded = await foldTypedStep(s, sql, engine);
      expect(folded, `${s.id} folds`).toBeTruthy();
      sql = folded!.sql;
    }
    const memory = await PipelineRunner.fitTransform(pipelineOf(steps), t.df);
    const result = await engine.query(sql);
    sameFrame("filter, derive, autocorrelation, filter", result, memory.df);
    expect(result.rows.length).toBeGreaterThan(0);
  });

  it("a table of more rows or more values than the page reads for a step stays in memory, one of exactly that many does not", async () => {
    const engine = await realEngine();
    expect(MAX_READ_ROWS, "the page's own limit for a step that is not SQL").toBe(WHOLE_READ_MAX_ROWS);
    const name = `fp_big_${Math.random().toString(36).slice(2)}`;
    // one column of the most rows: all of it is read
    await engine.query(`CREATE TABLE ${name} AS SELECT (i % 97)::DOUBLE + (i % 1013) / 1013.0 AS v FROM range(${MAX_READ_ROWS}) AS r(i)`);
    const at = await foldTypedStep(step("describe-statistics", { columns: ["v"] }), `SELECT * FROM ${name}`, engine);
    expect(at, "exactly the most rows").toBeTruthy();
    const folded = await engine.query(at!.sql);
    expect(folded.rows.length).toBe(17);
    expect(Number(folded.rows[0][1]), "the count").toBe(MAX_READ_ROWS);
    await engine.query(`INSERT INTO ${name} VALUES (1.5)`);
    expect(await foldTypedStep(step("describe-statistics", { columns: ["v"] }), `SELECT * FROM ${name}`, engine), "one row more").toBeNull();
    // many columns read: the values, not the rows, are the limit (50 columns of 40,000 rows is 2,000,000)
    const wide = (rowsOf: number) => `SELECT ${Array.from({ length: 50 }, (_, k) => `(i * ${k + 1} % 101)::DOUBLE AS c${k}`).join(", ")} FROM range(${rowsOf}) AS r(i)`;
    const columns = Array.from({ length: 50 }, (_, k) => `c${k}`);
    await engine.query(`CREATE TABLE ${name}_w AS ${wide(MAX_READ_CELLS / 50)}`);
    const exact = await foldTypedStep(step("describe-statistics", { columns }), `SELECT * FROM ${name}_w`, engine);
    expect(exact, "exactly the most values").toBeTruthy();
    expect((await engine.query(exact!.sql)).columns.length).toBe(51);
    await engine.query(`INSERT INTO ${name}_w SELECT ${Array.from({ length: 50 }, () => "1.0").join(", ")}`);
    expect(await foldTypedStep(step("describe-statistics", { columns }), `SELECT * FROM ${name}_w`, engine), "one row of values more").toBeNull();
    // a step that reads fewer columns of the same table is under the limit
    expect(await foldTypedStep(step("describe-statistics", { columns: columns.slice(0, 5) }), `SELECT * FROM ${name}_w`, engine), "five columns of it").toBeTruthy();
    await engine.query(`DROP TABLE ${name}`);
    await engine.query(`DROP TABLE ${name}_w`);
  });
});

describe("the report as a query of values", () => {
  const frame = (columns: DataFrame["columns"]): DataFrame => ({ columns, rowCount: columns[0]?.values.length ?? 0 });

  it("writes each cell as its type holds it and says no to what SQL cannot hold", () => {
    expect(reportSql(frame([{ name: "a", type: "float64", values: [1.5, null, Number.NaN, Number.POSITIVE_INFINITY, -0] }]))).toContain("CAST('nan' AS DOUBLE)");
    expect(reportSql(frame([{ name: "a", type: "int64", values: [1, 2.5] }])), "a fraction in a whole-number column").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "int64", values: [2 ** 60] }])), "a whole number too big to be exact").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "string", values: ["x", 3] }])), "a number in a text column").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "datetime", values: ["2024-01-01", null, 86_400_000] }])), "a date column of whole days").toContain("CAST(c0 AS DATE)");
    expect(reportSql(frame([{ name: "a", type: "datetime", values: ["2024-01-01 10:11:12", 5] }])), "a date column with a time of day").toContain("CAST(c0 AS TIMESTAMP)");
    expect(reportSql(frame([{ name: "a", type: "datetime", values: ["2024-01-01", "soon"] }])), "a date column with a text that is no date").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "datetime", values: [1.5] }])), "a moment with a fraction of a millisecond").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "datetime", values: [true] }])), "a truth value in a date column").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "string", values: ["a\0b"] }])), "a character the engine cannot be handed").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "string", values: ["\ud800"] }])), "half a character").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "string", values: ["😀 it's"] }]))).toContain("'😀 it''s'");
    expect(reportSql(frame([{ name: "a", type: "string", values: ["x"] }, { name: "a", type: "string", values: ["y"] }])), "two columns of one name").toBeNull();
    expect(reportSql({ columns: [], rowCount: 0 }), "no column").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "float64", values: new Array<number>(MAX_REPORT_CELLS + 1).fill(1) }])), "too many values").toBeNull();
    expect(reportSql(frame([{ name: "a", type: "float64", values: [] }])), "no rows").toContain("WHERE false");
  });
});
