// Opt-in: the steps that learn from the data (Z-score standardization, Min-max scaling, Outlier clipping, Percentile flag, Missing value imputation (statistic), Ordinal, Frequency and One-hot encoding, Rare label grouping)
// fold into the recipe's SQL (lib/dataHub/transform/foldFit.ts) and give the same table as the steps in memory, on a REAL DuckDB, with and without a split column (they learn from
// the train rows only). They also stay in memory where the SQL would not mean the same. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string =>
  v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : Number.isFinite(v) ? String(v) : `CAST('${String(v).replace("Infinity", "inf")}' AS DOUBLE)`;

// A whole-number column (n), a big one (big), a decimal one (x), a fixed-point one (price), text and true/false, one that never changes (k), one with nothing in it (blank), and a split.
//                  id  n     big            x      price   tag    flag   k  blank split
const ROWS: CellValue[][] = [
  [1, null, null, null, null, null, null, 5, null, "train"],
  [2, 4, 10, 1.5, 9.99, "a", true, 5, null, "train"],
  [3, 7, 20, 2.25, 10.5, "b", false, 5, null, "train"],
  [4, null, 30, null, null, null, true, 5, null, "val"],
  [5, 7, null, 4.125, 11.25, "a", null, 5, null, "train"],
  [6, -3, 50, -0.5, 0.01, "c", false, 5, null, "test"],
  [7, null, null, null, null, null, null, 5, null, "train"],
  [8, null, null, null, null, "d", null, 5, null, "val"],
  [9, 100, 60, 9, 5, "a", true, 5, null, "test"],
  [10, 12, 90, 8.75, 100, "e", true, 5, null, "train"],
  [11, 5, 100, 0, 3.5, "a", true, 5, null, "train"],
  [12, 7, 110, 12.5, 7, "f", false, 5, null, "val"],
  [13, 7, null, 1e6, 123456.78, "g", true, 5, null, "train"],
  [14, 20, 130, -2.5, null, null, false, 5, null, "test"],
  [15, null, 140, 3.375, 2.5, "h", null, 5, null, "train"],
  [16, 7, 150, 1.5, 9.99, "z", false, 5, null, "val"],
];

type Split = "none" | "mixed" | "allTrain" | "noTrain" | "spaced" | "nulls" | "numbers";

/** The split column as each variant has it, row by row. */
function splitOf(kind: Split, row: CellValue[], at: number): CellValue {
  const given = row[9] as string;
  switch (kind) {
    case "mixed":
      return given;
    case "allTrain":
      return "train";
    case "noTrain":
      return given === "train" ? "val" : given;
    case "spaced":
      return given === "train" ? (at % 2 === 0 ? " Train " : "TRAINING") : given;
    case "nulls":
      return at % 3 === 0 ? null : given;
    default:
      return given;
  }
}

