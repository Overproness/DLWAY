// P11 Stage C — time-series processing. References in fixtures/timeSeriesReference.json come from statsmodels (acf, pacf, STL, seasonal_decompose), ruptures (Pelt, Binseg) and pandas (diff, rolling, resample) run on the same
// series (fixtures/mlData.ts makes them from a seed).
import { describe, expect } from "vitest";
import { runOnFrame, step } from "./harness/recipe";
import { gap, near, ok } from "./harness/parity";
import { arSeries, irregularSeries, mulberry32, seasonalSeries, stepSeries } from "./fixtures/mlData";
import reference from "./fixtures/timeSeriesReference.json";
import { classicalDecompose, difference, pacf, acf, stl, pelt, binarySegmentation } from "../../lib/ml/timeSeries";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const col = (df: DataFrame, name: string): (string | number | boolean | null)[] => df.columns.find((c) => c.name === name)!.values as (string | number | boolean | null)[];
const num = (name: string, v: (number | null)[]) => ({ name, type: "float64" as const, values: v });
const txt = (name: string, v: (string | null)[]) => ({ name, type: "string" as const, values: v });
const frame = (...columns: DataFrame["columns"]): DataFrame => ({ rowCount: columns[0].values.length, columns });
const sameNumbers = (actual: (number | string | boolean | null)[], expected: (number | null)[], tolerance: number, what: string): void => {
  expect(actual.length, what).toBe(expected.length);
  expected.forEach((e, i) => {
    if (e === null) expect(actual[i], `${what}[${i}]`).toBeNull();
    else near(actual[i], e, tolerance, `${what}[${i}]`);
  });
};
const daily = (values: number[]): DataFrame => {
  const start = Date.UTC(2024, 0, 1);
  return frame(txt("day", values.map((_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10))), num("value", values));
};

