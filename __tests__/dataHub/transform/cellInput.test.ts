import { describe, it, expect } from "vitest";
import { parseCellText, pickRowKeyColumn } from "../../../lib/dataHub/transform/cellInput";
import { churnDataFrame, churnRows } from "../../helpers/churnFixture";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

describe("parseCellText", () => {
  it("reads numbers (with thousands separators), and an empty box as an empty cell", () => {
    expect(parseCellText("1,234.5", "float64", "x")).toEqual({ ok: true, value: 1234.5 });
    expect(parseCellText(" 42 ", "int64", "x")).toEqual({ ok: true, value: 42 });
    expect(parseCellText("", "float64", "x")).toEqual({ ok: true, value: null });
  });

  it("says why a value doesn't fit, and what to do", () => {
    const text = parseCellText("abc", "int64", "tenure");
    expect(text).toEqual({ ok: false, message: "tenure holds whole numbers. Enter a number, or change the column to Text first." });
    const fraction = parseCellText("2.5", "int64", "tenure");
    expect(fraction.ok).toBe(false);
    expect((fraction as { message: string }).message).toContain("doesn't fit");
    expect(parseCellText("n/a", "float64", "price").ok).toBe(false);
  });

  it("reads yes/no and true/false for a true/false column, and refuses anything else", () => {
    expect(parseCellText("Yes", "boolean", "c")).toEqual({ ok: true, value: true });
    expect(parseCellText("off", "boolean", "c")).toEqual({ ok: true, value: false });
    expect(parseCellText("maybe", "boolean", "c").ok).toBe(false);
  });

  it("reads a date as a date, and refuses text that isn't one", () => {
    expect(parseCellText("2024-01-31", "datetime", "d")).toMatchObject({ ok: true });
    expect(parseCellText("someday", "datetime", "d").ok).toBe(false);
  });

  it("takes text exactly as typed, spaces included, and an empty box as an empty cell", () => {
    expect(parseCellText("  M ", "string", "g")).toEqual({ ok: true, value: "  M " });
    expect(parseCellText("", "string", "g")).toEqual({ ok: true, value: null });
  });
});

describe("pickRowKeyColumn", () => {
  const df = churnDataFrame(churnRows(300));

  it("finds customerID, the one column that tells the rows apart, over tenure and the rest", () => {
    expect(pickRowKeyColumn(df, true)).toBe("customerID");
  });

  it("finds none when the rows are only a sample of the table", () => {
    expect(pickRowKeyColumn(df, false)).toBeNull();
  });

  it("finds none when no column is unique, or has gaps", () => {
    const flat: DataFrame = { rowCount: 3, columns: [{ name: "a", type: "string", values: ["x", "x", "y"] }, { name: "id", type: "string", values: ["1", "2", null] }] };
    expect(pickRowKeyColumn(flat, true)).toBeNull();
    expect(pickRowKeyColumn({ rowCount: 0, columns: [] }, true)).toBeNull();
  });

  it("prefers a column named like an id", () => {
    const both: DataFrame = { rowCount: 2, columns: [{ name: "email", type: "string", values: ["a@x", "b@x"] }, { name: "user_id", type: "int64", values: [1, 2] }] };
    expect(pickRowKeyColumn(both, true)).toBe("user_id");
  });
});
