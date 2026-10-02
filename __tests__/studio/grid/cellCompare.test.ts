import { describe, it, expect } from "vitest";
import { compareCellValues, matchesPredicate } from "../../../components/studio/grid/cellCompare";

describe("compareCellValues", () => {
  it("compares numbers numerically", () => {
    expect(compareCellValues(2, 10)).toBeLessThan(0);
    expect(compareCellValues(10, 2)).toBeGreaterThan(0);
  });

  it("compares strings lexicographically", () => {
    expect(compareCellValues("apple", "banana")).toBeLessThan(0);
  });

  it("sorts null last regardless of comparison direction", () => {
    expect(compareCellValues(null, 5)).toBeGreaterThan(0);
    expect(compareCellValues(5, null)).toBeLessThan(0);
    expect(compareCellValues(null, null)).toBe(0);
  });

  it("compares booleans with false < true", () => {
    expect(compareCellValues(false, true)).toBeLessThan(0);
    expect(compareCellValues(true, false)).toBeGreaterThan(0);
  });
});

describe("matchesPredicate", () => {
  it("eq/neq", () => {
    expect(matchesPredicate(5, { column: "x", op: "eq", value: 5 })).toBe(true);
    expect(matchesPredicate(5, { column: "x", op: "neq", value: 5 })).toBe(false);
  });

  it("isNull/notNull", () => {
    expect(matchesPredicate(null, { column: "x", op: "isNull" })).toBe(true);
    expect(matchesPredicate(0, { column: "x", op: "isNull" })).toBe(false);
    expect(matchesPredicate(0, { column: "x", op: "notNull" })).toBe(true);
  });

  it("contains is case-insensitive substring match", () => {
    expect(matchesPredicate("Hello World", { column: "x", op: "contains", value: "world" })).toBe(true);
    expect(matchesPredicate("Hello World", { column: "x", op: "contains", value: "xyz" })).toBe(false);
    expect(matchesPredicate(null, { column: "x", op: "contains", value: "x" })).toBe(false);
  });

  it("gt/gte/lt/lte on numbers, null never matches an inequality", () => {
    expect(matchesPredicate(10, { column: "x", op: "gt", value: 5 })).toBe(true);
    expect(matchesPredicate(5, { column: "x", op: "gt", value: 5 })).toBe(false);
    expect(matchesPredicate(5, { column: "x", op: "gte", value: 5 })).toBe(true);
    expect(matchesPredicate(5, { column: "x", op: "lt", value: 10 })).toBe(true);
    expect(matchesPredicate(5, { column: "x", op: "lte", value: 5 })).toBe(true);
    expect(matchesPredicate(null, { column: "x", op: "gt", value: 0 })).toBe(false);
  });
});
