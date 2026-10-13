// Opt-in: the Filter rows conditions the column menu offers (does not contain, top / bottom n, above / below average, before / after / between / in a year, month or day) keep the
// same rows whether they run as JavaScript (the preview) or as SQL (what Apply runs on a large table), on a REAL DuckDB. Needs DLWAY_LIVE_DUCKDB=wasm. The older contains /
// starts with / ends with are checked too: they were LIKE patterns, where a % or _ typed into the value acted as a wildcard in SQL and not in JavaScript.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { filterRows } from "../../lib/ml/preprocessing/transforms/row/filterRows";
import { compileStepsWithMultiInput } from "../../lib/dataHub/transform/compileMultiInputSql";
import { quoteLiteral } from "../../lib/dataHub/engine/sql";
import type { CellValue, ColumnType, DataFrame, FilterCondition } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

type Kind = "VARCHAR" | "DOUBLE" | "DATE" | "TIMESTAMP";
const lit = (v: CellValue, kind: Kind): string => (v === null ? "NULL" : kind === "VARCHAR" ? quoteLiteral(String(v)) : kind === "DOUBLE" ? String(v) : `${kind} ${quoteLiteral(String(v))}`);
const jsType: Record<Kind, ColumnType> = { VARCHAR: "string", DOUBLE: "float64", DATE: "datetime", TIMESTAMP: "datetime" };

/** A one-column table in DuckDB and the same column as the in-memory frame. Dates are given as ISO text; the frame holds them as the milliseconds the engine hands the app. */
async function oneColumn(engine: EngineHandle, kind: Kind, values: CellValue[]): Promise<{ name: string; df: DataFrame }> {
  const name = `fx_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} (v ${kind})`);
  if (values.length > 0) await engine.query(`INSERT INTO ${name} VALUES ${values.map((v) => `(${lit(v, kind)})`).join(", ")}`);
  const cells = kind === "DATE" || kind === "TIMESTAMP" ? values.map((v) => (v === null ? null : Date.parse(`${String(v).replace(" ", "T")}${String(v).length === 10 ? "T00:00:00" : ""}Z`))) : values;
  return { name, df: { rowCount: values.length, columns: [{ name: "v", type: jsType[kind], values: cells }] } as DataFrame };
}

