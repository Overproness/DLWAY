import { describe, it, expect } from "vitest";
import { coerceCell } from "../../../lib/dataHub/engine/duckdb";

describe("coerceCell", () => {
  it("downgrades a safe-integer bigint to a plain number", () => {
    expect(coerceCell(BigInt(42))).toBe(42);
    expect(coerceCell(BigInt(0))).toBe(0);
    expect(coerceCell(BigInt(-7))).toBe(-7);
  });

  it("downgrades a bigint beyond Number.MAX_SAFE_INTEGER to a string instead of losing precision", () => {
    const huge = BigInt("9007199254740993"); // MAX_SAFE_INTEGER + 2, not exactly representable as a double
    expect(coerceCell(huge)).toBe("9007199254740993");
  });

  it("passes through non-bigint values unchanged", () => {
    expect(coerceCell("hello")).toBe("hello");
    expect(coerceCell(3.14)).toBe(3.14);
    expect(coerceCell(null)).toBe(null);
    expect(coerceCell(undefined)).toBe(undefined);
    expect(coerceCell(true)).toBe(true);
  });

  it("downgrades a DuckDB HUGEINT/DECIMAL (DecimalBigNum) to a clean number, string only on precision loss", () => {
    // Mirrors duckdb-wasm's DecimalBigNum: an object whose String() is clean but toJSON() isn't.
    class DecimalBigNum {
      constructor(private readonly repr: string) {}
      toString() {
        return this.repr;
      }
      toJSON() {
        return `"${this.repr}"`; // the actual bug — a pre-quoted string
      }
    }
    expect(coerceCell(new DecimalBigNum("300"))).toBe(300);
    expect(coerceCell(new DecimalBigNum("-42"))).toBe(-42);
    expect(coerceCell(new DecimalBigNum("12.34"))).toBe(12.34);
    expect(coerceCell(new DecimalBigNum("123456789012345678901234"))).toBe("123456789012345678901234");
  });

  it("leaves an unrelated object (Date, plain object) alone", () => {
    const d = new Date(0);
    expect(coerceCell(d)).toBe(d);
    const o = { a: 1 };
    expect(coerceCell(o)).toBe(o);
  });
});
