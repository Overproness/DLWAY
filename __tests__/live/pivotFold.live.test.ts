// Opt-in: Pivoting folds into SQL (lib/dataHub/transform/foldReshape.ts), in its plain form, and gives the table, the note and what it learned of the step in memory on a REAL DuckDB: one row label,
// one header column, one value column, every summary, a fill for empty places, empty cells in each column. It stays in memory for the settings and columns it would not mean the same for. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { both, equalFold, foldTable, sameFrame, staysInMemory, step } from "../helpers/foldParity";
import { foldTypedStep } from "../../lib/dataHub/transform/compileTypedSql";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const columns = [
  { name: "region", sql: "VARCHAR", type: "string" as const },
  { name: "quarter", sql: "VARCHAR", type: "string" as const },
  { name: "sales", sql: "DOUBLE", type: "float64" as const },
  { name: "units", sql: "INTEGER", type: "int64" as const },
  { name: "note", sql: "VARCHAR", type: "string" as const },
  { name: "ok", sql: "BOOLEAN", type: "boolean" as const },
  { name: "price", sql: "DECIMAL(10,2)", type: "float64" as const },
  { name: "year", sql: "INTEGER", type: "int64" as const },
];
const ROWS: CellValue[][] = [
  ["East", "Q1", 100.5, 3, "a", true, 1.25, 2024],
  ["East", "Q2", 200, 4, null, false, 2.5, 2024],
  ["West", "Q1", 50.25, 1, "  ", true, 3.75, 2023],
  ["West", "Q3", null, null, "c", null, null, 2024],
  [null, "Q1", 10, 2, "d", true, 0.5, 2024],
  ["", "Q2", 20, 2, "", false, 1, 2023],
  ["East", "Q1", 7, 5, "e", true, 4.25, 2024],
  ["North", null, 30, 1, "f", false, 2, 2024],
  ["North", "Q4", -5.5, 0, "g", true, -1.5, 2022],
  ["West", "q1", 1, 1, "Ünï", true, 9.99, 2024],
  ["East", "Q2", 0, 0, " x ", false, 0, 2023],
  ["South", "", 42, 7, "h", true, 5, 2024],
];

