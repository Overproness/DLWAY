// The server half of usage analytics: whether it is on, and for whom. Browsers talk only to /api/analytics on this site; the events
// that pass the allowlist (events.ts) are stored in DLWAY's own database (store.ts) and read by the admin panel (/admin). Nothing is
// sent to another company, and no IP address, user-agent text or account detail is stored with an event.

import { isExcludedAccount, parseExclusions, type AccountRef } from "./exclusion";
import { analyticsSecret } from "./keys";
import { validTimeZone } from "./day";

export interface AnalyticsConfig {
  /** Collecting at all: ANALYTICS_ENABLED=true and a secret to make the keys with. */
  enabled: boolean;
  secret: string | null;
  /** The time zone the admin panel's days are in (ANALYTICS_TIME_ZONE, an IANA name). */
  timeZone: string;
  /** Accounts left out (ANALYTICS_EXCLUDED_ACCOUNTS). */
  excluded: string[];
  /** Accounts that may open the admin panel (DLWAY_ADMIN_ACCOUNTS). They are left out of the numbers too. */
  admins: string[];
}

export function analyticsConfig(env: Record<string, string | undefined> = process.env): AnalyticsConfig {
  const secret = analyticsSecret(env);
  return {
    enabled: env.ANALYTICS_ENABLED?.trim().toLowerCase() === "true" && secret !== null,
    secret,
    timeZone: validTimeZone(env.ANALYTICS_TIME_ZONE?.trim()),
    excluded: parseExclusions(env.ANALYTICS_EXCLUDED_ACCOUNTS),
    admins: parseExclusions(env.DLWAY_ADMIN_ACCOUNTS),
  };
}

/** Whether to collect from this visitor. Signed-out visitors are collected from when it is switched on; the team's own accounts never are. */
export function analyticsEnabledFor(config: AnalyticsConfig, account: AccountRef | null): boolean {
  if (!config.enabled) return false;
  if (!account) return true;
  return !isExcludedAccount(account, config.excluded) && !isExcludedAccount(account, config.admins);
}
