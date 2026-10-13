import { describe, it, expect } from "vitest";
import { castSpecsFor, detectColumnTypes } from "../../../lib/dataHub/transform/detectTypes";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

const text = (columns: Record<string, (string | null)[]>): DataFrame => ({
  rowCount: Object.values(columns)[0].length,
  columns: Object.entries(columns).map(([name, values]) => ({ name, type: "string" as const, values })),
});
const kinds = (df: DataFrame) => Object.fromEntries(detectColumnTypes(df).map((d) => [d.column, d.to]));

describe("detecting data types", () => {
  it("finds text columns that hold only numbers, dates or yes/no words", () => {
    expect(kinds(text({
      whole: ["1", "22", " 3 ", null, ""],
      decimal: ["1.5", "2", "1,200.50"],
      flag: ["Yes", "no", "Y", null],
      day: ["2021-03-05", "3/5/2021", "2021-03-05 10:11:12"],
      words: ["red", "blue", "7"],
    }))).toEqual({ whole: "int64", decimal: "float64", flag: "boolean", day: "datetime" });
  });

  it("leaves a column alone when one cell does not agree", () => {
    expect(kinds(text({ mostly: ["1", "2", "3", "four"], mixed: ["2021-03-05", "soon"], flags: ["yes", "no", "perhaps"] }))).toEqual({});
  });

  it("keeps a code that only looks like a number as text", () => {
    expect(kinds(text({ zip: ["02134", "10001", "90210"], id: ["1234567890123456", "1234567890123457"], plain: ["10001", "90210"] }))).toEqual({ plain: "int64" });
  });

  it("treats a column of 0 and 1 as numbers, not as true/false: they are something to add up (until a word shows it is a flag)", () => {
    expect(kinds(text({ flag01: ["0", "1", "1", "0"], flagWithWord: ["1", "yes", "0"] }))).toEqual({ flag01: "int64", flagWithWord: "boolean" });
  });

  it("does not touch columns that are not text, or empty ones", () => {
    const df: DataFrame = { rowCount: 2, columns: [{ name: "n", type: "int64", values: [1, 2] }, { name: "e", type: "string", values: [null, ""] }] };
    expect(detectColumnTypes(df)).toEqual([]);
  });

  it("writes the Data type step's settings: failures become empty, which cannot happen since every cell was checked", () => {
    const found = detectColumnTypes(text({ n: ["1", "2"], d: ["2021-03-05", "2021-03-06"] }));
    expect(castSpecsFor(found)).toEqual({ n: { targetType: "int64", onFailure: "null" }, d: { targetType: "datetime", onFailure: "null" } });
  });
});
