// What every admin page needs to read a report: the ranges asked for (from the address), the keys' secret, the time zone and who is left out.

import { analyticsConfig } from "@/lib/analytics/server";
import { dayOf } from "@/lib/analytics/day";
import { resolveRange, type Ranges } from "@/lib/analytics/reports/range";
import { mongoReader } from "@/lib/analytics/reports/reader";
import { cached, type ReportContext } from "@/lib/analytics/reports/build";
import { logger } from "@/lib/logger";

export interface PageParams {
  range?: string;
  from?: string;
  to?: string;
  compare?: string;
}

export type AdminContext = { ok: true; ctx: ReportContext; ranges: Ranges; timeZone: string } | { ok: false; reason: string };

/** The context for a page, or why analytics is not running. */
export function adminContext(params: PageParams, now = Date.now()): AdminContext {
  const config = analyticsConfig();
  if (!config.enabled || !config.secret) return { ok: false, reason: "Analytics is switched off. Set ANALYTICS_ENABLED=true on the server (the keys are made from JWT_SECRET unless ANALYTICS_SECRET is set), then restart." };
  const ranges = resolveRange(params, dayOf(now, config.timeZone));
  return { ok: true, ranges, timeZone: config.timeZone, ctx: { reader: mongoReader(), ranges, secret: config.secret, timeZone: config.timeZone, leftOut: [...config.excluded, ...config.admins], now } };
}

/** Params as the address gives them: a repeated query value becomes its first. */
export function paramsOf(raw: Record<string, string | string[] | undefined>): PageParams {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  return { range: one(raw.range), from: one(raw.from), to: one(raw.to), compare: one(raw.compare) };
}

export type ReportRun<T> = { state: "off" | "error"; reason: string } | { state: "ok"; data: T; ranges: Ranges; timeZone: string };

/** Runs one report for a page. A database that cannot be reached shows as a message on the page, not as a crash. */
export async function runReport<T>(name: string, params: PageParams, build: (ctx: ReportContext) => Promise<T>): Promise<ReportRun<T>> {
  const context = adminContext(params);
  if (!context.ok) return { state: "off", reason: context.reason };
  const { ctx, ranges, timeZone } = context;
  try {
    // The same range read twice within five minutes is answered from memory.
    const key = `${name}|${ranges.current.from}|${ranges.current.to}|${ranges.previous ? 1 : 0}`;
    const data = await cached(key, async () => {
      const result = await build(ctx);
      return result;
    });
    return { state: "ok", data, ranges, timeZone };
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error), report: name }, "admin analytics: a report could not be read");
    return { state: "error", reason: `The numbers could not be read from the database: ${error instanceof Error ? error.message : String(error)}` };
  }
}
