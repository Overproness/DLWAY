import { describe, it, expect } from "vitest";
import { parseFormula, type FormulaNode } from "../../../lib/dataHub/measures/parseFormula";

function ok(text: string): FormulaNode {
  const r = parseFormula(text);
  if (!r.ok) throw new Error(`expected parse success for ${JSON.stringify(text)}, got: ${r.message} @ ${r.pos}`);
  return r.node;
}

function fails(text: string): { message: string; pos: number } {
  const r = parseFormula(text);
  if (r.ok) throw new Error(`expected parse failure for ${JSON.stringify(text)}`);
  return { message: r.message, pos: r.pos };
}

describe("parseFormula, literals and arithmetic", () => {
  it("parses a plain number", () => {
    expect(ok("42")).toEqual({ kind: "number", value: 42 });
  });

  it("parses a decimal number", () => {
    expect(ok("3.5")).toEqual({ kind: "number", value: 3.5 });
  });

  it("parses a quoted string", () => {
    expect(ok('"hello"')).toEqual({ kind: "string", value: "hello" });
    expect(ok("'hello'")).toEqual({ kind: "string", value: "hello" });
  });

  it("respects +/- vs */ precedence", () => {
    // 1 + 2 * 3 should parse as 1 + (2 * 3), not (1 + 2) * 3
    const node = ok("1 + 2 * 3");
    expect(node).toEqual({
      kind: "binary",
      op: "+",
      left: { kind: "number", value: 1 },
      right: { kind: "binary", op: "*", left: { kind: "number", value: 2 }, right: { kind: "number", value: 3 } },
    });
  });

  it("respects parentheses overriding precedence", () => {
    const node = ok("(1 + 2) * 3");
    expect(node).toEqual({
      kind: "binary",
      op: "*",
      left: { kind: "binary", op: "+", left: { kind: "number", value: 1 }, right: { kind: "number", value: 2 } },
      right: { kind: "number", value: 3 },
    });
  });

  it("is left-associative for same-precedence operators", () => {
    // 10 - 3 - 2 should be (10 - 3) - 2 = 5, not 10 - (3 - 2) = 9
    const node = ok("10 - 3 - 2");
    expect(node).toEqual({
      kind: "binary",
      op: "-",
      left: { kind: "binary", op: "-", left: { kind: "number", value: 10 }, right: { kind: "number", value: 3 } },
      right: { kind: "number", value: 2 },
    });
  });

  it("parses unary minus, including a doubled unary minus", () => {
    expect(ok("-5")).toEqual({ kind: "unaryMinus", operand: { kind: "number", value: 5 } });
    expect(ok("--5")).toEqual({ kind: "unaryMinus", operand: { kind: "unaryMinus", operand: { kind: "number", value: 5 } } });
  });
});

describe("parseFormula, aggregates", () => {
  it("references imported filenames and column names using escaped backticks", () => {
    expect(ok("AVG(`Iris.csv`.`Sepal length (cm)`)"))
      .toEqual({ kind: "aggregate", fn: "AVG", table: "Iris.csv", column: "Sepal length (cm)" });
    expect(ok("COUNT(`HF Iris download QA`)"))
      .toEqual({ kind: "aggregate", fn: "COUNT", table: "HF Iris download QA", column: null });
    expect(ok("SUM(`name``with``ticks`.amount)"))
      .toEqual({ kind: "aggregate", fn: "SUM", table: "name`with`ticks", column: "amount" });
    expect(fails("SUM(`missing.amount)").message).toContain("Unterminated quoted name");
    expect(fails("COUNT(``)").message).toContain("cannot be empty");
  });
  it("parses SUM/AVG/MIN/MAX(table.column), case-insensitively", () => {
    expect(ok("SUM(orders.amount)")).toEqual({ kind: "aggregate", fn: "SUM", table: "orders", column: "amount" });
    expect(ok("sum(orders.amount)")).toEqual({ kind: "aggregate", fn: "SUM", table: "orders", column: "amount" });
    expect(ok("Avg(orders.amount)")).toEqual({ kind: "aggregate", fn: "AVG", table: "orders", column: "amount" });
    expect(ok("MIN(orders.amount)")).toEqual({ kind: "aggregate", fn: "MIN", table: "orders", column: "amount" });
    expect(ok("MAX(orders.amount)")).toEqual({ kind: "aggregate", fn: "MAX", table: "orders", column: "amount" });
  });

  it("parses COUNT(table.column) and COUNT(table), a bare table means row count", () => {
    expect(ok("COUNT(orders.order_id)")).toEqual({ kind: "aggregate", fn: "COUNT", table: "orders", column: "order_id" });
    expect(ok("COUNT(orders)")).toEqual({ kind: "aggregate", fn: "COUNT", table: "orders", column: null });
  });

  it("rejects SUM/AVG/MIN/MAX with a bare table name (no column)", () => {
    const err = fails("SUM(orders)");
    expect(err.message).toMatch(/needs a column/);
  });

  it("combines two aggregates arithmetically (avg order value)", () => {
    const node = ok("SUM(orders.amount) / COUNT(orders.order_id)");
    expect(node).toEqual({
      kind: "binary",
      op: "/",
      left: { kind: "aggregate", fn: "SUM", table: "orders", column: "amount" },
      right: { kind: "aggregate", fn: "COUNT", table: "orders", column: "order_id" },
    });
  });
});

