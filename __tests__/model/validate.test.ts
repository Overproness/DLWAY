import { describe, it, expect } from "vitest";
import { validateDax } from "../../lib/model/validate";
import { modelFromErd } from "../../lib/model/erdBridge";
import { SemanticModel } from "../../lib/model/semantic";
import { tableFromRows } from "../../lib/model/fromFrames";
import type { ModelDefinition } from "../../lib/model/types";

const def: ModelDefinition = {
  tables: [tableFromRows("Orders", [{ id: 1, qty: 2, cust: "a" }]), tableFromRows("Customer", [{ cust: "a", region: "East" }])],
  relationships: [],
  measures: [{ name: "Total", expression: "SUM(Orders[qty])" }],
};

describe("validateDax", () => {
  it("accepts a formula that uses the model's names", () => {
    expect(validateDax(def, "CALCULATE([Total], Customer[region] = \"East\")").ok).toBe(true);
    expect(validateDax(def, "SUMX(Orders, Orders[qty] * 2)").ok).toBe(true);
    expect(validateDax(def, "VAR t = FILTER(Orders, Orders[qty] > 1) RETURN COUNTROWS(t)").ok).toBe(true);
    expect(validateDax(def, 'ADDCOLUMNS(Customer, "n", [Total])').ok).toBe(true);
  });
  it("says what is wrong", () => {
    expect(validateDax(def, "SUM(Orders[nope])")).toEqual({ ok: false, message: 'The column "nope" was not found in the table "Orders".' });
    expect(validateDax(def, "SUM(Nothing[x])")).toEqual({ ok: false, message: 'The table "Nothing" was not found in the model.' });
    expect(validateDax(def, "FROBNICATE(1)")).toEqual({ ok: false, message: "The function FROBNICATE is not supported." });
    expect(validateDax(def, "[Missing] + 1")).toMatchObject({ ok: false });
    expect(validateDax(def, "SUM(").ok).toBe(false);
  });
  it("tells a column from a measure", () => {
    expect(validateDax(def, "[qty] * 2")).toMatchObject({ ok: false, message: expect.stringContaining("is a column, not a measure") });
    expect(validateDax(def, "SUMX(Orders, [qty] * 2)").ok).toBe(true);
  });
});

describe("the ERD canvas's model as a semantic model", () => {
  it("runs a measure across a relationship drawn on the canvas", () => {
    const sm = new SemanticModel(
      modelFromErd({
        tables: [
          { name: "customers", df: { rowCount: 2, columns: [{ name: "id", type: "string", values: ["a", "b"] }, { name: "region", type: "string", values: ["East", "West"] }] } },
          { name: "orders", df: { rowCount: 3, columns: [{ name: "cust", type: "string", values: ["a", "a", "b"] }, { name: "amount", type: "float64", values: [10, 20, 5] }] } },
        ],
        relationships: [{ left: { table: "customers", column: "id" }, right: { table: "orders", column: "cust" }, cardinality: "one-to-many" }],
        measures: [{ name: "revenue", formula: "SUM(orders[amount])" }],
      }),
    );
    expect(sm.scalar("[revenue]")).toBe(35);
    expect(sm.scalar('CALCULATE([revenue], customers[region] = "East")')).toBe(30);
  });
});
