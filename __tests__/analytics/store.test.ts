// From a batch of events to a number on the admin page, on an in-memory stand-in for the database: what is stored (and what is not),
// and every report's arithmetic worked out by hand.
import { describe, it, expect } from "vitest";
import { buildIngestPlan, type IngestContext } from "../../lib/analytics/ingest";
import { analyticsKey, analyticsSecret } from "../../lib/analytics/keys";
import { addDays, dayOf, daysBetween, eachDay, validTimeZone, weekStart } from "../../lib/analytics/day";
import { resolveRange, change } from "../../lib/analytics/reports/range";
import { toCsv } from "../../lib/analytics/reports/csv";
import { median, moduleUsage, summarizeSessions, USED_SECONDS } from "../../lib/analytics/reports/compute";
import { errorsReport, overviewReport, signupsReport, trafficReport, usageReport, type ReportContext } from "../../lib/analytics/reports/build";
import { parseSourceCookie } from "../../lib/analytics/accounts";
import { referrerGroup } from "../../lib/analytics/browser";
import type { AnalyticsBatch } from "../../lib/analytics/events";
import { MemoryAnalytics } from "../helpers/analyticsMemory";

const SECRET = "test-secret-0123456789abcdef";
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 25, 12, 0, 0); // 25 November 2026, noon UTC
const at = (day: string, hour = 10) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);

const base = (patch: Partial<IngestContext> = {}): IngestContext => ({ secret: SECRET, timeZone: "UTC", now: NOW, signedIn: false, country: "PK", device: "desktop", browser: "Chrome", os: "Windows", ...patch });
const batch = (anonId: string, sessionId: string, events: AnalyticsBatch["events"]): AnalyticsBatch => ({ anonId, sessionId, events });
const view = (module: string, props: Record<string, unknown> = {}) => ({ name: "module_view", props: { module, ...props } });
const time = (module: string, seconds: number) => ({ name: "module_time", props: { module, seconds } });

