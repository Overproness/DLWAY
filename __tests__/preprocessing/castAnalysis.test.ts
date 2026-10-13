import { describe, it, expect } from "vitest";
import { analyseCast, typeLabel } from "../../lib/ml/preprocessing/castAnalysis";
import type { Column } from "../../lib/ml/preprocessing/types";

const text = (name: string, values: (string | number | null)[]): Column => ({ name, type: "string", values });

describe("analyseCast", () => {
  it("counts the values that can't become numbers, with a few examples, and leaves empty cells out", () => {
    const a = analyseCast(text("TotalCharges", ["29.85", " ", "n/a", "1,889.5", null, "", "oops", "oops"]), "float64");
    expect(a.withValue).toBe(5); // "29.85", "n/a", "1,889.5", "oops", "oops"
    expect(a.failCount).toBe(3);
    expect(a.examples).toEqual(["n/a", "oops"]);
  });

  it("reports nothing to worry about when everything converts", () => {
    const a = analyseCast(text("n", ["1", "2", "3.5"]), "float64");
    expect(a).toMatchObject({ withValue: 3, failCount: 0, examples: [] });
  });

  it("for true / false, says how every different value will be read, most common first", () => {
    const a = analyseCast(text("Churn", ["No", "No", "No", "Yes", "Yes", "maybe", null]), "boolean");
    expect(a.failCount).toBe(1);
    expect(a.booleanReadings).toEqual([
      { value: "No", count: 3, reading: false },
      { value: "Yes", count: 2, reading: true },
      { value: "maybe", count: 1, reading: null },
    ]);
  });

  it("text always converts", () => {
    expect(analyseCast({ name: "x", type: "float64", values: [1, 2, null] }, "string")).toMatchObject({ withValue: 2, failCount: 0 });
  });

  it("does not count the original empty-string cells as failures", () => {
    expect(analyseCast(text("x", ["", "  "]), "int64")).toMatchObject({ withValue: 0, failCount: 0 });
  });
});

describe("typeLabel", () => {
  it("uses names a person would", () => {
    expect([typeLabel("float64"), typeLabel("int64"), typeLabel("string"), typeLabel("boolean"), typeLabel("datetime")]).toEqual(["Decimal number", "Whole number", "Text", "True / False", "Date and time"]);
  });
});
