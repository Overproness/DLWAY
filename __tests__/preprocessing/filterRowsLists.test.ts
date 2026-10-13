import { describe, it, expect } from "vitest";
import { filterRows } from "../../lib/ml/preprocessing/transforms/row/filterRows";
import { foldStep } from "../../lib/dataHub/transform/compileSql";
import type { DataFrame, FilterCondition } from "../../lib/ml/preprocessing/types";

const frame = (values: (string | number | null)[], type: "string" | "float64" = "string"): DataFrame => ({ rowCount: values.length, columns: [{ name: "v", type, values }] });
const keep = (df: DataFrame, condition: FilterCondition) => filterRows.fitTransform(df, { conditions: [condition], logic: "AND" } as never).result.df.columns[0].values;

describe("filtering to a picked list of values", () => {
  it("keeps exactly the picked values, including one that contains a comma (the old comma-separated form couldn't)", () => {
    const df = frame(["Smith, John", "Smith", "Doe", "John", null, ""]);
    expect(keep(df, { column: "v", operator: "in_list", values: ["Smith, John", "Doe"] })).toEqual(["Smith, John", "Doe"]);
  });

  it("compares as written: case matters for a picked list", () => {
    expect(keep(frame(["Male", "male", "MALE"]), { column: "v", operator: "in_list", values: ["Male"] })).toEqual(["Male"]);
  });

  it("keeps blank cells only when asked to", () => {
    const df = frame(["a", "b", null, ""]);
    expect(keep(df, { column: "v", operator: "in_list", values: ["a"] })).toEqual(["a"]);
    expect(keep(df, { column: "v", operator: "in_list", values: ["a"], includeBlank: true })).toEqual(["a", null, ""]);
  });

  it("'is none of' drops the listed values and keeps everything else, blanks included", () => {
    const df = frame(["a", "b", "c", null]);
    expect(keep(df, { column: "v", operator: "not_in_list", values: ["a", "c"] })).toEqual(["b", null]);
  });

  it("a number column also matches by number, so 1 is found by the picked text 1.0", () => {
    expect(keep(frame([1, 2, 3.5, null], "float64"), { column: "v", operator: "in_list", values: ["1.0", "3.5"] })).toEqual([1, 3.5]);
  });

  it("still reads the old comma-separated form, ignoring case, as before", () => {
    expect(keep(frame(["A", "b", "C"]), { column: "v", operator: "in_list", value: "a, c" })).toEqual(["A", "C"]);
  });
});

describe("the SQL twin of a value-list filter", () => {
  const sqlOf = (condition: FilterCondition) => foldStep("SELECT * FROM t", { id: "s", transformId: "filter-rows", enabled: true, params: { conditions: [condition], logic: "AND" } })?.sql;

  it("quotes every value, so a comma or a quote inside one is safe", () => {
    const sql = sqlOf({ column: "name", operator: "in_list", values: ["Smith, John", "O'Brien"] })!;
    expect(sql).toContain(`'Smith, John'`);
    expect(sql).toContain(`'O''Brien'`);
    expect(sql).not.toContain("LOWER(");
  });

  it("matches numbers by value in a number column, and keeps blanks only when asked", () => {
    const sql = sqlOf({ column: "n", operator: "in_list", values: ["1.0", "x"], includeBlank: true })!;
    expect(sql).toContain(`TRY_CAST("n" AS DOUBLE) IN (1)`);
    expect(sql).toContain(`typeof("n") <> 'VARCHAR'`);
    expect(sql).toContain(`("n" IS NULL OR CAST("n" AS VARCHAR) = '') OR`);
    expect(sqlOf({ column: "n", operator: "in_list", values: ["a"] })!).toContain("NOT (");
  });

  it("'is none of' keeps blanks", () => {
    expect(sqlOf({ column: "n", operator: "not_in_list", values: ["a"] })!).toMatch(/IS NULL OR CAST\("n" AS VARCHAR\) = ''\) OR NOT COALESCE/);
  });

  it("does not fold 'is none of' in its comma-separated form, which it never supported", () => {
    expect(sqlOf({ column: "n", operator: "not_in_list", value: "a,b" })).toBeUndefined();
  });
});
