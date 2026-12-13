// Opt-in: Conditional column, Remove empty rows and columns, Remove constant columns, Clean column names, Unpivot, Remove errors and Replace errors fold into the recipe's SQL
// (lib/dataHub/transform/foldClean.ts) and give the same table as the steps in memory, on a REAL DuckDB. They also stay in memory where the SQL would not mean the same.
// Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string => (v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));

// Empty cells and empty text, numbers written as text, Yes/No words, a column that never changes, one that is all empty, one of one value and some empty, a row that is empty, and a
// row that is half empty. Column names that clean to the same thing.
const COLUMNS = ["Customer ID", "customerID", "amount", "note", "flag", "same", "gone", "mixed"];
const ROWS: CellValue[][] = [
  ["a1", "x", 10.5, "12", true, 1, null, "Yes"],
  ["a2", null, null, "abc", false, 1, null, "1,200"],
  ["a3", "z", 7, "", null, 1, null, "no"],
  [null, null, null, null, null, 1, null, null],
  ["a5", "", 3.25, " 7 ", true, 1, null, "maybe"],
  ["a6", "w", -2, "1e3", false, 1, null, "TRUE"],
  ["", "", null, "", null, null, null, ""],
  ["a8", "y", 0, "0x10", true, 1, null, "on"],
];

async function table(engine: EngineHandle, rows: CellValue[][] = ROWS): Promise<{ name: string; df: DataFrame }> {
  const name = `cf_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} ("Customer ID" VARCHAR, "customerID" VARCHAR, amount DOUBLE, note VARCHAR, flag BOOLEAN, same INTEGER, gone VARCHAR, mixed VARCHAR)`);
  if (rows.length > 0) await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  const types: ("float64" | "string" | "boolean")[] = ["string", "string", "float64", "string", "boolean", "float64", "string", "string"];
  return { name, df: { rowCount: rows.length, columns: COLUMNS.map((c, i) => ({ name: c, type: types[i], values: rows.map((r) => r[i]) })) } as DataFrame };
}

const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: "s", transformId, enabled: true, params });

async function both(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>) {
  const steps = [step(transformId, params)];
  const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
  const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
  const sql = compiled.sql ? await engine.query(compiled.sql) : null;
  return { compiled, js, sql };
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  return a === b;
};

async function equal(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>, label: string) {
  const { compiled, js, sql } = await both(engine, name, df, transformId, params);
  expect(compiled.blockedAtStepId, label).toBeNull();
  expect(sql, label).not.toBeNull();
  expect(sql!.columns.map((c) => c.name), `${label}: columns`).toEqual(js.columns.map((c) => c.name));
  expect(sql!.rowCount, `${label}: rows`).toBe(js.rowCount);
  js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql!.rows[r][i], v), `${label}: ${c.name} row ${r}: SQL ${String(sql!.rows[r][i])} vs JS ${String(v)}`).toBe(true)));
}

async function stays(engine: EngineHandle, name: string, df: DataFrame, transformId: string, params: Record<string, unknown>, label: string) {
  const { compiled } = await both(engine, name, df, transformId, params);
  expect(compiled.blockedAtStepId, label).toBe("s");
}

