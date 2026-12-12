// Opt-in: Correct P-values, Sessionize, Lorenz Curve and Correlation Matrix fold into SQL (lib/dataHub/transform/foldStats.ts) and give the table and the notes of the steps in memory, on a REAL
// DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { equalFold, foldTable, staysInMemory, type ColumnSpec } from "../helpers/foldParity";
import type { CellValue } from "../../lib/ml/preprocessing/types";

const COLUMNS: ColumnSpec[] = [
  { name: "id", sql: "INTEGER", type: "int64" },
  { name: "p", sql: "DOUBLE", type: "float64" },
  { name: "q", sql: "DECIMAL(10,4)", type: "float64" },
  { name: "who", sql: "VARCHAR", type: "string" },
  { name: "n", sql: "INTEGER", type: "int64" },
  { name: "at", sql: "TIMESTAMP", type: "datetime" },
  { name: "secs", sql: "DOUBLE", type: "float64" },
  { name: "amt", sql: "DOUBLE", type: "float64" },
  { name: "a", sql: "DOUBLE", type: "float64" },
  { name: "b", sql: "DOUBLE", type: "float64" },
  { name: "c", sql: "DOUBLE", type: "float64" },
  { name: "flat", sql: "DOUBLE", type: "float64" },
  { name: "tag", sql: "VARCHAR", type: "string" },
];
const WHO = ["ann", "bob", null, "ann", "cy", "bob", "ann", ""];
const rows = (n: number): CellValue[][] =>
  Array.from({ length: n }, (_, i) => {
    const minute = (i * 37) % 200;
    const stamp = `2024-03-0${1 + (i % 3)} ${String(8 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:${String((i * 13) % 60).padStart(2, "0")}`;
    return [
      i,
      i % 9 === 4 ? null : [0.001, 0.01, 0.02, 0.04, 0.05, 0.2, 0.5, 0.9, 0.03, 0.03, 0.8][i % 11],
      i % 8 === 5 ? null : ((i * 7) % 20) / 100,
      WHO[i % WHO.length],
      (i * 5) % 11,
      i % 17 === 3 ? null : stamp,
      i % 15 === 6 ? null : (i * 211) % 5000,
      i % 12 === 4 ? null : [0, 1, 2, 2, 5, 9, 14, 40, 100, 3, 3, 7][i % 12],
      i % 7 === 2 ? null : Math.sin(i) * 10,
      i % 6 === 1 ? null : i * 1.5 + (i % 4),
      i % 10 === 3 ? null : 50 - i + Math.cos(i * 3) * 5,
      3,
      "x",
    ];
  });

