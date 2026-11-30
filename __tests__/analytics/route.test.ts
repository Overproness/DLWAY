// What the analytics endpoint does with a request: who it listens to, what it keeps, and that it never makes a fuss.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { asksNotToBeCounted } from "../../lib/analytics/accounts";

const state = vi.hoisted(() => ({ account: null as null | { sub: string; email?: string }, limited: false }));
vi.mock("@/app/api/auth/_lib", () => ({
  verifyAccessToken: async () => state.account,
  verifyRefreshToken: async () => null,
  findUserById: async () => null,
}));
vi.mock("@/lib/ai/server-policy", () => ({ installationPolicy: () => ({ mode: "normal" }), getServerAiPolicy: async () => ({ mode: "normal" }) }));
vi.mock("@/lib/analytics/server", () => ({
  analyticsConfig: () => ({ enabled: true, secret: "test-secret-0123456789abcdef", timeZone: "UTC", excluded: [], admins: [] }),
  analyticsEnabledFor: () => true,
}));
vi.mock("@/lib/analytics/ingest", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/analytics/ingest")>()), storeIngestPlan: vi.fn(async () => {}) }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "203.0.113.9", rateLimit: () => !state.limited }));
import { GET, POST } from "@/app/api/analytics/route";
import { storeIngestPlan } from "@/lib/analytics/ingest";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const batch = (over: Record<string, unknown> = {}) => ({
  anonId: "anon-0000-aaaa",
  sessionId: "sess-0000-aaaa",
  events: [{ name: "module_view", props: { module: "website", page: "home", ref: "google" } }],
  ...over,
});
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("https://dlway.test/api/analytics", { method: "POST", headers: { "user-agent": CHROME, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const stored = () => vi.mocked(storeIngestPlan).mock.calls.length;

beforeEach(() => {
  state.account = null;
  state.limited = false;
  vi.mocked(storeIngestPlan).mockClear();
});

describe("the analytics endpoint", () => {
  it("answers a good batch with no content and stores it, with the country and browser the server saw", async () => {
    const res = await POST(post(batch(), { "x-vercel-ip-country": "pk" }));
    expect(res.status).toBe(204);
    expect(stored()).toBe(1);
    const plan = vi.mocked(storeIngestPlan).mock.calls[0][0];
    const text = JSON.stringify(plan);
    // The address, the user-agent text and the browser's own id never reach the stored plan.
    expect(text).not.toContain("203.0.113.9");
    expect(text).not.toContain("Mozilla");
    expect(text).not.toContain("anon-0000-aaaa");
    expect(text).not.toContain("sess-0000-aaaa");
    expect(text).toContain("PK");
  });

  it("drops a request from another site, a bot and a crawler without storing anything", async () => {
    expect((await POST(post(batch(), { origin: "https://evil.example" }))).status).toBe(204);
    expect((await POST(post(batch(), { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" }))).status).toBe(204);
    expect(stored()).toBe(0);
  });

  it("lets a request from its own site through", async () => {
    expect((await POST(post(batch(), { origin: "https://dlway.test" }))).status).toBe(204);
    expect(stored()).toBe(1);
  });

  it("refuses what is not a batch, and a browser that is sending too much", async () => {
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post(batch({ anonId: "x" })))).status).toBe(400);
    expect((await POST(post(batch({ events: [] })))).status).toBe(400);
    state.limited = true;
    expect((await POST(post(batch()))).status).toBe(429);
    expect(stored()).toBe(0);
  });

  it("stops a single browser that sends more than a person could in a day", async () => {
    const many = Array.from({ length: 25 }, () => ({ name: "module_view", props: { module: "website" } }));
    const caller = { anonId: "anon-cap-aaaa-0001", sessionId: "sess-cap-aaaa-0001" };
    for (let i = 0; i < 160; i++) await POST(post({ ...caller, events: many }));
    // 4000 events a day is the limit: 160 batches of 25.
    expect(stored()).toBe(160);
    await POST(post({ ...caller, events: many }));
    expect(stored()).toBe(160);
  });

  it("ignores events it does not list and details they may not carry", async () => {
    await POST(post(batch({ events: [{ name: "keystrokes", props: { text: "secret" } }, { name: "ui_click", props: { module: "dashboard", role: "button", label: "Save", file: "/home/ada/data.csv" } }] })));
    const text = JSON.stringify(vi.mocked(storeIngestPlan).mock.calls[0]?.[0] ?? {});
    expect(text).not.toContain("keystrokes");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("data.csv");
  });

  it("tells a browser whether to collect", async () => {
    const res = await GET(new NextRequest("https://dlway.test/api/analytics"));
    expect(await res.json()).toEqual({ enabled: true });
  });
});

describe("the daily count of accounts", () => {
  it("leaves out a browser that sends Do Not Track or Global Privacy Control", () => {
    expect(asksNotToBeCounted(new Headers({ "sec-gpc": "1" }))).toBe(true);
    expect(asksNotToBeCounted(new Headers({ dnt: "1" }))).toBe(true);
    expect(asksNotToBeCounted(new Headers({ dnt: "0" }))).toBe(false);
    expect(asksNotToBeCounted(new Headers())).toBe(false);
  });
});
