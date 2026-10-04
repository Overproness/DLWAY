import { describe, it, expect } from "vitest";
import { coerceCell, coerceDecimal, decimalScaleOf, tableRows } from "../../../lib/dataHub/engine/duckdb";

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
    expect(coerceCell(new DecimalBigNum("12.34"))).toBe(12.34); // a value that already reads as a fraction is left as it is
    expect(coerceCell(new DecimalBigNum("123456789012345678901234"))).toBe("123456789012345678901234");
  });

  describe("DECIMAL columns, whose values Arrow hands over unscaled", () => {
    // What duckdb-wasm really returns: String() of a DECIMAL(10,1) 1.5 is "15" — the scale lives only on the column's type.
    class DecimalBigNum {
      constructor(private readonly unscaled: string) {}
      toString() {
        return this.unscaled;
      }
    }
    const decimal = (unscaled: string, scale: number) => coerceDecimal(new DecimalBigNum(unscaled), scale);

    it("reads the scale off the column type", () => {
      expect(decimalScaleOf({ toString: () => "Decimal[10e+1]", scale: 1 })).toBe(1);
      expect(decimalScaleOf({ toString: () => "Decimal[38e+0]", scale: 0 })).toBe(0);
      expect(decimalScaleOf({ toString: () => "Int64" })).toBe(0);
      expect(decimalScaleOf({ toString: () => "Decimal[10e+2]" })).toBe(0); // no scale to read: left as it was
    });

    it("puts the decimal point back", () => {
      expect(decimal("15", 1)).toBe(1.5);
      expect(decimal("12345", 3)).toBe(12.345);
      expect(decimal("10000", 2)).toBe(100);
      expect(decimal("-225", 2)).toBe(-2.25);
      expect(decimal("5", 2)).toBe(0.05); // fewer digits than the scale
      expect(decimal("-5", 1)).toBe(-0.5);
      expect(decimal("0", 3)).toBe(0);
      expect(decimal("225", 1)).toBe(22.5);
    });

    it("keeps the decimal text when a double would round it, as for a big integer", () => {
      expect(decimal("12345678901234567895", 1)).toBe("1234567890123456789.5");
      expect(decimal("100000000000000000000000", 2)).toBe("1000000000000000000000");
    });

    it("leaves a scale of zero, a null and a value that already reads as a fraction alone", () => {
      expect(decimal("300", 0)).toBe(300);
      expect(coerceDecimal(null, 2)).toBe(null);
      expect(coerceDecimal(undefined, 2)).toBe(undefined);
      expect(coerceDecimal(1.5, 1)).toBe(1.5);
      expect(coerceDecimal("hello", 2)).toBe("hello");
    });

    it("scales a whole result by each column's own type", () => {
      const table = {
        schema: { fields: [{ type: { toString: () => "Utf8" } }, { type: { toString: () => "Decimal[10e+2]", scale: 2 } }, { type: { toString: () => "Int64" } }] },
        *[Symbol.iterator]() {
          yield { toArray: () => ["a", new DecimalBigNum("1050"), BigInt(7)] };
          yield { toArray: () => ["b", null, BigInt(8)] };
        },
      };
      expect(tableRows(table)).toEqual([
        ["a", 10.5, 7],
        ["b", null, 8],
      ]);
    });
  });

  it("leaves an unrelated object (Date, plain object) alone", () => {
    const d = new Date(0);
    expect(coerceCell(d)).toBe(d);
    const o = { a: 1 };
    expect(coerceCell(o)).toBe(o);
  });
});
