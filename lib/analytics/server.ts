// The server half of usage analytics: whether it is on, and passing allowed events on to PostHog.
// Browsers talk only to /api/analytics on this site, never to PostHog, so the server can drop
// events from excluded accounts and keep every IP address and header away from PostHog.

import { isExcludedAccount, parseExclusions, type AccountRef } from "./exclusion";
import { normalizeEvent, type AnalyticsBatch, type NormalizedEvent } from "./events";

export interface AnalyticsConfig {
  apiKey: string | null;
  host: string;
  excluded: string[];
}

export function analyticsConfig(env: Record<string, string | undefined> = process.env): AnalyticsConfig {
  const host = (env.POSTHOG_HOST || "https://eu.i.posthog.com").replace(/\/+$/, "");
  return { apiKey: env.POSTHOG_API_KEY?.trim() || null, host, excluded: parseExclusions(env.ANALYTICS_EXCLUDED_ACCOUNTS) };
}

/** Whether to collect from this visitor. Signed-out visitors are collected from when it is configured. */
export function analyticsEnabledFor(config: AnalyticsConfig, account: AccountRef | null): boolean {
  if (!config.apiKey) return false;
  return !(account && isExcludedAccount(account, config.excluded));
}

const DAY = 24 * 60 * 60 * 1000;

export function buildPostHogBatch(config: AnalyticsConfig, batch: AnalyticsBatch, now = Date.now(), country?: string | null) {
  const events = batch.events.map((e) => normalizeEvent(e)).filter((e): e is NormalizedEvent => e !== null);
  return {
    api_key: config.apiKey,
    batch: events.map((event) => ({
      event: event.name,
      distinct_id: batch.anonId,
      timestamp: new Date(event.at && event.at > now - DAY && event.at < now + 60_000 ? event.at : now).toISOString(),
      properties: {
        ...event.properties,
        $session_id: batch.sessionId,
        // Anonymous: no person profile is created, and the server's own address and location are not
        // recorded as the visitor's.
        $process_person_profile: false,
        $geoip_disable: true,
        $lib: "dlway-server",
        ...(country ? { country } : {}),
      },
    })),
  };
}

export async function forwardToPostHog(config: AnalyticsConfig, batch: AnalyticsBatch, country?: string | null, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!config.apiKey) return false;
  const body = buildPostHogBatch(config, batch, Date.now(), country);
  if (body.batch.length === 0) return false;
  try {
    const res = await fetchImpl(`${config.host}/batch/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
