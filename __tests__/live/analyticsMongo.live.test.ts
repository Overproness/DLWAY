// Opt-in: DLWAY's analytics store on a REAL mongod. The unit tests run the same plans through an in-memory stand-in that applies Mongo's update operators itself
// ($setOnInsert, $min, $max, $inc, $addToSet on dotted paths); this is what shows the stand-in and the server agree, that concurrent first writes of one visit
// end as one document, that the unique and TTL indexes exist, and that the reader reads back what the writer stored.
//
// Skipped unless DLWAY_LIVE_ANALYTICS_MONGO_URL is set, for example
//   DLWAY_LIVE_ANALYTICS_MONGO_URL=mongodb://127.0.0.1:27017 npx vitest run __tests__/live/analyticsMongo.live.test.ts
// The test DROPS the database named "dlway_analytics" on that server, which is also the name the app uses. It refuses any host that is not this machine
// unless DLWAY_LIVE_ANALYTICS_ALLOW_REMOTE=1 — point it at a throwaway mongod, never at the cluster the app runs on.
//
// Never run yet (no mongod was available when this was written): treat the first run as the check of the test itself as well.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const URL_ENV = process.env.DLWAY_LIVE_ANALYTICS_MONGO_URL;
const local = (() => {
  try {
    const host = new URL((URL_ENV ?? "").replace(/^mongodb(\+srv)?:/, "http:")).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return false;
  }
})();
const allowed = !!URL_ENV && (local || process.env.DLWAY_LIVE_ANALYTICS_ALLOW_REMOTE === "1");

const SECRET = "live-secret-0123456789abcdef";
const NOW = Date.now();