describe("parseFormula: CALCULATE", () => {
  it("parses CALCULATE with one filter", () => {
    const node = ok('CALCULATE(SUM(orders.amount), orders.status = "shipped")');
    expect(node).toEqual({
      kind: "calculate",
      expr: { kind: "aggregate", fn: "SUM", table: "orders", column: "amount" },
      filters: [{ table: "orders", column: "status", op: "=", value: "shipped" }],
    });
  });

  it("parses CALCULATE with multiple filters and every comparison operator", () => {
    const node = ok("CALCULATE(SUM(orders.amount), orders.amount > 10, orders.amount <= 100, orders.amount != 50)");
    expect(node.kind).toBe("calculate");
    if (node.kind !== "calculate") throw new Error("unreachable");
    expect(node.filters).toEqual([
      { table: "orders", column: "amount", op: ">", value: 10 },
      { table: "orders", column: "amount", op: "<=", value: 100 },
      { table: "orders", column: "amount", op: "!=", value: 50 },
    ]);
  });

  it("normalizes == and <> to the canonical = and != forms", () => {
    const node = ok("CALCULATE(SUM(orders.amount), orders.amount == 5)");
    if (node.kind !== "calculate") throw new Error("unreachable");
    expect(node.filters[0].op).toBe("=");
    const node2 = ok("CALCULATE(SUM(orders.amount), orders.amount <> 5)");
    if (node2.kind !== "calculate") throw new Error("unreachable");
    expect(node2.filters[0].op).toBe("!=");
  });

  it("parses a nested CALCULATE inside an arithmetic expression", () => {
    const node = ok('CALCULATE(SUM(orders.amount), orders.status = "shipped") + 10');
    expect(node.kind).toBe("binary");
  });

  it("rejects a CALCULATE filter missing a comparison operator", () => {
    const err = fails("CALCULATE(SUM(orders.amount), orders.status)");
    expect(err.message).toMatch(/comparison/);
  });
});

describe("parseFormula, errors", () => {
  it("rejects an empty formula", () => {
    expect(fails("").message).toMatch(/empty/i);
    expect(fails("   ").message).toMatch(/empty/i);
  });

  it("rejects a bare column reference outside any aggregate", () => {
    // "orders.amount" alone at the top level isn't a valid primary expression — every leaf
    // column reference must be wrapped in an aggregate, enforced structurally by the grammar
    // itself (there is no path from `primary` to a bare columnRef).
    const err = fails("orders.amount");
    expect(err.message).toMatch(/Unknown function|unexpected/i);
  });

  it("rejects an unterminated string", () => {
    expect(fails('"unterminated').message).toMatch(/Unterminated string/);
  });

  it("rejects an unknown character", () => {
    expect(fails("SUM(orders.amount) & 5").message).toMatch(/Unexpected character/);
  });

  it("rejects unbalanced parentheses", () => {
    expect(() => fails("SUM(orders.amount")).not.toThrow(); // must not throw — returns a ParseResult
    expect(fails("SUM(orders.amount").message).toBeTruthy();
    expect(fails("(1 + 2))").message).toBeTruthy();
  });

  it("reports a real position for a syntax error, not just 0", () => {
    const err = fails("1 + ");
    expect(err.pos).toBeGreaterThan(0);
  });

  it("never throws, always returns a ParseResult", () => {
    for (const bad of ["", "(((", ")))", "SUM(", "CALCULATE()", "1 +++ 2", "SUM(a.b.c)"]) {
      expect(() => parseFormula(bad)).not.toThrow();
    }
  });
});
