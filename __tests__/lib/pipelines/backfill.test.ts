// Backfill: the time windows of a past period, and running a pipeline once per window with the window's dates as parameters.

import { describe, it, expect } from "vitest";
import { MAX_BACKFILL_WINDOWS, planNumberWindows, planWindows } from "../../../lib/pipelines/runtime/backfill";

describe("planning the windows of a number range", () => {
  const spans = (start: number, end: number, every: number) => {
    const result = planNumberWindows({ start, end, every });
    if (!result.ok) throw new Error(result.message);
    return result.windows.map((w) => `${w.from}→${w.to}`);
  };

  it("makes half-open windows from the start, the last cut off at the end", () => {
    expect(spans(0, 1000, 250)).toEqual(["0→250", "250→500", "500→750", "750→1000"]);
    expect(spans(0, 1000, 300)).toEqual(["0→300", "300→600", "600→900", "900→1000"]);
    expect(spans(5, 6, 10)).toEqual(["5→6"]);
    expect(spans(-100, 100, 100)).toEqual(["-100→0", "0→100"]);
  });

  it("counts from the start each time, so fractions do not drift", () => {
    expect(spans(0, 1, 0.1).slice(0, 4)).toEqual(["0→0.1", "0.1→0.2", "0.2→0.3", "0.3→0.4"]);
    expect(spans(0, 1, 0.1)).toHaveLength(10);
  });

  it("refuses ranges and sizes that make no sense, and more than the limit", () => {
    expect(planNumberWindows({ start: Number.NaN, end: 10, every: 1 })).toMatchObject({ ok: false, message: expect.stringContaining("first value isn't a number") });
    expect(planNumberWindows({ start: 0, end: Number.NaN, every: 1 })).toMatchObject({ ok: false });
    expect(planNumberWindows({ start: 10, end: 10, every: 1 })).toMatchObject({ ok: false, message: expect.stringContaining("must be below") });
    for (const every of [0, -5, Number.NaN, Infinity]) expect(planNumberWindows({ start: 0, end: 10, every })).toMatchObject({ ok: false, message: expect.stringContaining("longer than 0") });
    const exact = planNumberWindows({ start: 0, end: MAX_BACKFILL_WINDOWS, every: 1 });
    expect(exact.ok && exact.windows.length).toBe(MAX_BACKFILL_WINDOWS);
    expect(planNumberWindows({ start: 0, end: MAX_BACKFILL_WINDOWS + 1, every: 1 })).toMatchObject({ ok: false, message: expect.stringContaining("more than") });
  });
});

const plan = (start: string, end: string, every: number, unit: "day" | "week" | "month") => planWindows({ start, end, every, unit });
const windows = (start: string, end: string, every: number, unit: "day" | "week" | "month") => {
  const result = plan(start, end, every, unit);
  if (!result.ok) throw new Error(result.message);
  return result.windows.map((w) => `${w.from}→${w.to}`);
};

describe("planning the windows of a period", () => {
  it("makes whole calendar months that meet without overlapping, oldest first", () => {
    expect(windows("2026-01-01", "2026-04-01", 1, "month")).toEqual(["2026-01-01→2026-02-01", "2026-02-01→2026-03-01", "2026-03-01→2026-04-01"]);
  });

  it("cuts the last window off at the end date", () => {
    expect(windows("2026-01-01", "2026-01-20", 1, "week")).toEqual(["2026-01-01→2026-01-08", "2026-01-08→2026-01-15", "2026-01-15→2026-01-20"]);
    expect(windows("2026-01-01", "2026-01-25", 10, "day")).toEqual(["2026-01-01→2026-01-11", "2026-01-11→2026-01-21", "2026-01-21→2026-01-25"]);
  });

  it("is one window when the period is shorter than a window", () => {
    expect(windows("2026-01-01", "2026-01-03", 1, "month")).toEqual(["2026-01-01→2026-01-03"]);
  });

  it("counts months from the start, so a short month never shifts the later ones", () => {
    expect(windows("2026-01-31", "2026-05-01", 1, "month")).toEqual(["2026-01-31→2026-02-28", "2026-02-28→2026-03-31", "2026-03-31→2026-04-30", "2026-04-30→2026-05-01"]);
    expect(windows("2028-01-31", "2028-04-01", 1, "month")).toEqual(["2028-01-31→2028-02-29", "2028-02-29→2028-03-31", "2028-03-31→2028-04-01"]); // a leap year
  });

  it("steps over year ends and by several months at once", () => {
    expect(windows("2025-11-01", "2026-03-01", 1, "month")).toEqual(["2025-11-01→2025-12-01", "2025-12-01→2026-01-01", "2026-01-01→2026-02-01", "2026-02-01→2026-03-01"]);
    expect(windows("2025-01-01", "2026-01-01", 3, "month")).toEqual(["2025-01-01→2025-04-01", "2025-04-01→2025-07-01", "2025-07-01→2025-10-01", "2025-10-01→2026-01-01"]);
  });

  it("refuses dates that are not real, a period that runs backwards, and window lengths that make no sense", () => {
    expect(plan("2026-02-30", "2026-03-01", 1, "day")).toMatchObject({ ok: false, message: expect.stringContaining("start isn't a date") });
    expect(plan("2026-01-01", "01/03/2026", 1, "day")).toMatchObject({ ok: false, message: expect.stringContaining("end isn't a date") });
    expect(plan("2026-03-01", "2026-03-01", 1, "day")).toMatchObject({ ok: false, message: expect.stringContaining("before the end") });
    expect(plan("2026-03-02", "2026-03-01", 1, "day")).toMatchObject({ ok: false });
    for (const every of [0, -1, 1.5, 367, Number.NaN]) expect(plan("2026-01-01", "2026-02-01", every, "day")).toMatchObject({ ok: false, message: expect.stringContaining("whole number") });
  });

  it("allows exactly the limit and refuses one window more", () => {
    const exact = plan("2026-01-01", "2026-03-02", 1, "day"); // 60 days
    expect(exact.ok && exact.windows.length).toBe(MAX_BACKFILL_WINDOWS);
    const over = plan("2026-01-01", "2026-03-03", 1, "day");
    expect(over).toMatchObject({ ok: false, message: expect.stringContaining(`more than ${MAX_BACKFILL_WINDOWS} windows`) });
  });
});