describe.skipIf(!DUCKDB_ENABLED)("the statistics steps fold into SQL", { timeout: 360_000 }, () => {
  it("correct p-values: every correction, empty cells, ties, one value, none", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows(40));
    const one = await foldTable(engine, COLUMNS, rows(40).map((r, i) => (i === 0 ? r : [r[0], null, ...r.slice(2)])));
    const none = await foldTable(engine, COLUMNS, rows(5).map((r) => [r[0], null, ...r.slice(2)]));
    for (const [name, table] of Object.entries({ t, one, none })) {
      for (const method of ["bonferroni", "holm", "benjamini-hochberg", "benjamini-yekutieli"]) {
        await equalFold(engine, table, "adjust-p-values", { pColumn: "p", method, alpha: 0.05 }, `${name} ${method}`, { notes: true });
        await equalFold(engine, table, "adjust-p-values", { pColumn: ["q"], method, alpha: 0.2 }, `${name} ${method} decimals`, { notes: true });
      }
      await equalFold(engine, table, "adjust-p-values", { pColumn: "p" }, `${name} the defaults`, { notes: true });
    }
    await staysInMemory(engine, t, "adjust-p-values", { pColumn: "tag" }, "text");
    await staysInMemory(engine, t, "adjust-p-values", { pColumn: "p", method: "sidak" }, "another method");
    await staysInMemory(engine, t, "adjust-p-values", { pColumn: "nope" }, "a column that is not there");
  });

  it("sessionize: users, no users, gaps in each unit, a moment or a number of seconds, empty times", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows(60));
    for (const unit of ["seconds", "minutes", "hours"]) {
      for (const gap of [1, 30, 90]) {
        await equalFold(engine, t, "sessionize", { userColumns: ["who"], timeColumn: ["at"], gap, unit }, `moments by who ${unit} ${gap}`, { notes: true });
        await equalFold(engine, t, "sessionize", { userColumns: [], timeColumn: ["secs"], gap, unit }, `numbers, one stream ${unit} ${gap}`, { notes: true });
      }
    }
    await equalFold(engine, t, "sessionize", { userColumns: ["who", "n"], timeColumn: ["at"], gap: 45, sessionColumn: "s" }, "two users columns, a name", { notes: true });
    await equalFold(engine, t, "sessionize", { timeColumn: ["secs"] }, "the defaults", { notes: true });
    await staysInMemory(engine, t, "sessionize", { timeColumn: ["tag"] }, "a time of text");
    await staysInMemory(engine, t, "sessionize", { timeColumn: ["at"], gap: 0 }, "a gap of 0");
    await staysInMemory(engine, t, "sessionize", { timeColumn: ["at"], userColumns: ["nope"] }, "a user column that is not there");
    await staysInMemory(engine, t, "sessionize", { timeColumn: ["at"], sessionColumn: "id" }, "a name that is taken");
    await staysInMemory(engine, t, "sessionize", { timeColumn: ["at"], userColumns: ["p"] }, "a decimal as a user");
  });

  it("lorenz curve: the curve and the summary, with a total of 0 and with empty cells", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS, rows(50));
    const zero = await foldTable(engine, COLUMNS, rows(7).map((r) => [...r.slice(0, 7), 0, ...r.slice(8)]));
    const negative = await foldTable(engine, COLUMNS, rows(7).map((r) => [...r.slice(0, 7), -1, ...r.slice(8)]));
    for (const [name, table] of Object.entries({ t, zero })) {
      for (const output of ["curve", "summary"]) {
        await equalFold(engine, table, "lorenz-curve", { valueColumn: ["amt"], output }, `${name} ${output}`, { notes: true });
        await equalFold(engine, table, "lorenz-curve", { valueColumn: "secs", output }, `${name} ${output} secs`, { notes: true });
      }
    }
    await staysInMemory(engine, negative, "lorenz-curve", { valueColumn: ["amt"] }, "amounts below 0");
    await staysInMemory(engine, t, "lorenz-curve", { valueColumn: ["tag"] }, "text");
    await staysInMemory(engine, t, "lorenz-curve", { valueColumn: ["nope"] }, "a column that is not there");
  });

  it("correlation matrix: Pearson over chosen or every number column", async () => {
    const engine = await realEngine();
    const t = await foldTable(engine, COLUMNS.slice(0, 1).concat(COLUMNS.slice(8, 12)), rows(60).map((r) => [r[0], ...r.slice(8, 12)]));
    const all = await foldTable(engine, COLUMNS, rows(60));
    await equalFold(engine, t, "correlation-matrix", {}, "every number column", { notes: true });
    await equalFold(engine, t, "correlation-matrix", { columns: ["a", "b", "c"] }, "chosen", { notes: true });
    await equalFold(engine, t, "correlation-matrix", { columns: ["a", "flat"], method: "pearson", layout: "matrix" }, "a column that does not vary", { notes: true });
    await equalFold(engine, all, "correlation-matrix", { columns: ["p", "q", "a", "amt"] }, "decimals and whole numbers", { notes: true });
    const few = await foldTable(engine, COLUMNS.slice(8, 11), rows(2).map((r) => r.slice(8, 11)));
    await equalFold(engine, few, "correlation-matrix", {}, "two rows", { notes: true });
    await equalFold(engine, all, "correlation-matrix", {}, "text that cannot be numbers is left out", { notes: true });
    const numbersAsText = await foldTable(engine, COLUMNS.slice(8, 10).concat([{ name: "t", sql: "VARCHAR", type: "string" }]), rows(30).map((r, i) => [r[8], r[9], i % 4 === 0 ? null : String((i * 7) % 11)]));
    await staysInMemory(engine, numbersAsText, "correlation-matrix", {}, "text that might be numbers");
    const flags = await foldTable(engine, COLUMNS.slice(8, 10).concat([{ name: "f", sql: "BOOLEAN", type: "boolean" }]), rows(30).map((r, i) => [r[8], r[9], i % 2 === 0]));
    await staysInMemory(engine, flags, "correlation-matrix", {}, "a true / false column");
    await staysInMemory(engine, t, "correlation-matrix", { method: "spearman" }, "spearman");
    await staysInMemory(engine, t, "correlation-matrix", { layout: "pairs" }, "pairs");
    await staysInMemory(engine, t, "correlation-matrix", { columns: ["a"] }, "one column");
  });
});
