// The arithmetic of the admin panel, over plain rows. Every measure here is defined in admin_analytics_plan.md §3.1 and says in its own
// comment what it counts and what it cannot. Nothing here reads a database.

import { CHANNEL_LABELS, channelOf, sourceOf } from "../sources";
import { ACTIVATION_EVENTS } from "../events";
import { addDays, weekStart } from "../day";
import type { SessionDoc, SignupDoc, TallyDoc } from "../models";

/** A module counts as *used* in a visit after this many active seconds: opening it and leaving is a view, not use. */
export const USED_SECONDS = 10;

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const entries = (record: Record<string, number> | undefined): [string, number][] => Object.entries(record ?? {}).filter(([, v]) => Number.isFinite(v));

export const sessionSeconds = (s: SessionDoc): number => entries(s.seconds).reduce((sum, [, v]) => sum + v, 0);

/** The modules a visit really used. */
export const usedModules = (s: SessionDoc): string[] => entries(s.seconds).filter(([, v]) => v >= USED_SECONDS).map(([k]) => k);

export interface TrafficSummary {
  /** Distinct browsers. One person on two browsers counts twice; a browser with analytics off is not counted. */
  visitors: number;
  visits: number;
  pageViews: number;
  /** Visits with one page view and under USED_SECONDS of active time, as a fraction of all visits. */
  bounceRate: number;
  medianActiveSeconds: number;
  signedInVisitors: number;
}

export function summarizeSessions(rows: readonly SessionDoc[]): TrafficSummary {
  const visitors = new Set<string>();
  const signedIn = new Set<string>();
  let pageViews = 0;
  let bounces = 0;
  const lengths: number[] = [];
  for (const s of rows) {
    visitors.add(s.visitorKey);
    if (s.signedIn) signedIn.add(s.visitorKey);
    pageViews += s.views ?? 0;
    const seconds = sessionSeconds(s);
    lengths.push(seconds);
    if ((s.views ?? 0) <= 1 && seconds < USED_SECONDS) bounces++;
  }
  return { visitors: visitors.size, visits: rows.length, pageViews, bounceRate: rows.length ? bounces / rows.length : 0, medianActiveSeconds: median(lengths), signedInVisitors: signedIn.size };
}

export interface DayPoint {
  day: string;
  visitors: number;
  visits: number;
  pageViews: number;
}

export function seriesByDay(rows: readonly SessionDoc[], days: readonly string[]): DayPoint[] {
  const byDay = new Map<string, SessionDoc[]>();
  for (const s of rows) {
    const list = byDay.get(s.day);
    if (list) list.push(s);
    else byDay.set(s.day, [s]);
  }
  return days.map((day) => {
    const list = byDay.get(day) ?? [];
    return { day, visitors: new Set(list.map((s) => s.visitorKey)).size, visits: list.length, pageViews: list.reduce((n, s) => n + (s.views ?? 0), 0) };
  });
}

export interface CountRow {
  key: string;
  visits: number;
  visitors: number;
}

/** Visits grouped by something about them (the referring site, the country…), with the distinct browsers in each. */
export function groupVisits(rows: readonly SessionDoc[], key: (s: SessionDoc) => string | undefined, empty = "unknown"): CountRow[] {
  const groups = new Map<string, { visits: number; visitors: Set<string> }>();
  for (const s of rows) {
    const k = key(s) || empty;
    const g = groups.get(k) ?? { visits: 0, visitors: new Set<string>() };
    g.visits++;
    g.visitors.add(s.visitorKey);
    groups.set(k, g);
  }
  return [...groups].map(([k, g]) => ({ key: k, visits: g.visits, visitors: g.visitors.size })).sort((a, b) => b.visits - a.visits || a.key.localeCompare(b.key));
}

export interface PageRow {
  page: string;
  views: number;
}

export function topPages(rows: readonly SessionDoc[]): PageRow[] {
  const totals = new Map<string, number>();
  for (const s of rows) for (const [page, n] of entries(s.pages)) totals.set(page, (totals.get(page) ?? 0) + n);
  return [...totals].map(([page, views]) => ({ page, views })).sort((a, b) => b.views - a.views);
}

export interface ModuleRow {
  module: string;
  /** Distinct browsers that used it (USED_SECONDS or more in a visit). */
  people: number;
  signedInPeople: number;
  signedOutPeople: number;
  /** Visits that opened or timed it. */
  visits: number;
  totalSeconds: number;
  /** Among visits that spent time in it. */
  medianSeconds: number;
}

