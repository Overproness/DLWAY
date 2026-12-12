// Opt-in: Polynomial and interaction features, Datetime forward/backward fill, Added rows and Custom columns (several formulas) fold into SQL (lib/dataHub/transform/foldColumns.ts,
// compileTypedSql.ts) and give the table of the steps in memory, on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "a", sql: "DOUBLE", type: "float64" },
  { name: "b", sql: "INTEGER", type: "int64" },
  { name: "c", sql: "BIGINT", type: "int64" },
  { name: "price", sql: "DECIMAL(12,2)", type: "float64" },
  { name: "tag", sql: "VARCHAR", type: "string" },
  { name: "flag", sql: "BOOLEAN", type: "boolean" },
  { name: "when", sql: "DATE", type: "datetime" },
  { name: "ts", sql: "TIMESTAMP", type: "datetime" },
];
const ROWS: CellValue[][] = [
  [1, 1.5, 2, 10, 9.99, "x", true, null, null],
  [2, -2.25, null, 20, 5, "y", false, "2024-01-05", "2024-01-05 10:00:00"],
  [3, Number.NaN, 4, 30, null, null, null, null, null],
  [4, 0.5, -3, 40, 12.5, "z", true, "2024-02-10", null],
  [5, null, 5, null, 1, "x", false, null, "2024-03-01 00:00:01"],
  [6, 1e6, 6, 60, 100, "", true, null, null],
  [7, Number.POSITIVE_INFINITY, 0, 70, 0, "y", null, "2024-03-15", "2024-03-15 23:59:59"],
  [8, 3, 8, 80, 7.25, null, false, null, null],
];

describe.skipIf(!DUCKDB_ENABLED)("polynomial features, datetime fill, added rows and custom columns fold into SQL", { timeout: 240_000 }, () => {
  it("polynomial and interaction features: degrees, interactions only, a limit, chosen columns", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    await equalFold(engine, t, "polynomial-features", { degree: 2 }, "degree 2 on every number column", { notes: true });
    await equalFold(engine, t, "polynomial-features", { degree: 3 }, "degree 3", { notes: true });
    await equalFold(engine, t, "polynomial-features", { degree: 3, interactionOnly: true }, "degree 3, interactions only", { notes: true });
    await equalFold(engine, t, "polynomial-features", { degree: 2, columns: ["a", "b", "price"], maxFeatures: 4 }, "chosen, limited to 4", { notes: true });
    await equalFold(engine, t, "polynomial-features", { degree: 3, columns: ["b", "c"], maxFeatures: 200 }, "two whole-number columns, degree 3", { notes: true });
    await equalFold(engine, t, "polynomial-features", { degree: 2, columns: ["a", "nope"] }, "a column that is not there is skipped", { notes: true });
    await staysInMemory(engine, t, "polynomial-features", { degree: 2, columns: ["a", "tag"] }, "a text column is read by Number()");
    const named = await foldTable(engine, [{ name: "a", sql: "DOUBLE", type: "float64" }, { name: "b", sql: "DOUBLE", type: "float64" }, { name: "a_x_b", sql: "DOUBLE", type: "float64" }], [[1, 2, 3]]);
    await staysInMemory(engine, named, "polynomial-features", { degree: 2 }, "a generated name that is taken");
  });

  it("datetime fill: forward and backward, chosen columns, the default of every date column", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, ROWS);
    for (const direction of ["forward", "backward"]) {
      await equalFold(engine, t, "fill-datetime", { direction }, `${direction}, every date column`, { notes: true });
      await equalFold(engine, t, "fill-datetime", { direction, columns: ["ts"] }, `${direction}, one column`, { notes: true });
      await equalFold(engine, t, "fill-datetime", { direction, columns: ["when", "ts"] }, `${direction}, both`, { notes: true });
      await equalFold(engine, t, "fill-datetime", { direction, columns: ["tag", "a"] }, `${direction}, text and numbers (any kind of column is filled)`, { notes: true });
    }
    await equalFold(engine, t, "fill-datetime", {}, "direction not given (forward)", { notes: true });
    const none = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }], [[1], [2]]);
    await equalFold(engine, none, "fill-datetime", { direction: "forward" }, "no date column", { notes: true });
  });

  it("added rows: values for some columns, columns not named left empty, values for columns that are gone", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS.slice(0, 7), ROWS.map((r) => r.slice(0, 7)));
    await equalFold(engine, t, "add-rows", { rows: [{ values: { id: 100, a: 0.25, b: 7, tag: "new", flag: true } }] }, "one row", { notes: true });
    await equalFold(engine, t, "add-rows", { rows: [{ values: { id: 101, tag: "p'q" } }, { values: {} }, { values: { id: 102, a: Number.NaN, c: 12345678901, price: null, ghost: "x" } }] }, "several rows, a quote, a column that is not there", { notes: true });
    await equalFold(engine, t, "add-rows", { rows: [] }, "no rows", { notes: true });
    await staysInMemory(engine, t, "add-rows", { rows: [{ values: { id: "ten" } }] }, "text in a whole-number column");
    await staysInMemory(engine, t, "add-rows", { rows: [{ values: { price: 1.234 } }] }, "a number in a decimal column");
    await staysInMemory(engine, t, "add-rows", { rows: [{ values: { b: 1.5 } }] }, "a fraction in a whole-number column");
  });

  it("custom columns (several formulas): each line can use the one above, a name in use moves to the end", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS.slice(0, 7), ROWS.map((r) => r.slice(0, 7)));
    await equalFold(engine, t, "derive-columns", { formulas: "double = [b] * 2\nquad = [double] * 2" }, "two lines");
    await equalFold(engine, t, "derive-columns", { formulas: "// a note\n\ntotal = [b] + [c]\n[a] = [total] / 4\nlabel = IF([b] > 3, \"big\", \"small\")" }, "a comment, a name in use, text");
    await staysInMemory(engine, t, "derive-columns", { formulas: "no name here" }, "a line without a name");
    await staysInMemory(engine, t, "derive-columns", { formulas: "" }, "no lines");
  });
});