describe("P11 Stage C — time series", () => {
  const seasonal = seasonalSeries();

  ok("P11.S060", "Resample to a period: 240 daily values to weeks (Monday start) and months — the sums and means equal pandas' resample, and a quarter and a year are one row each", async () => {
    const aggs = [{ column: "value", function: "sum", outputName: "total" }, { column: "value", function: "avg", outputName: "mean" }, { column: "value", function: "count", outputName: "days" }];
    const monthly = (await runOnFrame(daily(seasonal), [step("resample-series", { dateColumn: "day", period: "month", aggregations: aggs })])).df;
    expect(col(monthly, "period").slice(0, 3)).toEqual(["2024-01-01", "2024-02-01", "2024-03-01"]);
    sameNumbers(col(monthly, "total"), reference.monthly_sum, 1e-9, "monthly sum");
    sameNumbers(col(monthly, "mean"), reference.monthly_mean, 1e-9, "monthly mean");
    expect(col(monthly, "days").slice(0, 3)).toEqual([31, 29, 31]);
    // 2024-01-01 is a Monday: the first five weeks are blocks of seven days.
    const weekly = (await runOnFrame(daily(seasonal), [step("resample-series", { dateColumn: "day", period: "week", aggregations: [aggs[0]] })])).df;
    const blocks = Array.from({ length: 5 }, (_, k) => seasonal.slice(7 * k, 7 * k + 7).reduce((s, v) => s + v, 0));
    sameNumbers(col(weekly, "total").slice(0, 5), blocks, 1e-9, "weekly sum");
    expect(col(weekly, "period").slice(0, 2)).toEqual(["2024-01-01", "2024-01-08"]);
    const sunday = (await runOnFrame(daily(seasonal), [step("resample-series", { dateColumn: "day", period: "week", weekStartsOn: "0", aggregations: [aggs[0]] })])).df;
    expect(col(sunday, "period")[0]).toBe("2023-12-31");
    const year = (await runOnFrame(daily(seasonal), [step("resample-series", { dateColumn: "day", period: "year", aggregations: [aggs[2]] })])).df;
    expect(col(year, "days")).toEqual([240]);
    const quarter = (await runOnFrame(daily(seasonal), [step("resample-series", { dateColumn: "day", period: "quarter", aggregations: [aggs[2]] })])).df;
    expect(col(quarter, "days")).toEqual([91, 91, 58]);
  });

  ok("P11.S061", "Fill gaps: Mini's four FX rates (1 Jan, 15 Feb, 1 Apr, 1 Jun) become every calendar day from 1 January to 1 June, with the last known rate carried forward (a straight line or 0 are other choices)", async () => {
    const rates = frame(txt("rate_date", ["2024-01-01", "2024-02-15", "2024-04-01", "2024-06-01"]), num("eur_usd", [1.1, 1.08, 1.07, 1.09]));
    const aggs = [{ column: "eur_usd", function: "last", outputName: "rate" }];
    const filled = (await runOnFrame(rates, [step("resample-series", { dateColumn: "rate_date", period: "day", aggregations: aggs, fill: "previous" })])).df;
    expect(filled.rowCount).toBe(153);
    expect(col(filled, "rate")[0]).toBe(1.1);
    expect(col(filled, "rate")[44]).toBe(1.1);
    expect(col(filled, "rate")[45]).toBe(1.08);
    expect(col(filled, "rate")[col(filled, "period").indexOf("2024-03-31")]).toBe(1.08);
    expect(col(filled, "rate")[152]).toBe(1.09);
    const monthLevel = (await runOnFrame(rates, [step("resample-series", { dateColumn: "rate_date", period: "month", aggregations: aggs, fill: "none" })])).df;
    expect(col(monthLevel, "period")).toEqual(["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01", "2024-05-01", "2024-06-01"]);
    expect(col(monthLevel, "rate")).toEqual([1.1, 1.08, null, 1.07, null, 1.09]);
    const linear = (await runOnFrame(rates, [step("resample-series", { dateColumn: "rate_date", period: "month", aggregations: aggs, fill: "linear" })])).df;
    near(col(linear, "rate")[2], 1.075, 1e-12);
    near(col(linear, "rate")[4], 1.08, 1e-12);
    const zero = (await runOnFrame(rates, [step("resample-series", { dateColumn: "rate_date", period: "month", aggregations: [{ column: "eur_usd", function: "count", outputName: "n" }], fill: "zero" })])).df;
    expect(col(zero, "n")).toEqual([1, 1, 0, 1, 0, 1]);
    // Each group on its own: a gap in one customer's months is not filled from another's.
    const two = frame(txt("who", ["a", "a", "b", "b"]), txt("d", ["2024-01-05", "2024-03-05", "2024-02-01", "2024-02-20"]), num("v", [1, 3, 10, 20]));
    const per = (await runOnFrame(two, [step("resample-series", { dateColumn: "d", period: "month", groupByColumns: ["who"], aggregations: [{ column: "v", function: "sum", outputName: "v" }], fill: "zero" })])).df;
    expect(col(per, "who")).toEqual(["a", "a", "a", "b"]);
    expect(col(per, "v")).toEqual([1, 0, 3, 30]);
  });

  ok("P11.S062", "Interpolation: a gap in a column is filled by a straight line, the previous value, or the next", async () => {
    const f = frame(num("x", [10, null, null, 40, null, 60]));
    const linear = (await runOnFrame(f, [step("interpolate-numeric", { method: "linear", columns: ["x"] })])).df;
    expect(col(linear, "x").slice(0, 4)).toEqual([10, 20, 30, 40]);
    const previous = (await runOnFrame(f, [step("fill-forward-backward", { columns: ["x"], direction: "forward" })])).df;
    expect(col(previous, "x")).toEqual([10, 10, 10, 40, 40, 60]);
    const next = (await runOnFrame(f, [step("fill-forward-backward", { columns: ["x"], direction: "backward" })])).df;
    expect(col(next, "x")).toEqual([10, 40, 40, 40, 60, 60]);
  });

  ok("P11.S063", "Lag, lead, differencing and seasonal differencing: equal to pandas' shift and diff (first, second order, and weekly then first)", async () => {
    const f = frame(num("value", seasonal));
    const lagged = (await runOnFrame(f, [step("lag-lead", { columns: ["value"], periods: 2, fillValue: null }), step("lag-lead", { columns: ["value"], periods: -1, fillValue: null })])).df;
    expect(col(lagged, "value_lag_2").slice(0, 3)).toEqual([null, null, seasonal[0]]);
    expect(col(lagged, "value_lead_1").slice(0, 2)).toEqual([seasonal[1], seasonal[2]]);
    const diffs = (await runOnFrame(f, [step("difference-series", { columns: ["value"], order: 1, suffix: "_d1" }), step("difference-series", { columns: ["value"], order: 2, suffix: "_d2" }), step("difference-series", { columns: ["value"], order: 1, seasonalPeriod: 7, suffix: "_sd" })])).df;
    sameNumbers(col(diffs, "value_d1"), reference.diff1, 1e-9, "diff");
    sameNumbers(col(diffs, "value_d2"), reference.diff2, 1e-9, "second difference");
    sameNumbers(col(diffs, "value_sd"), reference.sdiff, 1e-9, "seasonal difference");
    expect(difference([1, 4, 9, 16, 25], 2)).toEqual([null, null, 2, 2, 2]);
  });

  ok("P11.S064", "Rolling statistics by a span of time vs by rows: on readings 1–5 days apart, a 7-day window and a 7-row window differ, and the 7-day mean, sum, count and std equal pandas' rolling('7D')", async () => {
    const { date, value } = irregularSeries();
    const f = frame(txt("date", date), num("value", value));
    const byTime = (await runOnFrame(f, [step("rolling-window", { columns: ["value"], windowBy: "time", timeColumn: "date", span: 7, spanUnit: "days", fn: "mean", minPeriods: 1 })])).df;
    sameNumbers(col(byTime, "value_rolling_7d_mean"), reference.roll7d_mean, 1e-9, "7D mean");
    const sum = (await runOnFrame(f, [step("rolling-window", { columns: ["value"], windowBy: "time", timeColumn: "date", span: 7, spanUnit: "days", fn: "sum" })])).df;
    sameNumbers(col(sum, "value_rolling_7d_sum"), reference.roll7d_sum, 1e-9, "7D sum");
    const count = (await runOnFrame(f, [step("rolling-window", { columns: ["value"], windowBy: "time", timeColumn: "date", span: 7, spanUnit: "days", fn: "count" })])).df;
    sameNumbers(col(count, "value_rolling_7d_count"), reference.roll7d_count, 0, "7D count");
    const min3 = (await runOnFrame(f, [step("rolling-window", { columns: ["value"], windowBy: "time", timeColumn: "date", span: 7, spanUnit: "days", fn: "mean", minPeriods: 3 })])).df;
    sameNumbers(col(min3, "value_rolling_7d_mean"), reference.roll7d_mean_min3, 1e-9, "7D mean, at least 3");
    const std = (await runOnFrame(f, [step("rolling-window", { columns: ["value"], windowBy: "time", timeColumn: "date", span: 30, spanUnit: "days", fn: "std", minPeriods: 2 })])).df;
    // pandas gives no std for one value; ours gives it for two or more.
    sameNumbers(col(std, "value_rolling_30d_std").slice(5), reference.roll30d_std.slice(5), 1e-9, "30D std");
    const byRows = (await runOnFrame(f, [step("rolling-window", { columns: ["value"], windowBy: "rows", window: 7, fn: "mean", minPeriods: 1 })])).df;
    sameNumbers(col(byRows, "value_rolling_7_mean"), reference.roll7rows_mean, 1e-9, "7-row mean");
    // The two differ: readings are up to 5 days apart.
    expect(col(byTime, "value_rolling_7d_mean").some((v, i) => Math.abs((v as number) - (col(byRows, "value_rolling_7_mean")[i] as number)) > 1e-6)).toBe(true);
    // Rows in any order: the window follows the dates.
    const reversed: DataFrame = { rowCount: f.rowCount, columns: f.columns.map((c) => ({ ...c, values: [...c.values].reverse() })) };
    const back = (await runOnFrame(reversed, [step("rolling-window", { columns: ["value"], windowBy: "time", timeColumn: "date", span: 7, spanUnit: "days", fn: "mean" })])).df;
    sameNumbers([...col(back, "value_rolling_7d_mean")].reverse(), reference.roll7d_mean, 1e-9, "7D mean, rows reversed");
  });

  ok("P11.S065", "Autocorrelation and partial autocorrelation: an AR(1) series has an ACF that falls off geometrically and a PACF that stops after lag 1; the values equal statsmodels' acf and pacf (ywm) to 1e-12", async () => {
    const ar = arSeries();
    sameNumbers(acf(ar, 20), reference.acf, 1e-12, "acf");
    sameNumbers(pacf(ar, 20), reference.pacf, 1e-12, "pacf");
    const out = (await runOnFrame(frame(num("x", ar)), [step("autocorrelation", { column: "x", lags: 20 })])).df;
    expect(out.rowCount).toBe(21);
    sameNumbers(col(out, "acf"), reference.acf, 1e-12, "acf (step)");
    sameNumbers(col(out, "pacf"), reference.pacf, 1e-12, "pacf (step)");
    near(col(out, "band")[1], 1.96 / Math.sqrt(300), 1e-12);
    // Lag 1 is strong (about 0.7) and significant; the PACF is significant at lag 1 and not beyond lag 2.
    expect(col(out, "acf")[1] as number).toBeGreaterThan(0.6);
    expect(col(out, "acf_significant")[1]).toBe(true);
    expect(col(out, "pacf_significant").slice(3, 12).filter((v) => v === true).length).toBeLessThanOrEqual(1);
  });

  ok("P11.S066", "Decomposition: STL (default, robust to outliers, with another seasonal window) equals statsmodels' STL to 1e-9, and the classical method equals seasonal_decompose; trend + seasonal + remainder add back to the series", async () => {
    const check = (own: { trend: (number | null)[]; seasonal: number[]; remainder: (number | null)[] }, expected: { trend: (number | null)[]; seasonal: number[]; resid: (number | null)[] }, tolerance: number, what: string): void => {
      sameNumbers(own.trend, expected.trend, tolerance, `${what} trend`);
      sameNumbers(own.seasonal, expected.seasonal, tolerance, `${what} seasonal`);
      sameNumbers(own.remainder, expected.resid, tolerance, `${what} remainder`);
    };
    check(stl(seasonal, { period: 7 }), reference.stl, 1e-9, "STL");
    check(stl(seasonalSeries({ outliers: true }), { period: 7, robust: true }), reference.stlRobust, 1e-9, "robust STL");
    sameNumbers(stl(seasonal, { period: 7, seasonal: 13 }).trend, reference.stl13.trend, 1e-9, "STL seasonal 13");
    check(classicalDecompose(seasonal, 7), reference.classical, 1e-9, "classical");
    const out = (await runOnFrame(frame(num("sales", seasonal)), [step("decompose-series", { column: "sales", method: "stl", period: 7 })])).df;
    sameNumbers(col(out, "sales_trend"), reference.stl.trend, 1e-9, "STL (step) trend");
    col(out, "sales").forEach((v, i) => near((col(out, "sales_trend")[i] as number) + (col(out, "sales_seasonal")[i] as number) + (col(out, "sales_remainder")[i] as number), v as number, 1e-9));
    // With outliers, the robust fit leaves them in the remainder: the largest remainders are at days 50, 130 and 200.
    const outliers = (await runOnFrame(frame(num("sales", seasonalSeries({ outliers: true }))), [step("decompose-series", { column: "sales", method: "stl", period: 7, robust: true })])).df;
    const top = (col(outliers, "sales_remainder") as number[]).map((r, i) => [Math.abs(r), i] as const).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]).sort((a, b) => a - b);
    expect(top).toEqual([50, 130, 200]);
    const multiplicative = (await runOnFrame(frame(num("sales", seasonal)), [step("decompose-series", { column: "sales", method: "classical-multiplicative", period: 7 })])).df;
    near((col(multiplicative, "sales_seasonal") as number[]).slice(0, 7).reduce((s, v) => s + v, 0), 7, 1e-9);
    await expect(runOnFrame(frame(num("x", [1, 2, 3])), [step("decompose-series", { column: "x", method: "stl", period: 7 })])).rejects.toThrow(/two full seasons/);
  });

  ok("P11.S067", "Change-point detection: PELT and binary segmentation find the three level shifts of a noisy series at rows 80, 170 and 230, exactly where ruptures does", async () => {
    const x = stepSeries();
    expect(pelt(x, 30)).toEqual(reference.pelt);
    expect(pelt(x, 100)).toEqual(reference.pelt2);
    expect(binarySegmentation(x, { changes: 3 })).toEqual(reference.binseg);
    const out = (await runOnFrame(frame(num("level", x)), [step("detect-changepoints", { column: "level", method: "pelt", minSize: 2 })])).df;
    expect((col(out, "level_change_point") as boolean[]).map((f, i) => (f ? i : -1)).filter((i) => i >= 0)).toEqual([80, 170, 230]);
    near(col(out, "level_segment_mean")[0], 10, 0.5);
    near(col(out, "level_segment_mean")[100], 16, 0.5);
    expect(new Set(col(out, "level_segment")).size).toBe(4);
    const binary = (await runOnFrame(frame(num("level", x)), [step("detect-changepoints", { column: "level", method: "binary", changes: 3 })])).df;
    expect((col(binary, "level_change_point") as boolean[]).filter(Boolean)).toHaveLength(3);
    // A flat noisy series has no change.
    const rand = mulberry32(99);
    const noise = Array.from({ length: 200 }, () => 5 + (rand() + rand() + rand() + rand() - 2) * 1.5);
    const flat = (await runOnFrame(frame(num("v", noise)), [step("detect-changepoints", { column: "v", method: "pelt", minSize: 5 })])).df;
    expect((col(flat, "v_change_point") as boolean[]).filter(Boolean).length).toBeLessThanOrEqual(1);
  });

  ok("P11.S068", "Time-zone-aware bucketing: events at 02:30 and 23:30 UTC on 15 March fall on different New York days than UTC says (14 and 15 March), and per local day they count differently", async () => {
    const events = frame(txt("at", ["2024-03-15 02:30:00", "2024-03-15 23:30:00", "2024-03-16 03:59:00", "2024-03-16 04:01:00", "2024-03-15 12:00:00"]));
    const local = (await runOnFrame(events, [step("parse-values", { columns: ["at"], kind: "date", fromTimeZone: "UTC", toTimeZone: "America/New_York", suffix: "_ny" }), derive("local_day", "LEFT([at_ny], 10)"), derive("utc_day", "LEFT([at], 10)")])).df;
    expect(col(local, "local_day")).toEqual(["2024-03-14", "2024-03-15", "2024-03-15", "2024-03-16", "2024-03-15"]);
    expect(col(local, "utc_day")).toEqual(["2024-03-15", "2024-03-15", "2024-03-16", "2024-03-16", "2024-03-15"]);
    const perDay = (await runOnFrame(local, [step("aggregate-group-by", { groupByColumns: ["local_day"], aggregations: [{ column: "at", function: "count", outputName: "events" }], keepAllRows: false })])).df;
    expect(Object.fromEntries(col(perDay, "local_day").map((d, i) => [d, col(perDay, "events")[i]]))).toEqual({ "2024-03-14": 1, "2024-03-15": 3, "2024-03-16": 1 });
  });

  ok("P11.S069", "Sessionization: events by one user more than 30 minutes apart start a new session (P08.S120)", async () => {
    const events = frame(txt("user", ["u1", "u1", "u1", "u1", "u2"]), num("minute", [0, 10, 41, 50, 5]));
    const out = (await runOnFrame(events, [step("sessionize", { userColumns: ["user"], timeColumn: ["minute"], gap: 30, unit: "minutes", sessionColumn: "session" })])).df;
    const sessions = col(out, "session");
    // Sessions are numbered within each user: u1 has two (minutes 0 and 10, then 41 and 50), u2 one.
    expect(sessions[0]).toBe(sessions[1]);
    expect(sessions[1]).not.toBe(sessions[2]);
    expect(sessions[2]).toBe(sessions[3]);
    expect(new Set(sessions.slice(0, 4)).size).toBe(2);
  });

  ok("P11.S070", "Event paths: sessions of page views become the steps from page to page (a Sankey's data) and the most common whole paths, with a repeated page counted once", async () => {
    const sessions: [string, string[]][] = [
      ["s1", ["home", "search", "product", "cart", "checkout"]],
      ["s2", ["home", "search", "product", "search", "product", "cart"]],
      ["s3", ["home", "product", "cart", "checkout"]],
      ["s4", ["home", "search", "search", "exit"]],
      ["s5", ["home", "search", "product", "cart", "checkout"]],
    ];
    const rows = sessions.flatMap(([id, pages]) => pages.map((page, i) => ({ id, minute: i, page })));
    const events = frame(txt("session", rows.map((r) => r.id)), num("minute", rows.map((r) => r.minute)), txt("page", rows.map((r) => r.page)));
    const transitions = (await runOnFrame(events, [step("event-paths", { sessionColumn: "session", timeColumn: "minute", eventColumn: "page", output: "transitions", collapseRepeats: true })])).df;
    const find = (step1: number, from: string, to: string): number => {
      const i = col(transitions, "step").findIndex((s, k) => s === step1 && col(transitions, "from")[k] === from && col(transitions, "to")[k] === to);
      return i < 0 ? 0 : (col(transitions, "count")[i] as number);
    };
    expect(find(1, "home", "search")).toBe(4);
    expect(find(1, "home", "product")).toBe(1);
    expect(find(2, "search", "product")).toBe(3);
    expect(find(2, "search", "exit")).toBe(1);
    // s1 and s5 go product → cart at the third step; s3 does it at the second, and s2 (after going back to search) at the fifth.
    expect(find(3, "product", "cart")).toBe(2);
    expect(find(2, "product", "cart")).toBe(1);
    expect(find(5, "product", "cart")).toBe(1);
    const shareAt = col(transitions, "share_of_from")[col(transitions, "step").findIndex((s, k) => s === 1 && col(transitions, "to")[k] === "search")];
    near(shareAt, 4 / 5, 1e-12);
    const paths = (await runOnFrame(events, [step("event-paths", { sessionColumn: "session", timeColumn: "minute", eventColumn: "page", output: "paths", top: 3 })])).df;
    expect(col(paths, "path")[0]).toBe("home > search > product > cart > checkout");
    expect(col(paths, "sessions")[0]).toBe(2);
    near(col(paths, "share")[0], 0.4, 1e-12);
    const repeated = (await runOnFrame(events, [step("event-paths", { sessionColumn: "session", timeColumn: "minute", eventColumn: "page", output: "paths", collapseRepeats: false, top: 10 })])).df;
    expect(col(repeated, "path")).toContain("home > search > search > exit");
  });
});

const derive = (outputName: string, formulaExpression: string) => step("derive-column", { outputName, formulaExpression });
void gap;