/** Which Studio modules people use. The website's own pages are not modules and are left out (see topPages). */
export function moduleUsage(rows: readonly SessionDoc[]): ModuleRow[] {
  const by = new Map<string, { people: Set<string>; signedIn: Set<string>; visits: number; seconds: number[] }>();
  const get = (m: string) => {
    let g = by.get(m);
    if (!g) by.set(m, (g = { people: new Set(), signedIn: new Set(), visits: 0, seconds: [] }));
    return g;
  };
  for (const s of rows) {
    const seen = new Set<string>([...entries(s.viewsBy).filter(([, n]) => n > 0).map(([m]) => m), ...entries(s.seconds).filter(([, n]) => n > 0).map(([m]) => m)]);
    for (const m of seen) {
      if (m === "website") continue;
      const g = get(m);
      g.visits++;
      const spent = s.seconds?.[m] ?? 0;
      if (spent > 0) g.seconds.push(spent);
      if (spent >= USED_SECONDS) {
        g.people.add(s.visitorKey);
        if (s.signedIn) g.signedIn.add(s.visitorKey);
      }
    }
  }
  return [...by].map(([module, g]): ModuleRow => {
    const signedIn = g.signedIn.size;
    return { module, people: g.people.size, signedInPeople: signedIn, signedOutPeople: g.people.size - signedIn, visits: g.visits, totalSeconds: g.seconds.reduce((a, b) => a + b, 0), medianSeconds: median(g.seconds) };
  }).sort((a, b) => b.people - a.people || b.visits - a.visits);
}

// ── Accounts ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ActiveDay {
  accountKey: string;
  day: string;
}

/** Distinct active accounts per day. */
export function activeSeries(rows: readonly ActiveDay[], days: readonly string[]): { day: string; active: number }[] {
  const by = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = by.get(r.day) ?? new Set<string>();
    set.add(r.accountKey);
    by.set(r.day, set);
  }
  return days.map((day) => ({ day, active: by.get(day)?.size ?? 0 }));
}

/** Distinct accounts active in the `window` days ending on `day` (window 1 = that day: DAU; 7: WAU; 30: MAU). */
export function activeIn(rows: readonly ActiveDay[], day: string, window: number): number {
  const from = addDays(day, 1 - window);
  const set = new Set<string>();
  for (const r of rows) if (r.day >= from && r.day <= day) set.add(r.accountKey);
  return set.size;
}

export interface NewReturning {
  day: string;
  newAccounts: number;
  returning: number;
}

/** Of the accounts active each day, those whose signup was that day and those that signed up earlier. */
export function newVersusReturning(rows: readonly ActiveDay[], signupDay: ReadonlyMap<string, string>, days: readonly string[]): NewReturning[] {
  const by = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = by.get(r.day) ?? new Set<string>();
    set.add(r.accountKey);
    by.set(r.day, set);
  }
  return days.map((day) => {
    let fresh = 0;
    let old = 0;
    for (const key of by.get(day) ?? []) {
      if (signupDay.get(key) === day) fresh++;
      else old++;
    }
    return { day, newAccounts: fresh, returning: old };
  });
}

export interface RetentionRow {
  /** The Monday of the week these accounts signed up. */
  week: string;
  signups: number;
  /** The share of them active in each later week: index 0 is the signup week itself. */
  shares: (number | null)[];
}

/** Weekly retention: of the accounts that signed up in a week, the share that was active in that week and each week after. The current week is counted so far; a cohort with no signups has no shares. */
export function weeklyRetention(signupDay: ReadonlyMap<string, string>, activity: readonly ActiveDay[], today: string, weeks = 8): RetentionRow[] {
  const thisWeek = weekStart(today);
  const activeWeeks = new Map<string, Set<string>>();
  for (const r of activity) {
    const w = weekStart(r.day);
    const set = activeWeeks.get(r.accountKey) ?? new Set<string>();
    set.add(w);
    activeWeeks.set(r.accountKey, set);
  }
  const cohorts = new Map<string, string[]>();
  for (const [key, day] of signupDay) {
    const w = weekStart(day);
    const list = cohorts.get(w) ?? [];
    list.push(key);
    cohorts.set(w, list);
  }
  const rows: RetentionRow[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const week = addDays(thisWeek, -7 * i);
    const members = cohorts.get(week) ?? [];
    const shares: (number | null)[] = [];
    // i is how many weeks ago the cohort signed up, so there are i + 1 weeks to look at (the signup week itself, then each later one).
    for (let k = 0; k <= i; k++) {
      const target = addDays(week, 7 * k);
      shares.push(members.length === 0 ? null : members.filter((m) => activeWeeks.get(m)?.has(target)).length / members.length);
    }
    rows.push({ week, signups: members.length, shares });
  }
  return rows;
}

