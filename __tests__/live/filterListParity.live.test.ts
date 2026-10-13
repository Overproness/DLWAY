// Opt-in: a filter on a picked list of values must keep the same rows whether it runs as JavaScript (the preview) or as SQL (what Apply runs on a
// large table), on a REAL DuckDB. Skipped unless DLWAY_LIVE_DUCKDB is set — see __tests__/helpers/duckdbNodeEngine.ts.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { filterRows } from "../../lib/ml/preprocessing/transforms/row/filterRows";
import { compileSteps } from "../../lib/dataHub/transform/compileSql";
import type { DataFrame, FilterCondition } from "../../lib/ml/preprocessing/types";

const cell = (v: string | number | null) => (v === null ? "" : `"${String(v).replace(/"/g, '""')}"`);

async function both(type: "text" | "number", values: (string | number | null)[], condition: FilterCondition) {
  const engine = await realEngine();
  const name = `flt-${Math.random().toString(36).slice(2)}.csv`;
  await engine.registerFile(name, new File([["v", ...values.map(cell)].join("\n") + "\n"], name));
  const reader = type === "text" ? `read_csv('${name}', header=true, all_varchar=true)` : `read_csv('${name}', header=true, columns={'v': 'DOUBLE'})`;
  const compiled = compileSteps([{ id: "s", transformId: "filter-rows", enabled: true, params: { conditions: [condition], logic: "AND" } }], reader);
  expect(compiled.sql).not.toBeNull();
  const sql = (await engine.query(compiled.sql!)).rows.map((r) => r[0]);
  const df: DataFrame = { rowCount: values.length, columns: [{ name: "v", type: type === "text" ? "string" : "float64", values }] };
  const js = filterRows.fitTransform(df, { conditions: [condition], logic: "AND" } as never).result.df.columns[0].values;
  await engine.dropFile(name);
  await engine.close();
  return { js, sql };
}

describe.skipIf(!DUCKDB_ENABLED)("filter-rows by a picked list: JavaScript and SQL agree on a real DuckDB", { timeout: 120_000 }, () => {
  const text = ["Smith, John", "Smith", "Doe", "O'Brien", "doe", " ", null, "Male", "male"];

  it("text: commas, quotes, case and blanks", async () => {
    for (const condition of [
      { column: "v", operator: "in_list", values: ["Smith, John", "O'Brien", "Doe"] },
      { column: "v", operator: "in_list", values: ["Doe"], includeBlank: true },
      { column: "v", operator: "not_in_list", values: ["Doe", "Smith"] },
      { column: "v", operator: "in_list", values: ["Male"] },
    ] as FilterCondition[]) {
      const { js, sql } = await both("text", text, condition);
      expect(sql, JSON.stringify(condition)).toEqual(js);
    }
  });

  it("numbers: the picked text 1.0 finds the number 1, and a blank is kept only when asked", async () => {
    const numbers = [1, 2, 3.5, 3.5, null, 10];
    for (const condition of [
      { column: "v", operator: "in_list", values: ["1.0", "3.5"] },
      { column: "v", operator: "in_list", values: ["10"], includeBlank: true },
      { column: "v", operator: "not_in_list", values: ["2", "3.5"] },
    ] as FilterCondition[]) {
      const { js, sql } = await both("number", numbers, condition);
      expect(sql, JSON.stringify(condition)).toEqual(js);
    }
  });
});
