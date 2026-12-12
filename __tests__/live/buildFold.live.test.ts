// Opt-in: Generate Sequence, Blank Table, Expand Rows, Headers as first row, Sample rows and Date/Time Component Extraction fold into SQL (lib/dataHub/transform/foldBuild.ts) and give the table
// and the notes of the steps in memory, on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "name", sql: "VARCHAR", type: "string" },
  { name: "flag", sql: "BOOLEAN", type: "boolean" },
  { name: "n", sql: "INTEGER", type: "int64" },
  { name: "x", sql: "DOUBLE", type: "float64" },
  { name: "d", sql: "DATE", type: "datetime" },
  { name: "d2", sql: "DATE", type: "datetime" },
  { name: "ts", sql: "TIMESTAMP", type: "datetime" },
  { name: "txt", sql: "VARCHAR", type: "string" },
];
const ROWS: CellValue[][] = [
  [1, "a", true, 3, 1.5, "2024-01-31", "2024-05-02", "2024-01-31 10:11:12", "2024-01-31"],
  [2, "b'c", false, 0, 2.5, "2024-02-29", "2024-02-28", "2023-12-31 23:59:59", "x"],
  [3, null, null, null, null, null, "2024-03-01", null, null],
  [4, "", true, 2, -1, "2023-12-30", null, "2024-03-10 00:00:00", "2024-02-30"],
  [5, "e", false, -2, 7, "2020-02-29", "2021-02-28", "2000-01-01 00:00:01", "2024-02-03"],
  [6, "f", true, 1, 0, "1999-12-31", "2000-01-01", "1969-07-20 20:17:40", "2024-01-01"],
  [7, "g", false, 4, 9, "2024-12-30", "2025-01-06", "2024-12-30 12:00:00", "2024-12-30"],
  [8, "h", true, 2, 3, "2021-01-03", "2021-01-04", "2021-01-03 05:06:07", "2021-01-03"],
  [9, "i", false, 1, 8, "2024-06-15", "2024-06-17", "2024-06-15 08:09:10.123000", "2024-06-15"],
  [10, "j", true, 1, 8, "1969-12-31", "1970-01-02", "1969-12-31 23:59:59.999000", "1969-12-31"],
];

