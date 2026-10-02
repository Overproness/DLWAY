import { describe, it, expect } from "vitest";
import { inferFixedWidthColumns, parseFixedWidth } from "../../lib/dataHub/parse/fixedWidth";

describe("inferFixedWidthColumns", () => {
  it("infers column boundaries from space-aligned sample lines", () => {
    const lines = ["id   name    age", "1    Alice   30 ", "2    Bob     25 "];
    const columns = inferFixedWidthColumns(lines);
    expect(columns.length).toBe(3);
    expect(columns[0].start).toBe(0);
  });
});

describe("parseFixedWidth", () => {
  it("extracts header + data rows using the given column boundaries and coerces numerics", () => {
    const columns = [
      { name: "id", start: 0, end: 5 },
      { name: "name", start: 5, end: 13 },
      { name: "age", start: 13, end: 16 },
    ];
    const text = ["id   name    age", "1    Alice   30 ", "2    Bob     25 "].join("\n");
    const { headers, rows } = parseFixedWidth(text, columns, true);
    expect(headers).toEqual(["id", "name", "age"]);
    expect(rows).toEqual([
      [1, "Alice", 30],
      [2, "Bob", 25],
    ]);
  });

  it("uses column names as headers when hasHeaderRow is false", () => {
    const columns = [
      { name: "a", start: 0, end: 3 },
      { name: "b", start: 3, end: 6 },
    ];
    const text = ["1  2  ", "3  4  "].join("\n");
    const { headers, rows } = parseFixedWidth(text, columns, false);
    expect(headers).toEqual(["a", "b"]);
    expect(rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});
