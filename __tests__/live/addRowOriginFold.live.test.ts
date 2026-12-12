// Opt-in: Add the source file and line of each row folds into SQL (lib/dataHub/transform/foldWrangle.ts) and gives the table and the note of the step in memory on a REAL DuckDB: the file column
// (empty text: empty cells), the line column counting on from the first line, a column of either name that is there replaced and the new ones put last. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const columns = [
  { name: "id", sql: "INTEGER", type: "int64" as const },
  { name: "name", sql: "VARCHAR", type: "string" as const },
  { name: "_source_line", sql: "DOUBLE", type: "float64" as const },
  { name: "when", sql: "DATE", type: "datetime" as const },
];
const rows: CellValue[][] = [
  [10, "a", 1.5, "2024-01-05"],
  [11, null, null, null],
  [12, "it's", 3, "2024-02-29"],
  [10, "a", 1.5, "2024-01-05"],
];

describe.skipIf(!DUCKDB_ENABLED)("add the source file and line folds into SQL", { timeout: 300_000 }, () => {
  it("adds the two columns, with the names, the file and the first line the person chose", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      {},
      { source: "data.csv" },
      { source: "  a file with 'quotes' and \"more\"  " },
      { source: "data.csv", firstLine: 1 },
      { source: "data.csv", firstLine: 0 },
      { source: "data.csv", firstLine: -5 },
      { source: "x", fileColumn: "file", lineColumn: "row", firstLine: 7 },
      { source: "x", fileColumn: "", lineColumn: "row" },
      { source: "x", fileColumn: "file", lineColumn: "" },
      { source: "x", fileColumn: "  file  ", lineColumn: "  row  " },
      { source: "x", fileColumn: "id" },
      { source: "x", fileColumn: "name", lineColumn: "id" },
      { source: "x", firstLine: "5" },
      { source: "x", firstLine: undefined },
    ]) await equalFold(engine, t, "add-row-origin", params, JSON.stringify(params), { notes: true });
  });

  it("works on a table of no rows and on a bigger one", async () => {
    const engine = await realEngine();
    await equalFold(engine, await foldTable(engine, columns, []), "add-row-origin", { source: "empty.csv" }, "no rows", { notes: true });
    const many: CellValue[][] = Array.from({ length: 2500 }, (_, i) => [i, `n${i % 7}`, i / 4, null]);
    await equalFold(engine, await foldTable(engine, columns, many), "add-row-origin", { source: "big.csv", firstLine: 2 }, "2500 rows", { notes: true });
  });

  it("stays in memory for a line the step would not number whole, for two columns of one name and for no column at all", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    await staysInMemory(engine, t, "add-row-origin", { source: "x", firstLine: 1.5 }, "a first line with a fraction");
    await staysInMemory(engine, t, "add-row-origin", { source: "x", firstLine: Number.NaN }, "a first line that is NaN");
    await staysInMemory(engine, t, "add-row-origin", { source: "x", firstLine: 1e15 }, "a first line past what a number holds exactly");
    await staysInMemory(engine, t, "add-row-origin", { source: "x", fileColumn: "same", lineColumn: "same" }, "both named the same");
    await staysInMemory(engine, t, "add-row-origin", { source: "x", fileColumn: "", lineColumn: "" }, "neither named");
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "INTEGER", type: "int64" as const }], [[1], [2]]);
    await staysInMemory(engine, reserved, "add-row-origin", { source: "x" }, "a column called _rn");
  });
});
