// Opt-in: the time-series tools (Lag / Lead, Rolling window, Difference) and Missing value imputation (constant) fold into the recipe's SQL (lib/dataHub/transform/foldSeries.ts, foldClean.ts)
// and give the same table as the steps in memory, on a REAL DuckDB. They also stay in memory where the SQL would not mean the same. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string =>
  v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : Number.isFinite(v) ? String(v) : `CAST('${String(v).replace("Infinity", "inf")}' AS DOUBLE)`;

// A whole-number column (n), a big one (big), a decimal one (x), a fixed-point one (price), with empty cells at the start, in the middle, in a long stretch and at the end; text and true/false.
//                  id  n     big            x      price   tag    flag
const ROWS: CellValue[][] = [
  [1, null, null, null, null, null, null],
  [2, 4, 10, 1.5, 9.99, "a", true],
  [3, 7, 20, 2.25, 10.5, "b", false],
  [4, null, 30, null, null, null, true],
  [5, 7, null, 4.125, 11.25, "a", null],
  [6, -3, 50, -0.5, 0.01, "c", false],
  [7, null, null, null, null, null, null],
  [8, null, null, null, null, "d", null],
  [9, null, null, null, null, null, null],
  [10, 12, 90, 8.75, 100, "e", true],
  [11, 5, 100, 0, 3.5, "a", true],
  [12, 7, 110, 12.5, 7, "f", false],
  [13, 7, null, 1e6, 123456.78, "g", true],
  [14, 20, 130, -2.5, null, null, false],
  [15, null, 140, 3.375, 2.5, "h", null],
];

async function table(engine: EngineHandle, rows: CellValue[][] = ROWS): Promise<{ name: string; df: DataFrame }> {
  const name = `sf_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} (id INTEGER, n INTEGER, big BIGINT, x DOUBLE, price DECIMAL(12,2), tag VARCHAR, flag BOOLEAN)`);
  if (rows.length > 0) await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  const col = (i: number, field: string, type: "float64" | "int64" | "string" | "boolean") => ({ name: field, type, values: rows.map((r) => r[i]) });
  return {
    name,
    df: { rowCount: rows.length, columns: [col(0, "id", "int64"), col(1, "n", "int64"), col(2, "big", "int64"), col(3, "x", "float64"), col(4, "price", "float64"), col(5, "tag", "string"), col(6, "flag", "boolean")] } as DataFrame,
  };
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

