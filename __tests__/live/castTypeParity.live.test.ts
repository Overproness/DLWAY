// Opt-in: the Data type tool's JavaScript and its SQL twin (what Apply runs on a large table) must give the same answer for every awkward value,
// on a REAL DuckDB. Skipped unless DLWAY_LIVE_DUCKDB is set — see __tests__/helpers/duckdbNodeEngine.ts.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { castType, type ColumnCastSpec } from "../../lib/ml/preprocessing/transforms/structural/castType";
import { compileSteps } from "../../lib/dataHub/transform/compileSql";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const csvCell = (v: string | null) => (v === null ? "" : `"${v.replace(/"/g, '""')}"`);

async function both(values: (string | null)[], spec: ColumnCastSpec) {
  const engine = await realEngine();
  const name = `cast-${Math.random().toString(36).slice(2)}.csv`;
  await engine.registerFile(name, new File([["v", ...values.map(csvCell)].join("\n") + "\n"], name));
  const base = `read_csv('${name}', header=true, all_varchar=true)`;
  const compiled = compileSteps([{ id: "s", transformId: "cast-type", enabled: true, params: { columns: { v: spec } } }], base);
  expect(compiled.sql).not.toBeNull();
  const sql = await engine.query(`${compiled.sql}`);
  const df: DataFrame = { rowCount: values.length, columns: [{ name: "v", type: "string", values }] };
  const js = castType.fitTransform(df, { columns: { v: spec } }).result.df.columns[0].values;
  await engine.dropFile(name);
  await engine.close();
  return { js, sql: sql.rows.map((r) => r[0]) };
}

describe.skipIf(!DUCKDB_ENABLED)("cast-type: JavaScript and SQL agree on a real DuckDB", { timeout: 120_000 }, () => {
  it("to true/false: every spelling, spaces, 1.0, and the values that fit neither", async () => {
    const values = ["Yes", "No", "Y", "n", "TRUE", "false", "T", "f", "1", "0", "on", "OFF", " yes ", "1.0", "0.0", "maybe", "2", "", null, "True ", "NO"];
    const { js, sql } = await both(values, { targetType: "boolean", onFailure: "null" });
    expect(sql).toEqual(js);
    expect(js).toEqual([true, false, true, false, true, false, true, false, true, false, true, false, true, true, false, null, null, null, null, true, false]);
  });

  it("to a decimal number: thousands separators, signs, text that isn't a number", async () => {
    const values = ["1,234.5", "9.9", "x", "-3.7", "0", " 12 ", "1e3", "", null];
    const { js, sql } = await both(values, { targetType: "float64", onFailure: "null" });
    expect(sql).toEqual(js);
  });

  it("to a whole number: truncates toward zero like the JavaScript tool", async () => {
    const values = ["1,234.5", "9.9", "-3.7", "x", "7", null];
    const { js, sql } = await both(values, { targetType: "int64", onFailure: "null" });
    expect(sql).toEqual(js);
    expect(js).toEqual([1234, 9, -3, null, 7, null]);
  });
});