describe("what is stored", () => {
  const evil = batch("anon-0000-aaaa", "sess-0000-bbbb", [
    view("website", { page: "home", ref: "https://evil.example/path?token=abc", utm_source: "News Letter!!", utm_campaign: "Autumn 26" }),
    { name: "ui_click", props: { module: "data-hub", role: "button", label: "alice@example.com wrote C:\\secrets\\grades.csv" } },
    { name: "client_error", props: { module: "dashboard", kind: "error", message: "Cannot read \"secret-name\" of /Users/alice/data.csv at https://x.example/a?key=1" } },
    { name: "not_an_event", props: { module: "data-hub" } },
  ]);

  it("keeps only what the allowlist names, scrubs what is left and never stores an id, an address or a file name", () => {
    const plan = buildIngestPlan(evil, base({ signedIn: true }))!;
    expect(plan.accepted).toBe(3);
    const stored = JSON.stringify(plan);
    for (const leaked of ["anon-0000-aaaa", "sess-0000-bbbb", "alice@example.com", "grades.csv", "/Users/alice", "https://", "secret-name", "evil.example/path", "?token"]) expect(stored, leaked).not.toContain(leaked);
    expect(plan.visitorKey).toBe(analyticsKey(SECRET, "visitor", "anon-0000-aaaa"));
    expect(plan.sessionKey).toBe(analyticsKey(SECRET, "session", "sess-0000-bbbb"));
    const keys = Object.keys((plan.sessionUpdate.$setOnInsert as Record<string, unknown>));
    expect(keys.sort()).toEqual(["country", "day", "device", "browser", "entryModule", "entryPage", "expireAt", "os", "ref", "sessionKey", "utmCampaign", "utmSource", "visitorKey"].sort());
  });

  it("makes keys that cannot be matched without the secret, and that differ by what they stand for", () => {
    const a = analyticsKey(SECRET, "visitor", "id-1");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).toBe(analyticsKey(SECRET, "visitor", "id-1"));
    expect(a).not.toBe(analyticsKey("another-secret-0123456789", "visitor", "id-1"));
    expect(a).not.toBe(analyticsKey(SECRET, "account", "id-1"));
    expect(a).not.toBe(analyticsKey(SECRET, "session", "id-1"));
  });

  it("derives a secret from JWT_SECRET when none is given, and refuses a short one", () => {
    expect(analyticsSecret({ ANALYTICS_SECRET: "a-secret-of-its-own!!" })).toBe("a-secret-of-its-own!!");
    expect(analyticsSecret({ JWT_SECRET: "x".repeat(32) })).toMatch(/^[0-9a-f]{64}$/);
    expect(analyticsSecret({ ANALYTICS_SECRET: "short" })).toBeNull();
    expect(analyticsSecret({})).toBeNull();
  });

  it("counts clicks and errors per day under two short details, and lists the browsers that hit an error", () => {
    const plan = buildIngestPlan(evil, base())!;
    const click = plan.tallies.find((t) => t.filter.name === "ui_click")!;
    expect(click.filter).toMatchObject({ day: "2026-11-25", module: "data-hub", a: "button" });
    expect(click.filter.b).toMatch(/^<email> wrote/);
    expect(click.update.$addToSet).toBeUndefined();
    const error = plan.tallies.find((t) => t.filter.name === "client_error")!;
    expect(error.update.$addToSet).toEqual({ visitors: plan.visitorKey });
    expect(error.update.$setOnInsert.expireAt.getTime()).toBe(NOW + 90 * DAY);
  });

  it("does nothing for a batch with no allowed event", () => {
    expect(buildIngestPlan(batch("anon-0000-aaaa", "sess-0000-bbbb", [{ name: "nope" }]), base())).toBeNull();
  });

  it("puts a visit on the day it began in the reporting time zone", () => {
    const late = Date.UTC(2026, 10, 24, 22, 30); // 03:30 on the 25th in Karachi
    const plan = buildIngestPlan(batch("anon-0000-aaaa", "sess-0000-bbbb", [{ name: "module_view", props: { module: "website" }, at: late }]), base({ timeZone: "Asia/Karachi", now: late + 1000 }))!;
    expect((plan.sessionUpdate.$setOnInsert as { day: string }).day).toBe("2026-11-25");
    expect(dayOf(late, "UTC")).toBe("2026-11-24");
  });

  it("applies several batches to one visit: counters add, the first time stays, the last time moves, signed in sticks", () => {
    const db = new MemoryAnalytics();
    db.store(buildIngestPlan(batch("anon-0000-aaaa", "sess-0000-bbbb", [view("website", { page: "home" }), time("website", 4)]), base({ now: NOW }))!);
    db.store(buildIngestPlan(batch("anon-0000-aaaa", "sess-0000-bbbb", [view("data-hub", { from: "website" }), time("data-hub", 12.5), time("data-hub", 7.5)]), base({ now: NOW + 60_000, signedIn: true }))!);
    expect(db.sessionDocs.size).toBe(1);
    const s = [...db.sessionDocs.values()][0];
    expect(s.views).toBe(2);
    expect(s.events).toBe(5);
    expect(s.viewsBy).toEqual({ website: 1, "data-hub": 1 });
    expect(s.pages).toEqual({ home: 1 });
    expect(s.seconds).toEqual({ website: 4, "data-hub": 20 });
    expect(s.signedIn).toBe(1);
    expect(s.firstAt.getTime()).toBe(NOW);
    expect(s.lastAt.getTime()).toBe(NOW + 60_000);
    expect(s.entryPage).toBe("home");
  });
});

