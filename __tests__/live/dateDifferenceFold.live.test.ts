// Opt-in: Time between dates folds into SQL (lib/dataHub/transform/foldDates.ts) and gives the table and the note of the step in memory on a REAL DuckDB, for two text columns of plain dates and times, in
// every unit and both ways of counting months, and stays in memory for anything the formula language might read another way. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const columns = [
  { name: "id", sql: "INTEGER", type: "int64" as const },
  { name: "start", sql: "VARCHAR", type: "string" as const },
  { name: "end", sql: "VARCHAR", type: "string" as const },
  { name: "days from start to end", sql: "INTEGER", type: "int64" as const },
];
const UNITS = ["day", "week", "month", "quarter", "year", "hour", "minute"];

const PAIRS: [CellValue, CellValue][] = [
  ["2024-01-31", "2024-02-01"], ["2024-01-31", "2024-02-29"], ["2024-01-31", "2024-03-01"], ["2024-01-31", "2024-03-31"], ["2024-02-29", "2025-02-28"], ["2024-02-29", "2025-03-01"], ["2024-02-29", "2028-02-29"],
  ["2023-01-15", "2023-03-14"], ["2023-01-15", "2023-03-15"], ["2023-01-15", "2023-03-16"], ["2024-03-05", "2021-03-05"], ["2024-03-05", "2024-03-05"], ["2024-12-31", "2025-01-01"], ["2024-12-31", "2026-12-30"],
  ["2024-01-01 00:00:00", "2024-01-01 23:59:59"], ["2024-01-01 10:30", "2024-01-02 10:29"], ["2024-01-01T10:30:00", "2024-01-02T10:30:00"], ["2024-01-31 10:00:00", "2024-02-29 09:59:59"], ["2024-01-31 10:00:00", "2024-02-29 10:00:00"],
  ["2024-05-31 23:59:59", "2024-06-30 23:59:58"], ["2024-05-31 23:59:59", "2024-06-30 23:59:59"], ["2024-06-30", "2024-05-31"], ["2024-06-30 12:00", "2024-05-31 12:01"], ["2024-03-31", "2024-02-29"],
  ["1000-01-01", "9999-12-31"], ["9999-12-31 23:59:59", "1000-01-01 00:00:00"], ["2024-02-29", "2024-02-29 00:00:01"], ["2023-12-31 23:59", "2024-01-01 00:00"], ["2019-07-15", "2024-07-14"], ["2019-07-15", "2024-07-15"],
  [null, "2024-01-01"], ["2024-01-01", null], [null, null], ["", "2024-01-01"], ["2024-01-01", ""], ["  ", "2024-01-01"], ["2024-01-01", "\t"],
];