// ── Signups ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SignupPoint {
  day: string;
  email: number;
  google: number;
  github: number;
  total: number;
}

export function signupSeries(users: readonly { provider: string; day: string }[], days: readonly string[]): SignupPoint[] {
  const by = new Map<string, SignupPoint>(days.map((day) => [day, { day, email: 0, google: 0, github: 0, total: 0 }]));
  for (const u of users) {
    const p = by.get(u.day);
    if (!p) continue;
    const method = u.provider === "google" ? "google" : u.provider === "github" ? "github" : "email";
    p[method]++;
    p.total++;
  }
  return days.map((d) => by.get(d)!);
}

type SignupSource = Pick<SignupDoc, "ref" | "utmSource"> & Partial<Pick<SignupDoc, "utmMedium" | "utmCampaign" | "utmContent">>;

/** Where signups came from, for the ones whose source is known; the rest are "not recorded". A tagged link shows its source, campaign
 *  and post ("campaign: reddit / launch / r-python"). */
export function signupSources(signups: readonly SignupSource[], total: number): { key: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of signups) {
    const key = s.utmSource ? `campaign: ${[s.utmSource, s.utmCampaign, s.utmContent].filter(Boolean).join(" / ")}` : s.ref ?? "direct";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const known = [...counts].reduce((n, [, c]) => n + c, 0);
  const rows = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
  if (total > known) rows.push({ key: "not recorded", count: total - known });
  return rows;
}

// ── Errors and activation ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ErrorRow {
  kind: "error" | "shown";
  module: string;
  detail: string;
  message: string;
  count: number;
  visitors: number;
  firstDay: string;
  lastDay: string;
}