describe("days and ranges", () => {
  it("knows the day, the week and how far apart days are", () => {
    expect(dayOf(Date.UTC(2026, 11, 31, 23, 59), "UTC")).toBe("2026-12-31");
    expect(addDays("2026-02-27", 3)).toBe("2026-03-02");
    expect(daysBetween("2026-11-01", "2026-11-25")).toBe(24);
    expect(eachDay("2026-11-23", "2026-11-25")).toEqual(["2026-11-23", "2026-11-24", "2026-11-25"]);
    expect(weekStart("2026-11-25")).toBe("2026-11-23"); // a Wednesday: the Monday before
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
    expect(weekStart("2026-11-22")).toBe("2026-11-16"); // a Sunday
    expect(validTimeZone("Asia/Karachi")).toBe("Asia/Karachi");
    expect(validTimeZone("nonsense")).toBe("UTC");
  });

  it("chooses the span and the one before it", () => {
    const r = resolveRange({ range: "7d" }, "2026-11-25");
    expect(r.current).toMatchObject({ from: "2026-11-19", to: "2026-11-25", days: 7 });
    expect(r.previous).toMatchObject({ from: "2026-11-12", to: "2026-11-18", days: 7 });
    expect(resolveRange({ range: "today" }, "2026-11-25").current).toMatchObject({ from: "2026-11-25", to: "2026-11-25", days: 1 });
    expect(resolveRange({ range: "7d", compare: "0" }, "2026-11-25").previous).toBeNull();
    expect(resolveRange({}, "2026-11-25").current.days).toBe(30);
  });

  it("takes a custom range, and refuses one that cannot be used while saying so", () => {
    expect(resolveRange({ range: "custom", from: "2026-11-01", to: "2026-11-10" }, "2026-11-25").current).toMatchObject({ days: 10, id: "custom" });
    for (const bad of [{ from: "2026-11-10", to: "2026-11-01" }, { from: "2026-11-01", to: "2027-01-01" }, { from: "2024-01-01", to: "2026-11-01" }, { from: "nope", to: "2026-11-01" }]) {
      const r = resolveRange({ range: "custom", ...bad }, "2026-11-25");
      expect(r.current.days).toBe(30);
      expect(r.note).toMatch(/cannot be used/);
    }
  });

  it("works out a change against before, and says nothing when there is no before", () => {
    expect(change(120, 100)).toBeCloseTo(0.2, 12);
    expect(change(50, 100)).toBeCloseTo(-0.5, 12);
    expect(change(5, 0)).toBeNull();
    expect(change(5, null)).toBeNull();
  });
});

// Two weeks of a small site.
function site(): { db: MemoryAnalytics; ctx: ReportContext } {
  const db = new MemoryAnalytics();
  const send = (anon: string, sess: string, when: string, events: AnalyticsBatch["events"], signedIn = false) => db.store(buildIngestPlan(batch(anon, sess, events), base({ now: at(when), signedIn, country: anon.startsWith("pk") ? "PK" : "US" }))!);
  // This week (19–25 November).
  send("pk-visitor-a1", "sess-a-0001", "2026-11-24", [view("website", { page: "home", ref: "google" }), time("website", 30), view("data-hub", { from: "website" }), time("data-hub", 120), { name: "client_error", props: { module: "data-hub", kind: "error", message: "Failed to fetch" } }, { name: "dataset_added", props: { module: "data-hub", source: "upload" } }], true);
  send("pk-visitor-b2", "sess-b-0001", "2026-11-24", [view("website", { page: "pricing" }), { name: "client_error", props: { module: "data-hub", kind: "error", message: "Failed to fetch" } }]);
  send("us-visitor-c3", "sess-c-0001", "2026-11-23", [view("website", { page: "home", ref: "github" }), time("website", 8), view("explorer", { from: "website" }), time("explorer", 9)]);
  send("us-visitor-c3", "sess-c-0002", "2026-11-25", [view("prepflow"), time("prepflow", 45), { name: "rage_click", props: { module: "prepflow", role: "button", label: "Save" } }, { name: "model_trained", props: { module: "model-builder", kind: "neural" } }], true);
  // The week before (12–18 November).
  send("pk-visitor-d4", "sess-d-0001", "2026-11-15", [view("website", { page: "home" }), time("website", 20), view("data-hub", { from: "website" }), time("data-hub", 60)]);
  send("pk-visitor-e5", "sess-e-0001", "2026-11-16", [view("website", { page: "docs" })]);

  const ctxBase = { secret: SECRET, timeZone: "UTC", leftOut: ["tester@example.com", "boss@example.com"], now: NOW + 60_000 };
  const user = (userId: string, email: string, provider: string, day: string, plan = "free") => ({ userId, email, provider, plan, createdAt: new Date(at(day, 9)) });
  db.userRows = [
    user("u1", "ada@example.com", "google", "2026-11-20"),
    user("u2", "grace@example.com", "email", "2026-11-24"),
    user("u3", "tester@example.com", "github", "2026-11-24"), // left out
    user("u4", "linus@example.com", "email", "2026-11-14"),
    user("u5", "boss@example.com", "email", "2026-11-22", "max"), // an admin: left out
    user("u6", "old@example.com", "email", "2026-08-01", "pro"),
  ];
  const key = (id: string) => analyticsKey(SECRET, "account", id);
  for (const [id, day] of [["u1", "2026-11-24"], ["u1", "2026-11-25"], ["u2", "2026-11-24"], ["u4", "2026-11-24"], ["u4", "2026-11-16"], ["u3", "2026-11-24"], ["u6", "2026-11-25"]] as const) db.markActive(key(id), day);
  db.signupDocs = [
    { accountKey: key("u1"), at: new Date(at("2026-11-20")), day: "2026-11-20", method: "google", ref: "google" },
    { accountKey: key("u2"), at: new Date(at("2026-11-24")), day: "2026-11-24", method: "email", utmSource: "newsletter" },
  ];
  return { db, ctx: { ...ctxBase, reader: db, ranges: resolveRange({ range: "7d" }, "2026-11-25") } };
}

