// The admin reports: each reads what it needs through an AnalyticsReader and returns plain data the pages draw. Counting is in
// compute.ts; this file decides which rows to ask for and puts the answers together.

import { ACTIVATION_EVENTS, AI_EVENTS } from "../events";
import { addDays, dayOf } from "../day";
import { isExcludedAccount } from "../exclusion";
import { analyticsKey } from "../keys";
import type { SessionDoc } from "../models";
import {
  activationRows, activeIn, activeSeries, aiAssistantRows, aiModelRows, channelRows, signupChannels, aiSeries, aiToolRows, clickRows, errorRows, groupVisits, moduleUsage, newVersusReturning, seriesByDay, signupSeries, signupSources, summarizeSessions, topPages, weeklyRetention,
  type ActivationRow, type AiDayPoint, type AiModelRow, type AiToolRow, type ClickRow, type CountRow, type DayPoint, type ErrorRow, type ModuleRow, type NewReturning, type PageRow, type RetentionRow, type SignupPoint, type TrafficSummary,
} from "./compute";
import { change, daysOf, type Ranges } from "./range";
import type { AnalyticsReader, UserRow } from "./reader";

export interface ReportContext {
  reader: AnalyticsReader;
  ranges: Ranges;
  secret: string;
  timeZone: string;
  /** Accounts left out of every number: the excluded list and the admins. */
  leftOut: string[];
  now: number;
}

export interface AccountView {
  userId: string;
  provider: string;
  plan: string;
  key: string;
  day: string;
}

// Hashing every account is the slowest part of a report, and the same list (see the reader) is asked for by each page in turn.
const viewsMemo = new WeakMap<readonly UserRow[], { sig: string; views: AccountView[] }>();

/** Every account that counts, with the day it signed up and its keyed hash. The team's own accounts are not here. */
export function countedAccounts(users: readonly UserRow[], ctx: Pick<ReportContext, "secret" | "timeZone" | "leftOut">): AccountView[] {
  const sig = `${ctx.secret}|${ctx.timeZone}|${ctx.leftOut.join(",")}`;
  const hit = viewsMemo.get(users);
  if (hit && hit.sig === sig) return hit.views;
  const views = computeViews(users, ctx);
  viewsMemo.set(users, { sig, views });
  return views;
}

function computeViews(users: readonly UserRow[], ctx: Pick<ReportContext, "secret" | "timeZone" | "leftOut">): AccountView[] {
  return users
    .filter((u) => !isExcludedAccount({ email: u.email, userId: u.userId }, ctx.leftOut))
    .map((u) => ({ userId: u.userId, provider: u.provider, plan: u.plan, key: analyticsKey(ctx.secret, "account", u.userId), day: dayOf(new Date(u.createdAt).getTime(), ctx.timeZone) }));
}

const within = (rows: readonly SessionDoc[], from: string, to: string) => rows.filter((s) => s.day >= from && s.day <= to);

export interface Compared<T> {
  now: T;
  before: T | null;
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OverviewReport {
  traffic: Compared<TrafficSummary>;
  series: DayPoint[];
  signups: Compared<number>;
  signupSeries: SignupPoint[];
  conversion: Compared<number>;
  totalAccounts: number;
  plans: Record<string, number>;
  activeToday: number;
  activeWeek: number;
  activeMonth: number;
  liveNow: number;
  topModules: ModuleRow[];
  notes: string[];
}

export async function overviewReport(ctx: ReportContext): Promise<OverviewReport> {
  const { reader, ranges } = ctx;
  const { current, previous } = ranges;
  // Every read at once: they do not depend on each other.
  const [all, users, activity, liveNow] = await Promise.all([
    reader.sessions(previous?.from ?? current.from, current.to),
    reader.users(),
    reader.accountDays(addDays(current.to, -29), current.to),
    reader.liveVisits(ctx.now - 5 * 60_000),
  ]);
  const now = within(all, current.from, current.to);
  const before = previous ? within(all, previous.from, previous.to) : null;
  const days = daysOf(current);
  const accounts = countedAccounts(users, ctx);
  const inRange = (from: string, to: string) => accounts.filter((a) => a.day >= from && a.day <= to);
  const signupsNow = inRange(current.from, current.to);
  const signupsBefore = previous ? inRange(previous.from, previous.to) : null;
  const trafficNow = summarizeSessions(now);
  const trafficBefore = before ? summarizeSessions(before) : null;
  const plans: Record<string, number> = {};
  for (const a of accounts) plans[a.plan] = (plans[a.plan] ?? 0) + 1;
  return {
    traffic: { now: trafficNow, before: trafficBefore },
    series: seriesByDay(now, days),
    signups: { now: signupsNow.length, before: signupsBefore ? signupsBefore.length : null },
    signupSeries: signupSeries(signupsNow, days),
    conversion: { now: trafficNow.visitors ? signupsNow.length / trafficNow.visitors : 0, before: trafficBefore && signupsBefore ? (trafficBefore.visitors ? signupsBefore.length / trafficBefore.visitors : 0) : null },
    totalAccounts: accounts.length,
    plans,
    activeToday: activeIn(activity, current.to, 1),
    activeWeek: activeIn(activity, current.to, 7),
    activeMonth: activeIn(activity, current.to, 30),
    liveNow,
    topModules: moduleUsage(now).slice(0, 6),
    notes: reader.notes,
  };
}

// ── Traffic ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TrafficReport {
  traffic: Compared<TrafficSummary>;
  series: DayPoint[];
  previousSeries: DayPoint[] | null;
  pages: PageRow[];
  entryPages: CountRow[];
  referrers: CountRow[];
  campaigns: CountRow[];
  /** Visits by channel: AI assistants, social networks, search engines, email, tagged links, other sites, direct. */
  channels: CountRow[];
  /** Visits from AI assistants, by assistant. */
  aiAssistants: CountRow[];
  countries: CountRow[];
  devices: CountRow[];
  browsers: CountRow[];
  systems: CountRow[];
  notes: string[];
}

