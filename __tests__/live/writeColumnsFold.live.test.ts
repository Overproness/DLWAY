// Opt-in: the steps that keep every row of the table and write columns into it (lib/dataHub/transform/foldReport.ts, the `keepsRows` steps: the eight signal steps that make a channel from a channel,
// Decompose, Change points, Fill series) fold into SQL by reading just the columns they name, running the step's OWN code on them, and joining the columns it added or changed back onto the
// table by the rows' own order. They give the table and the note of the step in memory on a REAL DuckDB, with columns in the table that the step must not read between, before and after the
// columns it writes beside, and they stay in memory for what the step would refuse or write another way (a new column of the name of one the table has, a column of dates it would change, a table
// of too many values to read or write). Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, pipelineOf, sameFrame, sameState, staysInMemory, step, type ColumnSpec } from "../helpers/foldParity";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { MAX_REPORT_CELLS, columnsSql } from "../../lib/dataHub/transform/foldReport";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { serializeDataFrame, type CellValue, type Column, type ColumnType, type DataFrame, type SerializedDataFrame } from "../../lib/ml/preprocessing/types";

interface Recording {
  spec: ColumnSpec[];
  rows: CellValue[][];
}

/**
 * A sensor recording of three sessions whose rows are interleaved (one sample of each in turn), the columns of the step among others it must leave alone: `junk` between the session and the time,
 * `idx` between the two channels, a whole-number channel `counts` and a text `label`. A cell of `ax` is empty now and then, one session's two samples are out of time order, and one sample has no time.
 */
function recording(options: { sessions?: number; samples?: number; dt?: number; names?: { session: string; t: string } } = {}): Recording {
  const sessions = options.sessions ?? 3;
  const samples = options.samples ?? 90;
  const dt = options.dt ?? 0.05;
  const { session: sessionName, t: timeName } = options.names ?? { session: "session", t: "t" };
  const spec: ColumnSpec[] = [
    { name: sessionName, sql: "VARCHAR", type: "string" },
    { name: "junk", sql: "VARCHAR", type: "string" },
    { name: timeName, sql: "DOUBLE", type: "float64" },
    { name: "ax", sql: "DOUBLE", type: "float64" },
    { name: "idx", sql: "INTEGER", type: "int64" },
    { name: "ay", sql: "DOUBLE", type: "float64" },
    { name: "counts", sql: "INTEGER", type: "int64" },
    { name: "label", sql: "VARCHAR", type: "string" },
  ];
  const rows: CellValue[][] = [];
  for (let i = 0; i < samples; i++) {
    for (let s = 0; s < sessions; s++) {
      // two samples of the second session change places in time
      const k = s === 1 && i === 30 ? 31 : s === 1 && i === 31 ? 30 : i;
      const t = Math.round((k * dt + s * 0.01) * 1e6) / 1e6;
      const ax = Math.sin(2 * Math.PI * 1.5 * t) + 0.3 * Math.sin(2 * Math.PI * 7 * t) + 0.05 * i + (i % 29 === 13 ? 5 : 0);
      const ay = Math.cos(2 * Math.PI * 0.8 * t) * (1 + s);
      rows.push([`s${s + 1}`, `junk ${i}`, s === 1 && i === 40 ? null : t, s === 0 && i % 17 === 9 ? null : Math.round(ax * 1e6) / 1e6, i, Math.round(ay * 1e6) / 1e6, Math.round(10 * Math.sin(t)) + i, i < 40 ? "walk" : i < 70 ? "run" : null]);
    }
  }
  return { spec, rows };
}

type Params = Record<string, unknown>;

