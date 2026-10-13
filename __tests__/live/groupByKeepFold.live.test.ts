// Opt-in: Group by with "keep every row" folds into the recipe's SQL as windows over the group, and gives the same table as the step in memory, on a REAL DuckDB; and it stays in
// memory when a window would not mean the same (a result of a text column that the step does not add up). Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string => (v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));

// A table where groups hold empty cells, a group that is all empty, a group of one, a NULL group key, a repeated value and decimals.
const ROWS: CellValue[][] = [
  ["a", 1, 10.5, "x", true],
  ["a", 2, null, "y", false],
  ["b", 3, 4, null, true],
  [null, 4, 7.25, "z", null],
  ["a", 5, 2, "x", true],
  ["b", 6, null, "y", false],
  ["c", 7, null, null, null],
  ["d", 8, 3, "w", true],
  [null, 9, 1.5, "z", false],
  ["a", 2, 8, "y", true],
];

async function table(engine: EngineHandle): Promise<{ name: string; df: DataFrame }> {
  const name = `gk_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} (grp VARCHAR, n INTEGER, qty DOUBLE, tag VARCHAR, flag BOOLEAN)`);
  await engine.query(`INSERT INTO ${name} VALUES ${ROWS.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  const col = (i: number, field: string, type: "float64" | "string" | "boolean") => ({ name: field, type, values: ROWS.map((r) => r[i]) });
  return { name, df: { rowCount: ROWS.length, columns: [col(0, "grp", "string"), col(1, "n", "float64"), col(2, "qty", "float64"), col(3, "tag", "string"), col(4, "flag", "boolean")] } as DataFrame };
}

const step = (params: Record<string, unknown>): PipelineStep => ({ id: "g", transformId: "aggregate-group-by", enabled: true, params });
const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });

async function both(engine: EngineHandle, name: string, df: DataFrame, params: Record<string, unknown>) {
  const steps = [step(params)];
  const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
  const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
  const sql = compiled.sql ? await engine.query(compiled.sql) : null;
  return { compiled, js, sql };
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") return Math.abs(Number(a) - Number(b)) <= 1e-9 * Math.max(1, Math.abs(Number(a)));
  return a === b;
};

describe.skipIf(!DUCKDB_ENABLED)("Group by with every row kept folds into SQL", { timeout: 180_000 }, () => {
  const FUNCTIONS = ["count", "count_distinct", "sum", "avg", "min", "max", "median", "std_dev", "first", "last"];

  it("gives the same table for every function over a numeric column, and for the counts and first / last of text and true/false columns", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const cases: { column: string; functions: string[] }[] = [
      { column: "qty", functions: FUNCTIONS },
      { column: "n", functions: FUNCTIONS },
      { column: "tag", functions: ["count", "count_distinct", "first", "last"] },
      { column: "flag", functions: ["count", "count_distinct", "first", "last"] },
    ];
    for (const { column, functions } of cases) {
      for (const fn of functions) {
        for (const groupBy of [["grp"], ["grp", "flag"], ["flag"]]) {
          const label = `${fn} of ${column} by ${groupBy.join(", ")}`;
          const { compiled, js, sql } = await both(engine, name, df, { groupByColumns: groupBy, aggregations: [{ column, function: fn, outputName: "out" }], keepAllRows: true });
          expect(compiled.blockedAtStepId, label).toBeNull();
          expect(sql, label).not.toBeNull();
          expect(sql!.columns.map((c) => c.name), label).toEqual(js.columns.map((c) => c.name));
          expect(sql!.rowCount, label).toBe(ROWS.length);
          js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql!.rows[r][i], v), `${label}: ${c.name} row ${r}: SQL ${String(sql!.rows[r][i])} vs JS ${String(v)}`).toBe(true)));
        }
      }
    }
  });

  it("several results at once keep the row order, and a result named like a column replaces it and goes last", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const params = {
      groupByColumns: ["grp"],
      aggregations: [
        { column: "qty", function: "sum", outputName: "total" },
        { column: "qty", function: "avg", outputName: "n" },
        { column: "n", function: "max", outputName: "highest" },
      ],
      keepAllRows: true,
    };
    const { compiled, js, sql } = await both(engine, name, df, params);
    expect(compiled.blockedAtStepId).toBeNull();
    expect(js.columns.map((c) => c.name)).toEqual(["grp", "qty", "tag", "flag", "total", "n", "highest"]);
    expect(sql!.columns.map((c) => c.name)).toEqual(js.columns.map((c) => c.name));
    js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql!.rows[r][i], v), `${c.name} row ${r}`).toBe(true)));
  });

  it("stays in memory for a sum of a text column, a missing group column, and an unknown function", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const blocked = async (params: Record<string, unknown>, label: string) => {
      const { compiled } = await both(engine, name, df, { keepAllRows: true, ...params });
      expect(compiled.blockedAtStepId, label).toBe("g");
    };
    await blocked({ groupByColumns: ["grp"], aggregations: [{ column: "tag", function: "sum", outputName: "o" }] }, "sum of text");
    await blocked({ groupByColumns: ["nope"], aggregations: [{ column: "qty", function: "sum", outputName: "o" }] }, "no such group column");
    await blocked({ groupByColumns: ["grp"], aggregations: [{ column: "qty", function: "mode", outputName: "o" }] }, "unknown function");
  });

  it("the ordinary one-row-per-group Group by still folds as it did", async () => {
    const engine = await realEngine();
    const { name } = await table(engine);
    const compiled = await compileStepsWithMultiInput([step({ groupByColumns: ["grp"], aggregations: [{ column: "n", function: "count", outputName: "rows" }] })], name, { projectId: "p", engine });
    expect(compiled.blockedAtStepId).toBeNull();
    expect((await engine.query(compiled.sql!)).rowCount).toBe(5);
  });
});