describe("traffic", () => {
  it("counts visitors, visits, page views and bounces, this week and the week before", async () => {
    const { ctx } = site();
    const r = await trafficReport(ctx);
    expect(r.traffic.now).toMatchObject({ visitors: 3, visits: 4, pageViews: 6, signedInVisitors: 2 });
    // Of the four visits, one (b) viewed one page for no time: a bounce.
    expect(r.traffic.now.bounceRate).toBeCloseTo(0.25, 12);
    expect(r.traffic.now.medianActiveSeconds).toBeCloseTo(median([150, 0, 17, 45]), 12);
    expect(r.traffic.before).toMatchObject({ visitors: 2, visits: 2, pageViews: 3 });
    expect(r.series).toHaveLength(7);
    expect(r.series.find((p) => p.day === "2026-11-24")).toMatchObject({ visitors: 2, visits: 2, pageViews: 3 });
    expect(r.series.find((p) => p.day === "2026-11-22")).toMatchObject({ visitors: 0, visits: 0, pageViews: 0 });
    expect(r.previousSeries).toHaveLength(7);
  });

  it("says where visits came from, which pages, which countries", async () => {
    const r = await trafficReport(site().ctx);
    expect(r.referrers).toEqual([{ key: "direct or unknown", visits: 2, visitors: 2 }, { key: "github", visits: 1, visitors: 1 }, { key: "google", visits: 1, visitors: 1 }].sort((a, b) => b.visits - a.visits || a.key.localeCompare(b.key)));
    expect(r.pages).toEqual([{ page: "home", views: 2 }, { page: "pricing", views: 1 }]);
    expect(r.countries[0]).toMatchObject({ key: "PK", visits: 2 });
    expect(r.devices[0]).toMatchObject({ key: "desktop", visits: 4 });
    // The visit that opened the Studio directly has no website page, so its entry is the module.
    expect(r.entryPages).toEqual([{ key: "home", visits: 2, visitors: 2 }, { key: "prepflow", visits: 1, visitors: 1 }, { key: "pricing", visits: 1, visitors: 1 }]);
  });
});

describe("which modules are used", () => {
  it("counts a module as used after ten active seconds, not for being opened", async () => {
    expect(USED_SECONDS).toBe(10);
    const { ctx } = site();
    const usage = await usageReport(ctx);
    const by = Object.fromEntries(usage.modules.map((m) => [m.module, m]));
    // data-hub: one visit used it (120 s). The other visitor only hit an error there, which is neither a view nor time. explorer: 9 s is not use.
    expect(by["data-hub"]).toMatchObject({ people: 1, signedInPeople: 1, signedOutPeople: 0, visits: 1, totalSeconds: 120 });
    expect(by["explorer"]).toMatchObject({ people: 0, visits: 1, totalSeconds: 9 });
    expect(by["prepflow"]).toMatchObject({ people: 1, signedInPeople: 1, totalSeconds: 45 });
    expect(by["website"]).toBeUndefined();
    // Compared with the week before (one person used data-hub then too).
    expect(by["data-hub"].previousPeople).toBe(1);
    expect(by["data-hub"].peopleChange).toBe(0);
    expect(by["prepflow"].previousPeople).toBe(0);
    expect(by["prepflow"].peopleChange).toBeNull();
  });

  it("takes the median over visits that spent time in it", () => {
    const visits = [10, 20, 90].map((seconds, i) => ({ sessionKey: `s${i}`, visitorKey: `v${i}`, day: "2026-11-25", firstAt: new Date(), lastAt: new Date(), signedIn: 0, events: 1, views: 1, viewsBy: { x: 1 }, seconds: { x: seconds }, expireAt: new Date() }));
    expect(moduleUsage(visits)[0]).toMatchObject({ module: "x", people: 3, medianSeconds: 20, totalSeconds: 120 });
    expect(summarizeSessions(visits).bounceRate).toBeCloseTo(0, 12);
  });
});

