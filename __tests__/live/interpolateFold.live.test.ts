// Opt-in: Interpolation (linear and quadratic, edges carried on or left empty) folds into SQL (lib/dataHub/transform/foldSeries.ts) and gives the table of the step in memory on a REAL
// DuckDB, cell for cell: the two known numbers nearest by row distance (not the ones either side), a tie going to the earlier row, the step's own arithmetic. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const NAN = Number.NaN;
const columns: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "a", sql: "DOUBLE", type: "float64" },
  { name: "b", sql: "DOUBLE", type: "float64" },
  { name: "f", sql: "FLOAT", type: "float64" },
  { name: "tag", sql: "VARCHAR", type: "string" },
];
// a: gaps at the start, in runs of one, two and five, beside one known number and beside two, and at the end
const A = [null, null, 1.5, null, 4, 5.25, null, null, 9, null, null, null, null, null, 30, 31, null, 33, 100, null, null];
// b: one known number in the whole column
const B = [null, null, null, null, 7.5, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];
const F = [0.5, null, 2.25, null, null, 8, null, 10.5, 12, null, null, 20, null, 3, null, null, null, -4, 0, null, 6];
const rows: CellValue[][] = A.map((a, i) => [i + 1, a, B[i], F[i], `t${i}`]);

describe.skipIf(!DUCKDB_ENABLED)("interpolation folds into SQL", { timeout: 300_000 }, () => {
  it("fills a gap from the two known numbers nearest to it, linear, whichever side they are on", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      { method: "linear" },
      { method: "linear", edges: "extrapolate" },
      { method: "linear", edges: "empty" },
      { method: "linear", columns: ["a"] },
      { method: "linear", columns: ["a", "f"], edges: "empty" },
      { method: "linear", columns: ["b"] },
      {},
    ]) await equalFold(engine, t, "interpolate-numeric", params, JSON.stringify(params));
  });

  it("fills from the three nearest, quadratic, with the curve through them", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    for (const params of [
      { method: "quadratic" },
      { method: "quadratic", edges: "empty" },
      { method: "quadratic", columns: ["a"] },
      { method: "quadratic", columns: ["f", "b"], edges: "empty" },
      { method: "quadratic", columns: ["b"] },
    ]) await equalFold(engine, t, "interpolate-numeric", params, JSON.stringify(params));
  });

  it("takes both known numbers from one side when they are the nearest, and the earlier row on a tie", async () => {
    const engine = await realEngine();
    // known at rows 1, 2 and 7: the gap at row 3 is nearest to 2 and 1 (distance 1, 2) before 7 (4); the gap at row 5 is 3 from row 2 and 2 from row 7; the gap at row 4 is 2 from row 2 and 3 from 7
    const v: (number | null)[] = [10, 20, null, null, null, null, 70, null, null, null, null, null, null, null, 150];
    const tie: (number | null)[] = [null, 1, null, 5, null, null, null, 9, null, 13];
    // a tie for second place: the gap at row 4 is 1 from row 3, and 3 from both row 1 and row 7, so the step takes row 1 (the earlier) and row 3, not row 3 and row 7
    const second: (number | null)[] = [5, null, 7, null, null, null, 20];
    // a tie for third place, for the quadratic: 1, 2 and 4 from the left, 4 from the right
    const third: (number | null)[] = [2, 3, null, 8, null, null, null, 6, 7];
    for (const [name, values] of [["one-sided", v], ["tie", tie], ["tie for second", second], ["tie for third", third]] as const) {
      const t = await foldTable(engine, [{ name: "id", sql: "INTEGER", type: "int64" }, { name: "x", sql: "DOUBLE", type: "float64" }], values.map((x, i) => [i + 1, x]));
      for (const method of ["linear", "quadratic"]) for (const edges of ["extrapolate", "empty"]) await equalFold(engine, t, "interpolate-numeric", { method, edges }, `${name} ${method} ${edges}`);
    }
  });

  it("agrees on columns of every shape: nothing to fill, one known number, none, two, three", async () => {
    const engine = await realEngine();
    const shapes: (number | null)[][] = [
      [1, 2, 3, 4], // nothing to fill
      [null, null, null], // no known number
      [null, 5, null], // one
      [null, 5, null, 9, null], // two
      [null, 5, null, 9, null, 14, null, null], // three
      [3], [null], [null, 1],
    ];
    for (const [k, shape] of shapes.entries()) {
      const t = await foldTable(engine, [{ name: "x", sql: "DOUBLE", type: "float64" }], shape.map((x) => [x]));
      for (const method of ["linear", "quadratic"]) for (const edges of ["extrapolate", "empty"]) await equalFold(engine, t, "interpolate-numeric", { method, edges }, `shape ${k} ${method} ${edges}`);
    }
  });

  it("agrees on a few hundred columns of random gaps", async () => {
    const engine = await realEngine();
    let seed = 20261211;
    const next = () => (seed = (Math.imul(1103515245, seed) + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let round = 0; round < 12; round++) {
      const n = 3 + Math.floor(next() * 60);
      const sparse = next() * 0.9;
      const cols: ColumnSpec[] = ["u", "v", "w"].map((name) => ({ name, sql: "DOUBLE", type: "float64" as const }));
      const data: CellValue[][] = Array.from({ length: n }, () => cols.map(() => (next() < sparse ? null : Math.round((next() - 0.5) * 1e5) / 100)));
      const t = await foldTable(engine, cols, data);
      for (const method of ["linear", "quadratic"]) for (const edges of ["extrapolate", "empty"]) await equalFold(engine, t, "interpolate-numeric", { method, edges }, `round ${round} (${n} rows, ${sparse.toFixed(2)} empty) ${method} ${edges}`);
    }
  });

  it("leaves whole-number columns that have no empty cell as they are, and fills the decimal ones", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, [{ name: "k", sql: "INTEGER", type: "int64" }, { name: "big", sql: "BIGINT", type: "int64" }, { name: "x", sql: "DOUBLE", type: "float64" }], [[1, 10, 1], [2, 20, null], [3, 30, null], [4, 40, 8]]);
    await equalFold(engine, t, "interpolate-numeric", { method: "linear" }, "whole-number columns without gaps");
    await equalFold(engine, t, "interpolate-numeric", { method: "quadratic", columns: ["k", "x"] }, "named whole-number column without gaps");
  });

  it("stays in memory where the SQL would not be the step's table", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, columns, rows);
    // a whole-number column with an empty cell takes a fraction in memory; SQL could not hold it
    const withGap = await foldTable(engine, [{ name: "k", sql: "INTEGER", type: "int64" }, { name: "x", sql: "DOUBLE", type: "float64" }], [[1, 1], [null, 2], [3, 3]]);
    await staysInMemory(engine, withGap, "interpolate-numeric", { method: "linear" }, "an empty whole-number cell");
    const decimal = await foldTable(engine, [{ name: "p", sql: "DECIMAL(10,2)", type: "float64" }], [[1.5], [null], [3.25]]);
    await staysInMemory(engine, decimal, "interpolate-numeric", { method: "linear" }, "an empty fixed-point cell");
    // a column that is not a number column is named
    await staysInMemory(engine, t, "interpolate-numeric", { method: "linear", columns: ["tag"] }, "a text column named");
    // NaN and an infinity are numbers there, and carry through the sums
    const odd = await foldTable(engine, [{ name: "x", sql: "DOUBLE", type: "float64" }], [[1], [null], [NAN], [4]]);
    await staysInMemory(engine, odd, "interpolate-numeric", { method: "linear" }, "NaN in a column");
    const inf = await foldTable(engine, [{ name: "x", sql: "DOUBLE", type: "float64" }], [[1], [null], [Infinity], [4]]);
    await staysInMemory(engine, inf, "interpolate-numeric", { method: "quadratic" }, "an infinity in a column");
    // a column of the name the fold keeps for itself
    const reserved = await foldTable(engine, [{ name: "_rn", sql: "INTEGER", type: "int64" }, { name: "x", sql: "DOUBLE", type: "float64" }], [[1, 1], [2, null], [3, 3]]);
    await staysInMemory(engine, reserved, "interpolate-numeric", { method: "linear" }, "a column called _rn");
  });
});
