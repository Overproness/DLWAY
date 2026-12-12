// Opt-in: IP Address Conversion folds into SQL (lib/dataHub/transform/foldSpecial.ts) and gives the table and the note of the step in memory on a REAL DuckDB, for the cells it can read the way
// JavaScript does, and stays in memory when the column holds a cell that JavaScript's Number() and parseInt() might read differently ("0x10", "1e1", "", "12abc"). Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const text = (values: CellValue[]) => values.map((v, i) => [i + 1, v, `row${i}`] as CellValue[]);
const textColumns = [{ name: "id", sql: "INTEGER", type: "int64" as const }, { name: "ip", sql: "VARCHAR", type: "string" as const }, { name: "tag", sql: "VARCHAR", type: "string" as const }];

describe.skipIf(!DUCKDB_ENABLED)("ip address conversion folds into SQL", { timeout: 300_000 }, () => {
  it("turns addresses into numbers: plain ones, ones with spaces and leading zeros, out of range and not addresses at all", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, textColumns, text([
      "192.168.1.10", "10.0.0.1", "0.0.0.0", "255.255.255.255", "  8.8.8.8 ", "1.2.3.4", "010.001.2.3", "127.0.0.1", "128.0.0.0", "200.100.50.25", " 1 . 2 . 3 . 4 ",
      "256.1.1.1", "1.2.3.999", "1.2.3", "1.2.3.4.5", "", "abc", "N/A", null, "no dots at all", "1,2,3,4", "1.2.3.4\t", "999999999999999.1.1.1", "7.7.7.7", ".", "..",
    ]));
    for (const params of [
      { column: "ip", direction: "to-int" },
      { column: "ip" },
      { column: "ip", direction: "to-int", newColumnName: "as_number" },
      { column: "ip", direction: "to-int", newColumnName: "" },
    ]) await equalFold(engine, t, "ip-convert", params, JSON.stringify(params), { notes: true });
  });

  it("turns numbers into addresses: signs, spaces, past 32 bits and below zero, and text that is not a number", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, textColumns, text([
      "3232235786", "0", "4294967295", "4294967296", "4294967297", "-1", "-4294967296", "  42  ", "+5", "007", "16909060", "900719925474099", "-0", "999999999999999", null, "", "abc", "N/A", ".5", "(5)", "#12",
    ]));
    for (const params of [
      { column: "ip", direction: "to-string" },
      { column: "ip", direction: "to-string", newColumnName: "address" },
    ]) await equalFold(engine, t, "ip-convert", params, JSON.stringify(params), { notes: true });
    const whole = await foldTable(engine, [{ name: "n", sql: "BIGINT", type: "int64" }, { name: "k", sql: "INTEGER", type: "int64" }], [[0, 1], [1, 2], [16909060, -1], [4294967295, 0], [4294967296, 7], [-1, 16909060], [9007199254740991, null], [null, 5]]);
    await equalFold(engine, whole, "ip-convert", { column: "n", direction: "to-string" }, "a BIGINT column", { notes: true });
    await equalFold(engine, whole, "ip-convert", { column: "k", direction: "to-string", newColumnName: "address" }, "an INTEGER column", { notes: true });
  });

  it("stays in memory where JavaScript might read a cell differently", async () => {
    const engine = await realEngine();
    // addresses written the way Number() accepts and a plain parser would not
    for (const cell of ["0x10.1.1.1", "1..2.3", "1e1.2.3.4", "-1.2.3.4", "1.2.3.+4", "١.2.3.4", "1.2.3. 4", "1.2. .4", "1.2.3.4e0", "...", "1.2.3.", ".1.2.3"]) {
      const t = await foldTable(engine, textColumns, text(["1.2.3.4", cell]));
      await staysInMemory(engine, t, "ip-convert", { column: "ip", direction: "to-int" }, `to-int, ${JSON.stringify(cell)}`);
    }
    // numbers that parseInt reads in part, or reads past a space it knows and a plain pattern does not
    for (const cell of ["12abc", "1e3", "0x10", "-", "+", "+x", "3.7", " 7", "1 2", "12345678901234567890", "9007199254740993", "9999999999999999", "-1234567890123456"]) {
      const t = await foldTable(engine, textColumns, text(["12", cell]));
      await staysInMemory(engine, t, "ip-convert", { column: "ip", direction: "to-string" }, `to-string, ${JSON.stringify(cell)}`);
    }
  });

  it("stays in memory for a column, a direction or a name it would not mean the same for", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, textColumns, text(["1.2.3.4"]));
    await staysInMemory(engine, t, "ip-convert", { column: "missing", direction: "to-int" }, "a column that is not there");
    await staysInMemory(engine, t, "ip-convert", { column: "ip", direction: "sideways" }, "a direction that is neither (the step reads it as to-string)");
    await staysInMemory(engine, t, "ip-convert", { column: "ip", direction: "to-int", newColumnName: "tag" }, "a new column with a column's name");
    const numbers = await foldTable(engine, [{ name: "n", sql: "INTEGER", type: "int64" }, { name: "x", sql: "DOUBLE", type: "float64" }, { name: "d", sql: "DECIMAL(10,2)", type: "float64" }], [[1, 1.5, 2.25], [2, 2, 3]]);
    await staysInMemory(engine, numbers, "ip-convert", { column: "n", direction: "to-int" }, "to-int on a whole-number column");
    await staysInMemory(engine, numbers, "ip-convert", { column: "x", direction: "to-string" }, "to-string on a decimal column");
    await staysInMemory(engine, numbers, "ip-convert", { column: "d", direction: "to-string" }, "to-string on a fixed-point column");
    const big = await foldTable(engine, [{ name: "n", sql: "BIGINT", type: "int64" }], [[1], [9007199254740993]]);
    await staysInMemory(engine, big, "ip-convert", { column: "n", direction: "to-string" }, "a number a JavaScript number cannot hold");
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "INTEGER", type: "int64" }, { name: "ip", sql: "VARCHAR", type: "string" }], [[1, "1.2.3.4"]]);
    await staysInMemory(engine, reserved, "ip-convert", { column: "ip", direction: "to-int" }, "a column called _rn");
  });
});
