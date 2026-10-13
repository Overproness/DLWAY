import { describe, it, expect } from "vitest";
import { formatFieldValue } from "../../../lib/dataHub/erd/fieldFormat";

describe("formatFieldValue", () => {
  it("renders null/undefined as an em dash regardless of format", () => {
    expect(formatFieldValue(null, "currency")).toBe("-");
    expect(formatFieldValue(undefined, "number")).toBe("-");
    expect(formatFieldValue(null, "none")).toBe("-");
  });

  it("'none' is a plain String(value)", () => {
    expect(formatFieldValue(1234.5, "none")).toBe("1234.5");
    expect(formatFieldValue("Alice", "none")).toBe("Alice");
  });

  it("'currency' formats a real number as USD", () => {
    expect(formatFieldValue(1234.5, "currency")).toBe("$1,234.50");
    expect(formatFieldValue(0, "currency")).toBe("$0.00");
  });

  it("'number' formats with thousands separators, capped at 2 decimal places", () => {
    expect(formatFieldValue(1234567, "number")).toBe("1,234,567");
    expect(formatFieldValue(1234.5678, "number")).toBe("1,234.57");
  });

  it("'percent' treats the raw value as already-scaled, 12.3 becomes '12.3%', NOT '1,230%'", () => {
    expect(formatFieldValue(12.3, "percent")).toBe("12.3%");
    expect(formatFieldValue(100, "percent")).toBe("100%");
    expect(formatFieldValue(0, "percent")).toBe("0%");
  });

  it("'date' formats a parseable date string/epoch as a locale date", () => {
    const result = formatFieldValue("2024-01-15", "date");
    expect(result).not.toBe("2024-01-15"); // genuinely reformatted, not passed through
    expect(new Date(result).getUTCFullYear() === 2024 || result.includes("2024")).toBe(true);
  });

  it("falls back to a plain String(value) for a non-numeric value under a numeric format, not garbage", () => {
    expect(formatFieldValue("not a number", "currency")).toBe("not a number");
    expect(formatFieldValue("not a number", "number")).toBe("not a number");
    expect(formatFieldValue("not a number", "percent")).toBe("not a number");
  });

  it("falls back to a plain String(value) for an unparseable value under 'date'", () => {
    expect(formatFieldValue("not a date", "date")).toBe("not a date");
  });
});