/** The rows kept by the JavaScript step and by the SQL it folds to (null when it does not fold), as the row numbers they keep. */
async function both(engine: EngineHandle, name: string, df: DataFrame, conditions: FilterCondition[], logic: "AND" | "OR" = "AND") {
  const indexed = `(SELECT row_number() OVER () AS i, v FROM ${name})`;
  const step = { id: "s", transformId: "filter-rows", enabled: true, params: { conditions, logic } };
  const compiled = await compileStepsWithMultiInput([step], indexed, { projectId: "p", engine });
  const withIndex: DataFrame = { rowCount: df.rowCount, columns: [{ name: "i", type: "float64", values: df.columns[0].values.map((_, k) => k + 1) }, df.columns[0]] };
  const js = filterRows.fitTransform(withIndex, { conditions, logic } as never).result.df.columns[0].values.map(Number);
  const sql = compiled.sql ? (await engine.query(compiled.sql)).rows.map((r) => Number(r[0])) : null;
  return { js, sql: sql === null ? null : sql.sort((a, b) => a - b), compiled };
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.skipIf(!DUCKDB_ENABLED)("the column menu's filter conditions: JavaScript and SQL agree on a real DuckDB", { timeout: 300_000 }, () => {
  it("text conditions treat % and _ as the characters they are", async () => {
    const engine = await realEngine();
    const values = ["50%", "50% off", "a_b", "axb", "AB", "ab", "", " ", null, "100", "x%y", "Ünï", "ÜNÏ"];
    const { name, df } = await oneColumn(engine, "VARCHAR", values);
    for (const operator of ["contains", "not_contains", "starts_with", "ends_with"] as const) {
      for (const value of ["%", "_", "a_", "50%", "ab", "", "AB", "ü", "x"]) {
        const { js, sql, compiled } = await both(engine, name, df, [{ column: "v", operator, value }]);
        expect(compiled.blockedAtStepId, `${operator} ${value}`).toBeNull();
        expect(sql, `${operator} "${value}"`).toEqual(js);
      }
    }
  });

  it("top / bottom n and above / below average on numbers with ties, empties and a few hundred random columns", async () => {
    const engine = await realEngine();
    const random = seeded(Number(process.env.DLWAY_FUZZ_SEED ?? 11));
    const mismatches: string[] = [];
    for (let round = 0; round < 60; round++) {
      const size = 1 + Math.floor(random() * 25);
      const values: CellValue[] = Array.from({ length: size }, () => {
        const r = random();
        if (r < 0.12) return null;
        if (r < 0.55) return Math.floor(random() * 6); // plenty of ties
        return Math.round((random() * 200 - 50) * 100) / 100;
      });
      const { name, df } = await oneColumn(engine, "DOUBLE", values);
      for (const condition of [
        { column: "v", operator: "top_n", value: String(1 + Math.floor(random() * 8)) },
        { column: "v", operator: "bottom_n", value: String(1 + Math.floor(random() * 8)) },
        { column: "v", operator: "above_average" },
        { column: "v", operator: "below_average" },
      ] as FilterCondition[]) {
        const { js, sql, compiled } = await both(engine, name, df, [condition]);
        if (compiled.blockedAtStepId !== null || JSON.stringify(sql) !== JSON.stringify(js)) mismatches.push(`${JSON.stringify(values)} ${JSON.stringify(condition)}: js ${JSON.stringify(js)} sql ${JSON.stringify(sql)}`);
      }
      await engine.query(`DROP TABLE ${name}`);
    }
    expect(mismatches).toEqual([]);
  });

  it("the same on text that holds numbers, and a column of equal numbers has none above its own average", async () => {
    const engine = await realEngine();
    const text = ["12", " 7 ", "1,200", "abc", "1e3", "inf", "NaN", "", null, "3.5", "-4", "12"];
    const { name, df } = await oneColumn(engine, "VARCHAR", text);
    for (const operator of ["top_n", "bottom_n", "above_average", "below_average"] as const) {
      for (const value of ["1", "3", "50", "0", "abc", ""]) {
        const { js, sql, compiled } = await both(engine, name, df, [{ column: "v", operator, value }]);
        expect(compiled.blockedAtStepId, operator).toBeNull();
        expect(sql, `${operator} ${value}`).toEqual(js);
      }
    }
    const equal = await oneColumn(engine, "DOUBLE", Array.from({ length: 3000 }, () => 0.1));
    for (const operator of ["above_average", "below_average"] as const) {
      const { js, sql } = await both(engine, equal.name, equal.df, [{ column: "v", operator }]);
      expect(js).toEqual([]);
      expect(sql).toEqual([]);
    }
  });

  it("dates: before, after, between and the ticked years, months and days, on DATE and TIMESTAMP columns", async () => {
    const engine = await realEngine();
    const days = ["2023-12-31 23:59:59", "2024-01-01 00:00:00", "2024-02-29 12:00:00", "2024-03-05 00:00:01", "2024-03-05 23:59:59", "1969-12-31 23:00:00", "2025-06-15 08:30:00", "2024-12-31 00:00:00", null];
    for (const kind of ["TIMESTAMP", "DATE"] as const) {
      const values = kind === "DATE" ? days.map((d) => (d === null ? null : d.slice(0, 10))) : days;
      const { name, df } = await oneColumn(engine, kind, values);
      const conditions: FilterCondition[][] = [
        [{ column: "v", operator: "date_before", value: "2024-01-01" }],
        [{ column: "v", operator: "date_after", value: "2024-03-05" }],
        [{ column: "v", operator: "date_between", value: "2024-01-01", valueTo: "2024-03-05" }],
        [{ column: "v", operator: "date_between", value: "2024-03-05", valueTo: "2024-01-01" }],
        [{ column: "v", operator: "date_in", values: ["2024"] }],
        [{ column: "v", operator: "date_in", values: ["2024-03", "1969-12-31"] }],
        [{ column: "v", operator: "date_in", values: ["2024-02-29", "2025", "not a date"] }],
        [{ column: "v", operator: "date_in", values: [] }],
        [{ column: "v", operator: "date_in", values: ["2025"], includeBlank: true }],
        [{ column: "v", operator: "date_in", values: [], includeBlank: true }],
        [{ column: "v", operator: "date_before", value: "2024-02-30" }],
        [{ column: "v", operator: "date_after", value: "" }],
      ];
      for (const set of conditions) {
        const { js, sql, compiled } = await both(engine, name, df, set);
        expect(compiled.blockedAtStepId, `${kind} ${JSON.stringify(set)}`).toBeNull();
        expect(sql, `${kind} ${JSON.stringify(set)}`).toEqual(js);
      }
      // A mix of a date condition and an ordinary one stays one folded step, under either way of combining them.
      const mixed: FilterCondition[] = [{ column: "v", operator: "date_after", value: "2023-12-31" }, { column: "v", operator: "is_not_null" }];
      for (const logic of ["AND", "OR"] as const) {
        const { js, sql } = await both(engine, name, df, mixed, logic);
        expect(sql, logic).toEqual(js);
      }
    }
  });

  it("removing the rows that match keeps the rows where a condition is unknown, in SQL as in memory", async () => {
    const engine = await realEngine();
    const { name, df } = await oneColumn(engine, "DOUBLE", [1, 5, null, 9, 5, 2]);
    for (const conditions of [
      [{ column: "v", operator: "gt", value: "4" }],
      [{ column: "v", operator: "gt", value: "4" }, { column: "v", operator: "lt", value: "9" }],
      [{ column: "v", operator: "top_n", value: "2" }],
      [{ column: "v", operator: "is_null" }],
    ] as FilterCondition[][]) {
      for (const logic of ["AND", "OR"] as const) {
        const steps = [{ id: "s", transformId: "filter-rows", enabled: true, params: { conditions, logic, action: "remove" } }];
        const indexed = `(SELECT row_number() OVER () AS i, v FROM ${name})`;
        const compiled = await compileStepsWithMultiInput(steps, indexed, { projectId: "p", engine });
        expect(compiled.blockedAtStepId).toBeNull();
        const sql = (await engine.query(compiled.sql!)).rows.map((r) => Number(r[0])).sort((a, b) => a - b);
        const withIndex: DataFrame = { rowCount: df.rowCount, columns: [{ name: "i", type: "float64", values: df.columns[0].values.map((_, k) => k + 1) }, df.columns[0]] };
        const js = filterRows.fitTransform(withIndex, { conditions, logic, action: "remove" } as never).result.df.columns[0].values.map(Number);
        expect(sql, `${JSON.stringify(conditions)} ${logic}`).toEqual(js);
      }
    }
  });

  it("a date condition on text stays in memory: the engine cannot read the same days out of it", async () => {
    const engine = await realEngine();
    const { name, df } = await oneColumn(engine, "VARCHAR", ["2024-03-05", "March 5, 2024", "5/3/2024", null]);
    const { compiled } = await both(engine, name, df, [{ column: "v", operator: "date_after", value: "2024-01-01" }]);
    expect(compiled.sql).toBeNull();
    expect(compiled.blockedAtStepId).toBe("s");
  });
});
