import { describe, it, expect } from "vitest";
import { dataFrameToCsv } from "../../../lib/dataHub/transform/dataFrameToCsv";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

describe("dataFrameToCsv", () => {
  it("serializes headers and rows in column order", () => {
    const df: DataFrame = {
      rowCount: 2,
      columns: [
        { name: "id", type: "int64", values: [1, 2] },
        { name: "name", type: "string", values: ["Alice", "Bob"] },
      ],
    };
    expect(dataFrameToCsv(df)).toBe("id,name\n1,Alice\n2,Bob\n");
  });

  it("renders null and undefined cells as an empty field", () => {
    const df: DataFrame = { rowCount: 1, columns: [{ name: "a", type: "string", values: [null] }] };
    expect(dataFrameToCsv(df)).toBe("a\n\n");
  });

  it("quotes and escapes a value containing a comma, quote, or newline", () => {
    const df: DataFrame = {
      rowCount: 1,
      columns: [{ name: "notes", type: "string", values: ['has, comma and "quotes" and\nnewline'] }],
    };
    expect(dataFrameToCsv(df)).toBe('notes\n"has, comma and ""quotes"" and\nnewline"\n');
  });

  it("quotes a header name that itself needs escaping", () => {
    const df: DataFrame = { rowCount: 0, columns: [{ name: 'weird,"name', type: "string", values: [] }] };
    expect(dataFrameToCsv(df)).toBe('"weird,""name"\n');
  });

  it("handles an empty DataFrame (headers only)", () => {
    const df: DataFrame = { rowCount: 0, columns: [{ name: "a", type: "string", values: [] }] };
    expect(dataFrameToCsv(df)).toBe("a\n");
  });

  it("stringifies numbers and booleans plainly", () => {
    const df: DataFrame = {
      rowCount: 1,
      columns: [
        { name: "n", type: "float64", values: [3.14] },
        { name: "b", type: "boolean", values: [true] },
      ],
    };
    expect(dataFrameToCsv(df)).toBe("n,b\n3.14,true\n");
  });
});