describe.skipIf(!DUCKDB_ENABLED)("the time-series tools and the constant fill fold into SQL", { timeout: 240_000 }, () => {
  it("lag and lead: every offset, with and without a fill, over every number column or chosen ones", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const periods of [1, 2, 0, -1, -3, 5, 14, 15, 40, -14, -15, -40]) {
      for (const fillValue of [null, 0, -1, 99]) {
        for (const columns of [[], ["n"], ["x", "big"], ["price", "id", "x"]]) await equal(engine, name, df, "lag-lead", { periods, fillValue, columns }, `lag ${periods} fill ${fillValue} on ${columns.join(", ") || "every number column"}`);
      }
    }
    // The defaults of the step: one period back, no fill given.
    await equal(engine, name, df, "lag-lead", {}, "lag with nothing given");
    await equal(engine, name, df, "lag-lead", { periods: 2, columns: ["no such column", "n"] }, "a chosen column that is not there is left out");
    // A fraction goes into a decimal column only.
    await equal(engine, name, df, "lag-lead", { periods: 2, fillValue: 2.5, columns: ["x"] }, "a fraction into a decimal column");
    await equal(engine, name, df, "lag-lead", { periods: -2, fillValue: -0.125, columns: ["x"] }, "a negative fraction into a decimal column, lead");
  });

  it("lag and lead: a table of one row, or none, is left as it is", async () => {
    const engine = await realEngine();
    for (const rows of [ROWS.slice(0, 1), ROWS.slice(0, 0)]) {
      const { name, df } = await table(engine, rows);
      await equal(engine, name, df, "lag-lead", { periods: 1, fillValue: 0 }, `${rows.length} rows`);
    }
  });

  it("lag and lead stay in memory when the SQL would not mean the same", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await stays(engine, name, df, "lag-lead", { periods: 1.5 }, "a fraction of a row");
    await stays(engine, name, df, "lag-lead", { periods: 1, fillValue: 0.5, columns: ["n"] }, "a fraction into whole numbers");
    await stays(engine, name, df, "lag-lead", { periods: 1, columns: ["tag"] }, "a text column");
    await stays(engine, name, df, "lag-lead", { periods: 1, columns: ["id", "flag"] }, "a true/false column");
    await stays(engine, name, df, "lag-lead", { periods: 1, columns: [] , fillValue: Number.NaN }, "a fill that is not a number");
    // The new name is in use.
    const taken = await table(engine, ROWS);
    await engine.query(`ALTER TABLE ${taken.name} ADD COLUMN n_lag_1 INTEGER`);
    const extended = { ...taken.df, columns: [...taken.df.columns, { name: "n_lag_1", type: "int64" as const, values: ROWS.map(() => null) }] } as DataFrame;
    await stays(engine, taken.name, extended, "lag-lead", { periods: 1, columns: ["n"] }, "a new column named like one in the table");
  });

  it("rolling window over the last N numbers: every function, window and least number of values", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const fn of ["mean", "sum", "std", "min", "max", "count", "median"]) {
      for (const window of [1, 2, 3, 5, 20]) {
        for (const minPeriods of [1, 2, 4]) {
          for (const columns of [[], ["n"], ["x", "price"]]) await equal(engine, name, df, "rolling-window", { fn, window, minPeriods, columns }, `${fn} of ${window} (at least ${minPeriods}) on ${columns.join(", ") || "every number column"}`);
        }
      }
    }
    await equal(engine, name, df, "rolling-window", { fn: "mean" }, "the defaults: a window of 3");
    await equal(engine, name, df, "rolling-window", { fn: "sum", window: 4, minPeriods: 1.5, columns: ["big"] }, "a least number that is a fraction");
    await equal(engine, name, df, "rolling-window", { fn: "std", window: 3, windowBy: "rows", columns: ["n", "x"] }, "windowBy rows said out loud");
  });

  it("rolling window: a table of one row is left as it is", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine, ROWS.slice(1, 2));
    await equal(engine, name, df, "rolling-window", { fn: "mean", window: 3 }, "one row");
  });

  it("rolling window stays in memory for a span of time, a window that is not a whole number, or numbers that are not finite", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await stays(engine, name, df, "rolling-window", { fn: "mean", windowBy: "time", timeColumn: "id", span: 3, spanUnit: "days" }, "a span of time");
    await stays(engine, name, df, "rolling-window", { fn: "mean", window: 2.5 }, "a window of 2.5");
    await stays(engine, name, df, "rolling-window", { fn: "mean", window: 0 }, "a window of 0");
    await stays(engine, name, df, "rolling-window", { fn: "mean", window: 3, minPeriods: 0 }, "no least number");
    await stays(engine, name, df, "rolling-window", { fn: "mean", window: 3, columns: ["tag"] }, "a text column");
    const odd = await table(engine, [...ROWS.slice(0, 5), [99, 1, 1, Number.NaN, 1, "z", true], ...ROWS.slice(5)]);
    await stays(engine, odd.name, odd.df, "rolling-window", { fn: "sum", window: 3, columns: ["x"] }, "a NaN among the numbers");
  });

  it("difference: every order, with and without a season, chosen columns in the order chosen, and the name that replaces a column", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const order of [1, 2, 3]) {
      for (const seasonalPeriod of [0, 2, 5, 40]) {
        for (const columns of [[], ["n"], ["x", "big"], ["price", "id", "n"]]) await equal(engine, name, df, "difference-series", { order, seasonalPeriod, columns }, `difference ${order}× season ${seasonalPeriod} on ${columns.join(", ") || "every number column"}`);
      }
    }
    await equal(engine, name, df, "difference-series", {}, "the defaults");
    await equal(engine, name, df, "difference-series", { order: 7, seasonalPeriod: -3 }, "an order past the three, a season below none");
    await equal(engine, name, df, "difference-series", { order: 2, suffix: "_change", columns: ["x"] }, "another ending");
    await equal(engine, name, df, "difference-series", { order: 1, suffix: "", columns: ["x", "n"] }, "no ending: the new columns take the place of the old, at the end");
    await equal(engine, name, df, "difference-series", { order: 1, suffix: "", columns: ["price"] }, "no ending, one column");
  });

  it("difference stays in memory for a column that is not a number column, one that is not there, or the same one twice", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await stays(engine, name, df, "difference-series", { columns: ["tag"] }, "a text column");
    await stays(engine, name, df, "difference-series", { columns: ["nothing here"] }, "no such column");
    await stays(engine, name, df, "difference-series", { columns: ["x", "x"] }, "one column twice");
    const odd = await table(engine, [...ROWS.slice(0, 5), [99, 1, 1, Number.POSITIVE_INFINITY, 1, "z", true], ...ROWS.slice(5)]);
    await stays(engine, odd.name, odd.df, "difference-series", { columns: ["x"] }, "an infinity among the numbers");
  });

  it("missing value imputation (constant): a number, text, true or false, a fraction, chosen columns or every column", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const fillValue of ["0", "Unknown", "-1.5", "true", "FALSE", "", " 7 ", "1e3", "abc", "0x10", 3, -2.5, 0]) {
      // A number given as a number goes into the number columns only (into text it would sit among the text in memory: that stays in memory, below).
      const sets = typeof fillValue === "number" ? [["n"], ["flag"], ["x", "big", "price"], ["n", "no such column"]] : [[], ["n"], ["tag", "flag"], ["x", "big", "price"], ["n", "tag", "no such column"]];
      for (const columns of sets) await equal(engine, name, df, "impute-constant", { fillValue, columns }, `fill ${JSON.stringify(fillValue)} in ${columns.join(", ") || "every column"}`);
    }
  });

  it("missing value imputation stays in memory for a column of dates with empty cells, a fill that is not a value, or a number into text", async () => {
    const engine = await realEngine();
    const dated = `sf_${Math.random().toString(36).slice(2)}`;
    await engine.query(`CREATE TABLE ${dated} (a INTEGER, d DATE)`);
    await engine.query(`INSERT INTO ${dated} VALUES (1, DATE '2026-01-01'), (NULL, NULL), (3, DATE '2026-01-03')`);
    const datedFrame = { rowCount: 3, columns: [{ name: "a", type: "int64", values: [1, null, 3] }, { name: "d", type: "datetime", values: ["2026-01-01", null, "2026-01-03"] }] } as DataFrame;
    await stays(engine, dated, datedFrame, "impute-constant", { fillValue: "0" }, "a date with an empty cell, every column");
    const only = await both(engine, dated, datedFrame, "impute-constant", { fillValue: "0", columns: ["a"] });
    expect(only.compiled.blockedAtStepId, "only the number column").toBeNull();
    expect(only.sql!.rows.map((r) => Number(r[0])), "only the number column: filled").toEqual([1, 0, 3]);
    expect(only.sql!.rows[1][1], "only the number column: the date is still empty").toBeNull();
    const { name, df } = await table(engine);
    await stays(engine, name, df, "impute-constant", { fillValue: 5, columns: ["tag"] }, "a number given as a number into text");
    await stays(engine, name, df, "impute-constant", { fillValue: Number.NaN, columns: ["n"] }, "a fill that is not a number");
    await stays(engine, name, df, "impute-constant", { columns: ["n"] }, "no fill at all");
  });
  it("explode a delimited column to rows: every delimiter, trimming and dropping of empty pieces", async () => {
    const engine = await realEngine();
    const texts: CellValue[] = ["a;b;c", "a; b ;;c", null, "", ";;;", "x", " lone ", "a;;b", "Java;C++;HTML", "tab\tsep;\tz\t", " ;a", "a,b;c,d", "abab", "a b,  c ,d", ";"];
    const name = `sf_${Math.random().toString(36).slice(2)}`;
    await engine.query(`CREATE TABLE ${name} (id INTEGER, tags VARCHAR, n INTEGER, x DOUBLE)`);
    await engine.query(`INSERT INTO ${name} VALUES ${texts.map((t, i) => `(${i + 1}, ${lit(t)}, ${i % 3 === 0 ? "NULL" : i}, ${i / 4})`).join(", ")}`);
    const df = {
      rowCount: texts.length,
      columns: [
        { name: "id", type: "int64", values: texts.map((_, i) => i + 1) },
        { name: "tags", type: "string", values: texts },
        { name: "n", type: "int64", values: texts.map((_, i) => (i % 3 === 0 ? null : i)) },
        { name: "x", type: "float64", values: texts.map((_, i) => i / 4) },
      ],
    } as DataFrame;
    for (const delimiter of [";", ",", "; ", "ab", "", undefined, "a", ";;"]) {
      for (const trimWhitespace of [true, false, undefined]) {
        for (const dropEmpty of [true, false, undefined]) await equal(engine, name, df, "explode-to-rows", { column: "tags", delimiter, trimWhitespace, dropEmpty }, `explode on ${JSON.stringify(delimiter)}, trim ${trimWhitespace}, drop empty ${dropEmpty}`);
      }
    }
  });

  it("explode keeps what only SQL can keep, and stays in memory for the rest", async () => {
    const engine = await realEngine();
    const name = `sf_${Math.random().toString(36).slice(2)}`;
    await engine.query(`CREATE TABLE ${name} (id INTEGER, tags VARCHAR)`);
    await engine.query(`INSERT INTO ${name} VALUES (1, 'ünï;çode ; b'), (2, NULL), (3, 'plain;text')`);
    const df = { rowCount: 3, columns: [{ name: "id", type: "int64", values: [1, 2, 3] }, { name: "tags", type: "string", values: ["ünï;çode ; b", null, "plain;text"] }] } as DataFrame;
    // Letters beyond ASCII are no trouble to cut at a delimiter; trimming them is not the same in both, so that stays in memory.
    await equal(engine, name, df, "explode-to-rows", { column: "tags", delimiter: ";", trimWhitespace: false, dropEmpty: true }, "non-ASCII text, not trimmed");
    await stays(engine, name, df, "explode-to-rows", { column: "tags", delimiter: ";", trimWhitespace: true, dropEmpty: true }, "non-ASCII text, trimmed");
    await stays(engine, name, df, "explode-to-rows", { column: "id", delimiter: ";" }, "a number column");
    await stays(engine, name, df, "explode-to-rows", { column: "nothing", delimiter: ";" }, "no such column");
  });
});
