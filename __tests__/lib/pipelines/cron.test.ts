import { describe, expect, it } from "vitest";
import { nextCronOccurrence, parseCron } from "../../../lib/pipelines/cron";

// Local clock times, so the tests hold in any time zone.
const at = (year: number, month: number, day: number, hour = 0, minute = 0) => new Date(year, month - 1, day, hour, minute, 0, 0).getTime();

function next(expression: string, from: number): number | null {
  const parsed = parseCron(expression);
  if (!parsed.ok) throw new Error(parsed.message);
  return nextCronOccurrence(parsed.spec, from);
}

describe("reading a cron expression", () => {
  it("accepts wildcards, lists, ranges, steps and names", () => {
    for (const ok of ["* * * * *", "*/15 * * * *", "0 9-17 * * 1-5", "30 8 1,15 * *", "0 0 * jan,jul mon", "0-30/10 */6 * * *", "5/20 * * * *", "0 12 * * 7", "0 0 * * SUN"]) {
      expect(parseCron(ok).ok, ok).toBe(true);
    }
  });

  it("says what is wrong instead of guessing", () => {
    const cases: [string, string][] = [
      ["* * * *", "five parts"],
      ["* * * * * *", "five parts"],
      ["60 * * * *", "minute"],
      ["* 24 * * *", "hour"],
      ["* * 0 * *", "day of month"],
      ["* * 32 * *", "day of month"],
      ["* * * 13 *", "month"],
      ["* * * * 8", "day of week"],
      ["*/0 * * * *", "at least 1"],
      ["5-1 * * * *", "minute"],
      ["a * * * *", "minute"],
      ["1,,2 * * * *", "minute"],
      ["1/2/3 * * * *", "minute"],
    ];
    for (const [expression, mention] of cases) {
      const result = parseCron(expression);
      expect(result.ok, expression).toBe(false);
      if (!result.ok) expect(result.message, expression).toContain(mention);
    }
  });

  it("refuses a schedule that can never come due", () => {
    const result = parseCron("0 0 30 2 *");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("never comes due");
  });
});

describe("the next time a schedule comes due", () => {
  it("every 15 minutes rounds up to the next quarter hour, and is always strictly later", () => {
    expect(next("*/15 * * * *", at(2026, 3, 10, 9, 7))).toBe(at(2026, 3, 10, 9, 15));
    expect(next("*/15 * * * *", at(2026, 3, 10, 9, 15))).toBe(at(2026, 3, 10, 9, 30));
    expect(next("*/15 * * * *", at(2026, 3, 10, 9, 45) + 30_000)).toBe(at(2026, 3, 10, 10, 0));
  });

  it("weekdays at 08:30 skip the weekend", () => {
    // 2026-03-13 is a Friday, 03-14 Saturday, 03-16 Monday.
    expect(next("30 8 * * 1-5", at(2026, 3, 13, 9, 0))).toBe(at(2026, 3, 16, 8, 30));
    expect(next("30 8 * * 1-5", at(2026, 3, 13, 7, 0))).toBe(at(2026, 3, 13, 8, 30));
    expect(new Date(next("30 8 * * 1-5", at(2026, 3, 14, 12, 0))!).getDay()).toBe(1);
  });

  it("treats 7 and sun as Sunday", () => {
    // 2026-03-15 is a Sunday.
    expect(next("0 12 * * 7", at(2026, 3, 10, 0, 0))).toBe(at(2026, 3, 15, 12, 0));
    expect(next("0 12 * * sun", at(2026, 3, 10, 0, 0))).toBe(at(2026, 3, 15, 12, 0));
  });

  it("month names and a day of the month, across a year boundary", () => {
    expect(next("0 6 1 jan *", at(2026, 3, 10))).toBe(at(2027, 1, 1, 6, 0));
    expect(next("0 0 1 * *", at(2026, 12, 31, 23, 59))).toBe(at(2027, 1, 1, 0, 0));
  });

  it("with both day fields restricted, a day matches if EITHER does", () => {
    // The 13th or any Friday: from Thu 2026-03-12, the next is Friday the 13th (both), then Fri the 20th.
    expect(next("0 0 13 * fri", at(2026, 3, 12, 12, 0))).toBe(at(2026, 3, 13, 0, 0));
    expect(next("0 0 13 * fri", at(2026, 3, 13, 12, 0))).toBe(at(2026, 3, 20, 0, 0));
    // The 1st or a Monday: from Sat 2026-03-14 the next Monday is the 16th.
    expect(next("0 0 1 * mon", at(2026, 3, 14, 12, 0))).toBe(at(2026, 3, 16, 0, 0));
  });

  it("steps starting somewhere and ranges with steps", () => {
    expect(next("5/20 * * * *", at(2026, 3, 10, 9, 0))).toBe(at(2026, 3, 10, 9, 5));
    expect(next("5/20 * * * *", at(2026, 3, 10, 9, 5))).toBe(at(2026, 3, 10, 9, 25));
    expect(next("0-30/10 12 * * *", at(2026, 3, 10, 12, 10))).toBe(at(2026, 3, 10, 12, 20));
    expect(next("0-30/10 12 * * *", at(2026, 3, 10, 12, 30))).toBe(at(2026, 3, 11, 12, 0));
  });

  it("finds a leap day years ahead", () => {
    expect(next("0 0 29 2 *", at(2026, 3, 1))).toBe(at(2028, 2, 29, 0, 0));
  });
});
