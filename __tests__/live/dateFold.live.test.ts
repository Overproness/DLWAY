// Opt-in (DLWAY_LIVE_DUCKDB=wasm): a fold's result may have dates in it (lib/dataHub/transform/foldStore.ts `datetimeKind`, `datetimeLiteral`, D-65). A column of dates holds a count of milliseconds
// where the engine made it and text where a step wrote it, which the steps read as one moment (`readDate`); the fold writes the moments, as a DATE when no cell has a time of day and as a TIMESTAMP
// when one has, and what the engine reads back is the very moment the step has, to the millisecond, in a query of values and in a table of the engine alike. What is no moment (a text that is no date,
// a fraction of a millisecond, a year past 9999, true) is not written, and the step stays in memory. Needs DLWAY_LIVE_DUCKDB=wasm.
import { afterAll, describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, sameMoment, type ColumnSpec } from "../helpers/foldParity";
import { datetimeKind, datetimeLiteral, dropStoredTables, momentOf, storeColumns } from "../../lib/dataHub/transform/foldStore";
import { columnsQuery, reportQuery, reportSql } from "../../lib/dataHub/transform/foldReport";
import { arrowTypeToColumnType } from "../../lib/dataHub/transform/loadDatasetSource";
import { readDate } from "../../lib/ml/preprocessing/transforms/datetime/extractDateParts";
import type { CellValue, Column, DataFrame } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const column = (name: string, type: Column["type"], values: CellValue[]): Column => ({ name, type, values });
const frame = (...columns: Column[]): DataFrame => ({ columns, rowCount: columns[0]?.values.length ?? 0 });
const text = (name: string): ColumnSpec => ({ name, sql: "VARCHAR", type: "string" });
const whole = (name: string): ColumnSpec => ({ name, sql: "INTEGER", type: "int64" });
const real = (name: string): ColumnSpec => ({ name, sql: "DOUBLE", type: "float64" });
const tables = async (engine: EngineHandle): Promise<string[]> => (await engine.query(`SELECT table_name FROM duckdb_tables() WHERE table_name LIKE 'fold\\_%' ESCAPE '\\' ORDER BY 1`)).rows.map((r) => String(r[0]));

const DAY = 86_400_000;
const FIRST = -62_135_596_800_000; // 0001-01-01 00:00:00.000
const LAST = 253_402_300_799_999; // 9999-12-31 23:59:59.999

describe("the moment a cell of a column of dates is", () => {
  it("is the count of milliseconds, or the date a text says, and nothing else", () => {
    expect(momentOf(1_704_448_800_123)).toBe(1_704_448_800_123);
    expect(momentOf(-1)).toBe(-1);
    expect(momentOf(Object.is(-0, -0) ? -0 : 0), "minus zero is zero").toBe(0);
    expect(Object.is(momentOf(-0), 0)).toBe(true);
    expect(momentOf("2024-01-05")).toBe(Date.UTC(2024, 0, 5));
    expect(momentOf("2024-01-05 10:11:12")).toBe(Date.UTC(2024, 0, 5, 10, 11, 12));
    expect(momentOf("01/05/2024"), "month first, as the steps read it").toBe(Date.UTC(2024, 0, 5));
    expect(momentOf(null)).toBeNull();
    expect(momentOf(undefined)).toBeNull();
    expect(momentOf("")).toBeNull();
    expect(momentOf("   "), "a text of spaces is empty").toBeNull();
    for (const no of ["next week", "2024-02-30", "12", true, Number.NaN, Number.POSITIVE_INFINITY, 1.5, FIRST - 1, LAST + 1, {}, []]) expect(momentOf(no), String(no)).toBeUndefined();
    expect(momentOf(FIRST)).toBe(FIRST);
    expect(momentOf(LAST)).toBe(LAST);
  });

  it("is a DATE when no cell has a time of day, a TIMESTAMP when one has, and none when a cell is not a moment", () => {
    expect(datetimeKind([0, DAY, -DAY, null, "2024-01-05"])).toBe("DATE");
    expect(datetimeKind([0, DAY + 1])).toBe("TIMESTAMP");
    expect(datetimeKind(["2024-01-05", "2024-01-05 00:00:01"])).toBe("TIMESTAMP");
    expect(datetimeKind([null, null]), "nothing in it").toBe("TIMESTAMP");
    expect(datetimeKind([])).toBe("TIMESTAMP");
    expect(datetimeKind([0, "soon"])).toBeUndefined();
    expect(datetimeLiteral(1_704_448_800_123, "TIMESTAMP")).toBe("'2024-01-05 10:00:00.123'");
    expect(datetimeLiteral(Date.UTC(2024, 0, 5), "DATE")).toBe("'2024-01-05'");
    expect(datetimeLiteral(FIRST, "TIMESTAMP")).toBe("'0001-01-01 00:00:00.000'");
    expect(datetimeLiteral(LAST, "TIMESTAMP")).toBe("'9999-12-31 23:59:59.999'");
    expect(datetimeLiteral(null, "DATE")).toBe("NULL");
    expect(datetimeLiteral("", "TIMESTAMP")).toBe("NULL");
  });

  it("a query of values says no to a cell that is not a moment, and says what it holds otherwise", () => {
    expect(reportSql(frame(column("a", "datetime", ["2024-01-01", null, DAY])))).toContain("CAST(c0 AS DATE)");
    expect(reportSql(frame(column("a", "datetime", ["2024-01-01 10:11:12", 5])))).toContain("CAST(c0 AS TIMESTAMP)");
    expect(reportSql(frame(column("a", "datetime", ["2024-01-01", "soon"])))).toBeNull();
    expect(reportSql(frame(column("a", "datetime", [1.5])))).toBeNull();
    expect(reportSql(frame(column("a", "datetime", [true])))).toBeNull();
    expect(reportSql(frame(column("a", "datetime", [LAST + 1])))).toBeNull();
    // a report with no rows still says what its column is
    expect(reportSql({ columns: [column("a", "datetime", [])], rowCount: 0 })).toContain("CAST(NULL AS TIMESTAMP)");
  });
});