describe.skipIf(!DUCKDB_ENABLED)("pivoting folds into SQL", { timeout: 300_000 }, () => {
  it("spreads a column into headers with each summary: sums, averages, smallest and largest, counts, the first value", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, ROWS);
    for (const aggFn of ["sum", "mean", "min", "max", "count", "first"]) {
      for (const valueColumn of ["sales", "units", "price", "note", "ok"]) {
        if (["sum", "mean", "min", "max"].includes(aggFn) && ["note", "ok"].includes(valueColumn)) continue;
        await equalFold(engine, t, "pivot", { indexColumn: "region", pivotColumn: "quarter", valueColumn, aggFn }, `${aggFn} of ${valueColumn}`, { notes: true, state: true });
      }
    }
  });

  it("fills empty places with a number or a word, and reads whole-number headers and labels", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, ROWS);
    const base = { indexColumn: "region", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" };
    for (const fillValue of ["", "0", " 7.5 ", "-1", "1e3", "0x10", "  "]) await equalFold(engine, t, "pivot", { ...base, fillValue }, `fill ${JSON.stringify(fillValue)}`, { notes: true, state: true });
    await equalFold(engine, t, "pivot", { indexColumn: "region", pivotColumn: "quarter", valueColumn: "note", aggFn: "first", fillValue: "n/a" }, "a word as the fill of text", { notes: true, state: true });
    await equalFold(engine, t, "pivot", { indexColumn: "region", pivotColumn: "quarter", valueColumn: "units", aggFn: "count", fillValue: "0" }, "a count filled with 0", { notes: true, state: true });
    await equalFold(engine, t, "pivot", { indexColumn: "year", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" }, "whole-number labels", { notes: true, state: true });
    await equalFold(engine, t, "pivot", { indexColumn: "quarter", pivotColumn: "year", valueColumn: "sales", aggFn: "mean" }, "whole-number headers", { notes: true, state: true });
    await equalFold(engine, t, "pivot", { indexColumn: "region", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum", layout: "flat", grandTotals: "none", includeBlank: false, extraIndexColumns: [], extraValueColumns: [] }, "settings written out", { notes: true, state: true });
  });

  it("works for no rows, one row, and a table of every kind of label made at random", async () => {
    const engine = await realEngine();
    const params = { indexColumn: "region", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" };
    await equalFold(engine, await foldTable(engine, columns, []), "pivot", params, "no rows", { notes: true, state: true });
    await equalFold(engine, await foldTable(engine, columns, [ROWS[0]]), "pivot", params, "one row", { notes: true, state: true });
    let seed = 12;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T,>(list: T[]): T => list[Math.floor(next() * list.length)];
    const regions = ["East", "West", "north", "", null, "Zeta", "alpha", "Ünï", "10", "9", "a b", "a  b"];
    const quarters = ["Q1", "Q2", "q1", "10", "9", "2", "", null, "Z", "a", "B", "ü"];
    for (let round = 0; round < 6; round++) {
      const rows: CellValue[][] = Array.from({ length: 200 }, () => [pick(regions), pick(quarters), next() < 0.1 ? null : Math.round(next() * 10000) / 100 - 20, next() < 0.1 ? null : Math.floor(next() * 50), pick(["x", "y", null, "", " "]), pick([true, false, null]), next() < 0.1 ? null : Math.round(next() * 1000) / 100, 2020 + Math.floor(next() * 5)]);
      const t = await foldTable(engine, columns, rows);
      for (const aggFn of ["sum", "mean", "min", "max", "count", "first"]) await equalFold(engine, t, "pivot", { ...params, aggFn, fillValue: round % 2 ? "0" : "" }, `round ${round} ${aggFn}`, { notes: true, state: true });
    }
  });

  it("uses the headers it was given instead of learning them again: a header that is not in this table is a column of empty places, a new one is left out", async () => {
    const engine = await realEngine();
    const params = { indexColumn: "region", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum", fillValue: "0" };
    const train = await foldTable(engine, columns, ROWS.filter((r) => r[1] !== "Q3" && r[1] !== "q1"));
    const learned = (await both(engine, train, "pivot", params)).jsState as Record<string, unknown>;
    const later = await foldTable(engine, columns, ROWS.filter((r) => r[1] !== "Q2"));
    const from = `SELECT * FROM ${later.name}`;
    const folded = await foldTypedStep(step("pivot", params), from, engine, learned);
    expect(folded).not.toBeNull();
    const js = getTransform("pivot")!.transform(later.df, params as never, learned as never);
    sameFrame("given state", await engine.query(folded!.sql), js.df);
    expect(folded!.state).toEqual(learned);
  });

  it("stays in memory for the layouts, totals, extra columns and kinds of column it would not mean the same for", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, ROWS);
    const base = { indexColumn: "region", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" };
    await staysInMemory(engine, t, "pivot", { ...base, extraIndexColumns: ["year"] }, "more row labels");
    await staysInMemory(engine, t, "pivot", { ...base, extraValueColumns: ["units"] }, "more value columns");
    await staysInMemory(engine, t, "pivot", { ...base, grandTotals: "both" }, "totals");
    await staysInMemory(engine, t, "pivot", { ...base, includeBlank: true }, "a column for empty headers");
    await staysInMemory(engine, t, "pivot", { ...base, layout: "outline" }, "another layout");
    await staysInMemory(engine, t, "pivot", { ...base, aggFn: "median" }, "a summary the step reads as the largest");
    await staysInMemory(engine, t, "pivot", { ...base, valueColumn: "note" }, "a sum of text");
    await staysInMemory(engine, t, "pivot", { ...base, valueColumn: "ok" }, "a sum of true / false");
    await staysInMemory(engine, t, "pivot", { ...base, pivotColumn: "sales" }, "decimal headers");
    await staysInMemory(engine, t, "pivot", { ...base, indexColumn: "sales", valueColumn: "units" }, "decimal row labels");
    await staysInMemory(engine, t, "pivot", { ...base, pivotColumn: "region" }, "the same column twice");
    await staysInMemory(engine, t, "pivot", { ...base, valueColumn: "nothing" }, "a column that is not there");
    await staysInMemory(engine, t, "pivot", { ...base, fillValue: "none" }, "a word to fill numbers");
    await staysInMemory(engine, t, "pivot", { ...base, valueColumn: "units", aggFn: "first", fillValue: "word" }, "a word to fill whole numbers");
    await staysInMemory(engine, t, "pivot", { ...base, valueColumn: "ok", aggFn: "first", fillValue: "0" }, "a number to fill true / false");
    await staysInMemory(engine, t, "pivot", { ...base, fillValue: 5 }, "a fill that is not text");
    const special = await foldTable(engine, columns, [["a", "Q1", Number.POSITIVE_INFINITY, 1, "x", true, 1, 2024], ["a", "Q2", 2, 1, "x", true, 1, 2024]]);
    await staysInMemory(engine, special, "pivot", base, "an infinity in the values");
    const many = await foldTable(engine, columns, Array.from({ length: 250 }, (_, i) => [`r${i % 5}`, `h${i}`, i, i, "x", true, 1, 2024]));
    await staysInMemory(engine, many, "pivot", base, "250 headers");
    const clash = await foldTable(engine, [{ name: "quarter_Q1", sql: "VARCHAR", type: "string" as const }, ...columns.slice(1, 3)], [["x", "Q1", 1]]);
    await staysInMemory(engine, clash, "pivot", { indexColumn: "quarter_Q1", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" }, "a header column named like the label column");
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "VARCHAR", type: "string" as const }, ...columns.slice(1, 3)], [["x", "Q1", 1]]);
    await staysInMemory(engine, reserved, "pivot", { indexColumn: "_rn", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" }, "a column called _rn");
  });
});
