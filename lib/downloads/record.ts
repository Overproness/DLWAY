// Counting downloads and installs of the desktop app. Only daily counts: the platform, the package, the version, the
// country the host reports and whether someone was signed in. An install is told apart from the next by a keyed hash
// of the random id the app made for itself; no address, account or machine detail is kept.

import { analyticsConfig, analyticsEnabledFor } from "@/lib/analytics/server";
import { analyticsKey } from "@/lib/analytics/keys";
import { dayOf } from "@/lib/analytics/day";
import type { AccountRef } from "@/lib/analytics/exclusion";
import { RETENTION_DAYS } from "@/lib/analytics/ingest";
import { logger } from "@/lib/logger";

export const DOWNLOAD_TALLY = "app_download";
export const SIGNED_IN_TALLY = "app_download_signed_in";
export const INSTALL_TALLY = "app_install";
export const UPDATE_TALLY = "app_update";

export interface Count {
  name: string;
  module: string;
  a: string;
  b: string;
  /** Told apart from others by this (installs). */
  who?: string;
}

const clean = (value: string, max = 40) => value.toLowerCase().replace(/[^a-z0-9._ -]/g, "").slice(0, max);

export function downloadCounts(input: { id: string; version: string; country: string | null; signedIn: boolean }): Count[] {
  const country = input.country && /^[A-Za-z]{2}$/.test(input.country) ? input.country.toUpperCase() : "unknown";
  const base = { module: country, a: clean(input.id), b: clean(input.version) };
  return [{ name: DOWNLOAD_TALLY, ...base }, ...(input.signedIn ? [{ name: SIGNED_IN_TALLY, ...base }] : [])];
}

export function installCount(input: { kind: "install" | "update"; os: string; arch: string; package: string; distro: string; version: string; install: string }): Count {
  return {
    name: input.kind === "update" ? UPDATE_TALLY : INSTALL_TALLY,
    module: clean(input.os, 12),
    a: clean([input.package, input.distro].filter(Boolean).join(" ")),
    b: clean(`${input.version} ${input.arch}`),
    who: input.install,
  };
}

/** Writes the counts, when analytics is on and the account (if any) is counted. Never throws. */
export async function storeCounts(counts: Count[], account: AccountRef | null = null, now = Date.now()): Promise<void> {
  const config = analyticsConfig();
  if (!config.enabled || !config.secret || !analyticsEnabledFor(config, account)) return;
  try {
    const { analyticsModels } = await import("@/lib/analytics/models");
    const { Tally } = await analyticsModels();
    const day = dayOf(now, config.timeZone);
    const expireAt = new Date(now + RETENTION_DAYS.activation * 86_400_000);
    for (const count of counts) {
      await Tally.updateOne(
        { day, name: count.name, module: count.module, a: count.a, b: count.b },
        { $inc: { count: 1 }, $setOnInsert: { expireAt }, ...(count.who ? { $addToSet: { visitors: analyticsKey(config.secret, "visitor", count.who) } } : {}) },
        { upsert: true },
      );
    }
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "downloads: a count could not be stored");
  }
}