describe.skipIf(!DUCKDB_ENABLED)("a step that writes columns into the table folds into SQL by reading only the columns it names", { timeout: 300_000 }, () => {
  it("the signal steps: a channel from a channel, beside it, with the columns they leave alone around it", async () => {
    const engine = await realEngine();
    const r = recording();
    const t = await foldTable(engine, r.spec, r.rows);
    const one = (id: string, params: Params, label: string) => equalFold(engine, t, id, { columns: ["ax"], ...params }, label, { notes: true });
    await one("signal-detrend", {}, "detrend, a straight line");
    await one("signal-detrend", { kind: "constant" }, "detrend, the average");
    await one("signal-calibrate", { gain: 3.3 / 1023, offset: -1.5 }, "calibrate, multiply and add");
    await one("signal-calibrate", { mode: "two_point", rawLow: 0, refLow: -10, rawHigh: 2, refHigh: 30 }, "calibrate, two readings");
    await one("signal-filter", { kind: "lowpass", cutoffHz: 3 }, "low-pass, zero phase");
    await one("signal-filter", { kind: "highpass", cutoffHz: 0.5, order: 2, zeroPhase: false }, "high-pass, causal");
    await one("signal-filter", { kind: "bandpass", lowCutoffHz: 1, highCutoffHz: 6 }, "band-pass");
    await one("signal-smooth", {}, "moving average");
    await one("signal-smooth", { method: "median", windowSamples: 7 }, "median");
    await one("signal-smooth", { method: "savgol", windowSamples: 9, polyorder: 2 }, "Savitzky-Golay");
    await one("signal-despike", { windowSamples: 9, sigmas: 3 }, "despike, which also adds the marks");
    await one("signal-envelope", {}, "Hilbert envelope");
    await one("signal-envelope", { method: "rms", windowSamples: 11 }, "RMS envelope");
    await one("signal-peaks", { minProminence: 0.5, minDistanceSeconds: 0.2 }, "peaks, which add only the marks");
    // two channels, one a whole-number column (the result is a decimal column), a name for the new columns, and the time and session columns named
    await equalFold(engine, t, "signal-smooth", { columns: ["ax", "counts", "ay"], suffix: "_sm", timeColumn: ["t"], sessionColumn: ["session"] }, "three channels, named columns", { notes: true });
    await equalFold(engine, t, "signal-despike", { columns: ["ay", "ax"] }, "two channels with marks", { notes: true });
    await equalFold(engine, t, "signal-calibrate", { columns: ["counts"], gain: 0.5 }, "a whole-number channel", { notes: true });
    // a rate given instead of the time, one recording
    await equalFold(engine, t, "signal-detrend", { columns: ["ax"], sampleRateHz: 20, timeColumn: [], sessionColumn: [] }, "a rate given, the usual session and time columns", { notes: true });
  });

  it("the signal steps in the replace mode: the channel is written over, where it is, and the other columns are not touched", async () => {
    const engine = await realEngine();
    const r = recording();
    const t = await foldTable(engine, r.spec, r.rows);
    await equalFold(engine, t, "signal-detrend", { columns: ["ax", "ay"], output: "replace" }, "detrend, replaced", { notes: true });
    await equalFold(engine, t, "signal-filter", { columns: ["ay"], output: "replace", kind: "lowpass", cutoffHz: 2 }, "filter, replaced", { notes: true });
    await equalFold(engine, t, "signal-calibrate", { columns: ["counts", "ax"], output: "replace", gain: 2, offset: 1 }, "calibrate, a whole-number channel replaced", { notes: true });
    // the marks are new columns even when the channel is written over
    await equalFold(engine, t, "signal-despike", { columns: ["ax"], output: "replace" }, "despike, replaced, with the marks", { notes: true });
  });

  it("Notch filter on a recording sampled fast enough, and the sessions' own times named", async () => {
    const engine = await realEngine();
    const r = recording({ sessions: 2, samples: 300, dt: 0.004, names: { session: "rec", t: "sec" } });
    const t = await foldTable(engine, r.spec, r.rows);
    await equalFold(engine, t, "signal-notch", { columns: ["ax"], timeColumn: ["sec"], sessionColumn: ["rec"] }, "a 50 Hz notch", { notes: true });
    await equalFold(engine, t, "signal-notch", { columns: ["ax", "ay"], frequencyHz: 60, quality: 10, zeroPhase: false, timeColumn: ["sec"], sessionColumn: ["rec"], output: "replace" }, "a 60 Hz notch, causal, replaced", { notes: true });
    // there are no columns called session and t: the step says what is missing, which only the step in memory can
    await staysInMemory(engine, t, "signal-notch", { columns: ["ax"] }, "no time column by name or by its usual one, and no rate");
    // at 20 Hz a 50 Hz notch cannot be made: the step refuses
    const slow = await foldTable(engine, recording().spec, recording().rows);
    await staysInMemory(engine, slow, "signal-notch", { columns: ["ax"] }, "a notch above half the rate");
  });

  it("the signal steps stay in memory when the step would refuse, or write the table another way", async () => {
    const engine = await realEngine();
    const r = recording();
    const t = await foldTable(engine, r.spec, r.rows);
    await staysInMemory(engine, t, "signal-smooth", { columns: ["nothing"] }, "a channel the table lacks");
    await staysInMemory(engine, t, "signal-smooth", { columns: [] }, "no channel");
    await staysInMemory(engine, t, "signal-smooth", { columns: ["ax"], timeColumn: ["nothing"] }, "a time column the table lacks");
    await staysInMemory(engine, t, "signal-smooth", { columns: ["ax"], method: "median", windowSamples: 8 }, "a median window of an even number");
    await staysInMemory(engine, t, "signal-filter", { columns: ["ax"], kind: "lowpass", cutoffHz: 12 }, "a cutoff above half the rate");
    await staysInMemory(engine, t, "signal-filter", { columns: ["label"] }, "a text channel");
    await staysInMemory(engine, t, "signal-calibrate", { columns: ["ax"], mode: "two_point", rawLow: 1, rawHigh: 1 }, "two readings that are the same");
    // a new column of the name of a column the table has: the step in memory calls it ax_smooth_2, and it is not read
    const taken = await foldTable(engine, [...r.spec, { name: "ax_smooth", sql: "DOUBLE", type: "float64" }], r.rows.map((row, i) => [...row, i]));
    await staysInMemory(engine, taken, "signal-smooth", { columns: ["ax"] }, "the new column's name is taken by a column that is not read");
    const mem = await PipelineRunner.fitTransform(pipelineOf([step("signal-smooth", { columns: ["ax"] })]), taken.df);
    expect(mem.df.columns.map((c) => c.name)).toContain("ax_smooth_2");
    // rows are numbered under _rn
    const named = await foldTable(engine, [...r.spec, { name: "_rn", sql: "INTEGER", type: "int64" }], r.rows.map((row, i) => [...row, i]));
    await staysInMemory(engine, named, "signal-smooth", { columns: ["ax"] }, "a column named _rn");
    // a channel with nothing in it in every session: the step notes it and writes empty columns; nothing is wrong, and it folds
    const empty = await foldTable(engine, r.spec, r.rows.map((row) => [row[0], row[1], row[2], null, row[4], row[5], row[6], row[7]]));
    await equalFold(engine, empty, "signal-smooth", { columns: ["ax", "ay"] }, "a channel with no values", { notes: true });
  });

  it("Decompose and Change points: the new columns are the last ones of the table, after the columns the step did not read", async () => {
    const engine = await realEngine();
    const series: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "y", sql: "DOUBLE", type: "float64" },
      { name: "note", sql: "VARCHAR", type: "string" },
      { name: "w", sql: "DOUBLE", type: "float64" },
      { name: "day", sql: "DATE", type: "datetime" },
    ];
    const rows: CellValue[][] = Array.from({ length: 48 }, (_, i) => [i + 1, Math.round((20 + i * 0.4 + [3, -2, -4, 3][i % 4] + (i >= 30 ? 9 : 0) + ((i * 7) % 5) * 0.3) * 1000) / 1000, `n${i}`, i % 6 === 0 ? null : i * 1.5, `2024-01-${String(1 + (i % 28)).padStart(2, "0")}`]);
    const t = await foldTable(engine, series, rows);
    await equalFold(engine, t, "decompose-series", { column: ["y"], period: 4 }, "STL", { notes: true });
    await equalFold(engine, t, "decompose-series", { column: ["y"], period: 4, robust: true, seasonalWindow: 9 }, "STL, robust", { notes: true });
    await equalFold(engine, t, "decompose-series", { column: ["y"], period: 4, method: "classical" }, "classical", { notes: true });
    await equalFold(engine, t, "decompose-series", { column: ["y"], period: 6, method: "classical-multiplicative" }, "classical, multiplicative", { notes: true });
    await equalFold(engine, t, "detect-changepoints", { column: ["y"] }, "PELT", { notes: true });
    await equalFold(engine, t, "detect-changepoints", { column: ["y"], method: "binary", changes: 2 }, "binary segmentation", { notes: true });
    await equalFold(engine, t, "detect-changepoints", { column: ["y"], penalty: 4, minSize: 3 }, "a penalty", { notes: true });
    await staysInMemory(engine, t, "decompose-series", { column: ["w"], period: 4 }, "a series with empty values");
    await staysInMemory(engine, t, "detect-changepoints", { column: ["w"] }, "a series with empty values");
    await staysInMemory(engine, t, "decompose-series", { column: ["nothing"], period: 4 }, "a column the table lacks");
    await staysInMemory(engine, t, "decompose-series", { column: ["y"], period: 1 }, "a season of one row");
    // the table already has a column called y_trend: the step in memory takes it out and writes its own at the end, and that column is not read
    const old = await foldTable(engine, [...series, { name: "y_trend", sql: "DOUBLE", type: "float64" }], rows.map((row, i) => [...row, i]));
    await staysInMemory(engine, old, "decompose-series", { column: ["y"], period: 4 }, "a column of the name of a new one");
  });

  it("Fill series: a column filled down in place, the other columns not read", async () => {
    const engine = await realEngine();
    const spec: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "n", sql: "DOUBLE", type: "float64" },
      { name: "label", sql: "VARCHAR", type: "string" },
      { name: "k", sql: "INTEGER", type: "int64" },
      { name: "d", sql: "DATE", type: "datetime" },
      { name: "keep", sql: "VARCHAR", type: "string" },
    ];
    const rows: CellValue[][] = Array.from({ length: 20 }, (_, i) => [i + 1, i < 2 ? 10 + 2.5 * i : i % 3 === 0 ? 99 : null, i < 2 ? `Item ${i + 1}` : i % 4 === 0 ? "old" : null, i < 3 ? 100 + 5 * i : null, `2024-03-${String(1 + i).padStart(2, "0")}`, `k${i}`]);
    const t = await foldTable(engine, spec, rows);
    await equalFold(engine, t, "fill-series", { column: "n" }, "numbers by their step", { notes: true });
    await equalFold(engine, t, "fill-series", { column: "n", overwrite: true }, "numbers, over the cells that have values", { notes: true });
    await equalFold(engine, t, "fill-series", { column: "n", kind: "growth", step: 2 }, "growth", { notes: true });
    await equalFold(engine, t, "fill-series", { column: "n", kind: "copy" }, "the seed repeated", { notes: true });
    await equalFold(engine, t, "fill-series", { column: "label" }, "text that ends in a number", { notes: true });
    await equalFold(engine, t, "fill-series", { column: "label", lists: "Item 1, Item 2, Item 3", kind: "copy" }, "a list that goes round", { notes: true });
    await equalFold(engine, t, "fill-series", { column: "k", seedRows: 3 }, "whole numbers", { notes: true });
    // a step with nothing to fill leaves the table as it was
    await equalFold(engine, t, "fill-series", { column: "keep" }, "a column with nothing to fill", { notes: true });
    await staysInMemory(engine, t, "fill-series", { column: "nothing" }, "a column the table lacks");
    await staysInMemory(engine, t, "fill-series", { column: "" }, "no column");
    // a column of dates the step fills is written as the dates it holds (D-65): a column of dates in the engine, each cell the moment the step made
    const dates = await foldTable(engine, spec, rows.map((row, i) => [...row.slice(0, 4), i < 2 ? row[4] : null, row[5]]));
    const filledDates = await equalFold(engine, dates, "fill-series", { column: "d" }, "a column of dates, filled", { notes: true });
    expect(filledDates.sql!.columns.find((c) => c.name === "d")!.type, "the column is one of dates").toMatch(/^Date/);
    const filled = (await PipelineRunner.fitTransform(pipelineOf([step("fill-series", { column: "d" })]), dates.df)).df.columns.find((c) => c.name === "d")!;
    expect(filled.values.filter((v) => v !== null).length).toBeGreaterThan(2);
  });

  it("Parse values: text read as numbers, written over the column or beside it, the columns it does not read left alone", async () => {
    const engine = await realEngine();
    const spec: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "price", sql: "VARCHAR", type: "string" },
      { name: "keep", sql: "VARCHAR", type: "string" },
      { name: "qty", sql: "VARCHAR", type: "string" },
      { name: "share", sql: "VARCHAR", type: "string" },
      { name: "when", sql: "VARCHAR", type: "string" },
    ];
    const prices = ["1.234,56", "(1,234.50)", "€ 12", "12", "", null, "7,5", "1,234", "0,001", "n/a", "1e3", "twelve"];
    const rows: CellValue[][] = Array.from({ length: 30 }, (_, i) => [i + 1, prices[i % prices.length], `k${i}`, i % 7 === 3 ? null : String((i * 37) % 1000), i % 5 === 0 ? "12%" : i % 5 === 1 ? "0.5 %" : i % 5 === 2 ? "" : "7%", `2024-01-${String(1 + (i % 28)).padStart(2, "0")}`]);
    const t = await foldTable(engine, spec, rows);
    // text that is not all readable: the values that cannot be read become empty, and the note says how many
    await equalFold(engine, t, "parse-values", { columns: ["price"] }, "numbers written either way, written over", { notes: true });
    await equalFold(engine, t, "parse-values", { columns: ["price"], decimal: "," }, "a comma for the decimal mark", { notes: true });
    await equalFold(engine, t, "parse-values", { columns: ["price", "share"], suffix: "_num", percentAs: "number" }, "two columns, beside the ones they read", { notes: true });
    // whole numbers give a whole-number column
    const whole = await equalFold(engine, t, "parse-values", { columns: ["qty"] }, "whole numbers", { notes: true });
    expect(whole.sql!.columns.map((c) => c.name)).toEqual(["id", "price", "keep", "qty", "share", "when"]);
    await equalFold(engine, t, "parse-values", { columns: ["price"], onFailure: "keep" }, "what cannot be read stays as it was", { notes: true });
    await equalFold(engine, t, "parse-values", { columns: ["qty", "share"], suffix: "_n" }, "a new column of the name of none the table has", { notes: true });
    // a failure the step is told to stop at is its verdict
    const stopped = await equalFold(engine, t, "parse-values", { columns: ["price"], onFailure: "error" }, "a failure that stops the flow", { notes: true });
    expect(stopped.folded!.assertionPassed, "the verdict").toBe(false);
    // dates are written as the dates they are (D-65), over the column or beside it, and a text that is no date is empty (or stays text when the step is told to keep it)
    const dated = await equalFold(engine, t, "parse-values", { columns: ["when"], kind: "date" }, "dates", { notes: true });
    expect(dated.sql!.columns.find((c) => c.name === "when")!.type, "a column of dates").toMatch(/^Date/);
    await equalFold(engine, t, "parse-values", { columns: ["when"], kind: "date", suffix: "_date" }, "dates beside the column", { notes: true });
    await staysInMemory(engine, t, "parse-values", { columns: ["nothing"] }, "a column the table lacks");
    // the new column has the name of a column the table has: the step in memory writes over it, and that column was not read
    const clash = await foldTable(engine, [...spec, { name: "qty_n", sql: "VARCHAR", type: "string" }], rows.map((row, i) => [...row, `old${i}`]));
    await staysInMemory(engine, clash, "parse-values", { columns: ["qty"], suffix: "_n" }, "a column of the name of a new one");
  });

  it("Relational features: what a reference table says of each row by its key, as the last columns, the lookups as the step's state", async () => {
    const engine = await realEngine();
    const spec: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "who", sql: "VARCHAR", type: "string" },
      { name: "amount", sql: "DOUBLE", type: "float64" },
      { name: "keep", sql: "VARCHAR", type: "string" },
    ];
    const rows: CellValue[][] = Array.from({ length: 24 }, (_, i) => [i + 1, i % 6 === 5 ? null : `c${i % 5}`, i % 4 === 1 ? null : i * 1.5, `k${i}`]);
    const t = await foldTable(engine, spec, rows);
    const reference = (names: string[], data: CellValue[][]): SerializedDataFrame =>
      serializeDataFrame({ columns: names.map((name, c) => ({ name, type: c === 0 ? "string" : "float64", values: data.map((r) => r[c]) })) as Column[], rowCount: data.length } as DataFrame);
    const orders = reference(["customer", "total", "items"], Array.from({ length: 40 }, (_, i) => [`c${i % 7}`, i % 9 === 0 ? null : 10 + i, 1 + (i % 4)]));
    const agg = (aggFn: string, sourceColumn: string, newColumnName: string) => ({ sourceDatasetSnapshot: orders, sourceJoinKey: "customer", sourceColumn, aggFn, newColumnName });
    const one = await equalFold(engine, t, "relational-features", { joinKey: "who", aggregations: [agg("sum", "total", "orders_total")] }, "one calculation", { notes: true, state: true });
    expect(one.sql!.columns.map((c) => c.name)).toEqual(["id", "who", "amount", "keep", "orders_total"]);
    await equalFold(engine, t, "relational-features", { joinKey: "who", aggregations: [agg("count", "total", "n_orders"), agg("mean", "items", "mean_items"), agg("nunique", "items", "kinds"), agg("max", "total", "biggest")] }, "four calculations", { notes: true, state: true });
    await staysInMemory(engine, t, "relational-features", { joinKey: "nothing", aggregations: [agg("sum", "total", "x")] }, "a key the table lacks");
    await staysInMemory(engine, t, "relational-features", { joinKey: "who", aggregations: [agg("sum", "total", "amount")] }, "a new column of the name of one the table has");
    // applied to another table, the state's key is the column read
    const learned = one;
    const other = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }, { name: "who", sql: "VARCHAR", type: "string" }], [[1, "c1"], [2, "c9"], [3, null]]);
    const applied = await foldTypedStep(step("relational-features", { joinKey: "who", aggregations: [agg("sum", "total", "orders_total")] }), `SELECT * FROM ${other.name}`, engine, learned.folded!.state);
    expect(applied, "applied to a table that has the key").not.toBeNull();
    const res = await engine.query(applied!.sql);
    expect(res.columns.map((c) => c.name)).toEqual(["id", "who", "orders_total"]);
    const lookups = (learned.folded!.state as { lookups: Record<string, Record<string, number | null>> }).lookups.orders_total;
    expect(res.rows.map((r) => r[2])).toEqual([lookups.c1 ?? null, lookups.c9 ?? null, lookups[""] ?? null]);
    const lacking = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }], [[1]]);
    expect(await foldTypedStep(step("relational-features", { joinKey: "who", aggregations: [agg("sum", "total", "orders_total")] }), `SELECT * FROM ${lacking.name}`, engine, learned.folded!.state)).toBeNull();
  });

  it("Text similarity: the nearest text and the group of near-duplicates, as the last columns", async () => {
    const engine = await realEngine();
    const texts = [
      "the battery lasts all day", "battery lasts all day long", "a bright and sharp screen", "the screen is sharp and bright", "shipping was quick", "quick shipping, thank you", "the camera is poor in low light",
      "poor camera in low light", "the screen is bright", null, "", "completely unrelated words here", "shipping was quick and neat", "the battery lasts all day",
    ];
    const t = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }, { name: "review", sql: "VARCHAR", type: "string" }, { name: "stars", sql: "INTEGER", type: "int64" }], texts.map((r, i) => [i, r, 1 + (i % 5)]));
    await equalFold(engine, t, "text-similarity", { column: ["review"] }, "the default threshold", { notes: true });
    await equalFold(engine, t, "text-similarity", { column: ["review"], threshold: 0.5, language: "english" }, "a lower threshold, without the stop words", { notes: true });
    await staysInMemory(engine, t, "text-similarity", { column: ["nothing"] }, "a column the table lacks");
    // 5,001 rows: the step compares every pair and refuses
    const many = await foldTable(engine, [{ name: "review", sql: "VARCHAR", type: "string" }], Array.from({ length: 5001 }, (_, i) => [`text ${i % 50}`]));
    await staysInMemory(engine, many, "text-similarity", { column: ["review"] }, "more rows than the step compares");
  });

  it("Fill empty cells from the other columns: the columns it fills are written over, where they are", async () => {
    const engine = await realEngine();
    const spec: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "a", sql: "DOUBLE", type: "float64" },
      { name: "kind", sql: "VARCHAR", type: "string" },
      { name: "b", sql: "DOUBLE", type: "float64" },
      { name: "c", sql: "DOUBLE", type: "float64" },
      { name: "note", sql: "VARCHAR", type: "string" },
    ];
    const rows: CellValue[][] = Array.from({ length: 40 }, (_, i) => {
      const a = Math.round((10 + i * 0.7 + ((i * 13) % 7) * 0.4) * 100) / 100;
      return [i, i % 9 === 4 ? null : a, i % 3 === 0 ? "red" : i % 3 === 1 ? "green" : i % 8 === 5 ? null : "blue", i % 7 === 3 ? null : Math.round((a * 2 + ((i * 5) % 6)) * 100) / 100, i % 11 === 6 ? null : Math.round((100 - a) * 100) / 100, `n${i}`];
    });
    const t = await foldTable(engine, spec, rows);
    await equalFold(engine, t, "impute-model", { columns: ["a", "b"], predictors: ["c", "kind"] }, "nearest rows, named columns and predictors", { notes: true });
    await equalFold(engine, t, "impute-model", { columns: ["a", "b"], method: "regression", predictors: ["c", "id"] }, "a straight line, named", { notes: true });
    await equalFold(engine, t, "impute-model", { columns: ["a"], neighbors: 3 }, "one column to fill, every other column to learn from", { notes: true });
    await equalFold(engine, t, "impute-model", { method: "regression" }, "no column named: every column", { notes: true });
    await equalFold(engine, t, "impute-model", {}, "no setting", { notes: true });
    await staysInMemory(engine, t, "impute-model", { columns: ["nothing"] }, "a column the table lacks");
  });

  it("Goal Seek and What-If Table: a formula over the table, which may use any column, is read from the whole table", async () => {
    const engine = await realEngine();
    const spec: ColumnSpec[] = [
      { name: "price", sql: "DOUBLE", type: "float64" },
      { name: "qty", sql: "DOUBLE", type: "float64" },
      { name: "cost", sql: "DOUBLE", type: "float64" },
      { name: "note", sql: "VARCHAR", type: "string" },
      { name: "d", sql: "DATE", type: "datetime" },
    ];
    const rows: CellValue[][] = Array.from({ length: 24 }, (_, i) => [10 + (i % 5), 3 + (i % 4), 6 + (i % 3), `n${i}`, `2024-02-${String(1 + i).padStart(2, "0")}`]);
    const t = await foldTable(engine, spec, rows);
    const profit = "SUM([price] * [qty]) * (1 - u) - SUM([cost] * [qty])";
    await equalFold(engine, t, "goal-seek", { formula: profit, variable: "u", target: 0, guess: 0.1 }, "the discount that breaks even", { notes: true });
    await equalFold(engine, t, "goal-seek", { formula: "SUM([price]) * (1 - d)", variable: "d", target: 100, guess: 0, lower: 0, upper: 1 }, "within limits", { notes: true });
    await equalFold(engine, t, "what-if-table", { formula: profit, variable: "u", values: [0, 0.1, 0.2] }, "a table of one input", { notes: true });
    await equalFold(engine, t, "what-if-table", { formula: "SUM([price]) * p * (1 - u)", variable: "u", values: [0, 0.1], second: "p", secondValues: [1, 1.1, 1.2] }, "a grid of two", { notes: true });
    await equalFold(engine, t, "what-if-table", { mode: "sensitivity", formula: "AVG([price]) * q * (1 - u)", inputs: "q, u", baseValues: [4, 0.2], share: 0.1 }, "a sensitivity table", { notes: true });
    await staysInMemory(engine, t, "goal-seek", { formula: "", variable: "u" }, "no formula");
    // a formula over a column the table lacks is not refused by the step: it finds nothing and says so, and the fold's report is the same
    await equalFold(engine, t, "goal-seek", { formula: "SUM([nothing]) * u", variable: "u" }, "a formula over a column the table lacks", { notes: true });
  });

  it("Drift detection: the reference is the step's state, the table comes out as it went in, and a table it is applied to is read for the columns it learned", async () => {
    const engine = await realEngine();
    const spec: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "x", sql: "DOUBLE", type: "float64" },
      { name: "grp", sql: "VARCHAR", type: "string" },
      { name: "y", sql: "DOUBLE", type: "float64" },
      { name: "note", sql: "VARCHAR", type: "string" },
    ];
    const make = (shift: number): CellValue[][] => Array.from({ length: 60 }, (_, i) => [i, i % 10 === 3 ? null : Math.round((20 + ((i * 7) % 23) + shift) * 100) / 100, ["a", "b", "c"][i % 3], Math.round((5 + ((i * 11) % 13) * 0.5) * 100) / 100, `n${i}`]);
    const t = await foldTable(engine, spec, make(0));
    for (const [label, params] of [
      ["KL, every number column", { bins: 10, threshold: 0.1 }],
      ["KL, named", { columns: ["x"], bins: 8 }],
      ["PSI, with a text column", { columns: ["x", "grp"], method: "psi", threshold: 0.2 }],
      ["PSI, every number column", { method: "psi" }],
    ] as const) await equalFold(engine, t, "drift-detection", params, label, { notes: true, state: true });
    // applying a learned reference to another table: the step in memory with that state, and the fold with the same state
    const params = { columns: ["x", "y"], bins: 10, threshold: 0.05 };
    const learned = await equalFold(engine, t, "drift-detection", params, "the reference", { notes: true, state: true });
    const moved = await foldTable(engine, spec, make(9));
    const transform = getTransform("drift-detection")!;
    const memory = transform.transform(moved.df, params as never, learned.folded!.state as never);
    expect(memory.assertionPassed, "the step in memory sees a drift").toBe(false);
    const applied = await foldTypedStep(step("drift-detection", params), `SELECT * FROM ${moved.name}`, engine, learned.folded!.state);
    expect(applied, "applied: folds").toBeTruthy();
    expect(applied!.notes).toEqual(memory.diagnostics);
    expect(applied!.assertionPassed, "applied: the verdict").toBe(false);
    sameFrame("applied", await engine.query(applied!.sql), memory.df);
    // a reference of a column the table does not have is left to the step in memory
    const lacking = await foldTable(engine, [{ name: "x", sql: "DOUBLE", type: "float64" }], make(0).map((r) => [r[1]]));
    expect(await foldTypedStep(step("drift-detection", params), `SELECT * FROM ${lacking.name}`, engine, learned.folded!.state), "applied to a table without a column of the reference").toBeNull();
    await staysInMemory(engine, t, "drift-detection", { columns: ["nothing"] }, "a column the table lacks");
  });

  /** A table for the steps that learn a model: number columns (some with empty cells), a text, a class, and a `split` column that marks the rows a model learns from. */
  function modelTable(withSplit: boolean): Recording {
    const spec: ColumnSpec[] = [
      { name: "id", sql: "INTEGER", type: "int64" },
      { name: "a", sql: "DOUBLE", type: "float64" },
      { name: "note", sql: "VARCHAR", type: "string" },
      { name: "b", sql: "DOUBLE", type: "float64" },
      { name: "c", sql: "DOUBLE", type: "float64" },
      { name: "kind", sql: "VARCHAR", type: "string" },
      { name: "y", sql: "INTEGER", type: "int64" },
      ...(withSplit ? [{ name: "split", sql: "VARCHAR", type: "string" } as ColumnSpec] : []),
    ];
    const rows: CellValue[][] = Array.from({ length: 60 }, (_, i) => {
      const g = i % 3;
      const a = Math.round((g * 4 + Math.sin(i * 1.1) * 1.5 + (i % 5) * 0.2) * 1000) / 1000;
      const b = Math.round((10 - g * 3 + Math.cos(i * 0.7) * 2 + (i % 4) * 0.3) * 1000) / 1000;
      const c = Math.round(((i * 7) % 11 + g + Math.sin(i * 2.3)) * 1000) / 1000;
      const row: CellValue[] = [i, i % 13 === 5 ? null : a, `n${i}`, b, i % 17 === 4 ? null : c, ["red", "green", "blue"][g], g === 0 ? 1 : 0];
      return withSplit ? [...row, i % 5 === 4 ? "test" : i % 5 === 3 ? "val" : "train"] : row;
    });
    return { spec, rows };
  }

  it("the steps that learn a model: the model is the step's state, learned from the train rows when the table has been split, and applied to all of them", async () => {
    const engine = await realEngine();
    for (const withSplit of [false, true]) {
      const { spec, rows } = modelTable(withSplit);
      const t = await foldTable(engine, spec, rows);
      const tag = withSplit ? "split" : "unsplit";
      const learn = (id: string, params: Params, label: string) => equalFold(engine, t, id, params, `${label} (${tag})`, { notes: true, state: true });
      await learn("cluster-rows", {}, "k-means over every number column");
      await learn("cluster-rows", { columns: ["a", "b"], k: 2, labelColumn: "group", addDistance: false }, "k-means over two columns, named");
      await learn("cluster-rows", { columns: ["b", "c"], algorithm: "hierarchical", k: 3 }, "hierarchical");
      await learn("cluster-rows", { columns: ["b", "c"], algorithm: "dbscan", eps: 0.8, minPoints: 3 }, "DBSCAN");
      await learn("cluster-rows", { columns: ["a", "b"], algorithm: "gmm", k: 2, seed: 3 }, "a Gaussian mixture");
      await learn("cluster-rows", { columns: ["b", "c"], algorithm: "som", mapWidth: 2, mapHeight: 2, epochs: 10 }, "a self-organizing map");
      await learn("cluster-rows", { columns: ["b", "c"], algorithm: "hierarchical", output: "merges", k: 2 }, "the merges, which are a report");
      await learn("detect-anomalies", {}, "an isolation forest, every number column");
      await learn("detect-anomalies", { columns: ["a", "b", "c"], method: "mahalanobis", contamination: 0.1 }, "Mahalanobis");
      await learn("detect-anomalies", { columns: ["b", "c"], method: "lof" }, "local outlier factor");
      await learn("pca", {}, "PCA over every number column");
      await learn("pca", { columns: ["a", "b", "c"], nComponents: 2, scale: true }, "PCA over three columns, standardized");
      await learn("pca", { columns: ["b", "c"], nComponents: 1, whiten: true }, "PCA, whitened");
      await learn("project-rows", { method: "mds", components: 2, columns: ["b", "c"] }, "MDS");
      await learn("project-rows", { method: "lda", target: ["y"], columns: ["b", "c"], components: 1 }, "LDA");
      await learn("project-rows", { method: "lda", target: ["y"], columns: ["a", "b", "c"], components: 1, action: "replace" }, "LDA, the columns replaced");
      await learn("select-features", { method: "variance", columns: ["a", "b", "c"], threshold: 2 }, "low variance");
      await learn("select-features", { method: "correlation", columns: ["a", "b", "c", "id"], threshold: 0.5 }, "high correlation");
      await learn("select-features", { method: "missing", threshold: 0.01 }, "mostly empty, every column");
      await learn("select-features", { method: "anova", target: ["y"], columns: ["a", "b", "c"], keepTop: 2 }, "ANOVA against a target, the best two");
      await learn("select-features", { method: "anova", target: ["y"], columns: ["a", "b", "c"], keepTop: 1, action: "report" }, "only a report of the judging");
      await learn("learn-rules", { target: ["kind"], columns: ["a", "b"] }, "IF-THEN rules");
      await learn("learn-rules", { target: ["kind"], columns: ["b", "c"], method: "fuzzy" }, "fuzzy rules");
      await learn("learn-rules", { target: ["kind"], columns: ["a", "b", "c"], output: "predictions" }, "the rules' predictions as columns");
      await learn("learn-rules", { target: ["kind"] }, "every other column");
    }
    // the model of a split table is the one learned from the train rows only, not the one from every row
    const split = await foldTable(engine, modelTable(true).spec, modelTable(true).rows);
    const whole = await foldTable(engine, modelTable(false).spec, modelTable(false).rows);
    const a = await equalFold(engine, split, "pca", { columns: ["a", "b", "c"], nComponents: 2 }, "split", { state: true });
    const b = await equalFold(engine, whole, "pca", { columns: ["a", "b", "c"], nComponents: 2 }, "whole", { state: true });
    expect(sameState(a.folded!.state, b.folded!.state), "the two models differ").not.toBeNull();
    expect(a.folded!.notes![0]).toMatch(/^Fitted on the \d+ train rows \(of 60\), applied to all of them$/);
  });

  it("a learned model applied to another table folds the way the step in memory applies it, reading the columns the model names", async () => {
    const engine = await realEngine();
    const { spec, rows } = modelTable(true);
    const t = await foldTable(engine, spec, rows);
    const other = await foldTable(engine, spec, rows.map((r, i) => [...r.slice(0, 1), typeof r[1] === "number" ? r[1] + 3 : r[1], ...r.slice(2, 3), typeof r[3] === "number" ? r[3] * 1.5 : r[3], typeof r[4] === "number" ? r[4] - 2 : r[4], ...r.slice(5, 7), i % 2 === 0 ? "train" : "test"]));
    for (const [id, params] of [
      ["cluster-rows", { columns: ["a", "b"], k: 3 }],
      ["detect-anomalies", { columns: ["a", "b", "c"] }],
      ["pca", { columns: ["a", "b", "c"], nComponents: 2 }],
      ["project-rows", { method: "lda", target: ["y"], columns: ["b", "c"], components: 1 }],
      ["select-features", { method: "variance", columns: ["a", "b", "c"], threshold: 9 }],
      ["learn-rules", { target: ["kind"], columns: ["a", "b"], output: "predictions" }],
    ] as [string, Params][]) {
      const learned = await equalFold(engine, t, id, params, `${id}: learned`, { notes: true, state: true });
      // a model that takes columns out names them, and the table it is applied to must have them
      if (id === "select-features") expect((learned.folded!.state!.drop as string[]).length, "something to take out").toBeGreaterThan(0);
      const transform = getTransform(id)!;
      const memory = transform.transform(other.df, params as never, learned.folded!.state as never);
      const applied = await foldTypedStep(step(id, params), `SELECT * FROM ${other.name}`, engine, learned.folded!.state);
      expect(applied, `${id}: applied folds`).toBeTruthy();
      expect(applied!.notes, `${id}: applied notes`).toEqual(memory.diagnostics);
      sameFrame(`${id}: applied`, await engine.query(applied!.sql), memory.df);
    }
    // a table without a column the model was learned from is left to the step in memory
    const lacking = await foldTable(engine, spec.filter((c) => c.name !== "b"), rows.map((r) => r.filter((_, i) => i !== 3)));
    const learned = await equalFold(engine, t, "pca", { columns: ["a", "b", "c"], nComponents: 2 }, "pca", { state: true });
    expect(await foldTypedStep(step("pca", { columns: ["a", "b", "c"], nComponents: 2 }), `SELECT * FROM ${lacking.name}`, engine, learned.folded!.state)).toBeNull();
  });

  it("the steps that learn stay in memory when the step would refuse, or write the table another way", async () => {
    const engine = await realEngine();
    const { spec, rows } = modelTable(true);
    const t = await foldTable(engine, spec, rows);
    await staysInMemory(engine, t, "cluster-rows", { columns: ["nothing"] }, "a column the table lacks");
    const words = await foldTable(engine, [{ name: "a", sql: "VARCHAR", type: "string" }, { name: "b", sql: "VARCHAR", type: "string" }], [["p", "q"], ["r", null], ["s", "t"]]);
    await staysInMemory(engine, words, "pca", {}, "no number column");
    await staysInMemory(engine, t, "project-rows", { method: "lda" }, "LDA with no target");
    await staysInMemory(engine, t, "learn-rules", { target: ["nothing"] }, "a target the table lacks");
    // a new column that has the name of one the table has: the step in memory writes it over
    const taken = await foldTable(engine, [...spec, { name: "cluster", sql: "INTEGER", type: "int64" }], rows.map((r, i) => [...r, i]));
    await staysInMemory(engine, taken, "cluster-rows", { columns: ["a", "b"] }, "a column called cluster, which is not read");
    // a step the graph hands to a worker folds only when the table is small enough for the page (workerStepFold.live.test.ts): 60 rows at 100,000 clusters are not
    await staysInMemory(engine, t, "cluster-features", { columns: ["a", "b"], k: 100_000 }, "a step the graph hands to a worker, over what the page runs");
    // the resamplers fold on a table small enough for the page too (workerStepFold.live.test.ts)
  });

  it("a column step is one query with the steps around it: the flow before it, in order, and the steps after it go on in SQL", async () => {
    const engine = await realEngine();
    const r = recording();
    const t = await foldTable(engine, r.spec, r.rows);
    const steps = [
      step("filter-rows", { conditions: [{ column: "idx", operator: "gt", value: "5" }], logic: "AND" }, "a"),
      step("derive-column", { outputName: "w", formulaExpression: "[ay] * 2" }, "b"),
      step("signal-smooth", { columns: ["ax", "w"], windowSamples: 5 }, "c"),
      step("filter-rows", { conditions: [{ column: "idx", operator: "lt", value: "80" }], logic: "AND" }, "d"),
      step("signal-detrend", { columns: ["ax_smooth"], output: "replace" }, "e"),
    ];
    let sql = `SELECT * FROM ${t.name}`;
    for (const s of steps) {
      const folded = await foldTypedStep(s, sql, engine);
      expect(folded, `${s.id} folds`).toBeTruthy();
      sql = folded!.sql;
    }
    const memory = await PipelineRunner.fitTransform(pipelineOf(steps), t.df);
    const result = await engine.query(sql);
    sameFrame("filter, derive, smooth, filter, detrend", result, memory.df);
    expect(result.rows.length).toBeGreaterThan(100);
  });

  it("a table of more values than a query holds is written into a table of the engine, one of exactly that many is in the query", async () => {
    const engine = await realEngine();
    const make = async (rows: number): Promise<string> => {
      const name = `big_${rows}_${Math.random().toString(36).slice(2)}`;
      await engine.query(`CREATE TABLE ${name} AS SELECT 'a' AS session, i * 0.01 AS t, (i % 97)::DOUBLE AS ax, 'x' AS other FROM range(${rows}) AS r(i)`);
      return name;
    };
    const calibrate = step("signal-calibrate", { columns: ["ax"], gain: 2 });
    // one new column: the values are the row's number and the column, two a row
    const atLimit = await make(MAX_REPORT_CELLS / 2);
    const folded = await foldTypedStep(calibrate, `SELECT * FROM ${atLimit}`, engine);
    expect(folded, "at the limit").toBeTruthy();
    expect(folded!.sql, "the values are in the query").not.toMatch(/fold_n_/);
    const result = await engine.query(`SELECT count(*), sum(ax_cal), min(ax_cal), max(other) FROM (${folded!.sql})`);
    expect(Number(result.rows[0][0])).toBe(MAX_REPORT_CELLS / 2);
    const expected = Array.from({ length: MAX_REPORT_CELLS / 2 }, (_, i) => 2 * (i % 97)).reduce((a, b) => a + b, 0);
    expect(Number(result.rows[0][1])).toBeCloseTo(expected, 6);
    expect(Number(result.rows[0][2])).toBe(0);
    expect(result.rows[0][3]).toBe("x");
    const over = await make(MAX_REPORT_CELLS / 2 + 1);
    const beyond = await foldTypedStep(calibrate, `SELECT * FROM ${over}`, engine);
    expect(beyond, "one row over").toBeTruthy();
    expect(beyond!.sql, "the values are in a table of the engine").toMatch(/fold_n_/);
    const after = await engine.query(`SELECT count(*), sum(ax_cal), min(ax_cal), max(other) FROM (${beyond!.sql})`);
    expect(Number(after.rows[0][0])).toBe(MAX_REPORT_CELLS / 2 + 1);
    expect(Number(after.rows[0][1])).toBeCloseTo(Array.from({ length: MAX_REPORT_CELLS / 2 + 1 }, (_, i) => 2 * (i % 97)).reduce((a, b) => a + b, 0), 6);
    expect(after.rows[0][3]).toBe("x");
  });
});

