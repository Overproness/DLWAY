import { describe, it, expect } from "vitest";
import { quoteIdent, quoteLiteral } from "../../../lib/dataHub/engine/sql";

describe("quoteIdent", () => {
  it("wraps a plain identifier in double quotes", () => {
    expect(quoteIdent("my_table")).toBe('"my_table"');
  });

  it("escapes an embedded double quote by doubling it", () => {
    expect(quoteIdent('evil"; DROP TABLE users; --')).toBe('"evil""; DROP TABLE users; --"');
  });

  it("neutralizes a single-quote-based injection attempt (no meaning inside double quotes)", () => {
    expect(quoteIdent("a'; DROP TABLE users; --")).toBe('"a\'; DROP TABLE users; --"');
  });

  it("preserves unicode and whitespace as literal identifier content", () => {
    expect(quoteIdent("café データ")).toBe('"café データ"');
  });
});

describe("quoteLiteral", () => {
  it("wraps a plain string in single quotes", () => {
    expect(quoteLiteral("hello")).toBe("'hello'");
  });

  it("escapes an embedded single quote by doubling it", () => {
    expect(quoteLiteral("O'Brien")).toBe("'O''Brien'");
  });

  it("neutralizes a classic injection payload", () => {
    expect(quoteLiteral("x'; DROP TABLE users; --")).toBe("'x''; DROP TABLE users; --'");
  });

  it("handles an empty string", () => {
    expect(quoteLiteral("")).toBe("''");
  });
});
