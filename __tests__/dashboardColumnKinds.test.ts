import { describe, expect, it } from "vitest";
import { classifyColumn, columnKindOf } from "@/components/studio/dashboard/columnKinds";
import { booleanWordsOf, isBooleanLikeColumn } from "@/lib/ml/preprocessing/booleanWords";

// The Dashboard's rules as they were written before, to check the new code gives the same answers.
function oldMeasure(values: unknown[], header: string): boolean {
  const vals = values.filter((v) => v !== "" && v != null);
  const kind = vals.length === 0 ? "str" : isBooleanLikeColumn(vals) ? "str" : vals.filter((v) => typeof v === "number" || !isNaN(Number(v))).length === vals.length ? "float64" : "str";
  const year = /\byear\b/i.test(header) || (vals.length > 0 && vals.every((v) => { const n = Number(v); return Number.isInteger(n) && n >= 1000 && n <= 2100; }));
  return kind === "float64" && !year;
}

const columns: Record<string, unknown[]> = {
  nums: [1, 2.5, "", null, "3", " 4 "],
  text: ["a", "b", null],
  mixed: [1, "x", 3],
  yesno: ["Yes", "no", "", null],
  bools: [true, false, null],
  zeroOne: [0, 1, 1, 0],
  years: [1999, 2001, "2020"],
  "Year built": [5, 6],
  empty: ["", null, undefined],
  spaces: ["  ", 1],
  numText: ["1e3", "-2", "0x10"],
  onOff: ["On", "OFF"],
};

describe("the Dashboard's measures and dimensions", () => {
  for (const [header, values] of Object.entries(columns)) {
    it(`classifies "${header}" as before`, () => {
      const kind = classifyColumn(header, values);
      expect(kind.numeric && !kind.year).toBe(oldMeasure(values, header));
      if (!(kind.numeric && !kind.year)) expect(kind.booleanWords).toEqual(booleanWordsOf(values));
    });
  }

  it("reads rows by position, falls back to records, and works a dataset out once", () => {
    const headers = ["a", "b"];
    const rows = [[1, "x"], [2, "y"]];
    const table = { headers, rows, records: rows.map((r) => ({ a: r[0], b: r[1] })) };
    expect(columnKindOf(table, "a").numeric).toBe(true);
    expect(columnKindOf(table, "b").numeric).toBe(false);
    expect(columnKindOf(table, "a")).toBe(columnKindOf(table, "a"));
    expect(columnKindOf({ headers, records: table.records }, "a").numeric).toBe(true);
  });
});

describe("columns the engine says hold numbers", () => {
  it("gives the same kinds without reading every cell", async () => {
    const { noteColumnTypes } = await import("@/lib/dataHub/columnTypes");
    const headers = ["score", "year", "built", "empty"];
    const rows = [[0.5, 1999, 2001, null], [1, 2005, 1500.5, null], [null, 2010, 2020, null]];
    const scanned = { headers, rows: rows.map((r) => [...r]) };
    const typed = { headers, rows };
    noteColumnTypes(rows, ["Float64", "Int64", "Float64", "Float64"]);
    for (const h of headers) expect(columnKindOf(typed, h)).toEqual(columnKindOf(scanned, h));
  });
});
