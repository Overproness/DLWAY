import { describe, it, expect } from "vitest";
import { SemanticModel } from "../../lib/model/semantic";
import { tableFromRows } from "../../lib/model/fromFrames";
import { modelFromCode, modelToCode, modelToTmdl } from "../../lib/model/modelAsCode";
import type { ModelDefinition, RoleDef } from "../../lib/model/types";

// Two choices a model makes, each with the default DLWAY has always had and a setting for the other:
// - COUNTROWS of a table with no rows: BLANK (DAX's way) or 0
// - a row-level filter that is true for every row (a "*" rule): still hides the rows that belong to no row of the table (Power BI's way), or lifts the restriction

const customers = tableFromRows("Customer", [
  { cust_id: "C1", region: "East" },
  { cust_id: "C2", region: "West" },
]);
const orders = tableFromRows("Orders", [
  { id: 1, cust_id: "C1", amount: 10 },
  { id: 2, cust_id: "C2", amount: 20 },
  { id: 3, cust_id: "C9", amount: 75 }, // a customer that is not in the Customer table
]);
const base: ModelDefinition = {
  tables: [customers, orders],
  relationships: [{ many: { table: "Orders", column: "cust_id" }, one: { table: "Customer", column: "cust_id" } }],
  measures: [{ name: "Sales", expression: "SUM(Orders[amount])" }],
};

describe("COUNTROWS of no rows", () => {
  const none = 'COUNTROWS(FILTER(Orders, Orders[amount] > 1000))';

  it("is BLANK by default", () => {
    const m = new SemanticModel(base);
    expect(m.scalar(none)).toBeNull();
    expect(m.scalar("COUNTROWS(Orders)")).toBe(3);
  });

  it("is 0 when the model says so, and a table that has rows still counts them", () => {
    const m = new SemanticModel({ ...base, countRowsOfNothing: "zero" });
    expect(m.scalar(none)).toBe(0);
    expect(m.scalar("COUNTROWS(Orders)")).toBe(3);
    expect(m.scalar("COUNTROWS(Orders)", {})).toBe(3);
  });

  it("is written in the model's text and read back", () => {
    const def: ModelDefinition = { ...base, countRowsOfNothing: "zero" };
    expect(modelFromCode(modelToCode(def)).countRowsOfNothing).toBe("zero");
    expect(modelToTmdl(def)).toContain("countRowsOfNothing = zero");
    expect(modelToTmdl(base)).not.toContain("countRowsOfNothing");
  });
});

describe("a row-level rule that lets everyone through", () => {
  const everyone: RoleDef = { name: "Everyone", tableFilters: [{ table: "Customer", expression: "TRUE()" }] };
  const east: RoleDef = { name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] };

  it("still hides the order of an unknown customer by default, as Power BI does", () => {
    const m = new SemanticModel({ ...base, roles: [everyone, east] });
    expect(m.scalar("[Sales]")).toBe(105);
    expect(m.scalar("[Sales]", { roles: ["Everyone"] })).toBe(30);
    expect(m.scalar("[Sales]", { roles: ["East"] })).toBe(10);
  });

  it("sees everything when the role is set to lift the restriction", () => {
    const m = new SemanticModel({ ...base, roles: [{ ...everyone, liftWhenAllRowsPass: true }, { ...east, liftWhenAllRowsPass: true }] });
    expect(m.scalar("[Sales]", { roles: ["Everyone"] })).toBe(105);
    // a filter that is false for some rows is still a restriction, lifted or not
    expect(m.scalar("[Sales]", { roles: ["East"] })).toBe(10);
  });

  it("is listed in the model's text", () => {
    const def: ModelDefinition = { ...base, roles: [{ ...everyone, liftWhenAllRowsPass: true }] };
    expect(modelFromCode(modelToCode(def)).roles?.[0].liftWhenAllRowsPass).toBe(true);
    expect(modelToTmdl(def)).toContain("liftWhenAllRowsPass = true");
  });
});
