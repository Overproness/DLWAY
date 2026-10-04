import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { union } from "../../../lib/ml/preprocessing/transforms/combine/union";
import { join } from "../../../lib/ml/preprocessing/transforms/combine/join";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

const lines = readFileSync("public/samples/iris.csv", "utf8").trim().split(/\r?\n/);
const headers = lines.shift()!.split(",");
const rows = lines.map(line => line.split(",").map((value, i) => i < 4 ? Number(value) : value));
const iris: DataFrame = {
  rowCount: rows.length,
  columns: headers.map((name, i) => ({ name, type: i < 4 ? "float64" : "string", values: rows.map(row => row[i]) })),
};
const unionParams = { columnAlignment: "by_name" as const, schemaMismatchStrategy: "fill_null" as const, columnMappings: "{}" as never };

describe("mapping parameters entered through the generic text editor", () => {
  it("unions the actual Iris rows using the ribbon's JSON-text default", () => {
    const state = union.fitMulti!([iris, iris], unionParams);
    const result = union.transformMulti!([iris, iris], unionParams, state);
    expect(result.df.rowCount).toBe(300);
    expect(result.df.columns.map(column => column.name)).toEqual(headers);
    expect(result.df.columns[0].values).toEqual([...iris.columns[0].values, ...iris.columns[0].values]);
  });

  it("applies a JSON-text per-input rename rather than ignoring it", () => {
    const params = { ...unionParams, columnMappings: '{"1":{"species":"label"}}' as never };
    const result = union.transformMulti!([iris, iris], params, union.fitMulti!([iris, iris], params));
    expect(result.df.columns.find(column => column.name === "label")!.values).toEqual([
      ...Array(150).fill(null), ...iris.columns[4].values,
    ]);
  });

  it("reports malformed, array and non-text column mappings before execution", () => {
    for (const mapping of ["{", "[]", '{"1":null}', '{"1":{"species":42}}']) {
      expect(union.validateParams!({ ...unionParams, columnMappings: mapping as never })).toContain("Column mappings");
    }
  });

  it("uses a manual join rename supplied as JSON text", () => {
    const ids = { name: "id", type: "int64" as const, values: rows.map((_, index) => index + 1) };
    const keyed: DataFrame = { ...iris, columns: [ids, ...iris.columns] };
    const params = {
      keyPairs: [{ left: "id", right: "id" }], joinType: "inner" as const,
      fuzzyMatch: false, fuzzyThreshold: 2, fuzzyMethod: "levenshtein" as const,
      columnConflictResolution: "manual" as const, manualRenames: '{"id_left":"observation_id"}' as never,
    };
    const result = join.transformMulti!([keyed, keyed], params, join.fitMulti!([keyed, keyed], params));
    expect(result.df.rowCount).toBe(150);
    expect(result.df.columns[0].name).toBe("observation_id");
    expect(result.df.columns[0].values).toEqual(ids.values);
    expect(join.validateParams!({ ...params, manualRenames: '{"id_left":42}' as never })).toContain("Manual renames");
  });
});