describe("accounts and signups", () => {
  it("counts signups from the accounts themselves, leaving out the team's own, with the week before to compare", async () => {
    const r = await signupsReport(site().ctx);
    expect(r.signups).toEqual({ now: 2, before: 1 });
    expect(r.totalAccounts).toBe(4);
    expect(r.byMethod).toEqual({ email: 1, google: 1, github: 0 });
    expect(r.series.find((p) => p.day === "2026-11-24")).toMatchObject({ email: 1, total: 1 });
    expect(r.series.find((p) => p.day === "2026-11-20")).toMatchObject({ google: 1, total: 1 });
    expect(r.conversion.now).toBeCloseTo(2 / 3, 12);
    expect(r.conversion.before).toBeCloseTo(1 / 2, 12);
    // Accounts at the end of each day of the week: two before it (u4, u6), then u1 on the 20th, u2 on the 24th.
    expect(r.totalSeries.map((p) => p.total)).toEqual([2, 3, 3, 3, 3, 4, 4]);
  });

  it("says where signups came from, and how many it does not know", async () => {
    const r = await signupsReport(site().ctx);
    expect(r.sources).toEqual([{ key: "google", count: 1 }, { key: "campaign: newsletter", count: 1 }]);
    const none = site();
    none.db.signupDocs = [];
    expect((await signupsReport(none.ctx)).sources).toEqual([{ key: "not recorded", count: 2 }]);
  });

  it("counts the accounts active today, this week and this month, and counts the team's own for none of it", async () => {
    const r = await usageReport(site().ctx);
    // On the 25th u1 and u6 (an old account that came back) were active; u3, who is left out, was active on the 24th and is not counted.
    expect(r.activeToday).toBe(2);
    expect(r.activeWeek).toBe(4);
    expect(r.activeMonth).toBe(4);
    expect(r.active.find((p) => p.day === "2026-11-24")!.active).toBe(3);
    expect(r.active.find((p) => p.day === "2026-11-23")!.active).toBe(0);
  });

  it("splits the active accounts into new and returning", async () => {
    const r = await usageReport(site().ctx);
    expect(r.newVersusReturning.find((p) => p.day === "2026-11-24")).toEqual({ day: "2026-11-24", newAccounts: 1, returning: 2 });
    expect(r.newVersusReturning.find((p) => p.day === "2026-11-25")).toEqual({ day: "2026-11-25", newAccounts: 0, returning: 2 });
  });

  it("works out weekly retention for each cohort", async () => {
    const r = await usageReport(site().ctx);
    const thisWeek = r.retention.find((row) => row.week === "2026-11-23")!;
    expect(thisWeek.signups).toBe(1);
    expect(thisWeek.shares).toEqual([1]);
    const lastWeek = r.retention.find((row) => row.week === "2026-11-16")!;
    expect(lastWeek.signups).toBe(1); // u1, who signed up on Friday the 20th
    expect(lastWeek.shares).toEqual([0, 1]);
    const earlier = r.retention.find((row) => row.week === "2026-11-09")!;
    expect(earlier.signups).toBe(1); // u4, on Friday the 14th
    expect(earlier.shares[1]).toBe(1); // active on the 16th
    expect(earlier.shares[2]).toBe(1); // and on the 24th
    expect(r.retention).toHaveLength(8);
    expect(r.retention.find((row) => row.week === "2026-10-05")!.signups).toBe(0);
  });

  it("is the average daily active accounts over the month's active accounts", async () => {
    const r = await usageReport(site().ctx);
    expect(r.stickiness).toBeCloseTo((r.active.reduce((n, p) => n + p.active, 0) / 7) / r.activeMonth, 12);
  });
});

