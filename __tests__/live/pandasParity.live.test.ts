// Opt-in: the Python the Transform window's code view shows must give the same rows as the steps themselves. Runs the generated script in a real
// Python with pandas and compares it with the JavaScript result. Skipped unless DLWAY_LIVE_PYTHON=1 (needs `python` with pandas on the PATH).
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compilePandasSteps } from "../../lib/dataHub/transform/codegen/pandas";
import type { DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";
const q = (v: unknown) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

async function both(df: DataFrame, steps: PipelineStep[]) {
  const pipeline: PreprocessingPipeline = { id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
  const js = (await PipelineRunner.fitTransform(pipeline, df)).df;
  const generated = compilePandasSteps(steps);
  expect(generated.blockedAtStepId).toBeNull();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-pandas-"));
  fs.writeFileSync(path.join(dir, "data.csv"), [df.columns.map((c) => q(c.name)).join(","), ...Array.from({ length: df.rowCount }, (_, i) => df.columns.map((c) => q(c.values[i])).join(","))].join("\n") + "\n");
  const dump = [
    "import json",
    "rows = [[None if (isinstance(v, float) and v != v) else (v.item() if hasattr(v, 'item') else v) for v in r] for r in df.itertuples(index=False)]",
    "json.dump(rows, open('out.json', 'w'), allow_nan=False)",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "run.py"), `${generated.code}\n${dump}\n`);
  execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe" });
  const python = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as unknown[][];
  fs.rmSync(dir, { recursive: true, force: true });
  const jsRows = Array.from({ length: js.rowCount }, (_, i) => js.columns.map((c) => (c.values[i] === undefined || c.values[i] === "" ? null : c.values[i])));  // a CSV can't tell "" from missing
  return { jsRows, python };
}

const text = (name: string, values: (string | null)[]): DataFrame => ({ rowCount: values.length, columns: [{ name, type: "string", values }, { name: "n", type: "int64", values: values.map((_, i) => i) }] });
const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: transformId, transformId, params, enabled: true });

describe.skipIf(!ENABLED)("the Python code view matches the steps", { timeout: 60_000 }, () => {
  it("Data type → true/false: Yes/No, y/n, 1.0, blanks and what fits neither", async () => {
    const df = text("churn", ["Yes", "No", "y", "N", "TRUE", "off", "1.0", "0", "maybe", null]);
    const { jsRows, python } = await both(df, [step("cast-type", { columns: { churn: { targetType: "boolean", onFailure: "null" } } })]);
    expect(python).toEqual(jsRows);
    expect(jsRows.map((r) => r[0])).toEqual([true, false, true, false, true, false, true, false, null, null]);
  });

  it("Data type → decimal number: thousands separators, spaces and empty text", async () => {
    const df = text("amount", ["1,234.5", "9.9", " 12 ", "x", "", null]);
    const { jsRows, python } = await both(df, [step("cast-type", { columns: { amount: { targetType: "float64", onFailure: "null" } } })]);
    expect(python).toEqual(jsRows);
  });

  it("filter by a picked list: a value with a comma, a blank, a quote", async () => {
    const df = text("name", ["Smith, John", "Smith", "Doe", "O'Brien", null, ""]);
    for (const condition of [
      { column: "name", operator: "in_list", values: ["Smith, John", "O'Brien"] },
      { column: "name", operator: "in_list", values: ["Doe"], includeBlank: true },
      { column: "name", operator: "not_in_list", values: ["Doe", "Smith"] },
    ]) {
      const { jsRows, python } = await both(df, [step("filter-rows", { conditions: [condition], logic: "AND" })]);
      expect(python, JSON.stringify(condition)).toEqual(jsRows);
    }
  });

  it("Custom column: a formula over text, numbers written as text and empty cells, through the same steps around it", async () => {
    const df = text("amount", ["12", " 7 ", "1,200", "abc", "", null, "3.5"]);
    const { jsRows, python } = await both(df, [
      step("derive-column", { outputName: "doubled", formulaExpression: "[amount] * 2" }),
      step("derive-column", { outputName: "size", formulaExpression: 'IF([doubled] > 20, "big", "small")' }),
      step("sort-rows", { columns: [{ column: "n", direction: "desc" }] }),
    ]);
    expect(python).toEqual(jsRows);
  });
});
