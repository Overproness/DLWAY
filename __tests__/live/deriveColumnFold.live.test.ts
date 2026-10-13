// Opt-in: a Custom column folds into the recipe's SQL (so a table over the 2M-row in-memory limit can still be transformed) and gives the same rows as the in-memory
// pipeline runner, steps around it included. Needs DLWAY_LIVE_DUCKDB=wasm. The formula translation itself is proved cell by cell in formulaSqlParity.live.test.ts; this
// checks the wiring: the column types are asked of the engine, a replaced column moves to the end, a formula that cannot be translated stops the fold there and nowhere
// earlier, and non-ASCII text turns a case-folding formula back to the in-memory path.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import { quoteLiteral } from "../../lib/dataHub/engine/sql";
import type { DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const ROWS = [
  { id: 1, price: 10.5, qty: 3, plan: "Pro", note: "12" },
  { id: 2, price: 0, qty: 5, plan: "free", note: " 7 " },
  { id: 3, price: null, qty: 2, plan: "Pro", note: "n/a" },
  { id: 4, price: 99.99, qty: null, plan: null, note: "1,200" },
  { id: 5, price: 2.675, qty: 4, plan: "Team", note: "" },
  { id: 6, price: 1.005, qty: 1, plan: "pro", note: null },
] as const;

async function table(engine: EngineHandle, extra: { id: number; price: number | null; qty: number | null; plan: string | null; note: string | null }[] = []): Promise<{ name: string; df: DataFrame }> {
  const name = `dc_${Math.random().toString(36).slice(2)}`;
  const rows = [...ROWS, ...extra];
  await engine.query(`CREATE TABLE ${name} (id INTEGER, price DOUBLE, qty INTEGER, plan VARCHAR, note VARCHAR)`);
  const lit = (v: unknown) => (v === null ? "NULL" : typeof v === "string" ? quoteLiteral(v) : String(v));
  await engine.query(`INSERT INTO ${name} VALUES ${rows.map((r) => `(${lit(r.id)}, ${lit(r.price)}, ${lit(r.qty)}, ${lit(r.plan)}, ${lit(r.note)})`).join(", ")}`);
  const col = (field: keyof (typeof rows)[number], type: "float64" | "string") => ({ name: field, type, values: rows.map((r) => r[field]) });
  return { name, df: { rowCount: rows.length, columns: [col("id", "float64"), col("price", "float64"), col("qty", "float64"), col("plan", "string"), col("note", "string")] } as DataFrame };
}

const step = (id: string, transformId: string, params: Record<string, unknown>): PipelineStep => ({ id, transformId, enabled: true, params });
const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });

async function viaSql(engine: EngineHandle, name: string, steps: PipelineStep[]) {
  const compiled = await compileStepsWithMultiInput(steps, name, { projectId: "p", engine });
  const rows = compiled.sql ? await engine.query(`${compiled.sql}`) : null;
  return { compiled, columns: rows?.columns.map((c) => c.name) ?? [], rows: rows?.rows ?? [] };
}