describe("overview, errors and what people got done", () => {
  it("puts the tiles together", async () => {
    const r = await overviewReport(site().ctx);
    expect(r.traffic.now.visitors).toBe(3);
    expect(r.signups).toEqual({ now: 2, before: 1 });
    expect(r.totalAccounts).toBe(4);
    expect(r.plans).toEqual({ free: 3, pro: 1 });
    expect(r.liveNow).toBe(0);
    expect(r.topModules[0].module).toBe("data-hub");
    expect(r.series).toHaveLength(7);
    expect(r.signupSeries).toHaveLength(7);
  });

  it("counts a visit as live for five minutes after its last event", async () => {
    const { db, ctx } = site();
    db.store(buildIngestPlan(batch("anon-live-0001", "sess-live-0001", [view("website", { page: "home" })]), base({ now: NOW + 30_000 }))!);
    expect((await overviewReport(ctx)).liveNow).toBe(1);
    expect((await overviewReport({ ...ctx, now: NOW + 30_000 + 6 * 60_000 })).liveNow).toBe(0);
  });

  it("ranks errors with how many browsers hit them, and frustration clicks by control", async () => {
    const r = await errorsReport(site().ctx);
    expect(r.errors[0]).toMatchObject({ kind: "error", module: "data-hub", detail: "error", message: "Failed to fetch", count: 2, visitors: 2, firstDay: "2026-11-24", lastDay: "2026-11-24" });
    expect(r.rageClicks).toEqual([{ kind: "rage", module: "prepflow", role: "button", label: "Save", count: 1 }]);
  });

  it("counts what people got done, by module and by detail", async () => {
    const r = await usageReport(site().ctx);
    const row = Object.fromEntries(r.activation.map((a) => [a.event, a]));
    expect(row.dataset_added).toMatchObject({ total: 1, byModule: { "data-hub": 1 }, byDetail: { upload: 1 } });
    expect(row.model_trained).toMatchObject({ total: 1, byDetail: { neural: 1 } });
    expect(row.project_created.total).toBe(0);
    expect(r.activation.map((a) => a.event)).toEqual(["project_created", "dataset_added", "flow_saved", "model_trained", "pipeline_run", "deployment_published", "copilot_message", "device_connected"]);
  });
});

describe("small pieces", () => {
  it("reads the source cookie into a host and a campaign word and nothing else", () => {
    expect(parseSourceCookie("google|newsletter")).toEqual({ ref: "google", utmSource: "newsletter" });
    expect(parseSourceCookie("|spring-sale")).toEqual({ utmSource: "spring-sale" });
    expect(parseSourceCookie("example.com|")).toEqual({ ref: "example.com" });
    expect(parseSourceCookie("<script>alert(1)</script>|x y")).toEqual({ ref: "scriptalert1script", utmSource: "xy" });
    expect(parseSourceCookie(undefined)).toEqual({});
  });

  it("groups referrers and ignores a visit from the site itself", () => {
    expect(referrerGroup("https://www.google.com.pk/search?q=dlway", "dlway.org")).toBe("google");
    expect(referrerGroup("https://t.co/abc", "dlway.org")).toBe("x");
    expect(referrerGroup("https://www.example.edu/page", "dlway.org")).toBe("example.edu");
    expect(referrerGroup("https://dlway.org/pricing", "dlway.org")).toBeNull();
    expect(referrerGroup("", "dlway.org")).toBeNull();
  });

  it("writes CSV that a spreadsheet cannot run", () => {
    const csv = toCsv(["a", "b"], [["=SUM(A1)", 1.23456789012345], ['say "hi", ok', null]]);
    expect(csv).toBe("a,b\r\n'=SUM(A1),1.23456789\r\n\"say \"\"hi\"\", ok\",\r\n");
  });
});
