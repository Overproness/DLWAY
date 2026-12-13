// Opt-in: the steps that make a table of their own or turn one around fold into SQL (lib/dataHub/transform/foldBuild.ts, foldStats.ts) and give the table, the notes and what they learned
// of the steps in memory, on a REAL DuckDB: Generate Date Table, Random Data and Sample Size and Power (made from their settings), Transpose, Dataset Split, Survival Curve and Vector
// magnitude. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

/** A small deterministic stream of numbers, so the tables are the same on every run. */
function stream(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(1103515245, s) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

describe.skipIf(!DUCKDB_ENABLED)("the table-making and table-turning steps fold into SQL", { timeout: 300_000 }, () => {
  it("makes a table from the settings alone: a calendar, random data, a sample size", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }], [[1], [2]]);
    for (const params of [
      { startDate: "2024-01-01", endDate: "2024-12-31" },
      { startDate: "2024-02-20", endDate: "2024-03-10", fiscalStartMonth: "4", fiscalNaming: "start", weekStartsOn: "0" },
      { startDate: "2023-12-25", endDate: "2024-01-08", holidays: "2023-12-25 Christmas; 2024-01-01 New Year", today: "2024-01-02" },
      { startDate: "2024-01-01", endDate: "2024-12-31", retailPattern: "4-4-5", retailYearEndMonth: "1", retailYearEndWeekday: "6", retailYearEndMode: "nearest" },
    ]) await equalFold(engine, t, "generate-date-table", params, `date table ${JSON.stringify(params)}`, { notes: true, textDates: true }); // the calendar's SQL writes its dates as text (D-47): the same moments, held as text
    await staysInMemory(engine, t, "generate-date-table", { startDate: "2024-5-1", endDate: "2024-12-31" }, "a date table with a date not written yyyy-mm-dd");
    await staysInMemory(engine, t, "generate-date-table", {}, "a date table with no dates (the step stops)");
    for (const params of [{}, { rows: 10, seed: 7 }, { rows: 250, seed: 99 }, { rows: 0 }]) await equalFold(engine, t, "generate-random-data", params, `random ${JSON.stringify(params)}`, { notes: true, textDates: true });
    await staysInMemory(engine, t, "generate-random-data", { rows: 1_000_000 }, "random data too large to write into a query");
    for (const params of [
      {},
      { calculation: "sample-size-proportions", share1: 0.2, share2: 0.35, alpha: 0.01, power: 0.9 },
      { calculation: "minimum-detectable-effect", standardDeviation: 12, perGroup: 100 },
      { calculation: "power-means", difference: 3, standardDeviation: 8, perGroup: 50 },
    ]) await equalFold(engine, t, "sample-size-calculator", params, `sample size ${JSON.stringify(params)}`, { notes: true });
  });

  it("turns a table around", async () => {
    const engine = await realEngine();
    const text: ColumnSpec[] = [
      { name: "k", sql: "VARCHAR", type: "string" },
      { name: "a", sql: "VARCHAR", type: "string" },
      { name: "b", sql: "VARCHAR", type: "string" },
    ];
    const rows: CellValue[][] = [["x", "1", "p"], ["y", null, "q'r"], ["x", "3", ""], ["", "4", null], [null, "5", "u"], ["z", "6", "v"]];
    const t = await foldTable(engine, text, rows);
    await equalFold(engine, t, "transpose", {}, "text, no headers", { notes: true });
    await equalFold(engine, t, "transpose", { firstColumnAsHeaders: true }, "text, the first column as headers (repeats, empty and missing)", { notes: true });
    const numbers: ColumnSpec[] = [
      { name: "i", sql: "INTEGER", type: "int64" },
      { name: "d", sql: "DOUBLE", type: "float64" },
      { name: "f", sql: "FLOAT", type: "float64" },
    ];
    const n = await foldTable(engine, numbers, [[1, 1.5, 2], [2, null, 3.5], [null, -0.25, 1e10], [4, 8, null]]);
    await equalFold(engine, n, "transpose", {}, "numbers", { notes: true });
    const flags = await foldTable(engine, [{ name: "p", sql: "BOOLEAN", type: "boolean" }, { name: "q", sql: "BOOLEAN", type: "boolean" }], [[true, false], [null, true], [false, null]]);
    await equalFold(engine, flags, "transpose", {}, "booleans", { notes: true });
    const mixed = await foldTable(engine, [{ name: "s", sql: "VARCHAR", type: "string" }, { name: "i", sql: "INTEGER", type: "int64" }], [["a", 1], ["b", 2]]);
    await staysInMemory(engine, mixed, "transpose", {}, "columns of different kinds");
    await staysInMemory(engine, n, "transpose", { firstColumnAsHeaders: true }, "headers from a column that is not text");
    const wide = await foldTable(engine, [{ name: "i", sql: "INTEGER", type: "int64" }], Array.from({ length: 250 }, (_, i) => [i]));
    await staysInMemory(engine, wide, "transpose", {}, "more than 200 rows");
  });

  it("splits a dataset into train, validation and test, and learns the same indices", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }, { name: "y", sql: "VARCHAR", type: "string" }], Array.from({ length: 57 }, (_, i) => [i, i % 3 === 0 ? "a" : "b"]));
    for (const params of [
      {},
      { randomSeed: 7 },
      { trainFraction: 0.6, valFraction: 0.25, testFraction: 0.15, randomSeed: 3 },
      { trainFraction: 0.5, valFraction: 0, randomSeed: 11 },
      { splitMode: "sequential" },
      { splitMode: "sequential", trainFraction: 0.8, valFraction: 0.1 },
      { splitMode: "stratified" },
      { splitMode: "stratified", _targetColumn: "nothing" },
    ]) await equalFold(engine, t, "split-dataset", params, `split ${JSON.stringify(params)}`, { notes: true, state: true });
    // a stratified split with a target column shuffles each class on its own
    await staysInMemory(engine, t, "split-dataset", { splitMode: "stratified", _targetColumn: "y" }, "stratified by a target");
    // too small a table for a train row: the step does nothing
    const one = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }], [[1]]);
    await equalFold(engine, one, "split-dataset", { trainFraction: 0.3 }, "a table too small for a train row", { notes: true, state: true });
    const taken = await foldTable(engine, [{ name: "split", sql: "VARCHAR", type: "string" }], [["x"], ["y"]]);
    await staysInMemory(engine, taken, "split-dataset", {}, "a table that has a split column");
  });

  it("combines channels into a magnitude, with the averages taken out session by session", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "ax", sql: "DOUBLE", type: "float64" },
      { name: "ay", sql: "DOUBLE", type: "float64" },
      { name: "az", sql: "DOUBLE", type: "float64" },
      { name: "n", sql: "INTEGER", type: "int64" },
      { name: "session", sql: "VARCHAR", type: "string" },
      { name: "sid", sql: "INTEGER", type: "int64" },
      { name: "txt", sql: "VARCHAR", type: "string" },
    ];
    const next = stream(5);
    const rows: CellValue[][] = Array.from({ length: 80 }, (_, i) => [
      i % 17 === 0 ? null : i % 13 === 0 ? Number.NaN : Math.round((next() - 0.5) * 2000) / 100,
      i % 19 === 0 ? Number.POSITIVE_INFINITY : Math.round((next() - 0.5) * 2000) / 100,
      Math.round((next() - 0.5) * 2000) / 100,
      i % 7,
      i % 11 === 0 ? null : i % 5 === 0 ? "" : ["A", "B", "C"][i % 3],
      i % 4 === 0 ? null : i % 4,
      "t",
    ]);
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      { columns: ["ax", "ay", "az"] },
      { columns: ["ax", "ay", "az"], outputColumn: "size" },
      { columns: ["ax", "ay", "az"], outputColumn: "ax" },
      { columns: ["ax", "ay"], outputColumn: " mag " },
      { columns: ["ax", "ay", "n"], outputColumn: "m2" },
      { columns: ["az", "az"], outputColumn: "twice" },
      { columns: ["ax", "ay", "az"], removeMean: true },
      { columns: ["ax", "ay", "az"], removeMean: true, sessionColumn: ["session"], outputColumn: "m3" },
      { columns: ["ax", "ay", "az"], removeMean: true, sessionColumn: ["sid"], outputColumn: "m4" },
      { columns: ["ax", "ay", "az"], removeMean: true, sessionColumn: ["nothing"], outputColumn: "m5" },
      { columns: "ax", outputColumn: "single" },
    ]) {
      if (typeof params.columns === "string") {
        await staysInMemory(engine, t, "signal-magnitude", params, "one channel only");
        continue;
      }
      await equalFold(engine, t, "signal-magnitude", params, `magnitude ${JSON.stringify(params)}`, { notes: true });
    }
    await staysInMemory(engine, t, "signal-magnitude", { columns: ["ax", "txt"] }, "a channel that is text");
    await staysInMemory(engine, t, "signal-magnitude", { columns: ["ax", "ay"], outputColumn: "  " }, "no name for the result");
  });

  it("draws a survival curve, by group, with the notes of the step", async () => {
    const engine = await realEngine();
    const columns: ColumnSpec[] = [
      { name: "dur", sql: "DOUBLE", type: "float64" },
      { name: "ev", sql: "BOOLEAN", type: "boolean" },
      { name: "evn", sql: "INTEGER", type: "int64" },
      { name: "evt", sql: "VARCHAR", type: "string" },
      { name: "grp", sql: "VARCHAR", type: "string" },
      { name: "gi", sql: "INTEGER", type: "int64" },
    ];
    const next = stream(11);
    const words = ["yes", "No", " TRUE ", "censored", "alive", "died", "", null, "maybe", "1", "0", "Event"];
    const rows: CellValue[][] = Array.from({ length: 120 }, (_, i) => {
      const dur = i % 23 === 0 ? null : Math.floor(next() * 12);
      const event = next() < 0.55;
      return [dur, i % 29 === 0 ? null : event, i % 31 === 0 ? null : event ? 1 : 0, words[i % words.length] as CellValue, i % 9 === 0 ? null : ["a", "b", "c", "(blank)"][i % 4], i % 3];
    });
    // a group that is at a half exactly: two rows, one event at 1 and one at 2
    rows.push([1, true, 1, "yes", "half", 0], [2, true, 1, "yes", "half", 0]);
    // a group where everyone has the event at the end (a survival of 0)
    rows.push([4, true, 1, "yes", "all", 0], [4, true, 1, "yes", "all", 0], [5, true, 1, "yes", "all", 0]);
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      { durationColumn: ["dur"], eventColumn: ["ev"] },
      { durationColumn: ["dur"], eventColumn: ["ev"], groupColumn: ["grp"] },
      { durationColumn: ["dur"], eventColumn: ["evn"], groupColumn: ["gi"] },
      { durationColumn: ["dur"], eventColumn: ["evt"], groupColumn: ["grp"] },
    ]) await equalFold(engine, t, "kaplan-meier", params, `survival ${JSON.stringify(params)}`, { notes: true });
    await staysInMemory(engine, t, "kaplan-meier", { durationColumn: ["grp"], eventColumn: ["ev"] }, "a duration that is text");
    await staysInMemory(engine, t, "kaplan-meier", { durationColumn: ["dur"], eventColumn: ["ev"], groupColumn: ["dur"] }, "a group of decimals");
  });
});