export function errorRows(tallies: readonly TallyDoc[]): ErrorRow[] {
  const groups = new Map<string, { row: ErrorRow; visitors: Set<string> }>();
  for (const t of tallies) {
    if (t.name !== "client_error" && t.name !== "user_error") continue;
    const key = `${t.name}|${t.module}|${t.a}|${t.b}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { row: { kind: t.name === "client_error" ? "error" : "shown", module: t.module, detail: t.a, message: t.b, count: 0, visitors: 0, firstDay: t.day, lastDay: t.day }, visitors: new Set() }));
    g.row.count += t.count;
    g.row.firstDay = t.day < g.row.firstDay ? t.day : g.row.firstDay;
    g.row.lastDay = t.day > g.row.lastDay ? t.day : g.row.lastDay;
    for (const v of t.visitors ?? []) g.visitors.add(v);
  }
  return [...groups.values()].map(({ row, visitors }) => ({ ...row, visitors: visitors.size })).sort((a, b) => b.count - a.count);
}

export interface ClickRow {
  kind: "rage" | "click";
  module: string;
  role: string;
  label: string;
  count: number;
}

export function clickRows(tallies: readonly TallyDoc[], which: "rage_click" | "ui_click"): ClickRow[] {
  const groups = new Map<string, ClickRow>();
  for (const t of tallies) {
    if (t.name !== which) continue;
    const key = `${t.module}|${t.a}|${t.b}`;
    const row = groups.get(key) ?? { kind: which === "rage_click" ? "rage" : "click", module: t.module, role: t.a, label: t.b, count: 0 };
    row.count += t.count;
    groups.set(key, row);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

export interface ActivationRow {
  event: string;
  total: number;
  /** Counts by module. */
  byModule: Record<string, number>;
  /** Counts by the short detail (the source of a dataset, the kind of model). */
  byDetail: Record<string, number>;
}

/** What people got done: one row per kind of event, in the order they come in a project's life. */
export function activationRows(tallies: readonly TallyDoc[]): ActivationRow[] {
  const rows = new Map<string, ActivationRow>(ACTIVATION_EVENTS.map((e) => [e, { event: e, total: 0, byModule: {}, byDetail: {} }]));
  for (const t of tallies) {
    const row = rows.get(t.name);
    if (!row) continue;
    row.total += t.count;
    row.byModule[t.module] = (row.byModule[t.module] ?? 0) + t.count;
    const detail = [t.a, t.b].filter(Boolean).join(" · ");
    if (detail) row.byDetail[detail] = (row.byDetail[detail] ?? 0) + t.count;
  }
  return [...rows.values()];
}

// ── AI use ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AiModelRow {
  surface: string;
  provider: string;
  model: string;
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  /** Mean seconds per request. */
  meanSeconds: number;
}

export interface AiToolRow {
  surface: string;
  tool: string;
  calls: number;
  failed: number;
  meanSeconds: number;
}

export interface AiDayPoint {
  day: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

/** AI requests by feature, provider and model, busiest first. The provider and model are kept together in the tally's second slot. */
export function aiModelRows(tallies: readonly TallyDoc[]): AiModelRow[] {
  const rows = new Map<string, AiModelRow & { seconds: number }>();
  for (const t of tallies) {
    if (t.name !== "ai_call") continue;
    const [provider = "unknown", ...rest] = t.b.split(" ");
    const model = rest.join(" ") || "unknown";
    const key = `${t.a}|${t.b}`;
    const row = rows.get(key) ?? { surface: t.a || "unknown", provider, model, calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, meanSeconds: 0, seconds: 0 };
    row.calls += t.count;
    row.failed += t.failed ?? 0;
    row.inputTokens += t.inputTokens ?? 0;
    row.outputTokens += t.outputTokens ?? 0;
    row.seconds += t.seconds ?? 0;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map(({ seconds, ...row }) => ({ ...row, meanSeconds: row.calls ? seconds / row.calls : 0 }))
    .sort((a, b) => b.calls - a.calls || a.model.localeCompare(b.model));
}

/** Tools the AI agents ran, by feature and tool name, busiest first. */
export function aiToolRows(tallies: readonly TallyDoc[]): AiToolRow[] {
  const rows = new Map<string, AiToolRow & { seconds: number }>();
  for (const t of tallies) {
    if (t.name !== "ai_tool") continue;
    const key = `${t.a}|${t.b}`;
    const row = rows.get(key) ?? { surface: t.a || "unknown", tool: t.b || "unknown", calls: 0, failed: 0, meanSeconds: 0, seconds: 0 };
    row.calls += t.count;
    row.failed += t.failed ?? 0;
    row.seconds += t.seconds ?? 0;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map(({ seconds, ...row }) => ({ ...row, meanSeconds: row.calls ? seconds / row.calls : 0 }))
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool));
}

/** AI requests and tokens per day of the range, with empty days as zeros. */
export function aiSeries(tallies: readonly TallyDoc[], days: readonly string[]): AiDayPoint[] {
  const by = new Map(days.map((day) => [day, { day, calls: 0, inputTokens: 0, outputTokens: 0 }]));
  for (const t of tallies) {
    if (t.name !== "ai_call") continue;
    const point = by.get(t.day);
    if (!point) continue;
    point.calls += t.count;
    point.inputTokens += t.inputTokens ?? 0;
    point.outputTokens += t.outputTokens ?? 0;
  }
  return [...by.values()];
}

/** Signups by channel (AI assistants, social networks, search…), from the source each one recorded; the rest are "not recorded". */
export function signupChannels(signups: readonly SignupSource[], total: number): { key: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of signups) {
    const key = CHANNEL_LABELS[channelOf({ ref: s.ref, utmSource: s.utmSource, utmMedium: s.utmMedium })];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
  const known = signups.length;
  if (total > known) rows.push({ key: "not recorded", count: total - known });
  return rows;
}

/** Visits by channel. */
export function channelRows(rows: readonly SessionDoc[]): CountRow[] {
  return groupVisits(rows, (s) => CHANNEL_LABELS[channelOf({ ref: s.ref, utmSource: s.utmSource, utmMedium: s.utmMedium })]);
}

/** Visits sent by AI assistants, by assistant (from the referrer, or the utm_source an assistant adds to its links). */
export function aiAssistantRows(rows: readonly SessionDoc[]): CountRow[] {
  return groupVisits(rows.filter((s) => channelOf({ ref: s.ref, utmSource: s.utmSource, utmMedium: s.utmMedium }) === "ai"), (s) => sourceOf({ ref: s.ref, utmSource: s.utmSource }) ?? undefined);
}