describe.skipIf(!DUCKDB_ENABLED)("the row-making steps fold into SQL", { timeout: 240_000 }, () => {
  it("generate sequence: numbers up and down, in steps of a fraction, and dates by every unit", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    for (const params of [
      { kind: "numbers", start: 1, stop: 10, step: 1 },
      { kind: "numbers", start: 10, stop: 1, step: -3, columnName: "down" },
      { kind: "numbers", start: 0, stop: 1, step: 0.1 },
      { kind: "numbers", start: 0.5, stop: 2.75, step: 0.25, columnName: "q" },
      { kind: "numbers", start: 5, stop: 1, step: 1 },
      { kind: "numbers", start: -2.5, stop: 2.5, step: 0.5 },
      { kind: "numbers", start: 1, stop: 1, step: 7 },
      { kind: "numbers", start: 0, stop: 1, step: 1 / 3 },
      { kind: "numbers" },
      { kind: "dates", startDate: "2024-01-31", endDate: "2024-12-31", unit: "month" },
      { kind: "dates", startDate: "2023-01-01", endDate: "2024-12-31", unit: "quarter", columnName: "q" },
      { kind: "dates", startDate: "2020-02-29", endDate: "2030-03-01", unit: "year" },
      { kind: "dates", startDate: "2024-01-01", endDate: "2024-03-01", unit: "week" },
      { kind: "dates", startDate: "2024-02-27", endDate: "2024-03-02", unit: "day" },
      { kind: "dates", startDate: "2024-05-01", endDate: "2024-01-01", unit: "day" },
    ]) {
      await equalFold(engine, t, "generate-sequence", params, JSON.stringify(params), { notes: true });
    }
    await staysInMemory(engine, t, "generate-sequence", { kind: "dates" }, "no dates written");
    await staysInMemory(engine, t, "generate-sequence", { kind: "dates", startDate: "2024-1-5", endDate: "2024-12-31" }, "a date not written yyyy-mm-dd");
    await staysInMemory(engine, t, "generate-sequence", { kind: "dates", startDate: "2024-01-01 10:00:00", endDate: "2024-12-31" }, "a date with a time");
    await staysInMemory(engine, t, "generate-sequence", { kind: "numbers", start: 1, stop: 1e7, step: 1 }, "ten million rows");
  });

  it("blank table: every type, with rows and without", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    await equalFold(engine, t, "create-table", {}, "the example", { notes: true });
    await equalFold(engine, t, "create-table", { columns: "a: text\nb: whole number\nc: number\nd: true/false\ne: date", rows: 3 }, "three blank rows", { notes: true });
    await equalFold(engine, t, "create-table", { columns: "only", rows: 2.9 }, "no type is text, a fraction of a row", { notes: true });
    await equalFold(engine, t, "create-table", { columns: "a: int\nb: bigint", rows: -4 }, "a negative number of rows", { notes: true });
    await staysInMemory(engine, t, "create-table", { columns: "a: nonsense" }, "a type that is not one");
    await staysInMemory(engine, t, "create-table", { columns: "a: text\nA: text" }, "two columns of one name");
  });

  it("expand rows: by a count and by a range of dates", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    await equalFold(engine, t, "expand-rows", { mode: "count", countColumn: "n" }, "count", { notes: true });
    await equalFold(engine, t, "expand-rows", { mode: "count", countColumn: ["n"], newColumn: "k" }, "count, a list of one, named", { notes: true });
    await equalFold(engine, t, "expand-rows", { mode: "count", countColumn: "x" }, "a decimal count", { notes: true });
    await equalFold(engine, t, "expand-rows", { mode: "count", countColumn: "id", newColumn: "name" }, "the new column named like one that is there", { notes: true });
    for (const unit of ["day", "week", "month"]) {
      await equalFold(engine, t, "expand-rows", { mode: "dates", startColumn: "d", endColumn: "d2", unit }, `dates by ${unit}`, { notes: true });
      await equalFold(engine, t, "expand-rows", { mode: "dates", startColumn: ["d2"], endColumn: ["d"], unit, newColumn: "when" }, `dates by ${unit} backwards`, { notes: true });
    }
    await staysInMemory(engine, t, "expand-rows", { mode: "count", countColumn: "txt" }, "a count of text");
    await staysInMemory(engine, t, "expand-rows", { mode: "count", countColumn: "nope" }, "a column that is not there");
    await staysInMemory(engine, t, "expand-rows", { mode: "dates", startColumn: "ts", endColumn: "d2" }, "a column with a time of day");
    await staysInMemory(engine, t, "expand-rows", { mode: "dates", startColumn: "d", endColumn: "d2", unit: "quarter" }, "another unit");
  });

  it("headers as first row: text, true / false and whole numbers", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS.slice(0, 4).concat(COLUMNS.slice(8)), ROWS.map((r) => [...r.slice(0, 4), r[8]]));
    await equalFold(engine, t, "demote-header", {}, "demote", { notes: true });
    const withDecimal = await foldTable(engine, COLUMNS, ROWS);
    await staysInMemory(engine, withDecimal, "demote-header", {}, "a table with a decimal and a date");
  });

  it("sample rows: the first, every Nth and a seeded draw, by a count or a share", async () => {
    const engine = await realEngine();
    const many = Array.from({ length: 237 }, (_, i): CellValue[] => [i, `r${i}`, i % 2 === 0, i % 7, i / 4, null, null, null, null]);
    const t = await foldTable(engine, COLUMNS, many);
    for (const method of ["first", "systematic", "random"]) {
      await equalFold(engine, t, "sample-rows", { method, sizeBy: "count", count: 10 }, `${method} 10`, { notes: true });
      await equalFold(engine, t, "sample-rows", { method, sizeBy: "count", count: 0 }, `${method} 0`, { notes: true });
      await equalFold(engine, t, "sample-rows", { method, sizeBy: "count", count: 500 }, `${method} more than there are`, { notes: true });
      await equalFold(engine, t, "sample-rows", { method, sizeBy: "percent", percent: 12.5, seed: 7 }, `${method} a share`, { notes: true });
      await equalFold(engine, t, "sample-rows", { method, count: 40, seed: 12345 }, `${method} 40 with a seed`, { notes: true });
    }
    const small = await foldTable(engine, COLUMNS, ROWS);
    await equalFold(engine, small, "sample-rows", { count: 100 }, "the defaults on a small table", { notes: true });
    await staysInMemory(engine, small, "sample-rows", {}, "no count");
    await equalFold(engine, small, "sample-rows", { method: "random", count: 3, seed: 1 }, "three of eight", { notes: true });
    await staysInMemory(engine, t, "sample-rows", { method: "stratified", stratifyBy: ["n"], count: 10 }, "stratified");
    await staysInMemory(engine, t, "sample-rows", { method: "random", count: -1 }, "a count below 0");
  });

  it("date parts: every part of dates and moments, with the originals kept or removed", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    const all = ["year", "month", "day", "hour", "minute", "second", "weekday", "quarter", "unix_ms", "is_weekend", "month_name", "week", "weekday_name"];
    await equalFold(engine, t, "extract-date-parts", { columns: ["d", "ts"], components: all }, "every part", { notes: true, state: true });
    await equalFold(engine, t, "extract-date-parts", { components: all, removeOriginal: true }, "every date column, originals removed", { notes: true, state: true });
    await equalFold(engine, t, "extract-date-parts", { components: ["year", "month", "day"] }, "the default parts", { notes: true, state: true });
    await equalFold(engine, t, "extract-date-parts", { columns: ["d", "nope"], components: ["quarter", "year", "year"] }, "a missing column and a part twice", { notes: true, state: true });
    await equalFold(engine, t, "extract-date-parts", { columns: ["id"].slice(0, 0), components: ["week"] }, "weeks", { notes: true, state: true });
    const fine = await foldTable(engine, COLUMNS, [[1, "a", true, 1, 1, "2024-01-01", "2024-01-02", "2024-06-15 08:09:10.123456", "x"]]);
    await staysInMemory(engine, fine, "extract-date-parts", { columns: ["ts"], components: ["year"] }, "a part of a millisecond");
    await staysInMemory(engine, t, "extract-date-parts", { columns: ["txt"], components: ["year"] }, "a column of text");
    await staysInMemory(engine, t, "extract-date-parts", { columns: ["d"], components: ["decade"] }, "a part that is not one");
    await staysInMemory(engine, t, "extract-date-parts", { columns: ["d"], components: [] }, "no parts");
  });
});
