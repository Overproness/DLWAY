// The admin list of accounts: who signed up, when and how, with filters. It reads the accounts collection only and is never joined to
// analytics, so what a person did in the Studio stays unknown here. The filters come from the address, so a filtered view can be
// bookmarked or shared within the team.

import { isDay } from "@/lib/analytics/day";
import { isExcludedAccount } from "@/lib/analytics/exclusion";

export const METHODS = ["email", "google", "github"] as const;
export const PLANS = ["free", "pro", "max"] as const;
export const SORTS = { newest: "Newest first", oldest: "Oldest first", name: "Name", email: "Email" } as const;
export type Sort = keyof typeof SORTS;
export const PAGE_SIZES = [25, 50, 100, 200] as const;

export interface PeopleFilter {
  q: string;
  method: string;
  plan: string;
  from: string;
  to: string;
  /** Leave out the team's own accounts (the excluded list and the admins). */
  hideTeam: boolean;
  twoFactor: "" | "on" | "off";
  paid: boolean;
  sort: Sort;
  page: number;
  size: number;
}

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? "" : v ?? "").trim();

export function parsePeopleFilter(raw: Record<string, string | string[] | undefined>): PeopleFilter {
  const method = one(raw.method);
  const plan = one(raw.plan);
  const from = one(raw.from);
  const to = one(raw.to);
  const sort = one(raw.sort);
  const two = one(raw.twofa);
  const size = Number(one(raw.size));
  const page = Math.floor(Number(one(raw.page)));
  return {
    q: one(raw.q).slice(0, 120),
    method: (METHODS as readonly string[]).includes(method) ? method : "",
    plan: (PLANS as readonly string[]).includes(plan) ? plan : "",
    from: isDay(from) ? from : "",
    to: isDay(to) ? to : "",
    hideTeam: one(raw.team) !== "show",
    twoFactor: two === "on" || two === "off" ? two : "",
    paid: one(raw.paid) === "1",
    sort: sort in SORTS ? (sort as Sort) : "newest",
    page: Number.isFinite(page) && page > 0 ? page : 1,
    size: (PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  };
}

/** The address of the list with some filters changed. Defaults are left out so addresses stay short. */
export function peopleHref(f: PeopleFilter, patch: Partial<PeopleFilter> = {}, base = "/admin/people"): string {
  const next = { ...f, ...patch };
  const p = new URLSearchParams();
  if (next.q) p.set("q", next.q);
  if (next.method) p.set("method", next.method);
  if (next.plan) p.set("plan", next.plan);
  if (next.from) p.set("from", next.from);
  if (next.to) p.set("to", next.to);
  if (!next.hideTeam) p.set("team", "show");
  if (next.twoFactor) p.set("twofa", next.twoFactor);
  if (next.paid) p.set("paid", "1");
  if (next.sort !== "newest") p.set("sort", next.sort);
  if (next.size !== 50) p.set("size", String(next.size));
  if (next.page > 1) p.set("page", String(next.page));
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Milliseconds since 1970 at 00:00 on a day in a time zone. */
export function startOfDay(day: string, timeZone: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const utc = Date.UTC(y, m - 1, d);
  // The zone's offset at that moment, read from Intl ("GMT+05:30", "GMT-04:00" or "GMT").
  const offsetAt = (ms: number) => {
    const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
    return match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0)) * 60_000 : 0;
  };
  // Twice, so a day that starts just after a clock change lands right.
  const first = utc - offsetAt(utc);
  return utc - offsetAt(first);
}

/** The MongoDB query for a filter. The team is left out afterwards by `isTeam`, because the list may name domains. */
export function peopleQuery(f: PeopleFilter, timeZone: string, team: readonly string[]): Record<string, unknown> {
  const query: Record<string, unknown> = {};
  if (f.q) {
    const re = { $regex: escapeRegex(f.q), $options: "i" };
    query.$or = [{ email: re }, { name: re }, { userId: f.q }];
  }
  if (f.method) query.provider = f.method;
  if (f.plan) query.plan = f.plan;
  if (f.paid) query.subscriptionStatus = { $in: ["active", "past_due"] };
  if (f.twoFactor) query.twoFactorEnabled = f.twoFactor === "on" ? true : { $ne: true };
  const created: Record<string, Date> = {};
  if (f.from) created.$gte = new Date(startOfDay(f.from, timeZone));
  if (f.to) {
    const [y, m, d] = f.to.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    created.$lt = new Date(startOfDay(next, timeZone));
  }
  if (Object.keys(created).length) query.createdAt = created;
  // Team accounts named one by one are left out in the query itself, so the count and the pages stay right.
  if (f.hideTeam) {
    const emails = team.filter((e) => e.includes("@") && !e.startsWith("@") && !e.startsWith("*@")).map((e) => e.toLowerCase());
    const ids = team.filter((e) => !e.includes("@")).map((e) => (e.startsWith("uid:") ? e.slice(4) : e));
    const domains = team.filter((e) => e.startsWith("@") || e.startsWith("*@")).map((e) => e.replace(/^\*?@/, "").toLowerCase());
    const not: Record<string, unknown>[] = [];
    if (emails.length) not.push({ email: { $nin: emails } });
    if (ids.length) not.push({ userId: { $nin: ids } });
    for (const domain of domains) not.push({ email: { $not: new RegExp(`@${escapeRegex(domain)}$`, "i") } });
    if (not.length) query.$and = not;
  }
  return query;
}