describe.skipIf(!DUCKDB_ENABLED)("the cleaning and reshaping tools fold into SQL", { timeout: 240_000 }, () => {
  it("conditional column: every operator, numbers and text for the value, a new column and one that already exists", async () => {
    const engine = await realEngine();
    // Text such as 0x10 is a number to Number() in memory and not to the database's TRY_CAST: a difference Filter rows has too, left out here.
    const { name, df } = await table(engine, ROWS.map((r) => r.map((v) => (v === "0x10" ? "0y10" : v))));
    const operators: [string, string][] = [["eq", "10.5"], ["eq", "x"], ["eq", "12"], ["neq", "1"], ["gt", "3"], ["gte", "7"], ["lt", "0"], ["lte", "3.25"], ["contains", "A"], ["starts_with", "a"], ["ends_with", "6"], ["is_null", ""], ["is_not_null", ""]];
    for (const [operator, value] of operators) {
      for (const column of ["amount", "Customer ID", "note", "flag"]) {
        if (column === "flag" && ["gt", "gte", "lt", "lte"].includes(operator)) continue;
        await equal(engine, name, df, "conditional-column", { outputName: "label", column, operator, value, thenValue: "yes", elseValue: "no" }, `${column} ${operator} ${value}: text`);
        await equal(engine, name, df, "conditional-column", { outputName: "score", column, operator, value, thenValue: "1", elseValue: "0.5" }, `${column} ${operator} ${value}: numbers`);
        await equal(engine, name, df, "conditional-column", { outputName: "score", column, operator, value, thenValue: "1" }, `${column} ${operator} ${value}: no other value`);
      }
    }
    // a true/false cell is the number 1 or 0 to a comparison in memory, and not a number in SQL
    await stays(engine, name, df, "conditional-column", { outputName: "k", column: "flag", operator: "lte", value: "3.25", thenValue: "a", elseValue: "b" }, "true/false against a number");
    // a column that is already there is changed where it stands; "otherwise" left empty keeps what it held
    await equal(engine, name, df, "conditional-column", { outputName: "note", column: "amount", operator: "gt", value: "5", thenValue: "big" }, "text column kept for the rest");
    await equal(engine, name, df, "conditional-column", { outputName: "amount", column: "amount", operator: "lt", value: "0", thenValue: "0" }, "number column kept for the rest");
    await equal(engine, name, df, "conditional-column", { outputName: "same", column: "flag", operator: "eq", value: "true", thenValue: "99", elseValue: "-1" }, "column replaced");
    // text that looks like a number is a number, as in memory
    await equal(engine, name, df, "conditional-column", { outputName: "k", column: "amount", operator: "gt", value: "1", thenValue: "007", elseValue: "1e3" }, "number-looking text");
    // a number in one place and text in the other, or text over a number column, is a column of both in memory
    await stays(engine, name, df, "conditional-column", { outputName: "k", column: "amount", operator: "gt", value: "1", thenValue: "1", elseValue: "no" }, "mixed");
    await stays(engine, name, df, "conditional-column", { outputName: "amount", column: "amount", operator: "gt", value: "1", thenValue: "big" }, "text into a number column");
    await stays(engine, name, df, "conditional-column", { outputName: "note", column: "amount", operator: "gt", value: "1", thenValue: "5" }, "a number into a text column");
    await engine.close();
  });

  it("remove empty rows and columns: all three directions, thresholds, and only whole empties by default", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const direction of ["rows", "columns", "both"]) {
      for (const threshold of [1, 0.9, 0.5, 0.4, 0.25, 0.1, 0.01]) {
        const { compiled, js } = await both(engine, name, df, "drop-empty-records", { direction, threshold });
        // a threshold that takes every column leaves a table with no columns, which a SELECT cannot be
        if (compiled.blockedAtStepId) expect(js.columns.length, `${direction} ${threshold}`).toBe(0);
        else await equal(engine, name, df, "drop-empty-records", { direction, threshold }, `${direction} ${threshold}`);
      }
      await equal(engine, name, df, "drop-empty-records", { direction }, `${direction}, default threshold`);
    }
    // every column empty on the way: nothing to select
    const empty = await table(engine, [[null, null, null, null, null, null, null, null], ["", "", null, "", null, null, null, ""]]);
    await stays(engine, empty.name, empty.df, "drop-empty-records", { direction: "columns", threshold: 1 }, "no column would be left");
    await stays(engine, name, df, "drop-empty-records", { direction: "rows", threshold: 0 }, "an invalid threshold");
    await engine.close();
  });

  it("remove constant columns: the ones that never change, empty ones, ignored ones, and a table too short to tell", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await equal(engine, name, df, "drop-constant-columns", {}, "defaults");
    await equal(engine, name, df, "drop-constant-columns", { ignoreColumns: ["same", "gone"] }, "ignoring two");
    const one = await table(engine, [ROWS[0]]);
    await equal(engine, one.name, one.df, "drop-constant-columns", {}, "one row: nothing is judged");
    const none = await table(engine, []);
    await equal(engine, none.name, none.df, "drop-constant-columns", {}, "no rows");
    // two values that differ only in case or padding are different values
    const near = await table(engine, [["a", "x", 1, "A", true, 1, null, "p"], ["a", "x", 1, "a", true, 1, null, "p "], ["a", "x", 1, null, true, 1, null, "p"]]);
    await equal(engine, near.name, near.df, "drop-constant-columns", {}, "near-equal text");
    await engine.close();
  });

  it("clean column names: the three styles, names that clean to the same thing, and names with symbols", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const style of ["snake_case", "camelCase", "lowercase"]) await equal(engine, name, df, "sanitize-column-names", { style }, style);
    await equal(engine, name, df, "sanitize-column-names", {}, "default style");
    const odd = `cf_${Math.random().toString(36).slice(2)}`;
    await engine.query(`CREATE TABLE ${odd} ("Total Charges ($)" INTEGER, "total_charges" INTEGER, "HTTPServer" INTEGER, "  " INTEGER, "été–naïve" INTEGER, "col" INTEGER, "col_2" INTEGER)`);
    await engine.query(`INSERT INTO ${odd} VALUES (1, 2, 3, 4, 5, 6, 7), (8, 9, 10, 11, 12, 13, 14)`);
    const oddDf = { rowCount: 2, columns: ["Total Charges ($)", "total_charges", "HTTPServer", "  ", "été–naïve", "col", "col_2"].map((c, i) => ({ name: c, type: "float64", values: [i + 1, i + 8] })) } as DataFrame;
    for (const style of ["snake_case", "camelCase", "lowercase"]) await equal(engine, odd, oddDf, "sanitize-column-names", { style }, `odd names, ${style}`);
    await engine.close();
  });

  it("unpivot: the chosen columns, all the others, names in use, and kinds that cannot share a column", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await equal(engine, name, df, "melt", { idColumns: ["Customer ID"], valueColumns: ["amount", "same"] }, "two numbers");
    await equal(engine, name, df, "melt", { idColumns: ["Customer ID", "flag"], valueColumns: ["note", "mixed", "gone"], varName: "field", valueName: "text" }, "text columns, named");
    await equal(engine, name, df, "melt", { idColumns: [], valueColumns: ["amount", "same"] }, "no ids");
    await equal(engine, name, df, "melt", { idColumns: ["Customer ID", "amount", "flag", "same", "customerID"] }, "every other column turns into rows (all text)");
    await stays(engine, name, df, "melt", { idColumns: ["Customer ID", "customerID", "note", "mixed", "gone"] }, "every other column turns into rows: a number, a flag and a count are different kinds");
    await equal(engine, name, df, "melt", { idColumns: ["Customer ID"], valueColumns: ["flag"], varName: "Customer ID", valueName: "Customer ID" }, "new names that are in use");
    await equal(engine, name, df, "melt", { idColumns: ["Customer ID"], valueColumns: ["note", "Customer ID"] }, "in both lists");
    await equal(engine, name, df, "melt", { idColumns: ["flag"], valueColumns: ["nope"] }, "a column that is not there");
    const rn = await table(engine);
    await engine.query(`ALTER TABLE ${rn.name} RENAME COLUMN "gone" TO "_rn"`);
    const renamed = { ...rn.df, columns: rn.df.columns.map((c) => (c.name === "gone" ? { ...c, name: "_rn" } : c)) } as DataFrame;
    await equal(engine, rn.name, renamed, "melt", { idColumns: ["_rn"], valueColumns: ["amount", "same"], varName: "_rn1" }, "a column already called _rn");
    await stays(engine, name, df, "melt", { idColumns: ["Customer ID"], valueColumns: ["amount", "note"] }, "numbers and text");
    await stays(engine, name, df, "melt", { idColumns: ["Customer ID"], valueColumns: ["amount", "flag"] }, "numbers and true/false");
    await engine.close();
  });

  it("remove errors and replace errors: numbers and yes/no cells, several columns, replacement values", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    for (const as of ["number", "boolean"]) {
      await equal(engine, name, df, "remove-errors", { columns: ["note"], as }, `remove, note, ${as}`);
      await equal(engine, name, df, "remove-errors", { columns: ["note", "mixed", "amount", "flag", "nope"], as }, `remove, several, ${as}`);
      for (const replaceWith of ["", "0", "-1.5", "true", "false", "N/A", " yes "]) {
        for (const columns of [["note"], ["mixed"], ["amount"], ["flag"], ["note", "mixed", "amount", "flag"]]) {
          const { compiled, js, sql } = await both(engine, name, df, "replace-errors", { columns, as, replaceWith });
          // a value that does not fit the column's kind is a column of both kinds in memory, which SQL cannot hold: it stays there
          if (compiled.blockedAtStepId) continue;
          expect(sql!.columns.map((c) => c.name), `replace ${columns} ${as} ${replaceWith}`).toEqual(js.columns.map((c) => c.name));
          js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql!.rows[r][i], v), `replace ${columns.join("+")} ${as} with "${replaceWith}": ${c.name} row ${r}: SQL ${String(sql!.rows[r][i])} vs JS ${String(v)}`).toBe(true)));
        }
      }
    }
    // the folds that must happen
    await equal(engine, name, df, "replace-errors", { columns: ["note"], as: "number", replaceWith: "" }, "empty note errors");
    await equal(engine, name, df, "replace-errors", { columns: ["note"], as: "number", replaceWith: "N/A" }, "text over text");
    await equal(engine, name, df, "replace-errors", { columns: ["amount", "same"], as: "boolean", replaceWith: "" }, "numbers read as yes/no, emptied");
    await stays(engine, name, df, "replace-errors", { columns: ["amount", "same"], as: "boolean", replaceWith: "true" }, "true into a column of numbers");
    // a date is read by rules a database does not share
    await stays(engine, name, df, "remove-errors", { columns: ["note"], as: "date" }, "dates, remove");
    await stays(engine, name, df, "replace-errors", { columns: ["note"], as: "date", replaceWith: "" }, "dates, replace");
    await engine.close();
  });

  it("the tools whose result is not plain rows stay in memory", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    await stays(engine, name, df, "pivot", { indexColumn: ["Customer ID"], pivotColumn: ["customerID"], valueColumn: ["amount"], aggFn: "sum" }, "pivot");
    await stays(engine, name, df, "transpose", {}, "transpose");
    // Promote header folds as a report fold (D-61): wholeTableFold.live.test.ts holds it to the step in memory
    await stays(engine, name, df, "regex-extract", { column: "note", pattern: "\\d+", resultColumnName: "n" }, "regex extract");
    // the checks (assert not null, range, unique) are folded now: checksFold.live.test.ts holds them to the steps in memory
    // a true/false cell is 1 or 0 to a comparison in memory and text to the database
    await stays(engine, name, df, "filter-rows", { conditions: [{ column: "flag", operator: "gt", value: "0" }], logic: "AND" }, "filter true/false against a number");
    await engine.close();
  });
});