describe.skipIf(!DUCKDB_ENABLED)("the dates of a result are the moments the step has, in the engine", { timeout: 600_000 }, () => {
  afterAll(async () => dropStoredTables(await realEngine()));

  /** What the engine reads back of a column of dates, as the page reads it. */
  const readBack = async (engine: EngineHandle, sql: string) => {
    const result = await engine.query(sql);
    return { types: result.columns.map((c) => c.type), rows: result.rows };
  };

  const MOMENTS: CellValue[] = [
    0, DAY, -DAY, 1, -1, 1_704_448_800_123, -1_704_448_800_123, 951_782_400_000, Date.UTC(2024, 1, 29, 23, 59, 59, 999), FIRST, LAST, FIRST + 1, LAST - 1,
    null, "", "2024-01-05", "2024-01-05 10:11:12", "01/05/2024", "2024-12-31 23:59:59", "1999-12-31",
  ];

  it("to the millisecond, in a query of values and in a table of the engine alike, before 1970 and at the ends of the years 1 to 9999", async () => {
    const engine = await realEngine();
    const df = frame(column("when", "datetime", MOMENTS), column("n", "int64", MOMENTS.map((_, i) => i)));
    const inline = await reportQuery(df, engine);
    expect(inline, "a few values are the query's own").not.toMatch(/fold_/);
    const stored = await storeColumns(engine, df.columns, df.rowCount);
    expect(stored).toMatch(/^fold_p_/);
    for (const [label, sql] of [["the query of values", inline!], ["the table", `SELECT * FROM "${stored}"`]] as const) {
      const out = await readBack(engine, sql);
      expect(arrowTypeToColumnType(out.types[0]), `${label}: a column of dates`).toBe("datetime");
      expect(out.types[0], `${label}: a time of day makes it a TIMESTAMP`).toMatch(/^Timestamp/);
      MOMENTS.forEach((v, r) => {
        const expected = v === null || v === "" ? null : readDate(v, true);
        const got = out.rows[r][0];
        expect(got === null ? null : Number(got), `${label}: row ${r} (${String(v)})`).toBe(expected);
      });
    }
  });

  it("a column of whole days is a DATE; the same moments with one time of day are a TIMESTAMP", async () => {
    const engine = await realEngine();
    const days: CellValue[] = [0, DAY, -DAY, null, "2024-01-05", FIRST, Date.UTC(9999, 11, 31)];
    const a = await readBack(engine, (await reportQuery(frame(column("d", "datetime", days)), engine))!);
    expect(a.types[0]).toMatch(/^Date/);
    a.rows.forEach((row, r) => expect(row[0] === null ? null : Number(row[0]), `row ${r}`).toBe(days[r] === null ? null : readDate(days[r], true)));
    const b = await readBack(engine, (await reportQuery(frame(column("d", "datetime", [...days, 1])), engine))!);
    expect(b.types[0]).toMatch(/^Timestamp/);
  });

  it("a column of dates beside the others, with the same moments through the rows' numbers", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, [whole("id"), real("x")], [[1, 1.5], [2, 2.5], [3, 3.5]]);
    const read: DataFrame = frame(column("id", "int64", [1, 2, 3]), column("x", "float64", [1.5, 2.5, 3.5]));
    const result: DataFrame = { columns: [...read.columns, column("when", "datetime", ["2024-01-05", 1_704_448_800_000, null])], rowCount: 3 };
    const sql = await columnsQuery(result, read, [{ name: "id", type: "int64" }, { name: "x", type: "float64" }], `SELECT * FROM ${t.name}`, "end", engine);
    expect(sql).toContain("TIMESTAMP");
    const out = await readBack(engine, sql!);
    expect(out.rows.map((r) => [r[0], r[1], r[2] === null ? null : Number(r[2])])).toEqual([[1, 1.5, Date.UTC(2024, 0, 5)], [2, 2.5, 1_704_448_800_000], [3, 3.5, null]]);
  });

  it("what is no moment is not written and no table is left", async () => {
    const engine = await realEngine();
    const before = await tables(engine);
    for (const bad of [["2024-01-01", "soon"], [1.5], [true], [LAST + 1], [FIRST - 1], [Number.NaN]] as CellValue[][]) {
      expect(await storeColumns(engine, [column("d", "datetime", bad)], bad.length), JSON.stringify(bad)).toBeNull();
      expect(await reportQuery(frame(column("d", "datetime", bad)), engine), JSON.stringify(bad)).toBeNull();
    }
    expect(await tables(engine)).toEqual(before);
  });

  it("a result above what a query holds keeps its dates too: the column folds of Parse values and the records of Merge duplicates, held to the step", async () => {
    const engine = await realEngine();
    // 110,000 rows of 1 changed column and the rows' numbers are more values than a query holds: the dates are written into a table of the engine
    const dates = Array.from({ length: 110_000 }, (_, i) => (i % 97 === 0 ? null : i % 5 === 0 ? `2024-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")} ${String(i % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00` : `2023-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`));
    const t = await foldTable(engine, [whole("id"), text("when")], dates.map((d, i) => [i, d]));
    const parsed = await equalFold(engine, t, "parse-values", { columns: ["when"], kind: "date" }, "dates read from 110,000 texts", { notes: true });
    expect(parsed.folded!.sql, "the dates are in a table of the engine").toMatch(/fold_n_/);
    expect(parsed.sql!.columns[1].type).toMatch(/^Timestamp/);
    // the records of a table with a column of dates, more of them than a query holds
    const rows = 60_000;
    const m = await foldTable(engine, [whole("id"), text("email"), { name: "day", sql: "DATE", type: "datetime" }, real("amount")], Array.from({ length: rows }, (_, i) => [i, `u${i}@x.org`, `2024-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, "0")}`, i % 11]));
    const merged = await equalFold(engine, m, "merge-duplicates", { columns: ["email"] }, "60,000 records with a date each", { notes: true });
    expect(merged.folded!.sql).toMatch(/fold_p_/);
    expect(merged.sql!.columns[2].type).toMatch(/^Date/);
  });

  it("a column of dates the step did not touch stays as the engine has it, to the microsecond", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, [whole("id"), text("price"), { name: "ts", sql: "TIMESTAMP", type: "datetime" }], [[1, "1.5", "2024-01-05 10:11:12.123456"], [2, "2", "1969-07-20 20:17:40.000001"], [3, "x", null]]);
    const out = await equalFold(engine, t, "parse-values", { columns: ["price"] }, "a column beside the dates", { notes: true });
    // the query reads the column from the table itself: nothing of it passed through the page
    const us = await engine.query(`SELECT epoch_us(ts) FROM (${out.folded!.sql}) ORDER BY id`);
    expect(us.rows.map((r) => (r[0] === null ? null : Number(r[0])))).toEqual([Date.UTC(2024, 0, 5, 10, 11, 12) * 1000 + 123_456, Date.UTC(1969, 6, 20, 20, 17, 40) * 1000 + 1, null]);
  });

  it("the steps that read dates and write dates give the step's moments: Fill series, Forecast, Compare tables, Parse values, Promote header, Merge duplicates", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, [whole("id"), { name: "d", sql: "DATE", type: "datetime" }, { name: "ts", sql: "TIMESTAMP", type: "datetime" }, text("when"), real("z")],
      Array.from({ length: 24 }, (_, i) => [i, `2024-02-${String(1 + i).padStart(2, "0")}`, `2024-03-${String(1 + i).padStart(2, "0")} 0${i % 10}:30:00`, i % 6 === 5 ? "soon" : `${String(1 + (i % 12)).padStart(2, "0")}/0${1 + (i % 9)}/2023`, 50 + i * 1.5 + (i % 3)]));
    await equalFold(engine, t, "parse-values", { columns: ["when"], kind: "date" }, "text read as dates, one that is no date empty", { notes: true });
    await equalFold(engine, t, "parse-values", { columns: ["when"], kind: "date", onFailure: "keep" }, "one that is no date kept as it was", { notes: true });
    const forecast = await equalFold(engine, t, "forecast-series", { valueColumn: "z", timeColumn: "ts", horizon: 3, method: "linear" }, "a forecast by a column with times of day", { notes: true });
    expect(forecast.sql!.columns[0].type).toMatch(/^Timestamp/);
    await equalFold(engine, t, "forecast-series", { valueColumn: "z", timeColumn: "d", horizon: 3, method: "linear" }, "a forecast by a column of days", { notes: true });
  });

  it("a moment read back is a moment written again: the same result is the same table", async () => {
    const engine = await realEngine();
    const make = (): Column[] => [column("when", "datetime", ["2024-01-05", 1_704_448_800_000, null])];
    const a = await storeColumns(engine, make(), 3);
    const b = await storeColumns(engine, make(), 3);
    expect(b).toBe(a);
    expect(sameMoment(1_704_412_800_000, "2024-01-05")).toBe(true);
    expect(sameMoment(null, "")).toBe(true);
    expect(sameMoment(1, 2)).toBe(false);
  });
});