async function table(engine: EngineHandle, kind: Split = "none", rows: CellValue[][] = ROWS): Promise<{ name: string; df: DataFrame }> {
  const name = `ff_${Math.random().toString(36).slice(2)}`;
  const withSplit = kind !== "none";
  const splitType = kind === "numbers" ? "INTEGER" : "VARCHAR";
  await engine.query(`CREATE TABLE ${name} (id INTEGER, n INTEGER, big BIGINT, x DOUBLE, price DECIMAL(12,2), tag VARCHAR, flag BOOLEAN, k INTEGER, blank DOUBLE${withSplit ? `, split ${splitType}` : ""})`);
  const made = rows.map((r, at) => {
    const base = r.slice(0, 9);
    return withSplit ? [...base, kind === "numbers" ? (r[9] === "train" ? 1 : 2) : splitOf(kind, r, at)] : base;
  });
  if (made.length > 0) await engine.query(`INSERT INTO ${name} VALUES ${made.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  const col = (i: number, field: string, type: "float64" | "int64" | "string" | "boolean") => ({ name: field, type, values: made.map((r) => r[i]) });
  const columns = [col(0, "id", "int64"), col(1, "n", "int64"), col(2, "big", "int64"), col(3, "x", "float64"), col(4, "price", "float64"), col(5, "tag", "string"), col(6, "flag", "boolean"), col(7, "k", "int64"), col(8, "blank", "float64")];
  if (withSplit) columns.push(col(9, "split", kind === "numbers" ? "int64" : "string"));
  return { name, df: { rowCount: made.length, columns } as DataFrame };
}

const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: "s", transformId, enabled: true, params });

async function both(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>) {
  const steps = [step(transformId, params)];
  const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
  const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
  const sql = compiled.sql ? await engine.query(compiled.sql) : null;
  return { compiled, js, sql };
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  return a === b;
};

async function equal(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>, label: string) {
  const { compiled, js, sql } = await both(engine, name, df, transformId, params);
  expect(compiled.blockedAtStepId, label).toBeNull();
  expect(sql, label).not.toBeNull();
  expect(sql!.columns.map((c) => c.name), `${label}: columns`).toEqual(js.columns.map((c) => c.name));
  expect(sql!.rowCount, `${label}: rows`).toBe(js.rowCount);
  js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql!.rows[r][i], v), `${label}: ${c.name} row ${r}: SQL ${String(sql!.rows[r][i])} vs JS ${String(v)}`).toBe(true)));
}

/** The step stays in memory (it is not folded): the recipe is blocked at it. */
async function stays(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>, label: string) {
  const { compiled } = await both(engine, name, df, transformId, params);
  expect(compiled.blockedAtStepId, label).toBe("s");
}

const SPLITS: Split[] = ["none", "mixed", "allTrain", "noTrain", "spaced", "nulls", "numbers"];

/** Every variant of the table, each as a name and a frame. */
async function everyTable(engine: EngineHandle): Promise<{ label: string; name: string; df: DataFrame }[]> {
  const out = [];
  for (const kind of SPLITS) out.push({ label: `split ${kind}`, ...(await table(engine, kind)) });
  return out;
}

describe.skipIf(!DUCKDB_ENABLED)("the steps that learn from the data fold into SQL, learning from the train rows", { timeout: 300_000 }, () => {
  it("z-score: every number column or chosen ones, with or without the mean and the spread, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "z-score-standardization", {}, `${t.label}: every number column`);
      await equal(engine, t.name, t.df, "z-score-standardization", { columns: ["x", "n"] }, `${t.label}: chosen`);
      await equal(engine, t.name, t.df, "z-score-standardization", { columns: ["big", "price"], withMean: false }, `${t.label}: no centering`);
      await equal(engine, t.name, t.df, "z-score-standardization", { columns: ["big"], withStd: false }, `${t.label}: no scaling`);
      await equal(engine, t.name, t.df, "z-score-standardization", { columns: ["k", "blank", "x"], withMean: true, withStd: true }, `${t.label}: a constant and an empty column`);
      await equal(engine, t.name, t.df, "z-score-standardization", { columns: ["no such column", "x"] }, `${t.label}: a chosen column that is not there is left out`);
    }
  });

  it("min-max: the default range, another, a degenerate one, a constant column, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "min-max-scaling", {}, `${t.label}: default`);
      await equal(engine, t.name, t.df, "min-max-scaling", { columns: ["x", "big"], targetMin: -1, targetMax: 1 }, `${t.label}: -1 to 1`);
      await equal(engine, t.name, t.df, "min-max-scaling", { columns: ["n", "price"], targetMin: 10, targetMax: 2.5 }, `${t.label}: reversed range`);
      await equal(engine, t.name, t.df, "min-max-scaling", { columns: ["k", "blank", "n"], targetMin: 3, targetMax: 3 }, `${t.label}: constant column and an empty one`);
    }
  });

  it("outlier clipping: percentiles from the sorted numbers, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      for (const [lowerPercentile, upperPercentile] of [[0.05, 0.95], [0, 1], [0.1, 0.9], [0.5, 0.5], [0.25, 0.75], [0.33, 0.77], [0.9, 0.1]]) {
        await equal(engine, t.name, t.df, "winsorize", { lowerPercentile, upperPercentile }, `${t.label}: ${lowerPercentile}–${upperPercentile}, every number column`);
        await equal(engine, t.name, t.df, "winsorize", { lowerPercentile, upperPercentile, columns: ["x", "n"] }, `${t.label}: ${lowerPercentile}–${upperPercentile}, chosen`);
      }
    }
  });

  it("percentile flag: cut points, labels, a new or an existing column, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "percentile-flag", { column: "x" }, `${t.label}: defaults`);
      await equal(engine, t.name, t.df, "percentile-flag", { column: "n", cutoffs: [0.5], labels: ["low", "high"] }, `${t.label}: median split`);
      await equal(engine, t.name, t.df, "percentile-flag", { column: "price", cutoffs: [0.9, 0.1, 0.5], labels: ["a", "b", "c", "d"], outputColumn: " band " }, `${t.label}: unsorted cut points, a name with spaces`);
      await equal(engine, t.name, t.df, "percentile-flag", { column: "big", cutoffs: [0.25, 0.75], outputColumn: "tag" }, `${t.label}: an existing column is replaced`);
      await equal(engine, t.name, t.df, "percentile-flag", { column: "k", cutoffs: [0.5, 0.5], labels: ["x", "y", "z"] }, `${t.label}: a constant column, equal cut points`);
      await equal(engine, t.name, t.df, "percentile-flag", { column: "blank" }, `${t.label}: a column with no numbers is left as it is`);
      await equal(engine, t.name, t.df, "percentile-flag", { column: "x", cutoffs: [0, 1], labels: ["lo", "mid", "hi"] }, `${t.label}: the ends`);
    }
  });

  it("imputation by statistic: mean, median, mode on numbers, text and true/false, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      for (const strategy of ["mean", "median"]) {
        await equal(engine, t.name, t.df, "impute-statistic", { strategy }, `${t.label}: ${strategy} on every number column`);
        await equal(engine, t.name, t.df, "impute-statistic", { strategy, columns: ["x", "price"] }, `${t.label}: ${strategy} on chosen`);
        // A chosen text column is not eligible for these: left out, as in memory.
        await equal(engine, t.name, t.df, "impute-statistic", { strategy, columns: ["tag", "n"] }, `${t.label}: ${strategy}, a text column named is skipped`);
      }
      await equal(engine, t.name, t.df, "impute-statistic", { strategy: "mode", columns: ["n", "tag", "flag"] }, `${t.label}: mode on a whole number, text and true/false`);
      await equal(engine, t.name, t.df, "impute-statistic", { strategy: "mode", columns: ["x", "price", "big"] }, `${t.label}: mode on decimals`);
      await equal(engine, t.name, t.df, "impute-statistic", { strategy: "mode" }, `${t.label}: mode on every column`);
      await equal(engine, t.name, t.df, "impute-statistic", { columnStrategies: { n: "median", x: "mean", tag: "mode", flag: "mode", blank: "mean" } }, `${t.label}: a method for each column`);
    }
  });

  it("ordinal encoding: sorted categories, a given order, the number for unknown ones, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "ordinal-encode", {}, `${t.label}: every text and true/false column`);
      await equal(engine, t.name, t.df, "ordinal-encode", { columns: ["tag"], unknownValue: 99 }, `${t.label}: chosen, unknown 99`);
      await equal(engine, t.name, t.df, "ordinal-encode", { columns: ["tag", "flag"], unknownValue: 0.5 }, `${t.label}: a fraction for unknown`);
      await equal(engine, t.name, t.df, "ordinal-encode", { columns: ["tag"], ordered: { tag: ["z", "h", "a", "c"] } }, `${t.label}: a given order`);
      await equal(engine, t.name, t.df, "ordinal-encode", { columns: ["tag"], ordered: { tag: ["a", "b", "a"] } }, `${t.label}: a name given twice keeps the later place`);
      await equal(engine, t.name, t.df, "ordinal-encode", { columns: ["flag"], ordered: { flag: ["true", "false"] }, unknownValue: -7 }, `${t.label}: true/false in an order`);
    }
  });

  it("frequency encoding: shares and counts, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "frequency-encode", { normalize: true }, `${t.label}: every text and true/false column as shares`);
      await equal(engine, t.name, t.df, "frequency-encode", { normalize: false }, `${t.label}: counts`);
      await equal(engine, t.name, t.df, "frequency-encode", { columns: ["tag"] }, `${t.label}: chosen, normalize not given (counts, as in memory)`);
      await equal(engine, t.name, t.df, "frequency-encode", { columns: ["flag"], normalize: true }, `${t.label}: true/false`);
    }
  });

  it("one-hot encoding: the train rows' categories, in place, with and without the first, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "one-hot-encode", { columns: ["tag"] }, `${t.label}: chosen`);
      await equal(engine, t.name, t.df, "one-hot-encode", { columns: ["flag", "tag"], dropFirst: true }, `${t.label}: two columns, the first dropped`);
      await equal(engine, t.name, t.df, "one-hot-encode", { columns: ["tag"], handleUnknown: "ignore" }, `${t.label}: unknown ignored`);
      await equal(engine, t.name, t.df, "one-hot-encode", {}, `${t.label}: every text and true/false column`);
      await equal(engine, t.name, t.df, "one-hot-encode", { columns: ["no such column", "flag"] }, `${t.label}: a chosen column that is not there is left out`);
    }
    // "error" stops the step in memory on a category the train rows do not have: such a table stays in memory, the others fold.
    const mixed = await table(engine, "mixed");
    const stopped = await compileStepsWithMultiInput([step("one-hot-encode", { columns: ["tag"], handleUnknown: "error" })], mixed.name, { projectId: "p", engine });
    expect(stopped.blockedAtStepId, "an unknown category with error").toBe("s");
    const plain = await table(engine, "none");
    await equal(engine, plain.name, plain.df, "one-hot-encode", { columns: ["tag", "flag"], handleUnknown: "error" }, "error, and no category is unknown");
  });

  it("rare label grouping: counts and shares of the train rows, a label of choice, with and without a split", async () => {
    const engine = await realEngine();
    for (const t of await everyTable(engine)) {
      await equal(engine, t.name, t.df, "rare-label-grouping", { columns: ["tag"], threshold: 0.2, thresholdType: "fraction" }, `${t.label}: shares`);
      await equal(engine, t.name, t.df, "rare-label-grouping", { columns: ["tag"], threshold: 2, thresholdType: "count" }, `${t.label}: counts`);
      await equal(engine, t.name, t.df, "rare-label-grouping", { columns: ["tag"], threshold: 0.3, thresholdType: "fraction", replacementLabel: "misc" }, `${t.label}: another label`);
      await equal(engine, t.name, t.df, "rare-label-grouping", { columns: ["tag"], threshold: 0.9, thresholdType: "fraction", replacementLabel: "" }, `${t.label}: an empty label, nearly all rare`);
      await equal(engine, t.name, t.df, "rare-label-grouping", { columns: ["tag", "flag"], threshold: 0, thresholdType: "count" }, `${t.label}: nothing is rare`);
      await equal(engine, t.name, t.df, "rare-label-grouping", { columns: ["tag"], threshold: 0.2 }, `${t.label}: no type given (counts, as in memory)`);
    }
  });

  it("text is sorted the way JavaScript sorts it (UTF-16), and the cells of a text split are read like the step reads them", async () => {
    const engine = await realEngine();
    const rows: CellValue[][] = ["b", "B", "a", "é", "z", "Z", "\u{1F600}", "Ａ", "10", "9", "", " "].map((tag, i) => [i + 1, i, i, i, i, tag, i % 2 === 0, 1, null, i % 3 === 0 ? "val" : "train"]);
    const { name, df } = await table(engine, "mixed", rows);
    await equal(engine, name, df, "ordinal-encode", { columns: ["tag"] }, "code units, not code points: an astral character sorts before a full-width letter");
    await equal(engine, name, df, "frequency-encode", { columns: ["tag"], normalize: true }, "the same categories as shares");
    await equal(engine, name, df, "one-hot-encode", { columns: ["tag"] }, "the same categories as indicator columns, in the same order");
  });

  it("tables of one row or none are left as the step leaves them", async () => {
    const engine = await realEngine();
    for (const rows of [ROWS.slice(0, 2), ROWS.slice(0, 1), ROWS.slice(0, 0)]) {
      const { name, df } = await table(engine, "mixed", rows);
      await equal(engine, name, df, "z-score-standardization", { columns: ["x", "n"] }, `${rows.length} rows: z-score`);
      await equal(engine, name, df, "min-max-scaling", { columns: ["x", "n"] }, `${rows.length} rows: min-max`);
      await equal(engine, name, df, "winsorize", { lowerPercentile: 0.1, upperPercentile: 0.9, columns: ["x"] }, `${rows.length} rows: winsorize`);
      await equal(engine, name, df, "impute-statistic", { strategy: "median", columns: ["x"] }, `${rows.length} rows: median`);
      await equal(engine, name, df, "ordinal-encode", {}, `${rows.length} rows: ordinal`);
      await equal(engine, name, df, "frequency-encode", {}, `${rows.length} rows: frequency`);
    }
  });

  it("the steps stay in memory when the SQL would not mean the same", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine, "mixed");
    // A text column named for a step that reads numbers; a number column named for one that reads text.
    await stays(engine, name, df, "z-score-standardization", { columns: ["tag"] }, "z-score of text");
    await stays(engine, name, df, "min-max-scaling", { columns: ["flag"] }, "min-max of true/false");
    await stays(engine, name, df, "winsorize", { lowerPercentile: 0.1, upperPercentile: 0.9, columns: ["tag"] }, "winsorize of text");
    await stays(engine, name, df, "ordinal-encode", { columns: ["x"] }, "ordinal of a number column");
    await stays(engine, name, df, "frequency-encode", { columns: ["n"] }, "frequency of a number column");
    // Settings the step in memory stops on, or reads in a way SQL does not.
    await stays(engine, name, df, "min-max-scaling", { targetMin: "0", targetMax: 1 }, "a text where a number goes");
    await stays(engine, name, df, "winsorize", { lowerPercentile: 0.1 }, "an upper percentile not given");
    await stays(engine, name, df, "winsorize", { lowerPercentile: -0.1, upperPercentile: 1.5 }, "percentiles outside 0 to 1");
    await stays(engine, name, df, "percentile-flag", { column: "x", cutoffs: [0.5], labels: ["a", "b", "c"] }, "labels that do not match the cut points");
    await stays(engine, name, df, "percentile-flag", { column: "tag" }, "percentile of text");
    await stays(engine, name, df, "percentile-flag", { column: "x", cutoffs: [0.5, 1.5] }, "a cut point beyond 1");
    await stays(engine, name, df, "impute-statistic", { strategy: "mean", columnStrategies: { tag: "mean" } }, "a mean of text, which the step stops on");
    await stays(engine, name, df, "impute-statistic", { columnStrategies: { nothing: "mean" } }, "a column that is gone");
    await stays(engine, name, df, "impute-statistic", {}, "no method chosen");
    await stays(engine, name, df, "ordinal-encode", { columns: ["tag"], ordered: { tag: ["a", 3] } }, "an order with a number in it");
    await stays(engine, name, df, "ordinal-encode", { unknownValue: "none" }, "unknown given as text");
    // Numbers the engine would read differently: NaN and infinity.
    const odd = await table(engine, "none", ROWS.map((r, i) => (i === 2 ? [...r.slice(0, 3), Number.NaN, ...r.slice(4)] : i === 4 ? [...r.slice(0, 3), Number.POSITIVE_INFINITY, ...r.slice(4)] : r)));
    await stays(engine, odd.name, odd.df, "z-score-standardization", { columns: ["x"] }, "NaN and infinity among the numbers");
    await stays(engine, odd.name, odd.df, "impute-statistic", { strategy: "mean", columns: ["x"] }, "mean of NaN and infinity");
    // A category named like a property every object has: the step in memory looks it up in an object.
    const names = await table(engine, "none", ROWS.map((r, i) => (i === 1 ? [...r.slice(0, 5), "constructor", ...r.slice(6)] : r)));
    await stays(engine, names.name, names.df, "ordinal-encode", { columns: ["tag"] }, "a category called constructor");
    await stays(engine, names.name, names.df, "frequency-encode", { columns: ["tag"] }, "a category called constructor, frequency");
    // A column the indicators would repeat the name of, and a column named like a property every object has.
    await engine.query(`CREATE TABLE clash_t (tag VARCHAR, tag_a DOUBLE)`);
    await engine.query(`INSERT INTO clash_t VALUES ('a', 1.0), ('b', 2.0), ('a', NULL)`);
    const clash = { rowCount: 3, columns: [{ name: "tag", type: "string", values: ["a", "b", "a"] }, { name: "tag_a", type: "float64", values: [1, 2, null] }] } as DataFrame;
    await stays(engine, "clash_t", clash, "one-hot-encode", { columns: ["tag"] }, "an indicator named like a column that is there");
    await engine.query(`CREATE TABLE proto_t (constructor VARCHAR)`);
    await engine.query(`INSERT INTO proto_t VALUES ('a'), ('b'), ('a')`);
    const proto = { rowCount: 3, columns: [{ name: "constructor", type: "string", values: ["a", "b", "a"] }] } as DataFrame;
    await stays(engine, "proto_t", proto, "one-hot-encode", { columns: ["constructor"] }, "a column called constructor, one-hot");
    await stays(engine, "proto_t", proto, "rare-label-grouping", { columns: ["constructor"], threshold: 0.5, thresholdType: "fraction" }, "a column called constructor, rare labels");
    await stays(engine, names.name, names.df, "one-hot-encode", { columns: ["tag"] }, "a category called constructor, one-hot");
    // A true/false column given a word would hold both.
    await stays(engine, name, df, "rare-label-grouping", { columns: ["flag"], threshold: 0.9, thresholdType: "fraction" }, "a rare true/false value");
    await stays(engine, name, df, "rare-label-grouping", { columns: ["tag"], threshold: "many" }, "a threshold that is not a number");
    // More categories than the SQL holds a mapping for.
    const many = await table(engine, "none", Array.from({ length: 1200 }, (_, i) => [i, i, i, i, i, `cat-${i}`, true, 1, null, "train"] as CellValue[]));
    await stays(engine, many.name, many.df, "ordinal-encode", { columns: ["tag"] }, "1,200 categories");
    await stays(engine, many.name, many.df, "one-hot-encode", { columns: ["tag"] }, "1,200 categories, one-hot");
    // A column called `_rn`, which the folders use for the rows' order.
    await engine.query(`CREATE TABLE rn_t (a DOUBLE, _rn INTEGER)`);
    await engine.query(`INSERT INTO rn_t VALUES (1.5, 1), (2.5, 2), (NULL, 3)`);
    const rn = { rowCount: 3, columns: [{ name: "a", type: "float64", values: [1.5, 2.5, null] }, { name: "_rn", type: "int64", values: [1, 2, 3] }] } as DataFrame;
    await stays(engine, "rn_t", rn, "impute-statistic", { strategy: "mean" }, "a column called _rn");
  });
});
