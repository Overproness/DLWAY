import { describe, it, expect } from "vitest";
import { dataFrameToJsonl } from "../../../lib/dataHub/transform/dataFrameToJsonl";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

describe("dataFrameToJsonl", () => {
  it("serializes one JSON object per row, keyed by column name", () => {
    const df: DataFrame = {
      rowCount: 2,
      columns: [
        { name: "id", type: "int64", values: [1, 2] },
        { name: "name", type: "string", values: ["Alice", "Bob"] },
      ],
    };
    expect(dataFrameToJsonl(df)).toBe('{"id":1,"name":"Alice"}\n{"id":2,"name":"Bob"}\n');
  });

  it("renders null and undefined cells as real JSON null, not omitted keys", () => {
    const df: DataFrame = {
      rowCount: 1,
      columns: [
        { name: "a", type: "string", values: [null] },
        { name: "b", type: "string", values: [undefined as unknown as string] },
      ],
    };
    const parsed = JSON.parse(dataFrameToJsonl(df).trim());
    expect(parsed).toEqual({ a: null, b: null });
  });

  it("needs no escaping logic of its own. JSON.stringify handles commas, quotes, and newlines correctly", () => {
    const df: DataFrame = {
      rowCount: 1,
      columns: [{ name: "notes", type: "string", values: ['has, comma and "quotes" and\nnewline'] }],
    };
    const parsed = JSON.parse(dataFrameToJsonl(df).trim());
    expect(parsed.notes).toBe('has, comma and "quotes" and\nnewline');
  });

  it("handles an empty DataFrame with no spurious blank line (unlike CSV, which always has a header)", () => {
    const df: DataFrame = { rowCount: 0, columns: [{ name: "a", type: "string", values: [] }] };
    expect(dataFrameToJsonl(df)).toBe("");
  });

  it("preserves real numbers and booleans as JSON types, not strings", () => {
    const df: DataFrame = {
      rowCount: 1,
      columns: [
        { name: "n", type: "float64", values: [3.14] },
        { name: "b", type: "boolean", values: [true] },
      ],
    };
    const parsed = JSON.parse(dataFrameToJsonl(df).trim());
    expect(parsed).toEqual({ n: 3.14, b: true });
  });
});
