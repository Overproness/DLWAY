import { describe, it, expect } from "vitest";
import { describeStep, stepTitle } from "../../../lib/dataHub/transform/stepNames";

const s = (transformId: string, params: Record<string, unknown>) => ({ transformId, params });

describe("describeStep", () => {
  it("says what a type change does, in plain type names", () => {
    expect(describeStep(s("cast-type", { columns: { TotalCharges: { targetType: "float64", onFailure: "null" } } }))).toBe("Changed type: TotalCharges → Decimal number");
    expect(describeStep(s("cast-type", { columns: { a: { targetType: "string", onFailure: "null" }, b: { targetType: "boolean", onFailure: "null" } } }))).toBe("Changed the type of 2 columns");
  });

  it("has nothing to say about a step nothing has been chosen for — the tool's own name is used then", () => {
    expect(describeStep(s("cast-type", { columns: {} }))).toBeNull();
    expect(describeStep(s("cast-type", { columns: "{}" }))).toBeNull();
    expect(describeStep(s("rename-column", { renames: [] }))).toBeNull();
    expect(describeStep(s("filter-rows", { conditions: [] }))).toBeNull();
    expect(describeStep(s("format-column", {}))).toBeNull();
    expect(stepTitle(s("format-column", {}), "Format Column")).toBe("Format Column");
  });

  it("names renames, column choices, filters and sorts", () => {
    expect(describeStep(s("rename-column", { renames: [{ oldName: "a", newName: "b" }] }))).toBe("Renamed a → b");
    expect(describeStep(s("rename-column", { renames: [{ oldName: "a", newName: "b" }, { oldName: "c", newName: "d" }] }))).toBe("Renamed 2 columns");
    expect(describeStep(s("column-select", { action: "keep", columns: ["a", "b", "c"] }))).toBe("Kept 3 columns: a, b and 1 more");
    expect(describeStep(s("column-select", { action: "remove", columns: ["id"] }))).toBe("Removed column id");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "tenure", operator: "gt", value: "12" }] }))).toBe("Filtered rows: tenure > 12");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "x", operator: "is_null" }] }))).toBe("Filtered rows: x is empty");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "age", operator: "between", value: "18", valueTo: "65" }] }))).toBe("Filtered rows: age is between 18 and 65");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "a", operator: "eq", value: "1" }, { column: "b", operator: "eq", value: "2" }] }))).toBe("Filtered rows (2 conditions)");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "gender", operator: "in_list", values: ["Male"] }] }))).toBe("Filtered rows: gender is Male");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "c", operator: "in_list", values: ["a", "b", "c"], includeBlank: true }] }))).toBe("Filtered rows: c is one of a, b and 1 more or blank");
    expect(describeStep(s("filter-rows", { conditions: [{ column: "c", operator: "not_in_list", values: ["x", "y"] }] }))).toBe("Filtered rows: c is not one of x, y");
    expect(describeStep(s("sort-rows", { columns: [{ column: "tenure", direction: "desc" }, { column: "id", direction: "asc" }] }))).toBe("Sorted by tenure ↓ and 1 more");
  });

  it("names the other common tools", () => {
    expect(describeStep(s("deduplicate-rows", { columns: [] }))).toBe("Removed duplicate rows");
    expect(describeStep(s("deduplicate-rows", { columns: ["email"] }))).toBe("Removed duplicates by email");
    expect(describeStep(s("drop-missing-rows", { columns: ["TotalCharges"] }))).toBe("Removed rows with missing TotalCharges");
    expect(describeStep(s("format-column", { column: "rate", formatKind: "percentage" }))).toBe("Formatted rate as a percentage");
    expect(describeStep(s("aggregate-group-by", { groupByColumns: ["Contract"] }))).toBe("Grouped by Contract");
    expect(describeStep(s("derive-column", { outputName: "ratio" }))).toBe("Added column ratio");
    expect(describeStep(s("normalize-case", { columns: ["name"], to: "uppercase" }))).toBe("Changed name to UPPER CASE");
    expect(describeStep(s("standardize-values", { column: "gender", mappings: [{ fromValues: ["M", "Male"], toValue: "M" }] }))).toBe("Replaced values in gender (1 group)");
  });
});

describe("stepTitle", () => {
  it("keeps a name the person gave it", () => {
    expect(stepTitle({ ...s("rename-column", { renames: [{ oldName: "a", newName: "b" }] }), label: "Tidy up" }, "Rename")).toBe("Tidy up");
  });
  it("falls back to the transform id when nothing else is known", () => {
    expect(stepTitle(s("mystery", {}))).toBe("mystery");
  });
});