export async function trafficReport(ctx: ReportContext): Promise<TrafficReport> {
  const { reader, ranges } = ctx;
  const { current, previous } = ranges;
  const all = await reader.sessions(previous?.from ?? current.from, current.to);
  const now = within(all, current.from, current.to);
  const before = previous ? within(all, previous.from, previous.to) : null;
  return {
    traffic: { now: summarizeSessions(now), before: before ? summarizeSessions(before) : null },
    series: seriesByDay(now, daysOf(current)),
    previousSeries: previous && before ? seriesByDay(before, daysOf(previous)) : null,
    pages: topPages(now).slice(0, 15),
    entryPages: groupVisits(now, (s) => s.entryPage ?? s.entryModule, "not recorded").slice(0, 15),
    referrers: groupVisits(now, (s) => s.ref, "direct or unknown").slice(0, 15),
    campaigns: groupVisits(now.filter((s) => s.utmSource || s.utmCampaign), (s) => [s.utmSource, s.utmMedium, s.utmCampaign, s.utmContent].filter(Boolean).join(" / ")).slice(0, 25),
    channels: channelRows(now),
    aiAssistants: aiAssistantRows(now),
    countries: groupVisits(now, (s) => s.country, "unknown").slice(0, 15),
    devices: groupVisits(now, (s) => s.device),
    browsers: groupVisits(now, (s) => s.browser).slice(0, 10),
    systems: groupVisits(now, (s) => s.os).slice(0, 10),
    notes: reader.notes,
  };
}

// ── Signups ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SignupsReport {
  signups: Compared<number>;
  series: SignupPoint[];
  sources: { key: string; count: number }[];
  /** Signups by channel: AI assistants, social networks, search engines… */
  channels: { key: string; count: number }[];
  /** Signups divided by visitors, per day. */
  conversionSeries: { day: string; rate: number }[];
  conversion: Compared<number>;
  /** Accounts at the end of each day. */
  totalSeries: { day: string; total: number }[];
  totalAccounts: number;
  byMethod: { email: number; google: number; github: number };
  notes: string[];
}

export async function signupsReport(ctx: ReportContext): Promise<SignupsReport> {
  const { reader, ranges } = ctx;
  const { current, previous } = ranges;
  const days = daysOf(current);
  const [users, sessions, signups] = await Promise.all([reader.users(), reader.sessions(previous?.from ?? current.from, current.to), reader.signups(current.from, current.to)]);
  const accounts = countedAccounts(users, ctx);
  const now = accounts.filter((a) => a.day >= current.from && a.day <= current.to);
  const before = previous ? accounts.filter((a) => a.day >= previous.from && a.day <= previous.to) : null;
  const visitorsNow = new Set(within(sessions, current.from, current.to).map((s) => s.visitorKey)).size;
  const visitorsBefore = previous ? new Set(within(sessions, previous.from, previous.to).map((s) => s.visitorKey)).size : null;
  const counted = new Set(accounts.map((a) => a.key));
  const sources = signups.filter((s) => counted.has(s.accountKey));
  const perDayVisitors = new Map(seriesByDay(within(sessions, current.from, current.to), days).map((p) => [p.day, p.visitors]));
  const series = signupSeries(now, days);
  let running = accounts.filter((a) => a.day < current.from).length;
  const byMethod = { email: 0, google: 0, github: 0 };
  for (const p of series) {
    byMethod.email += p.email;
    byMethod.google += p.google;
    byMethod.github += p.github;
  }
  return {
    signups: { now: now.length, before: before ? before.length : null },
    series,
    sources: signupSources(sources, now.length),
    channels: signupChannels(sources, now.length),
    conversionSeries: series.map((p) => ({ day: p.day, rate: perDayVisitors.get(p.day) ? p.total / perDayVisitors.get(p.day)! : 0 })),
    conversion: { now: visitorsNow ? now.length / visitorsNow : 0, before: before && visitorsBefore !== null ? (visitorsBefore ? before.length / visitorsBefore : 0) : null },
    totalSeries: series.map((p) => ({ day: p.day, total: (running += p.total) })),
    totalAccounts: accounts.length,
    byMethod,
    notes: reader.notes,
  };
}

