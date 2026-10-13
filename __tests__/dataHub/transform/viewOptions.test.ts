import { describe, it, expect } from "vitest";
import { DEFAULT_VIEW, clampFrozen, columnQualities, withView } from "../../../lib/dataHub/transform/viewOptions";
import { dfFromRecords } from "../../../lib/ml/preprocessing/types";
import type { GridColumn } from "../../../components/studio/grid/types";

describe("how full a column is", () => {
  const df = dfFromRecords([
    { id: "a", city: "Oslo", note: null },
    { id: "b", city: "Oslo", note: "" },
    { id: "c", city: "Rome", note: "x" },
    { id: "d", city: null, note: "x" },
  ]);

  it("counts empty cells (nothing, empty text) as not filled", () => {
    const q = columnQualities(df);
    expect(q.id.nullFraction).toBe(0);
    expect(q.city.nullFraction).toBe(0.25);
    expect(q.note.nullFraction).toBe(0.5);
  });

  it("measures how different the filled cells are from each other", () => {
    const q = columnQualities(df);
    expect(q.id.distinctFraction).toBe(1);
    expect(q.city.distinctFraction).toBeCloseTo(2 / 3, 10);
    expect(q.note.distinctFraction).toBe(0.5);
  });

  it("copes with a column with nothing in it and a table with no rows", () => {
    expect(columnQualities(dfFromRecords([{ a: null }, { a: null }])).a).toEqual({ nullFraction: 1, distinctFraction: 0 });
    expect(columnQualities({ rowCount: 0, columns: [{ name: "a", type: "string", values: [] }] }).a).toEqual({ nullFraction: 0, distinctFraction: 0 });
  });

  it("does not count NaN as filled", () => {
    expect(columnQualities({ rowCount: 2, columns: [{ name: "n", type: "float64", values: [1, Number.NaN] }] }).n.nullFraction).toBe(0.5);
  });
});

describe("freezing columns", () => {
  const columns: GridColumn[] = ["a", "b", "c", "d"].map((key) => ({ key, label: key }));

  it("holds the first columns on the left and leaves the rest alone", () => {
    const out = withView(columns, 2, null);
    expect(out.map((c) => c.pinned)).toEqual(["left", "left", undefined, undefined]);
    expect(columns.every((c) => c.pinned === undefined)).toBe(true);
  });

  it("freezes none by default, and never every column: something has to scroll", () => {
    expect(withView(columns, DEFAULT_VIEW.frozen, null).every((c) => c.pinned === undefined)).toBe(true);
    expect(withView(columns, 99, null).map((c) => c.pinned)).toEqual(["left", "left", "left", undefined]);
    expect(clampFrozen(-3, 4)).toBe(0);
    expect(clampFrozen(2.9, 4)).toBe(2);
    expect(clampFrozen(Number.NaN, 4)).toBe(0);
    expect(clampFrozen(5, 1)).toBe(0);
    expect(clampFrozen(5, 0)).toBe(0);
  });

  it("adds each column's quality when it is wanted, and only then", () => {
    const quality = { a: { nullFraction: 0.1, distinctFraction: 1 }, c: { nullFraction: 0, distinctFraction: 0.5 } };
    const out = withView(columns, 0, quality);
    expect(out[0].quality).toEqual(quality.a);
    expect(out[1].quality).toBeUndefined();
    expect(out[2].quality).toEqual(quality.c);
    expect(withView(columns, 0, null).some((c) => c.quality)).toBe(false);
  });
});
