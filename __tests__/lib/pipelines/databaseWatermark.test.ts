// Where an incremental database read starts: the position moved back by the overlap window, written the way the database wrote it, and the
// highest value among the rows read.

import { describe, it, expect } from "vitest";
import { compareWatermark, laterWatermark, maxWatermark, shiftWatermark } from "../../../lib/pipelines/data/databaseWatermark";

describe("shiftWatermark", () => {
  it("takes an overlap off a number, in the column's own units", () => {
    expect(shiftWatermark(1000, 50)).toBe(950);
    expect(shiftWatermark(1000, 0)).toBe(1000);
  });

  it("moves a timestamp back by minutes and writes it the same way it came: a space or a T, with or without a fraction or a zone", () => {
    expect(shiftWatermark("2026-03-01 10:05:00", 10)).toBe("2026-03-01 09:55:00");
    expect(shiftWatermark("2026-03-01T10:05:00Z", 10)).toBe("2026-03-01T09:55:00Z");
    expect(shiftWatermark("2026-03-01T10:05:00.250Z", 1)).toBe("2026-03-01T10:04:00.250Z");
    expect(shiftWatermark("2026-03-01 10:05:00.123456", 5)).toBe("2026-03-01 10:00:00.123000"); // microseconds come back as zeros: earlier, never later
  });

  it("crosses midnight, month and year ends", () => {
    expect(shiftWatermark("2026-03-01 00:05:00", 10)).toBe("2026-02-28 23:55:00");
    expect(shiftWatermark("2026-01-01T00:00:00Z", 1)).toBe("2025-12-31T23:59:00Z");
  });

  it("moves a timestamp that carries an offset by that offset's own clock, and writes it as UTC", () => {
    expect(shiftWatermark("2026-03-01T10:05:00+05:00", 5)).toBe("2026-03-01T05:00:00.000Z"); // 10:05 at +05:00 is 05:05 UTC
  });

  it("moves a date back by whole days (at least one for any overlap)", () => {
    expect(shiftWatermark("2026-03-01", 1)).toBe("2026-02-28");
    expect(shiftWatermark("2026-03-01", 1440)).toBe("2026-02-28");
    expect(shiftWatermark("2026-03-01", 1441)).toBe("2026-02-27");
  });

  it("leaves text it doesn't recognise alone", () => {
    expect(shiftWatermark("not a date", 30)).toBe("not a date");
    expect(shiftWatermark("2026-13-45 99:99:99", 30)).toBe("2026-13-45 99:99:99");
  });
});

describe("comparing and taking the highest", () => {
  it("compares numbers by size and text in order", () => {
    expect(compareWatermark(9, 10)).toBeLessThan(0);
    expect(compareWatermark("2026-03-01 10:00:00", "2026-03-01 09:00:00")).toBeGreaterThan(0);
    expect(compareWatermark("a", "a")).toBe(0);
    expect(laterWatermark(undefined, 3)).toBe(3);
    expect(laterWatermark(5, undefined)).toBe(5);
    expect(laterWatermark(5, 9)).toBe(9);
  });

  it("finds the highest value of the column among the rows, leaving out and counting the empty ones", () => {
    const rows = [{ u: 5 }, { u: 12 }, { u: "" }, { u: null }, { u: 7 }];
    expect(maxWatermark(rows, "u")).toEqual({ ok: true, value: 12, skipped: 2 });
    expect(maxWatermark([{ u: "2026-01-02 00:00:00" }, { u: "2026-01-10 00:00:00" }], "u")).toEqual({ ok: true, value: "2026-01-10 00:00:00", skipped: 0 });
    expect(maxWatermark([], "u")).toEqual({ ok: true, value: undefined, skipped: 0 });
    expect(maxWatermark([{ u: "" }], "u")).toEqual({ ok: true, value: undefined, skipped: 1 });
  });

  it("says when the column isn't there, or holds something that can't mark a position", () => {
    expect(maxWatermark([{ a: 1 }], "u")).toEqual({ ok: false, message: "The rows read have no column “u” to read new rows by." });
    const odd = maxWatermark([{ u: { nested: true } }], "u");
    expect(odd.ok).toBe(false);
  });
});
