// Opt-in: Advanced filter folds into SQL (lib/dataHub/transform/foldFilter.ts) and keeps the rows, in the order, the step in memory keeps, on a REAL DuckDB: the criteria the step's own parser reads,
// numbers and words and patterns, "=" alone and "<>" alone, unique records and a choice of columns. It stays in memory for what SQL would read differently. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, expect, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const columns: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "Region", sql: "VARCHAR", type: "string" },
  { name: "product", sql: "VARCHAR", type: "string" },
  { name: "sales", sql: "DOUBLE", type: "float64" },
  { name: "qty", sql: "INTEGER", type: "int64" },
  { name: "price", sql: "DECIMAL(10,2)", type: "float64" },
  { name: "note", sql: "VARCHAR", type: "string" },
  { name: "flag", sql: "BOOLEAN", type: "boolean" },
];
const rows: CellValue[][] = [
  [1, "East", "widget", 1500, 3, 9.99, "ok", true],
  [2, "east", "Widget", 999.5, 5, 10.5, "", false],
  [3, "EAST", "gadget", 1000, 7, 10.5, null, null],
  [4, " East ", "gizmo", null, 3, null, "a*b", true],
  [5, "West", "widget", 2500.25, null, 100, "  ", false],
  [6, "North", "star*", 0, 0, 0, "x", true],
  [7, "", "wid", -5, 3, -1.25, "N/A", false],
  [8, null, "widgets", 1e3, 9, 9.99, "12", true],
  [9, "West", "gadget", 1000.0001, 3, 10.5, " 12 ", false],
  [10, "East", "widget", 1500, 3, 9.99, "ok", true],
  [11, "North", "Gadget", 42, 11, 3, "OK", null],
  [12, "South", "gidget", 7, 5, 5, "o k", false],
];

const FILTERS = [
  "Region = East",
  "region = east",
  "REGION <> East",
  "sales > 1000",
  "sales >= 1000",
  "sales < 1000; Region = East",
  "sales <= 1000",
  "sales > 1e3",
  "sales = 1000",
  "sales <> 1500",
  "qty < 5",
  "qty = 3",
  "qty <> 3",
  "qty >= 0",
  "price > 9.99",
  "price = 10.5",
  "price <= 0",
  "Region = East\nRegion = West",
  "Region = East; sales > 1000\nproduct = gadget; qty > 5\nsales < 0",
  "sales =",
  "sales <>",
  "Region =",
  "Region <>",
  "note =",
  "note <>",
  "flag =",
  "flag <>",
  "product = wid*",
  "product = ?idget",
  "product = *get",
  "product <> *get",
  "product = *",
  "product <> *",
  "note = *",
  "note <> *",
  "product = ~*",
  "product = star~*",
  "product = w??get",
  "product = WIDGET",
  "note = ok",
  "note <> ok",
  "note = a*b",
  "note = o k",
  "sales > 1000; qty = 3; Region = East",
  "  Region   =   East  ; sales>1000 ",
  "Region = East\n\n\nsales > 2000",
];