describe.skipIf(!allowed)("analytics on a real MongoDB", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let m: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let ingest: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let reader: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let accounts: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let memoryHelpers: any;

  beforeAll(async () => {
    process.env.ANALYTICS_MONGODB_URI = URL_ENV;
    process.env.ANALYTICS_ENABLED = "true";
    process.env.ANALYTICS_SECRET = SECRET;
    process.env.ANALYTICS_TIME_ZONE = "UTC";
    m = await import("../../lib/analytics/models");
    ingest = await import("../../lib/analytics/ingest");
    reader = await import("../../lib/analytics/reports/reader");
    accounts = await import("../../lib/analytics/accounts");
    memoryHelpers = await import("../helpers/analyticsMemory");
    const connection = await m.analyticsConnection();
    await connection.dropDatabase();
    const models = await m.analyticsModels();
    await Promise.all(Object.values(models).map((model) => (model as { init(): Promise<unknown> }).init()));
  }, 60_000);

  afterAll(async () => {
    const connection = await m?.analyticsConnection();
    await connection?.dropDatabase();
    await connection?.close();
  });

  const ctx = { secret: SECRET, timeZone: "UTC", now: NOW, signedIn: false, country: "PK", device: "desktop", browser: "Chrome", os: "Windows" };
  const batch = (n: string, events: { name: string; props?: Record<string, unknown> }[]) => ({ anonId: `anon-${n}-aaaa`, sessionId: `sess-${n}-aaaa`, events });
  const plan = (n: string, events: { name: string; props?: Record<string, unknown> }[], at = NOW) => ingest.buildIngestPlan(batch(n, events), { ...ctx, now: at });

  const clean = (docs: Record<string, unknown>[]) =>
    JSON.parse(JSON.stringify(docs.map((d) => { const { _id, expireAt, ...rest } = d; void _id; void expireAt; return rest; }))).sort((a: { sessionKey?: string; name?: string }, b: { sessionKey?: string; name?: string }) => `${a.sessionKey ?? a.name}`.localeCompare(`${b.sessionKey ?? b.name}`));

  it("stores what the in-memory stand-in stores: sessions and tallies come back the same", async () => {
    const plans = [
      plan("0001", [{ name: "module_view", props: { module: "website", page: "home", ref: "google", utm_source: "newsletter" } }]),
      plan("0001", [{ name: "module_view", props: { module: "dashboard" } }, { name: "module_time", props: { module: "dashboard", seconds: 90 } }], NOW + 60_000),
      plan("0001", [{ name: "client_error", props: { module: "dashboard", kind: "error", message: "boom" } }, { name: "ui_click", props: { module: "dashboard", role: "button", label: "Save" } }], NOW + 120_000),
      plan("0002", [{ name: "module_view", props: { module: "pipelines" } }, { name: "model_trained", props: { module: "pipelines", kind: "neural" } }]),
      plan("0003", [{ name: "module_view", props: { module: "website", page: "pricing" } }, { name: "client_error", props: { module: "website", kind: "error", message: "boom" } }]),
    ];
    const memory = new memoryHelpers.MemoryAnalytics();
    for (const p of plans) memory.store(p);
    for (const p of plans) await ingest.storeIngestPlan(p);

    const real = reader.mongoReader();
    const from = "2000-01-01";
    const to = "2999-12-31";
    expect(clean(await real.sessions(from, to))).toEqual(clean(await memory.sessions(from, to)));
    expect(clean(await real.tallies(from, to))).toEqual(clean(await memory.tallies(from, to)));
  }, 60_000);

  it("ends with one document when the first writes of a visit arrive together", async () => {
    const same = Array.from({ length: 12 }, (_, i) => plan("race", [{ name: "module_view", props: { module: i % 2 ? "dashboard" : "pipelines" } }], NOW + i * 1000));
    await Promise.all(same.map((p) => ingest.storeIngestPlan(p)));
    const { Session } = await m.analyticsModels();
    const key = same[0].sessionKey;
    const docs = await Session.find({ sessionKey: key }).lean();
    expect(docs).toHaveLength(1);
    expect(docs[0].views).toBe(12);
  }, 60_000);

  it("has the indexes that keep a visit and an account to one record and let old records expire", async () => {
    const { Session, Tally, AccountDay, Signup } = await m.analyticsModels();
    const ttl = async (model: { collection: { indexes(): Promise<{ key: Record<string, number>; expireAfterSeconds?: number; unique?: boolean }[]> } }) => (await model.collection.indexes()).filter((i) => i.expireAfterSeconds === 0 && i.key.expireAt === 1);
    for (const model of [Session, Tally, AccountDay]) expect((await ttl(model)).length).toBe(1);
    const signupIndexes = await Signup.collection.indexes();
    expect(signupIndexes.some((i: { key: Record<string, number>; unique?: boolean }) => i.key.accountKey === 1 && i.unique)).toBe(true);
    const accountIndexes = await AccountDay.collection.indexes();
    expect(accountIndexes.some((i: { key: Record<string, number>; unique?: boolean }) => i.key.day === 1 && i.key.accountKey === 1 && i.unique)).toBe(true);
  });

  it("counts an account once a day and a signup once, however often it is told", async () => {
    await accounts.recordSignup({ userId: "live-user-1", email: "live@example.com", method: "email", source: { ref: "google", utmSource: "spring" } });
    await accounts.recordSignup({ userId: "live-user-1", email: "live@example.com", method: "email" });
    await accounts.recordAccountActive({ userId: "live-user-1", email: "live@example.com" });
    await accounts.recordAccountActive({ userId: "live-user-1", email: "live@example.com" });
    const { Signup, AccountDay } = await m.analyticsModels();
    const signups = await Signup.find({}).lean();
    expect(signups).toHaveLength(1);
    expect(signups[0].ref).toBe("google");
    expect(JSON.stringify(signups)).not.toContain("live-user-1");
    expect(JSON.stringify(signups)).not.toContain("live@example.com");
    expect(await AccountDay.countDocuments({})).toBe(1);
  }, 30_000);

  it("keeps no address, user-agent text or raw id in anything it stored", async () => {
    const { Session, Tally, AccountDay, Signup } = await m.analyticsModels();
    const all = JSON.stringify([await Session.find({}).lean(), await Tally.find({}).lean(), await AccountDay.find({}).lean(), await Signup.find({}).lean()]);
    for (const raw of ["anon-0001-aaaa", "sess-0001-aaaa", "Mozilla", "127.0.0.1", "live-user-1"]) expect(all).not.toContain(raw);
  });
});
