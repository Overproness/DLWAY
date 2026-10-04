// How a database cell becomes a value in Studio: numbers stay numbers, numeric-looking text from a driver becomes a number, and an integer too big
// for a number (a BIGINT id) stays exact as text instead of being rounded.

import { describe, it, expect } from "vitest";
import { cellToStudioValue, inferColumnType, isUnsafeIntegerText } from "../../lib/database/rows";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("cellToStudioValue", () => {
  it("turns numbers, numeric text, booleans, dates and empties into what a table shows", () => {
    expect(cellToStudioValue(42)).toBe(42);
    expect(cellToStudioValue("12.50")).toBe(12.5); // a DECIMAL arrives as text and is a number here
    expect(cellToStudioValue("hello")).toBe("hello");
    expect(cellToStudioValue(true)).toBe("true");
    expect(cellToStudioValue(new Date("2026-03-01T10:00:00.000Z"))).toBe("2026-03-01T10:00:00.000Z");
    expect(cellToStudioValue(null)).toBe("");
    expect(cellToStudioValue("")).toBe("");
    expect(cellToStudioValue(Number.NaN)).toBe("");
  });

  it("keeps an integer too big for a number exactly as it is, whether it arrives as text or as a bigint", () => {
    expect(cellToStudioValue("9007199254740993")).toBe("9007199254740993");
    expect(cellToStudioValue("-9007199254740993")).toBe("-9007199254740993");
    expect(cellToStudioValue(BigInt("9007199254740993"))).toBe("9007199254740993");
  });

  it("still turns a long number that fits, and a long decimal, into a number", () => {
    expect(cellToStudioValue("9007199254740991")).toBe(9007199254740991); // the largest safe integer
    expect(cellToStudioValue("1234567890123456")).toBe(1234567890123456);
    expect(cellToStudioValue("12345678901234567.5")).toBe(12345678901234568); // a decimal: not an identifier
  });
});

describe("isUnsafeIntegerText", () => {
  it("is true only for whole numbers beyond 2^53", () => {
    expect(isUnsafeIntegerText("9007199254740993")).toBe(true);
    expect(isUnsafeIntegerText(" 99999999999999999999 ")).toBe(true);
    expect(isUnsafeIntegerText("9007199254740991")).toBe(false);
    expect(isUnsafeIntegerText("123")).toBe(false);
    expect(isUnsafeIntegerText("1.5e30")).toBe(false);
    expect(isUnsafeIntegerText("id-9007199254740993")).toBe(false);
  });
});

describe("a column of big identifiers", () => {
  it("is text, and arrives in a table without a digit changed", () => {
    expect(inferColumnType(["9007199254740993", "9007199254740995"])).toBe("string");
    expect(inferColumnType([BigInt("9007199254740993")])).toBe("string");
    expect(inferColumnType(["1", "2.5"])).toBe("float64");
    const df = dfFromRecords([{ id: "9007199254740993" }, { id: "9007199254740995" }]);
    expect(df.columns[0].type).toBe("string");
    expect(df.columns[0].values).toEqual(["9007199254740993", "9007199254740995"]);
  });
});

describe("text that only looks like a number to JavaScript", () => {
  it("stays text: exponent notation, hex, Infinity and an ObjectId that happens to read as a number", () => {
    for (const text of ["65000000000000000000e10", "1e3", "0x1A", "Infinity", "-Infinity", "NaN", "1_000", "12abc"]) {
      expect(cellToStudioValue(text), text).toBe(text);
    }
    expect(inferColumnType(["65000000000000000000e10", "65000000000000000001e10"])).toBe("string");
    expect(inferColumnType(["1", "0x10"])).toBe("string");
  });

  it("still reads plain decimals, signed, padded and with a leading or trailing point, as numbers", () => {
    expect(cellToStudioValue("12.50")).toBe(12.5);
    expect(cellToStudioValue("-0.5")).toBe(-0.5);
    expect(cellToStudioValue("+7")).toBe(7);
    expect(cellToStudioValue(" 42 ")).toBe(42);
    expect(cellToStudioValue(".5")).toBe(0.5);
    expect(cellToStudioValue("5.")).toBe(5);
    expect(inferColumnType(["1", "2.5", "-3"])).toBe("float64");
  });
});
