// What the server itself knows about accounts, counted apart from the usage events and never joined to them: a signup (where it came
// from) and "this account was active today". Both are stored under a keyed hash of the account id (keys.ts), so the number of people
// using DLWAY can be answered without any click or module visit being tied to anyone. They are recorded on the server, from the places
// that already know an account exists (sign-up, the Studio opening, a session refresh), so they cannot be inflated by made-up events.
// Failures are swallowed: counting must never get in the way of signing in.

import { analyticsConfig } from "./server";
import { analyticsKey } from "./keys";
import { dayOf } from "./day";
import { isExcludedAccount } from "./exclusion";
import { logger } from "@/lib/logger";

const DAY_MS = 86_400_000;
const ACTIVE_RETENTION_DAYS = 760;

export interface AccountSource {
  /** The referring site's host and the campaign tags, read from the short-lived dlway_src cookie. */
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
}

/** The cookie value the browser leaves for the server to read at sign-up or download: "ref|source|medium|campaign|content", each
 *  reduced to plain characters (older cookies hold only "ref|source"). */
export function parseSourceCookie(value: string | undefined | null): AccountSource {
  if (!value) return {};
  const [ref, source, medium, campaign, content] = value.split("|");
  const host = (ref ?? "").toLowerCase().replace(/[^a-z0-9.-]/g, "").slice(0, 60);
  const token = (v: string | undefined) => (v ?? "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
  const out: AccountSource = {};
  if (host) out.ref = host;
  if (token(source)) out.utmSource = token(source);
  if (token(medium)) out.utmMedium = token(medium);
  if (token(campaign)) out.utmCampaign = token(campaign);
  if (token(content)) out.utmContent = token(content);
  return out;
}

/** The source fields a signup keeps: only the ones that were given. */
function sourceFields(source: AccountSource | undefined): Partial<AccountSource> {
  const out: Partial<AccountSource> = {};
  for (const key of ["ref", "utmSource", "utmMedium", "utmCampaign", "utmContent"] as const) if (source?.[key]) out[key] = source[key];
  return out;
}

async function allowed(userId: string, email: string | null | undefined) {
  const config = analyticsConfig();
  if (!config.enabled || !config.secret) return null;
  const account = { userId, email };
  if (isExcludedAccount(account, config.excluded) || isExcludedAccount(account, config.admins)) return null;
  try {
    // An installation set up as industry or offline collects nothing, whatever else is switched on.
    const { installationPolicy } = await import("@/lib/ai/server-policy");
    if (installationPolicy().mode !== "normal") return null;
  } catch {
    return null;
  }
  return config;
}

export async function recordSignup(input: { userId: string; email: string; method: "email" | "google" | "github"; source?: AccountSource }): Promise<void> {
  try {
    const config = await allowed(input.userId, input.email);
    if (!config?.secret) return;
    const { analyticsModels } = await import("./models");
    const { Signup } = await analyticsModels();
    const now = Date.now();
    await Signup.updateOne(
      { accountKey: analyticsKey(config.secret, "account", input.userId) },
      { $setOnInsert: { at: new Date(now), day: dayOf(now, config.timeZone), method: input.method, ...sourceFields(input.source) } },
      { upsert: true },
    );
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "analytics: could not record a signup");
  }
}

const seenToday = new Map<string, string>();

/** A browser that sends Do Not Track or Global Privacy Control is left out of the daily count, as it is of the usage events. */
export const asksNotToBeCounted = (headers: { get(name: string): string | null }): boolean => headers.get("sec-gpc") === "1" || headers.get("dnt") === "1";

/** This account opened the Studio or refreshed its session today. At most one write per account per day per server process. */
export async function recordAccountActive(input: { userId: string; email?: string | null; /** The browser asked not to be counted (see asksNotToBeCounted). */ optedOut?: boolean }): Promise<void> {
  if (input.optedOut) return;
  try {
    const config = await allowed(input.userId, input.email);
    if (!config?.secret) return;
    const now = Date.now();
    const day = dayOf(now, config.timeZone);
    const accountKey = analyticsKey(config.secret, "account", input.userId);
    if (seenToday.get(accountKey) === day) return;
    if (seenToday.size > 20_000) seenToday.clear();
    const { analyticsModels } = await import("./models");
    const { AccountDay } = await analyticsModels();
    await AccountDay.updateOne({ day, accountKey }, { $setOnInsert: { expireAt: new Date(now + ACTIVE_RETENTION_DAYS * DAY_MS) } }, { upsert: true });
    seenToday.set(accountKey, day);
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "analytics: could not record an active account");
  }
}
