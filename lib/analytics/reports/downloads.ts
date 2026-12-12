// The Downloads page of the admin panel: website downloads and the installs the desktop app reported.

import { DOWNLOAD_SOURCE_TALLY, DOWNLOAD_TALLY, INSTALL_TALLY, LINK_CLICK_TALLY, SIGNED_IN_TALLY, UPDATE_TALLY } from "@/lib/downloads/record";
import { CHANNEL_LABELS, type Channel } from "../sources";
import type { TallyDoc } from "../models";
import type { ReportContext } from "./build";

export function summarizeDownloads(tallies: TallyDoc[]) {
  const sum = (name: string) => tallies.filter((t) => t.name === name).reduce((n, t) => n + t.count, 0);
  const group = <T,>(rows: TallyDoc[], key: (t: TallyDoc) => string, make: (t: TallyDoc) => T, add: (into: T, t: TallyDoc) => void): T[] => {
    const found = new Map<string, T>();
    for (const t of rows) {
      let row = found.get(key(t));
      if (!row) found.set(key(t), (row = make(t)));
      add(row, t);
    }
    return [...found.values()];
  };
  const downloads = tallies.filter((t) => t.name === DOWNLOAD_TALLY);
  const installs = tallies.filter((t) => t.name === INSTALL_TALLY || t.name === UPDATE_TALLY);
  // One computer is one install, however many days its report arrived on.
  const computers = new Set(tallies.filter((t) => t.name === INSTALL_TALLY).flatMap((t) => t.visitors ?? []));
  return {
    downloads: sum(DOWNLOAD_TALLY),
    signedIn: sum(SIGNED_IN_TALLY),
    installs: computers.size,
    updates: sum(UPDATE_TALLY),
    byFile: group(downloads, (t) => `${t.a}|${t.b}`, (t) => ({ platform: t.a, version: t.b, count: 0 }), (r, t) => void (r.count += t.count)).sort((a, b) => b.count - a.count),
    byCountry: group(downloads, (t) => t.module, (t) => ({ country: t.module, count: 0 }), (r, t) => void (r.count += t.count)).sort((a, b) => b.count - a.count).slice(0, 40),
    bySource: group(tallies.filter((t) => t.name === DOWNLOAD_SOURCE_TALLY), (t) => `${t.module}|${t.a}`, (t) => ({ channel: CHANNEL_LABELS[t.module as Channel] ?? t.module, source: t.a, count: 0 }), (r, t) => void (r.count += t.count)).sort((a, b) => b.count - a.count).slice(0, 40),
    linkClicks: group(tallies.filter((t) => t.name === LINK_CLICK_TALLY), (t) => `${t.module}|${t.a}|${t.b}`, (t) => ({ source: t.module, campaign: t.a, post: t.b === "-" ? "" : t.b, count: 0 }), (r, t) => void (r.count += t.count)).sort((a, b) => b.count - a.count).slice(0, 60),
    byInstall: group(installs, (t) => `${t.module}|${t.a}|${t.b}`, (t) => ({ os: t.module, pack: t.a, version: t.b, installs: 0, updates: 0 }), (r, t) => void (t.name === INSTALL_TALLY ? (r.installs += t.count) : (r.updates += t.count))).sort((a, b) => b.installs + b.updates - (a.installs + a.updates)),
  };
}

export async function downloadsReport(ctx: ReportContext) {
  return summarizeDownloads(await ctx.reader.tallies(ctx.ranges.current.from, ctx.ranges.current.to, [DOWNLOAD_TALLY, SIGNED_IN_TALLY, INSTALL_TALLY, UPDATE_TALLY, DOWNLOAD_SOURCE_TALLY, LINK_CLICK_TALLY]));
}