describe("columnsSql: the table with the columns the step wrote, or nothing when the result is not that", () => {
  const col = (name: string, type: ColumnType, values: CellValue[]): Column => ({ name, type, values });
  const frame = (columns: Column[]): DataFrame => ({ columns, rowCount: columns[0]?.values.length ?? 0 });
  const table = [
    { name: "a", type: "float64" as const },
    { name: "other", type: "string" as const },
    { name: "b", type: "float64" as const },
  ];
  const read = frame([col("a", "float64", [1, 2, 3]), col("b", "float64", [4, 5, 6])]);
  const from = "SELECT * FROM t";

  it("puts a new column right after the one before it in the step's result, or last", () => {
    const after = columnsSql(frame([col("a", "float64", [1, 2, 3]), col("a_new", "float64", [7, 8, 9]), col("b", "float64", [4, 5, 6])]), read, table, from, "after");
    expect(after).toContain('b."a", CAST(r.c0 AS DOUBLE) AS "a_new", b."other", b."b"');
    const end = columnsSql(frame([col("a", "float64", [1, 2, 3]), col("b", "float64", [4, 5, 6]), col("z", "boolean", [true, false, null])]), read, table, from, "end");
    expect(end).toContain('b."a", b."other", b."b", CAST(r.c0 AS BOOLEAN) AS "z"');
    // a column the step wrote over is cast to the type the step gave it, in the place it was in
    const over = columnsSql(frame([col("a", "float64", [1, 2, 4]), col("b", "float64", [4, 5, 6])]), read, table, from, "after");
    expect(over).toContain('CAST(r.c0 AS DOUBLE) AS "a", b."other", b."b"');
    // nothing changed: the table itself, no values
    const none = columnsSql(frame([col("a", "float64", [1, 2, 3]), col("b", "float64", [4, 5, 6])]), read, table, from, "after");
    expect(none).not.toContain("VALUES");
  });

  it("is null for a result that is not the table's rows with columns written into it", () => {
    const ok = [col("a", "float64", [1, 2, 3]), col("b", "float64", [4, 5, 6])];
    const withNew = (c: Column) => frame([...ok, c]);
    const fold = (result: DataFrame, placement: "after" | "end" = "after") => columnsSql(result, read, table, from, placement);
    expect(fold(withNew(col("z", "float64", [1, 2, 3])))).not.toBeNull();
    expect(fold(frame([col("a", "float64", [1, 2, 3])])), "a column that was read is gone").toBeNull();
    expect(fold(frame([ok[1], ok[0]])), "the columns read changed places").toBeNull();
    expect(fold(withNew(col("other", "float64", [1, 2, 3]))), "a new column named like one the table has").toBeNull();
    expect(fold(withNew(col("z", "float64", [1, 2]))), "a column of fewer cells").toBeNull();
    expect(fold(frame([col("a", "float64", [1, 2]), col("b", "float64", [4, 5])])), "fewer rows than were read").toBeNull();
    expect(fold(frame([col("a", "float64", []), col("b", "float64", [])])), "no rows").toBeNull();
    expect(fold(withNew(col("z", "datetime", [1, 2, 3]))), "a column of dates, as moments").toContain("CAST(r.c0 AS TIMESTAMP)");
    expect(fold(withNew(col("z", "datetime", [0, 86_400_000, null]))), "a column of whole days").toContain("CAST(r.c0 AS DATE)");
    expect(fold(withNew(col("z", "datetime", ["2024-01-05", "not a date", null]))), "a text that is no date").toBeNull();
    expect(fold(withNew(col("z", "datetime", [1.5, 2, 3]))), "a moment with a fraction of a millisecond").toBeNull();
    expect(fold(withNew(col("z", "datetime", [1, 2, 300_000_000_000_000]))), "a moment beyond the year 9999").toBeNull();
    expect(fold(withNew(col("z", "string", ["a", "b\0", "c"]))), "a text the engine would cut").toBeNull();
    expect(fold(withNew(col("z", "int64", [1, 2, 1.5]))), "a fraction in a whole-number column").toBeNull();
    expect(fold(frame([...ok, col("z", "float64", [1, 2, 3]), col("z", "float64", [1, 2, 3])])), "two columns of one name").toBeNull();
    expect(fold(frame([ok[0], col("z", "float64", [1, 2, 3]), ok[1]]), "end"), "a new column among the ones read, when they are the last").toBeNull();
    expect(columnsSql(frame([col("a", "float64", new Array<number>(MAX_REPORT_CELLS).fill(1)), col("z", "float64", new Array<number>(MAX_REPORT_CELLS).fill(2))]), frame([col("a", "float64", new Array<number>(MAX_REPORT_CELLS).fill(1))]), [{ name: "a", type: "float64" }], from, "after"), "too many values").toBeNull();
  });
});
