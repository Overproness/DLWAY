import { describe, it, expect } from "vitest";
import { parseFormula } from "../../../lib/dataHub/measures/parseFormula";
import { compileFormula, type MeasureTableSql } from "../../../lib/dataHub/measures/compileFormula";

const tablesByName: MeasureTableSql = {
  orders: "read_csv_auto('orders.csv')",
  customers: "read_csv_auto('customers.csv')",
};

function compile(text: string): string {
  const parsed = parseFormula(text);
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.message}`);
  const compiled = compileFormula(parsed.node, tablesByName);
  if (!compiled.ok) throw new Error(`compile failed: ${compiled.message}`);
  return compiled.sql;
}

describe("compileFormula, literals and arithmetic", () => {
  it("compiles a bare number/string", () => {
    expect(compile("42")).toBe("42");
    expect(compile('"hi"')).toBe("'hi'");
  });

  it("compiles arithmetic with correct grouping parens", () => {
    expect(compile("1 + 2 * 3")).toBe("(1 + (2 * 3))");
  });

  it("compiles unary minus", () => {
    expect(compile("-5")).toBe("(-5)");
  });
});

describe("compileFormula, aggregates", () => {
  it("compiles a plain aggregate to a scalar subquery over a SELECT-wrapped bare table reference", () => {
    expect(compile("SUM(orders.amount)")).toBe(`(SELECT SUM("amount") FROM (SELECT * FROM read_csv_auto('orders.csv')))`);
  });

  it("compiles COUNT(table) to COUNT(*), and COUNT(table.column) to COUNT(column)", () => {
    expect(compile("COUNT(orders)")).toBe(`(SELECT COUNT(*) FROM (SELECT * FROM read_csv_auto('orders.csv')))`);
    expect(compile("COUNT(orders.order_id)")).toBe(`(SELECT COUNT("order_id") FROM (SELECT * FROM read_csv_auto('orders.csv')))`);
  });

  it("compiles two aggregates from different tables combined arithmetically, each its own subquery", () => {
    const sql = compile("SUM(orders.amount) / COUNT(customers.customer_id)");
    expect(sql).toContain("read_csv_auto('orders.csv')");
    expect(sql).toContain("read_csv_auto('customers.csv')");
    expect(sql).toMatch(/^\(.*\/ NULLIF\(.*, 0\)\)$/);
  });

  it("wraps every division in NULLIF(right, 0) so a runtime-zero divisor yields NULL, not an error", () => {
    expect(compile("SUM(orders.amount) / COUNT(orders.order_id)")).toBe(
      `((SELECT SUM("amount") FROM (SELECT * FROM read_csv_auto('orders.csv'))) / NULLIF((SELECT COUNT("order_id") FROM (SELECT * FROM read_csv_auto('orders.csv'))), 0))`,
    );
  });

  it("table name lookup in compileFormula is case-insensitive, matching validateFormula's own lookup", () => {
    expect(compile("SUM(ORDERS.amount)")).toContain("read_csv_auto('orders.csv')");
  });
});

describe("compileFormula: CALCULATE filter-context rewrite", () => {
  it("folds a CALCULATE filter into a WHERE clause on the matching aggregate's own subquery", () => {
    const sql = compile('CALCULATE(SUM(orders.amount), orders.status = "shipped")');
    expect(sql).toBe(`(SELECT SUM("amount") FROM (SELECT * FROM read_csv_auto('orders.csv')) WHERE "status" = 'shipped')`);
  });

  it("ANDs multiple filters together in one WHERE clause", () => {
    const sql = compile("CALCULATE(SUM(orders.amount), orders.amount > 10, orders.amount <= 100)");
    expect(sql).toContain(`WHERE "amount" > 10 AND "amount" <= 100`);
  });

  it("only applies a filter to an aggregate over the SAME table, a filter on a different table is silently not applied to this aggregate (disclosed scope)", () => {
    const sql = compile('CALCULATE(SUM(orders.amount), customers.name = "Alice")');
    // The customers.name filter never matches orders' own table, so orders' subquery gets no WHERE.
    expect(sql).toBe(`(SELECT SUM("amount") FROM (SELECT * FROM read_csv_auto('orders.csv')))`);
  });

  it("applies a CALCULATE's filters independently to EACH aggregate whose table matches, when combining two aggregates from the same table", () => {
    const sql = compile('CALCULATE(SUM(orders.amount) / COUNT(orders.order_id), orders.status = "shipped")');
    const whereCount = (sql.match(/WHERE "status" = 'shipped'/g) ?? []).length;
    expect(whereCount).toBe(2); // both the SUM and the COUNT subqueries get the same filter
  });

  it("a nested CALCULATE composes its own filters with an outer arithmetic expression correctly", () => {
    const sql = compile('CALCULATE(SUM(orders.amount), orders.status = "shipped") + 10');
    expect(sql).toBe(`((SELECT SUM("amount") FROM (SELECT * FROM read_csv_auto('orders.csv')) WHERE "status" = 'shipped') + 10)`);
  });
});

describe("compileFormula, defensive fallback", () => {
  it("returns ok:false rather than throwing when a table can't be resolved (should be caught by validateFormula first)", () => {
    const parsed = parseFormula("SUM(unknown_table.x)");
    if (!parsed.ok) throw new Error("unreachable");
    const result = compileFormula(parsed.node, tablesByName);
    expect(result.ok).toBe(false);
  });
});
