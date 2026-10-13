import { describe, it, expect, afterEach } from "vitest";
import { formatCellValue, parseBooleanLike, resolveFormatSpec, type ColumnFormatSpec } from "../../lib/ml/preprocessing/columnFormat";

const f = (value: number | string | boolean | null, spec: ColumnFormatSpec) => formatCellValue(value, spec);

describe("percentage", () => {
  it("shows a fraction as a percentage and an already-percent value as itself", () => {
    expect(f(0.42, { kind: "percentage", decimalPlaces: 0 })).toBe("42%");
    expect(f(26.5, { kind: "percentage", percentageStored: "percent" })).toBe("26.5%");
    expect(f(0.265, { kind: "percentage", percentageStored: "fraction" })).toBe("26.5%");
  });

  it("decides 'auto' from the column's values, so 26.5 is never shown as 2650%", () => {
    const fractions = resolveFormatSpec({ kind: "percentage", percentageStored: "auto" }, [0.12, 0.5, 1, null]);
    expect(f(0.5, fractions)).toBe("50.0%");
    const percents = resolveFormatSpec({ kind: "percentage", percentageStored: "auto" }, [3, 26.54, 74]);
    expect(f(26.54, percents)).toBe("26.5%");
    expect(f(74, percents)).toBe("74.0%");
  });

  it("leaves an older spec (no percentageStored) exactly as it was", () => {
    expect(f(42, { kind: "percentage", percentageAlreadyScaled: true, decimalPlaces: 0 })).toBe("42%");
    expect(f(0.42, { kind: "percentage", percentageAlreadyScaled: false, decimalPlaces: 0 })).toBe("42%");
  });

  it("never shows a minus sign on a value that rounds to zero", () => {
    expect(f(-0.0001, { kind: "percentage", decimalPlaces: 1 })).toBe("0.0%");
  });
});

describe("numbers and currency", () => {
  it("groups thousands and rounds to the chosen places", () => {
    expect(f(1234567.891, { kind: "number", decimalPlaces: 2 })).toBe("1,234,567.89");
    expect(f(1234567.891, { kind: "number", decimalPlaces: 0, thousandsSeparator: false })).toBe("1234568");
  });

  it("puts the currency symbol before or after, and writes negatives as a minus or in brackets", () => {
    expect(f(1234.5, { kind: "currency", currencySymbol: "€" })).toBe("€1,234.50");
    expect(f(1234.5, { kind: "currency", currencySymbol: "kr", currencyPosition: "after" })).toBe("1,234.50 kr");
    expect(f(-1234.5, { kind: "currency" })).toBe("-$1,234.50");
    expect(f(-1234.5, { kind: "currency", negativeStyle: "parentheses" })).toBe("($1,234.50)");
  });

  it("shows big numbers in K, M or B", () => {
    expect(f(1250000, { kind: "number", units: "M", decimalPlaces: 1 })).toBe("1.3M");
    expect(f(1250000, { kind: "number", units: "auto", decimalPlaces: 2 })).toBe("1.25M");
    expect(f(999, { kind: "number", units: "auto", decimalPlaces: 0 })).toBe("999");
    expect(f(2500000000, { kind: "currency", units: "auto", decimalPlaces: 1 })).toBe("$2.5B");
  });

  it("adds a prefix and a suffix", () => {
    expect(f(18, { kind: "number", suffix: " months" })).toBe("18 months");
    expect(f(18, { kind: "number", prefix: "~" })).toBe("~18");
  });

  it("writes scientific notation", () => {
    expect(f(12345, { kind: "scientific", decimalPlaces: 2 })).toBe("1.23E+04");
    expect(f(0.00012, { kind: "scientific", decimalPlaces: 1 })).toBe("1.2E-04");
  });

  it("returns what it can't read as a number unchanged, and nothing for an empty cell", () => {
    expect(f("n/a", { kind: "currency" })).toBe("n/a");
    expect(f(true, { kind: "number" })).toBe("true");
    expect(f(null, { kind: "number" })).toBe("");
  });
});

describe("true / false", () => {
  it("reads the usual spellings", () => {
    expect(["Yes", "y", "TRUE", 1, true, "on"].map(parseBooleanLike)).toEqual([true, true, true, true, true, true]);
    expect(["No", "n", "false", 0, false, "off"].map(parseBooleanLike)).toEqual([false, false, false, false, false, false]);
    expect(parseBooleanLike("maybe")).toBeNull();
    expect(parseBooleanLike(2)).toBeNull();
  });

  it("shows two labels of the person's choosing, Yes / No by default", () => {
    expect(f("TRUE", { kind: "boolean" })).toBe("Yes");
    expect(f(0, { kind: "boolean", booleanLabels: ["Churned", "Stayed"] })).toBe("Stayed");
    expect(f("maybe", { kind: "boolean" })).toBe("maybe");
  });
});

describe("dates", () => {
  const original = process.env.TZ;
  afterEach(() => {
    process.env.TZ = original;
  });

  it("does not replace the letters of a month name that look like another token (December contains a D)", () => {
    expect(f("2024-12-05", { kind: "date", dateFormat: "MMM D, YYYY" })).toBe("Dec 5, 2024");
    expect(f("2024-08-05", { kind: "date", dateFormat: "D MMM YYYY" })).toBe("5 Aug 2024");
    expect(f("2024-12-05", { kind: "date", dateFormat: "MMMM D, YYYY" })).toBe("December 5, 2024");
  });

  it("formats a date-only value as that calendar day whatever the time zone", () => {
    // Midnight UTC, printed in a zone west of Greenwich, is the day before — a date with no time must not be read that way.
    process.env.TZ = "America/Los_Angeles";
    expect(f("2024-01-05", { kind: "date", dateFormat: "YYYY-MM-DD" })).toBe("2024-01-05");
    process.env.TZ = "Pacific/Auckland";
    expect(f("2024-01-05", { kind: "date", dateFormat: "YYYY-MM-DD" })).toBe("2024-01-05");
  });

  it("formats times, date-times and weekday names", () => {
    expect(f("2024-03-09T13:45:10", { kind: "time", timeFormat: "hh:mm A" })).toBe("01:45 PM");
    expect(f("2024-03-09T13:45:10", { kind: "datetime", dateFormat: "YYYY-MM-DD", timeFormat: "HH:mm:ss" })).toBe("2024-03-09 13:45:10");
    expect(f("2024-03-09", { kind: "date", dateFormat: "dddd, MMM D" })).toBe("Saturday, Mar 9");
  });

  it("returns text that isn't a date unchanged", () => {
    expect(f("soon", { kind: "date" })).toBe("soon");
  });
});

describe("an empty cell", () => {
  it("stays empty in every numeric format instead of showing as 0", () => {
    for (const kind of ["number", "currency", "percentage", "scientific"] as const) {
      expect(formatCellValue("", { kind })).toBe("");
      expect(formatCellValue("   ", { kind })).toBe("");
      expect(formatCellValue(null, { kind })).toBe("");
    }
    expect(formatCellValue(0, { kind: "number" })).toBe("0");
  });
});
