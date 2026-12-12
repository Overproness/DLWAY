// Opt-in: the steps that check a table (Assert not null, Assert value range, Assert unique values) fold into SQL (lib/dataHub/transform/foldChecks.ts) and give the table, the PASS and FAIL
// lines and the verdict of the steps in memory, on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "grp", sql: "VARCHAR", type: "string" },
  { name: "x", sql: "DOUBLE", type: "float64" },
  { name: "n", sql: "INTEGER", type: "int64" },
  { name: "tag", sql: "VARCHAR", type: "string" },
  { name: "flag", sql: "BOOLEAN", type: "boolean" },
  { name: "price", sql: "DECIMAL(12,2)", type: "float64" },
];
// Empty cells, empty text, repeats of a value (and of a pair), NaN, an infinity, -0, and a number past every range.
const ROWS: CellValue[][] = [
  [1, "a", 1.5, 10, "p", true, 9.99],
  [2, "a", 2.5, 20, "", false, 5],
  [3, "b", Number.NaN, null, "q", true, null],
  [4, null, 4.25, 30, "p", null, 12.5],
  [5, "b", -0, 10, "r", true, 9.99],
  [6, "", 1e9, 40, null, false, 0],
  [7, "c", Number.POSITIVE_INFINITY, 50, "s", true, -3],
  [8, "a", 2.5, 20, "q", false, 7.25],
  [9, null, null, null, null, null, null],
  [10, "d", -7.5, 60, "t", true, 100],
];
const CLEAN: CellValue[][] = ROWS.slice(0, 2).map((r, i) => [i + 1, `g${i}`, i + 0.5, i + 1, `t${i}`, true, i + 1.25]);

describe.skipIf(!DUCKDB_ENABLED)("the checks fold into SQL", { timeout: 240_000 }, () => {
  it("assert not null: every column or chosen ones, a column that is not there, a clean table", async () => {
    const engine = await realEngine();
    const dirty = await foldTable(engine, COLUMNS, ROWS);
    const clean = await foldTable(engine, COLUMNS, CLEAN);
    for (const t of [dirty, clean]) {
      await equalFold(engine, t, "assert-not-null", {}, "all columns", { notes: true });
      await equalFold(engine, t, "assert-not-null", { columns: ["id", "n"], failureMode: "error" }, "chosen", { notes: true });
      await equalFold(engine, t, "assert-not-null", { columns: ["grp", "tag", "flag", "price"] }, "text, true/false and decimals", { notes: true });
      await equalFold(engine, t, "assert-not-null", { columns: ["id", "nope", "grp"] }, "a missing column", { notes: true });
      await equalFold(engine, t, "assert-not-null", { columns: ["nope"] }, "only a missing column", { notes: true });
    }
  });

  it("assert value range: bounds in or out, one side, decimals, text columns, NaN and infinity", async () => {
    const engine = await realEngine();
    const dirty = await foldTable(engine, COLUMNS, ROWS);
    const clean = await foldTable(engine, COLUMNS, CLEAN);
    for (const t of [dirty, clean]) {
      for (const inclusive of [true, false]) {
        await equalFold(engine, t, "assert-range", { min: 1, max: 20, inclusive }, `1..20 ${inclusive}`, { notes: true });
        await equalFold(engine, t, "assert-range", { min: 10, inclusive }, `from 10 ${inclusive}`, { notes: true });
        await equalFold(engine, t, "assert-range", { max: 2.5, inclusive }, `up to 2.5 ${inclusive}`, { notes: true });
        await equalFold(engine, t, "assert-range", { columns: ["x", "price"], min: -5, max: 10, inclusive }, `x and price ${inclusive}`, { notes: true });
      }
      await equalFold(engine, t, "assert-range", { columns: ["grp", "x", "flag"], min: 0, max: 5 }, "text and true/false chosen", { notes: true });
      await equalFold(engine, t, "assert-range", { columns: ["nope", "n"], min: 0, max: 100 }, "a missing column", { notes: true });
      await equalFold(engine, t, "assert-range", { columns: ["n"], min: 0.1, max: 0.2 }, "decimal bounds on whole numbers", { notes: true });
    }
    await staysInMemory(engine, dirty, "assert-range", { columns: ["n"], min: "a" }, "a bound that is not a number");
  });

  it("assert unique values: every column or chosen ones, a combined key, empty cells, repeats", async () => {
    const engine = await realEngine();
    const dirty = await foldTable(engine, COLUMNS, ROWS);
    const clean = await foldTable(engine, COLUMNS, CLEAN);
    for (const t of [dirty, clean]) {
      await equalFold(engine, t, "assert-unique", {}, "all columns", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["id"] }, "id", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["grp", "tag", "x", "price", "n"] }, "several columns", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["x"] }, "decimals with NaN, -0 and infinity", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["flag"] }, "true/false", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["grp", "n"], compoundKey: true }, "a pair", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["n", "x"], compoundKey: true }, "a pair with empty cells", { notes: true });
      await equalFold(engine, t, "assert-unique", { compoundKey: true }, "every column as a key", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["id", "nope"] }, "a missing column", { notes: true });
      await equalFold(engine, t, "assert-unique", { columns: ["nope"], compoundKey: true }, "only a missing column as a key", { notes: true });
    }
  });
});
