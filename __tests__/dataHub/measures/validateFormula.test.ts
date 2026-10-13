import { describe, it, expect } from "vitest";
import { parseFormula } from "../../../lib/dataHub/measures/parseFormula";
import { validateFormula, type MeasureTable } from "../../../lib/dataHub/measures/validateFormula";

const tables: MeasureTable[] = [
  {
    name: "orders",
    columns: [
      { name: "order_id", type: "int64" },
      { name: "amount", type: "float64" },
      { name: "status", type: "string" },
      { name: "shipped_at", type: "datetime" },
      { name: "notes", type: "text" },
    ],
  },
  {
    name: "customers",
    columns: [
      { name: "customer_id", type: "int64" },
      { name: "name", type: "string" },
    ],
  },
];

function validate(text: string) {
  const parsed = parseFormula(text);
  if (!parsed.ok) throw new Error(`parse failed for ${JSON.stringify(text)}: ${parsed.message}`);
  return validateFormula(parsed.node, tables);
}

describe("validateFormula, real, resolvable formulas", () => {
  it("accepts a plain aggregate over a real numeric column", () => {
    expect(validate("SUM(orders.amount)")).toEqual({ ok: true });
    expect(validate("AVG(orders.amount)")).toEqual({ ok: true });
  });

  it("accepts COUNT over a column and over a bare table", () => {
    expect(validate("COUNT(orders.order_id)")).toEqual({ ok: true });
    expect(validate("COUNT(orders)")).toEqual({ ok: true });
  });

  it("accepts MIN/MAX over numeric, string, and datetime columns", () => {
    expect(validate("MIN(orders.amount)")).toEqual({ ok: true });
    expect(validate("MAX(orders.status)")).toEqual({ ok: true });
    expect(validate("MIN(orders.shipped_at)")).toEqual({ ok: true });
  });

  it("accepts arithmetic combining aggregates across two different real tables", () => {
    expect(validate("SUM(orders.amount) / COUNT(customers.customer_id)")).toEqual({ ok: true });
  });

  it("accepts a real CALCULATE with valid filters", () => {
    expect(validate('CALCULATE(SUM(orders.amount), orders.status = "shipped")')).toEqual({ ok: true });
    expect(validate("CALCULATE(SUM(orders.amount), orders.amount > 100)")).toEqual({ ok: true });
  });

  it("table/column lookups are case-insensitive", () => {
    expect(validate("SUM(ORDERS.AMOUNT)")).toEqual({ ok: true });
    expect(validate("SUM(Orders.Amount)")).toEqual({ ok: true });
  });
});

describe("validateFormula, unresolvable references", () => {
  it("rejects a table that doesn't exist on the canvas", () => {
    const r = validate("SUM(invoices.total)");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/"invoices" isn't a table/);
  });

  it("rejects a column that doesn't exist on a real table", () => {
    const r = validate("SUM(orders.total)");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/no column named "total"/);
  });

  it("rejects a CALCULATE filter referencing an unknown table/column", () => {
    const r1 = validate("CALCULATE(SUM(orders.amount), invoices.total > 0)");
    expect(r1.ok).toBe(false);
    const r2 = validate("CALCULATE(SUM(orders.amount), orders.total > 0)");
    expect(r2.ok).toBe(false);
  });
});

describe("validateFormula, type checks", () => {
  it("rejects SUM/AVG over a non-numeric column", () => {
    const r1 = validate("SUM(orders.status)");
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.message).toMatch(/needs a numeric column/);
    const r2 = validate("AVG(customers.name)");
    expect(r2.ok).toBe(false);
  });

  it("rejects MIN/MAX over a non-orderable column (text)", () => {
    const r = validate("MIN(orders.notes)");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/needs an orderable column/);
  });

  it("rejects a CALCULATE filter comparing a numeric column to a string literal", () => {
    const r = validate('CALCULATE(SUM(orders.amount), orders.amount = "five")');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/is a text value/);
  });

  it("allows a CALCULATE filter comparing a string column to a string literal", () => {
    expect(validate('CALCULATE(SUM(orders.amount), orders.status = "shipped")').ok).toBe(true);
  });
});

describe("validateFormula, structural checks beyond pure parsing", () => {
  it("rejects division by a literal zero", () => {
    const r = validate("SUM(orders.amount) / 0");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/Division by a literal 0/);
  });

  it("does not flag division by an aggregate that merely might evaluate to zero at runtime", () => {
    // COUNT(...) could genuinely be zero at runtime, but that's a runtime concern (handled by
    // NULLIF in compileFormula.ts), not a validate-time structural error.
    expect(validate("SUM(orders.amount) / COUNT(orders.order_id)")).toEqual({ ok: true });
  });

  it("propagates a nested error from inside a CALCULATE's own expr, not just its filters", () => {
    const r = validate('CALCULATE(SUM(orders.total), orders.status = "shipped")');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/no column named "total"/);
  });

  it("propagates an error from a deeply nested arithmetic operand", () => {
    const r = validate("1 + (2 * (SUM(orders.total) - 3))");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/no column named "total"/);
  });
});