export const SORT_SPEC: Record<Sort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  name: { name: 1, _id: 1 },
  email: { email: 1, _id: 1 },
};

export interface PersonRow {
  userId: string;
  name: string;
  email: string;
  provider: string;
  plan: string;
  twoFactor: boolean;
  subscription: string | null;
  createdAt: string;
  /** When the account last started or renewed a session, if within the last week (sessions are kept for seven days). */
  lastSeenAt: string | null;
  team: boolean;
}

export interface PeoplePage {
  rows: PersonRow[];
  total: number;
  /** Accounts in all, before any filter, the team left out or not as asked. */
  everyone: number;
  pages: number;
  byMethod: Record<string, number>;
  byPlan: Record<string, number>;
  /** When the list was read, for "3 days ago". */
  readAt: number;
}

interface UserDoc {
  userId: string;
  name?: string;
  email: string;
  provider?: string;
  plan?: string;
  twoFactorEnabled?: boolean;
  subscriptionStatus?: string | null;
  createdAt?: Date;
}

const PROJECTION = { _id: 0, userId: 1, name: 1, email: 1, provider: 1, plan: 1, twoFactorEnabled: 1, subscriptionStatus: 1, createdAt: 1 };

/** A session lasts seven days from when it was issued (lib/db-helpers.ts), so its expiry tells when it was issued. */
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

export function toRow(u: UserDoc, team: readonly string[], lastSeen?: Date | null): PersonRow {
  return {
    userId: u.userId,
    name: u.name ?? "",
    email: u.email,
    provider: u.provider ?? "email",
    plan: u.plan ?? "free",
    twoFactor: !!u.twoFactorEnabled,
    subscription: u.subscriptionStatus ?? null,
    createdAt: (u.createdAt ? new Date(u.createdAt) : new Date(0)).toISOString(),
    lastSeenAt: lastSeen ? lastSeen.toISOString() : null,
    team: isExcludedAccount({ email: u.email, userId: u.userId }, [...team]),
  };
}

async function models() {
  const connectDB = (await import("@/lib/db")).default;
  const { User, RefreshToken } = await import("@/lib/models");
  await connectDB();
  return { User, RefreshToken };
}

/** The last time each account was issued a session, for the accounts on one page (one indexed query). */
async function lastSeen(RefreshToken: Awaited<ReturnType<typeof models>>["RefreshToken"], userIds: string[]): Promise<Map<string, Date>> {
  if (userIds.length === 0) return new Map();
  const rows = await RefreshToken.aggregate<{ _id: string; expiresAt: Date }>([
    { $match: { userId: { $in: userIds } } },
    { $group: { _id: "$userId", expiresAt: { $max: "$expiresAt" } } },
  ]);
  return new Map(rows.map((r) => [r._id, new Date(new Date(r.expiresAt).getTime() - SESSION_MS)]));
}

/** One page of the list, its count, and the counts by sign-in method and plan for the filter as given (all in parallel). */
export async function readPeople(f: PeopleFilter, timeZone: string, team: readonly string[]): Promise<PeoplePage> {
  const { User, RefreshToken } = await models();
  const query = peopleQuery(f, timeZone, team);
  const base = f.hideTeam ? peopleQuery({ ...parsePeopleFilter({}), hideTeam: true }, timeZone, team) : {};
  const [docs, total, everyone, methods, plans] = await Promise.all([
    User.find(query, PROJECTION).sort(SORT_SPEC[f.sort]).skip((f.page - 1) * f.size).limit(f.size).lean<UserDoc[]>(),
    User.countDocuments(query),
    User.countDocuments(base),
    User.aggregate<{ _id: string | null; n: number }>([{ $match: query }, { $group: { _id: "$provider", n: { $sum: 1 } } }]),
    User.aggregate<{ _id: string | null; n: number }>([{ $match: query }, { $group: { _id: "$plan", n: { $sum: 1 } } }]),
  ]);
  const seen = await lastSeen(RefreshToken, docs.map((u) => u.userId));
  const tally = (rows: { _id: string | null; n: number }[], fallback: string) => Object.fromEntries(rows.map((r) => [r._id ?? fallback, r.n]));
  return {
    rows: docs.map((u) => toRow(u, team, seen.get(u.userId))),
    total,
    everyone,
    pages: Math.max(1, Math.ceil(total / f.size)),
    byMethod: tally(methods, "email"),
    byPlan: tally(plans, "free"),
    readAt: Date.now(),
  };
}

const EXPORT_CAP = 50_000;

/** Every account the filter matches, for a CSV download. */
export async function readAllPeople(f: PeopleFilter, timeZone: string, team: readonly string[]): Promise<PersonRow[]> {
  const { User } = await models();
  const docs = await User.find(peopleQuery(f, timeZone, team), PROJECTION).sort(SORT_SPEC[f.sort]).limit(EXPORT_CAP).lean<UserDoc[]>();
  return docs.map((u) => toRow(u, team));
}