describe.skipIf(!DUCKDB_ENABLED)("time between dates folds into SQL", { timeout: 300_000 }, () => {
  it("counts days, weeks, months, quarters, years, hours and minutes between plain dates and times, whole ones and by the calendar", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, PAIRS.map(([s, e], i) => [i, s, e, 3]));
    for (const unit of UNITS) {
      await equalFold(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["end"], unit }, unit, { notes: true });
      if (["month", "quarter", "year"].includes(unit)) await equalFold(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["end"], unit, monthCount: "calendar" }, `${unit}, calendar`, { notes: true });
    }
    await equalFold(engine, t, "date-difference", { startColumn: "start", endColumn: "end" }, "columns named as text, the unit not named", { notes: true });
    await equalFold(engine, t, "date-difference", { startColumn: ["end"], endColumn: ["start"], unit: "day", outputName: "backwards" }, "the other way round, a name", { notes: true });
    await equalFold(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["end"], unit: "day", outputName: "days from start to end" }, "a name that is taken", { notes: true });
    await equalFold(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["end"], unit: "day", monthCount: "calendar" }, "monthCount on a unit it does not apply to", { notes: true });
  });

  it("agrees with the step on thousands of random moments, close together and far apart", async () => {
    const engine = await realEngine();
    let seed = 20261212;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    const when = (anchor: number, spread: number) => {
      const d = new Date(anchor + Math.floor((next() - 0.5) * 2 * spread));
      const day = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
      const r = next();
      return r < 0.3 ? day : r < 0.5 ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : r < 0.75 ? `${day}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    };
    const anchor = Date.UTC(2024, 1, 20);
    for (const [spread, label] of [[40 * 86_400_000, "weeks"], [3 * 365 * 86_400_000, "years"], [90_000_000, "hours"], [3 * 86_400_000, "days"]] as const) {
      const rows: CellValue[][] = Array.from({ length: 400 }, (_, i) => [i, next() < 0.03 ? null : when(anchor, spread), next() < 0.03 ? "" : when(anchor, spread), 0]);
      const t = await foldTable(engine, columns, rows);
      for (const unit of UNITS) {
        await equalFold(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["end"], unit }, `${label} ${unit}`, { notes: true });
        if (["month", "quarter", "year"].includes(unit)) await equalFold(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["end"], unit, monthCount: "calendar" }, `${label} ${unit} calendar`, { notes: true });
      }
    }
  });

  it("stays in memory for a date the formula language reads in a way of its own, counting to today, and columns or units it would not mean the same for", async () => {
    const engine = await realEngine();
    const params = { startColumn: ["start"], endColumn: ["end"], unit: "day" };
    for (const cell of ["2024-02-30", "2024-1-5", "2024-01-05T10:00:00Z", "2024-01-05 10:00:00+02:00", "1/5/2024", "01/05/2024 10:00", "0099-01-01", "2024-01-05 25:00", "2024-01-05 10:60", "2024-01-05 10:00:60", "2024-01-05.5",
      "Jan 5 2024", "20240105", "2024-01-05 ", " 2024-01-05", "2024-01-05 10:00:00.5", "not a date", "0", "2024-13-01", "2024-01-05T10"]) {
      await staysInMemory(engine, await foldTable(engine, columns, [[1, "2024-01-01", cell, 0]]), "date-difference", params, `an end cell ${JSON.stringify(cell)}`);
      await staysInMemory(engine, await foldTable(engine, columns, [[1, cell, "2024-01-01", 0]]), "date-difference", params, `a start cell ${JSON.stringify(cell)}`);
    }
    const t = await foldTable(engine, columns, [[1, "2024-01-01", "2024-02-01", 0]]);
    await staysInMemory(engine, t, "date-difference", { startColumn: ["start"], unit: "day" }, "no end column: counts to today");
    await staysInMemory(engine, t, "date-difference", { startColumn: ["start"], endColumn: [], unit: "day" }, "an empty end column list");
    await staysInMemory(engine, t, "date-difference", { startColumn: ["start"], endColumn: ["nothing"], unit: "day" }, "an end column that is not there (the step counts to today)");
    await staysInMemory(engine, t, "date-difference", { startColumn: ["nothing"], endColumn: ["end"], unit: "day" }, "a start column that is not there");
    await staysInMemory(engine, t, "date-difference", { ...params, unit: "second" }, "a unit the step's menu does not have");
    await staysInMemory(engine, t, "date-difference", { ...params, unit: "fortnight" }, "a unit nobody has");
    await staysInMemory(engine, t, "date-difference", { startColumn: ["id"], endColumn: ["end"], unit: "day" }, "a number column");
    const dated = await foldTable(engine, [{ name: "s", sql: "DATE", type: "datetime" as const }, { name: "e", sql: "DATE", type: "datetime" as const }], [["2024-01-01", "2024-02-01"]]);
    await staysInMemory(engine, dated, "date-difference", { startColumn: ["s"], endColumn: ["e"], unit: "day" }, "date columns, which the page holds as milliseconds and the step does not read");
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "INTEGER", type: "int64" as const }, ...columns.slice(1, 3)], [[1, "2024-01-01", "2024-02-01"]]);
    await staysInMemory(engine, reserved, "date-difference", params, "a column called _rn");
  });
});
