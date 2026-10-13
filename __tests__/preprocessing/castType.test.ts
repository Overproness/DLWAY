import { describe, it, expect } from "vitest";
import { castType } from "../../lib/ml/preprocessing/transforms/structural/castType";
import { castSpecsOf } from "../../lib/ml/preprocessing/castSpecs";
import { defaultParams } from "../../lib/ml/preprocessing/registry";
import { parseBooleanLike } from "../../lib/ml/preprocessing/booleanWords";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const frame = (name: string, values: (string | number | boolean | null)[], type: "string" | "float64" = "string"): DataFrame => ({ rowCount: values.length, columns: [{ name, type, values }] });
const cast = (df: DataFrame, columns: Record<string, { targetType: "float64" | "int64" | "string" | "boolean" | "datetime"; onFailure: "null" | "error" | "keep_original" }>) => castType.fitTransform(df, { columns }).result;

describe("Data type → true / false", () => {
  it("turns Yes/No, Y/N, T/F, 1/0, on/off and true/false into true and false, which it used to turn all into false", () => {
    const out = cast(frame("churn", ["Yes", "No", "Y", "n", "TRUE", "false", "T", "f", "1", "0", "on", "OFF", " yes ", "1.0"]), { churn: { targetType: "boolean", onFailure: "null" } });
    expect(out.df.columns[0].values).toEqual([true, false, true, false, true, false, true, false, true, false, true, false, true, true]);
    expect(out.df.columns[0].type).toBe("boolean");
    expect(out.diagnostics).toEqual([]);
  });

  it("counts a value that is none of those as one that couldn't be converted, and honours the chosen way of dealing with it", () => {
    const values = ["Yes", "maybe", null, "No", "perhaps"];
    const asNull = cast(frame("c", values), { c: { targetType: "boolean", onFailure: "null" } });
    expect(asNull.df.columns[0].values).toEqual([true, null, null, false, null]);
    expect(asNull.diagnostics[0]).toContain("2 values failed cast to boolean");
    const kept = cast(frame("c", values), { c: { targetType: "boolean", onFailure: "keep_original" } });
    expect(kept.df.columns[0].values).toEqual([true, "maybe", null, false, "perhaps"]);
    expect(kept.df.columns[0].type).toBe("string"); // a mix of true/false and text is not a boolean column
    const flagged = cast(frame("c", values), { c: { targetType: "boolean", onFailure: "error" } });
    expect(flagged.assertionPassed).toBe(false);
  });

  it("reads real booleans and the numbers 1 and 0", () => {
    expect([true, false, 1, 0, 2, null, "", "x"].map(parseBooleanLike)).toEqual([true, false, true, false, null, null, null, null]);
  });
});

describe("a Data type step nothing has been chosen for", () => {
  it("starts with an empty object, not the text \"{}\" (which reported Column \"0\" not found)", () => {
    expect(defaultParams("cast-type").columns).toEqual({});
  });

  it("is a harmless no-op, whether its settings are empty, the old text \"{}\", or missing", () => {
    for (const columns of [{}, "{}", undefined, null, "not json", []]) {
      const out = castType.fitTransform(frame("a", ["1"]), { columns } as never).result;
      expect(out.df.columns[0].values).toEqual(["1"]);
      expect(out.diagnostics.join(" ")).not.toContain("not found");
      expect(out.assertionPassed).toBe(true);
    }
  });

  it("gives each new step its own settings object", () => {
    const a = defaultParams("cast-type");
    (a.columns as Record<string, unknown>).x = { targetType: "string", onFailure: "null" };
    expect(defaultParams("cast-type").columns).toEqual({});
  });
});

describe("castSpecsOf", () => {
  it("reads an object, or text holding one, and drops anything that isn't a column setting", () => {
    expect(castSpecsOf({ a: { targetType: "float64", onFailure: "null" } })).toEqual({ a: { targetType: "float64", onFailure: "null" } });
    expect(castSpecsOf('{"a":{"targetType":"string","onFailure":"null"}}')).toEqual({ a: { targetType: "string", onFailure: "null" } });
    expect(castSpecsOf({ 0: "{", 1: "}", ok: { targetType: "int64", onFailure: "null" } })).toEqual({ ok: { targetType: "int64", onFailure: "null" } });
    expect(castSpecsOf(42)).toEqual({});
  });
});

describe("other conversions keep working", () => {
  it("strips thousands separators and truncates integers", () => {
    const out = cast(frame("n", ["1,234.5", "9.9", "x"]), { n: { targetType: "int64", onFailure: "null" } });
    expect(out.df.columns[0].values).toEqual([1234, 9, null]);
  });
});
