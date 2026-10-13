// Opt-in: an "Edited cells" step folds into the recipe's SQL (a CASE on the id each edit names) and gives the same table as the step in memory, on a REAL DuckDB; and it stays in
// memory whenever the CASE could edit a different row than the step does. Needs DLWAY_LIVE_DUCKDB=wasm.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import type { CellEdit } from "../../lib/ml/preprocessing/transforms/structural/editCells";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string => (v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));

async function table(engine: EngineHandle, rows: CellValue[][], suffix = ""): Promise<{ name: string; df: DataFrame }> {
  const name = `ec_${Math.random().toString(36).slice(2)}${suffix}`;
  await engine.query(`CREATE TABLE ${name} (id INTEGER, name VARCHAR, qty DOUBLE, flag BOOLEAN)`);
  await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  const col = (i: number, field: string, type: "float64" | "string" | "boolean") => ({ name: field, type, values: rows.map((r) => r[i]) });
  return { name, df: { rowCount: rows.length, columns: [col(0, "id", "float64"), col(1, "name", "string"), col(2, "qty", "float64"), col(3, "flag", "boolean")] } as DataFrame };
}

const ROWS: CellValue[][] = [
  [1, "Ann", 10.5, true],
  [2, "Bob", null, false],
  [3, "", 3, null],
  [4, null, 0, true],
  [5, "O'Brien", -2.25, false],
];
const step = (edits: CellEdit[]): PipelineStep => ({ id: "e", transformId: "edit-cells", enabled: true, params: { edits } });
const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
const keyed = (id: number, column: string, from: CellValue, to: CellValue): CellEdit => ({ column, row: id - 1, key: { column: "id", value: id }, from, to });

async function both(engine: EngineHandle, name: string, df: DataFrame, edits: CellEdit[]) {
  const steps = [step(edits)];
  const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
  const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
  const sql = compiled.sql ? await engine.query(compiled.sql) : null;
  return { compiled, js, sql };
}

describe.skipIf(!DUCKDB_ENABLED)("an Edited cells step folds into the SQL of a recipe", { timeout: 120_000 }, () => {
  it("gives the same cells as the step in memory: text, numbers, true/false, empties, and an edit whose cell changed meanwhile", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine, ROWS);
    const edits: CellEdit[] = [
      keyed(1, "name", "Ann", "Anne"),
      keyed(2, "qty", null, 7.5),
      keyed(3, "name", "", "Cy"),
      keyed(4, "name", null, "Dee"),
      keyed(5, "name", "O'Brien", "O'Neil"),
      keyed(5, "qty", -2.25, null),
      keyed(1, "flag", true, false),
      keyed(3, "flag", null, true),
      keyed(2, "name", "NotBob", "X"), // the cell no longer holds this: skipped by both
      keyed(4, "qty", 0, 12),
    ];
    const { compiled, js, sql } = await both(engine, name, df, edits);
    expect(compiled.blockedAtStepId).toBeNull();
    expect(sql).not.toBeNull();
    expect(sql!.columns.map((c) => c.name)).toEqual(js.columns.map((c) => c.name));
    js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(sql!.rows[r][i], `${c.name} row ${r}`).toEqual(v === undefined ? null : v)));
  });

  it("an empty step folds to the table itself", async () => {
    const engine = await realEngine();
    const { name } = await table(engine, ROWS);
    const compiled = await compileStepsWithMultiInput([step([])], name, { projectId: "p", engine });
    expect(compiled.blockedAtStepId).toBeNull();
    expect((await engine.query(compiled.sql!)).rowCount).toBe(ROWS.length);
  });

  it("stays in memory when an edit has no id, the id repeats in the table, an edit changes an id, or a value does not fit the column", async () => {
    const engine = await realEngine();
    const blocked = async (rows: CellValue[][], edits: CellEdit[], label: string) => {
      const { name, df } = await table(engine, rows);
      const { compiled } = await both(engine, name, df, edits);
      expect(compiled.blockedAtStepId, label).toBe("e");
    };
    await blocked(ROWS, [{ column: "name", row: 0, from: "Ann", to: "Anne" }], "a position only");
    await blocked([...ROWS, [1, "Ann again", 1, true]], [keyed(1, "name", "Ann", "Anne")], "a repeated id");
    await blocked(ROWS, [keyed(1, "name", "Ann", "Anne"), { column: "id", row: 1, key: { column: "id", value: 2 }, from: 2, to: 20 }], "an edit of an id");
    await blocked(ROWS, [keyed(1, "qty", 10.5, "lots" as never)], "text in a number column");
    await blocked(ROWS, [{ column: "name", row: 0, key: { column: "id", value: null }, from: "Ann", to: "x" }], "a blank id");
    await blocked(ROWS, [{ column: "nope", row: 0, key: { column: "id", value: 1 }, from: "Ann", to: "x" }], "a column that is gone");
  });
});
