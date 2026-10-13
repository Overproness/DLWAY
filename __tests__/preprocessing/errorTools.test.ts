import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { readsAs } from "../../lib/ml/preprocessing/transforms/wrangle/errorTools";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";

const values = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;

describe("what reads as what", () => {
  it("numbers, written as text too, but not words or true/false", () => {
    for (const ok of [12, "12", " 3.5 ", "1,200", "-7", "1e3", null, "", "  "]) expect(readsAs(ok, "number"), String(ok)).toBe(true);
    for (const bad of ["abc", "12abc", "0x10", "1_000", "Infinity", true, "12 months"]) expect(readsAs(bad, "number"), String(bad)).toBe(false);
  });

  it("dates in the usual written forms, but not a day that is not in the month", () => {
    for (const ok of ["2021-03-05", "2021-03-05 10:11:12", "3/5/2021", "March 5, 2021", null, ""]) expect(readsAs(ok, "date"), String(ok)).toBe(true);
    for (const bad of ["2021-02-30", "13/45/2021", "not a date", "abc", 42]) expect(readsAs(bad, "date"), String(bad)).toBe(false);
  });

  it("yes/no words in any of the usual spellings", () => {
    for (const ok of ["Yes", "n", "TRUE", "off", 1, true, "1.0", null]) expect(readsAs(ok, "boolean"), String(ok)).toBe(true);
    for (const bad of ["maybe", "2", "yes please", "x"]) expect(readsAs(bad, "boolean"), String(bad)).toBe(false);
  });
});

describe("Remove errors", () => {
  const t = requireTransform("remove-errors");
  const table = () => dfFromRecords([{ id: 1, v: "10", w: "2021-01-01" }, { id: 2, v: "abc", w: "2021-02-30" }, { id: 3, v: null, w: "" }, { id: 4, v: "7", w: "nope" }]);

  it("removes the rows that have an error in a chosen column, and keeps empty cells", () => {
    const { result } = t.fitTransform(table(), { columns: ["v"], as: "number" });
    expect(values(result.df, "id")).toEqual([1, 3, 4]);
    expect(result.diagnostics[0]).toBe("Removed 1 row with 1 error cell");
  });

  it("checks several columns as one kind of value", () => {
    const { result } = t.fitTransform(table(), { columns: ["w"], as: "date" });
    expect(values(result.df, "id")).toEqual([1, 3]);
    expect(result.diagnostics[0]).toBe("Removed 2 rows with 2 error cells");
  });

  it("says a column that is not there, and needs a column", () => {
    const { result } = t.fitTransform(table(), { columns: ["v", "nope"], as: "number" });
    expect(result.diagnostics[1]).toBe("Not found, left out: nope");
    expect(t.validateParams!({ columns: [] } as never)).toMatch(/Pick the columns/);
  });
});

describe("Replace errors", () => {
  const t = requireTransform("replace-errors");
  const table = () => dfFromRecords([{ v: "10" }, { v: "abc" }, { v: null }, { v: "7,5x" }]);

  it("puts a value in place of each error cell", () => {
    const { result } = t.fitTransform(table(), { columns: ["v"], as: "number", replaceWith: "0" });
    expect(values(result.df, "v")).toEqual(["10", 0, null, 0]);
    expect(result.diagnostics[0]).toBe("Replaced 2 error cells");
  });

  it("leaves the cell empty when no value is given", () => {
    const { result } = t.fitTransform(table(), { columns: ["v"], as: "number" });
    expect(values(result.df, "v")).toEqual(["10", null, null, null]);
  });

  it("writes text where the replacement is text, and a flag for true/false", () => {
    expect(values(t.fitTransform(table(), { columns: ["v"], as: "number", replaceWith: "n/a" }).result.df, "v")).toEqual(["10", "n/a", null, "n/a"]);
    const flags = dfFromRecords([{ f: "yes" }, { f: "maybe" }]);
    expect(values(t.fitTransform(flags, { columns: ["f"], as: "boolean", replaceWith: "false" }).result.df, "f")).toEqual(["yes", false]);
  });
});