describe.skipIf(!DUCKDB_ENABLED)("a Custom column folds into the SQL of a recipe", { timeout: 120_000 }, () => {
  it("gives the same rows as the in-memory run, with the steps around it folded too", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const steps = [
      step("a", "derive-column", { outputName: "total", formulaExpression: "ROUND([price] * [qty], 2)" }),
      step("b", "derive-column", { outputName: "size", formulaExpression: 'IF([total] > 20, "big", "small")' }),
      step("c", "derive-column", { outputName: "share", formulaExpression: "[total] / SUM([total])" }),
      step("d", "sort-rows", { columns: [{ column: "id", direction: "desc" }] }),
    ];
    const sql = await viaSql(engine, name, steps);
    expect(sql.compiled.foldedCount).toBe(4);
    expect(sql.compiled.blockedAtStepId).toBeNull();
    const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
    expect(sql.columns).toEqual(js.columns.map((c) => c.name));
    js.columns.forEach((c, i) => {
      const fromSql = sql.rows.map((r) => r[i]);
      c.values.forEach((v, r) => {
        if (typeof v === "number" && typeof fromSql[r] === "number") expect(fromSql[r] as number).toBeCloseTo(v, 9);
        else expect(fromSql[r], `${c.name} row ${r}`).toEqual(v);
      });
    });
    await engine.close();
  });

  it("a column that replaces another of the same name moves to the end, as in memory", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const steps = [step("a", "derive-column", { outputName: "price", formulaExpression: "[price] * 2" })];
    const sql = await viaSql(engine, name, steps);
    expect(sql.compiled.foldedCount).toBe(1);
    const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
    expect(sql.columns).toEqual(js.columns.map((c) => c.name));
    expect(sql.columns[sql.columns.length - 1]).toBe("price");
    await engine.close();
  });

  it("numbers written as text and Yes/No words behave as they do in memory", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const steps = [
      step("a", "derive-column", { outputName: "n", formulaExpression: "[note] * 2" }),
      step("b", "derive-column", { outputName: "flag", formulaExpression: 'IF([plan] == "pro", 1, 0)' }),
    ];
    const sql = await viaSql(engine, name, steps);
    expect(sql.compiled.foldedCount).toBe(2);
    const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
    expect(sql.rows.map((r) => r[5])).toEqual(js.columns[5].values);
    expect(sql.rows.map((r) => r[6])).toEqual(js.columns[6].values);
    await engine.close();
  });

  it("a function of the rows around a row folds with the table's own order, after a sort too, and beside a column already called _rn", async () => {
    const engine = await realEngine();
    const { name, df } = await table(engine);
    const steps = [
      step("a", "derive-column", { outputName: "running", formulaExpression: "RUNNINGTOTAL([qty])" }),
      step("b", "derive-column", { outputName: "place", formulaExpression: "RANK([price])" }),
      step("c", "derive-column", { outputName: "before", formulaExpression: "PREVIOUS([plan])" }),
      step("d", "derive-column", { outputName: "share", formulaExpression: "PERCENTOFTOTAL([qty]) OVER ([plan])" }),
      step("e", "sort-rows", { columns: [{ column: "price", direction: "desc" }] }),
      step("f", "derive-column", { outputName: "_rn", formulaExpression: "[id] * 10" }),
      step("g", "derive-column", { outputName: "line", formulaExpression: "ROWNUMBER() * 100 + [_rn] / 10" }),
      step("h", "derive-column", { outputName: "next_id", formulaExpression: "NEXT([id])" }),
    ];
    const sql = await viaSql(engine, name, steps);
    expect(sql.compiled.blockedAtStepId).toBeNull();
    expect(sql.compiled.foldedCount).toBe(steps.length);
    const js = (await PipelineRunner.fitTransform(pipelineOf(steps), df)).df;
    expect(sql.columns).toEqual(js.columns.map((c) => c.name));
    expect(sql.columns).not.toContain("_rn1");
    js.columns.forEach((c, i) => {
      const fromSql = sql.rows.map((r) => r[i]);
      c.values.forEach((v, r) => {
        if (typeof v === "number" && typeof fromSql[r] === "number") expect(fromSql[r] as number, `${c.name} row ${r}`).toBeCloseTo(v, 9);
        else expect(fromSql[r], `${c.name} row ${r}`).toEqual(v);
      });
    });
    await engine.close();
  });

  it("stops the fold at a formula it cannot translate, and keeps what came before it", async () => {
    const engine = await realEngine();
    const { name } = await table(engine);
    const steps = [
      step("a", "derive-column", { outputName: "total", formulaExpression: "[price] * [qty]" }),
      step("b", "derive-column", { outputName: "year", formulaExpression: "YEAR([note])" }),
      step("c", "derive-column", { outputName: "more", formulaExpression: "[total] + 1" }),
    ];
    const { compiled } = await viaSql(engine, name, steps);
    expect(compiled.foldedCount).toBe(1);
    expect(compiled.blockedAtStepId).toBe("b");
    await engine.close();
  });

  it("text whose case rules differ (ß) stays in memory, plain ASCII folds", async () => {
    const engine = await realEngine();
    const upper = [step("a", "derive-column", { outputName: "shout", formulaExpression: "UPPER([plan])" })];
    const ascii = await table(engine);
    expect((await viaSql(engine, ascii.name, upper)).compiled.foldedCount).toBe(1);
    const unicode = await table(engine, [{ id: 7, price: 1, qty: 1, plan: "Straße", note: "x" }]);
    const result = await viaSql(engine, unicode.name, upper);
    expect(result.compiled.foldedCount).toBe(0);
    expect(result.compiled.blockedAtStepId).toBe("a");
    await engine.close();
  });
});