// ── Usage ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ModuleChange extends ModuleRow {
  previousPeople: number | null;
  peopleChange: number | null;
}

export interface UsageReport {
  active: { day: string; active: number }[];
  activeToday: number;
  activeWeek: number;
  activeMonth: number;
  /** The average daily active accounts in the range as a share of the accounts active in the month to its end. */
  stickiness: number;
  newVersusReturning: NewReturning[];
  retention: RetentionRow[];
  modules: ModuleChange[];
  activation: ActivationRow[];
  notes: string[];
}

export async function usageReport(ctx: ReportContext): Promise<UsageReport> {
  const { reader, ranges } = ctx;
  const { current, previous } = ranges;
  const days = daysOf(current);
  // Retention needs eight weeks of activity; the monthly figure needs 30 days before the end of the range.
  const wanted = [addDays(current.to, -29), addDays(ctx.ranges.today, -7 * 8 - 6), current.from].sort()[0];
  const [users, activityRows, sessions, tallies] = await Promise.all([
    reader.users(),
    reader.accountDays(wanted, current.to),
    reader.sessions(previous?.from ?? current.from, current.to),
    reader.tallies(current.from, current.to, ACTIVATION_EVENTS),
  ]);
  const accounts = countedAccounts(users, ctx);
  const keep = new Set(accounts.map((a) => a.key));
  const signupDay = new Map(accounts.map((a) => [a.key, a.day]));
  const activity = activityRows.filter((r) => keep.has(r.accountKey));
  const series = activeSeries(activity.filter((r) => r.day >= current.from), days);
  const month = activeIn(activity, current.to, 30);
  const average = series.reduce((n, p) => n + p.active, 0) / Math.max(1, series.length);
  const nowUsage = moduleUsage(within(sessions, current.from, current.to));
  const beforeUsage = previous ? new Map(moduleUsage(within(sessions, previous.from, previous.to)).map((m) => [m.module, m.people])) : null;
  return {
    active: series,
    activeToday: activeIn(activity, current.to, 1),
    activeWeek: activeIn(activity, current.to, 7),
    activeMonth: month,
    stickiness: month ? average / month : 0,
    newVersusReturning: newVersusReturning(activity.filter((r) => r.day >= current.from), signupDay, days),
    retention: weeklyRetention(signupDay, activity, ctx.ranges.today),
    modules: nowUsage.map((m) => ({ ...m, previousPeople: beforeUsage ? beforeUsage.get(m.module) ?? 0 : null, peopleChange: beforeUsage ? change(m.people, beforeUsage.get(m.module) ?? 0) : null })),
    activation: activationRows(tallies),
    notes: reader.notes,
  };
}

// ── Errors ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ErrorsReport {
  errors: ErrorRow[];
  rageClicks: ClickRow[];
  clicks: ClickRow[];
  notes: string[];
}

export async function errorsReport(ctx: ReportContext): Promise<ErrorsReport> {
  const { reader, ranges } = ctx;
  const tallies = await reader.tallies(ranges.current.from, ranges.current.to, ["client_error", "user_error", "rage_click", "ui_click"]);
  return { errors: errorRows(tallies).slice(0, 60), rageClicks: clickRows(tallies, "rage_click").slice(0, 30), clicks: clickRows(tallies, "ui_click").slice(0, 30), notes: reader.notes };
}

// ── AI use ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AiReport {
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  /** Mean seconds per request, over every request in the range. */
  meanSeconds: number;
  toolCalls: number;
  series: AiDayPoint[];
  models: AiModelRow[];
  tools: AiToolRow[];
  notes: string[];
}

export async function aiReport(ctx: ReportContext): Promise<AiReport> {
  const { reader, ranges } = ctx;
  const tallies = await reader.tallies(ranges.current.from, ranges.current.to, AI_EVENTS);
  const models = aiModelRows(tallies);
  const tools = aiToolRows(tallies);
  const calls = models.reduce((n, r) => n + r.calls, 0);
  return {
    calls,
    failed: models.reduce((n, r) => n + r.failed, 0),
    inputTokens: models.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens: models.reduce((n, r) => n + r.outputTokens, 0),
    meanSeconds: calls ? models.reduce((n, r) => n + r.meanSeconds * r.calls, 0) / calls : 0,
    toolCalls: tools.reduce((n, r) => n + r.calls, 0),
    series: aiSeries(tallies, daysOf(ranges.current)),
    models,
    tools,
    notes: reader.notes,
  };
}

// ── A small cache, so reloading a page does not read the database again ──────────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; value: unknown }>();
const TTL = 5 * 60_000;

export async function cached<T>(key: string, produce: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL) return hit.value as T;
  const value = await produce();
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: now, value });
  return value;
}