describe.skipIf(!DUCKDB_ENABLED)("advanced filter folds into SQL", { timeout: 300_000 }, () => {
  it("keeps the same rows, in the same order, as the step in memory", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    for (const criteria of FILTERS) await equalFold(engine, t, "advanced-filter", { criteria }, criteria.replace(/\n/g, " | "), { notes: true });
  });

  it("keeps the first of identical rows, and only the columns chosen", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      { criteria: "sales > 100", uniqueOnly: true },
      { criteria: "Region = East", uniqueOnly: true },
      { criteria: "Region = East", uniqueOnly: true, keepColumns: ["id"] },
      { criteria: "sales > 100", keepColumns: ["product", "sales"] },
      { criteria: "sales > 100", keepColumns: ["sales", "id", "nothing"] },
      { criteria: "qty = 3", uniqueOnly: false, keepColumns: ["Region"] },
    ]) await equalFold(engine, t, "advanced-filter", params, JSON.stringify(params), { notes: true });
    // rows that differ in one column only, and a zero beside a minus zero (JSON writes both as 0)
    const specs: ColumnSpec[] = [{ name: "k", sql: "VARCHAR", type: "string" }, { name: "x", sql: "DOUBLE", type: "float64" }, { name: "b", sql: "BOOLEAN", type: "boolean" }];
    const same = await foldTable(engine, specs, [["a", 0, true], ["a", 0, true], ["a", 1, true], ["a", 1, false], ["a", 1, true], [null, 1, null], [null, 1, null], ["", 1, null], ["a", 0, true]]);
    await engine.query(`INSERT INTO ${same.name} VALUES ('a', -CAST(0 AS DOUBLE), TRUE), ('b', -CAST(0 AS DOUBLE), FALSE), ('b', CAST(0 AS DOUBLE), FALSE)`);
    const minusZero = { name: same.name, df: engineResultToDataFrame(await engine.query(`SELECT * FROM ${same.name}`)) };
    expect(((await engine.query(`SELECT count(*) FROM ${same.name} WHERE x = 0 AND signbit(x)`)).rows[0][0]), "a minus zero is in the table").toBe(2);
    for (const criteria of ["k = a", "k <>", "x >= 0", "k =", "x = 0"]) await equalFold(engine, minusZero, "advanced-filter", { criteria, uniqueOnly: true }, `unique, ${criteria}`, { notes: true });
  });

  it("keeps nothing for criteria of blank lines, and agrees on a table with no rows", async () => {
    const engine = await realEngine();
    const empty = await foldTable(engine, columns, []);
    await equalFold(engine, empty, "advanced-filter", { criteria: "sales > 1" }, "no rows", { notes: true });
  });

  it("stays in memory where SQL would read the criteria differently", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    for (const criteria of [
      "Region > E", // text in order: JavaScript's order of letters
      "Region >= East",
      "sales = abc", // a number column against a word
      "sales > ", // nothing to compare with
      "product = 12", // a text column against a number
      "note = 12",
      "flag = true", // yes/no
      "flag > 0",
      "nothing = 1", // not a column
      "sales", // not a condition
      "product = é*", // not plain ASCII
      "product = café",
      "sales > 1000; Region > a", // one condition SQL cannot say spoils the line
    ]) await staysInMemory(engine, t, "advanced-filter", { criteria }, criteria);
    await staysInMemory(engine, t, "advanced-filter", { criteria: "Region = East", keepColumns: ["nothing"] }, "no column left");
    // cells that JavaScript trims or lower-cases in ways SQL does not
    const accents = await foldTable(engine, [{ name: "name", sql: "VARCHAR", type: "string" }], [["Café"], ["tab\there"], ["plain"]]);
    await staysInMemory(engine, accents, "advanced-filter", { criteria: "name = plain" }, "non-ASCII cells");
    // NaN in a number column that a condition reads: NaN is in no order there
    const nan = await foldTable(engine, [{ name: "x", sql: "DOUBLE", type: "float64" }], [[1], [Number.NaN], [3]]);
    await staysInMemory(engine, nan, "advanced-filter", { criteria: "x >= 0" }, "NaN");
    await equalFold(engine, nan, "advanced-filter", { criteria: "x =" }, "NaN, a test that does not read the number", { notes: true });
    // unique records over columns whose rows JSON writes alike
    await staysInMemory(engine, nan, "advanced-filter", { criteria: "x =", uniqueOnly: true }, "unique with NaN");
    const inf = await foldTable(engine, [{ name: "x", sql: "DOUBLE", type: "float64" }, { name: "k", sql: "VARCHAR", type: "string" }], [[Infinity, "a"], [null, "a"], [-Infinity, "b"]]);
    await staysInMemory(engine, inf, "advanced-filter", { criteria: "k <>", uniqueOnly: true }, "unique with an infinity");
    const wide = await foldTable(engine, [{ name: "n", sql: "BIGINT", type: "int64" }, { name: "k", sql: "VARCHAR", type: "string" }], [[9007199254740993, "a"], [9007199254740992, "a"]]);
    await staysInMemory(engine, wide, "advanced-filter", { criteria: "k = a", uniqueOnly: true }, "unique with whole numbers a JavaScript number cannot tell apart");
    const dec = await foldTable(engine, [{ name: "d", sql: "DECIMAL(18,3)", type: "float64" }, { name: "k", sql: "VARCHAR", type: "string" }], [[1.5, "a"]]);
    await staysInMemory(engine, dec, "advanced-filter", { criteria: "k = a", uniqueOnly: true }, "unique with long decimals");
    const dates = await foldTable(engine, [{ name: "when", sql: "DATE", type: "datetime" }, { name: "k", sql: "VARCHAR", type: "string" }], [["2024-01-02", "a"], ["2024-01-02", "a"]]);
    await staysInMemory(engine, dates, "advanced-filter", { criteria: "k = a", uniqueOnly: true }, "unique with a date column");
    await staysInMemory(engine, dates, "advanced-filter", { criteria: "when > 2000" }, "a date in order");
    await equalFold(engine, dates, "advanced-filter", { criteria: "when =" }, "a date column tested for empty", { notes: true });
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "INTEGER", type: "int64" }], [[1]]);
    await staysInMemory(engine, reserved, "advanced-filter", { criteria: "_rn = 1" }, "a column called _rn");
  });
});
