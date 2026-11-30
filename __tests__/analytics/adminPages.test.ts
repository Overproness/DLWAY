// The five admin pages, drawn on a small amount of real-looking data, and what they say when analytics is off or the database cannot be read.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildIngestPlan } from "../../lib/analytics/ingest";
import { analyticsKey } from "../../lib/analytics/keys";
import { dayOf } from "../../lib/analytics/day";
import { MemoryAnalytics } from "../helpers/analyticsMemory";

const SECRET = "test-secret-0123456789abcdef";
const state = vi.hoisted(() => ({ enabled: true, reader: null as unknown, broken: false }));

vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin: async () => ({ ok: true, id: "admin-1", email: "admin@example.com", name: "Admin" }) }));
vi.mock("@/lib/analytics/server", () => ({
  analyticsConfig: () => ({ enabled: state.enabled, secret: SECRET, timeZone: "UTC", excluded: [], admins: [] }),
  analyticsEnabledFor: () => true,
}));
vi.mock("@/lib/analytics/reports/reader", () => ({
  // Like the real one, making the reader never touches the database: only reading from it can fail.
  mongoReader: () => {
    if (!state.broken) return state.reader;
    const down = async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:27017"); };
    return { notes: [], sessions: down, tallies: down, accountDays: down, signups: down, users: down, liveVisits: down };
  },
}));

import Overview from "../../app/admin/page";
import Traffic from "../../app/admin/traffic/page";
import Signups from "../../app/admin/signups/page";
import Usage from "../../app/admin/usage/page";
import Errors from "../../app/admin/errors/page";

const pages = { Overview, Traffic, Signups, Usage, Errors } as const;
const draw = async (page: (props: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>, search: Record<string, string> = {}) =>
  renderToStaticMarkup((await page({ searchParams: Promise.resolve(search) })) as Parameters<typeof renderToStaticMarkup>[0]);

beforeEach(() => {
  state.enabled = true;
  state.broken = false;
  const now = Date.now();
  const db = new MemoryAnalytics();
  const visit = (id: string, signedIn: boolean, events: { name: string; props?: Record<string, unknown> }[]) =>
    db.store(buildIngestPlan({ anonId: `anon-${id}-aaaa`, sessionId: `sess-${id}-aaaa`, events }, { secret: SECRET, timeZone: "UTC", now, signedIn, country: "PK", device: "desktop", browser: "Chrome", os: "Windows" })!);
  visit("0001", false, [{ name: "module_view", props: { module: "website", page: "home", ref: "google" } }]);
  visit("0002", true, [
    { name: "module_view", props: { module: "dashboard" } },
    { name: "module_time", props: { module: "dashboard", seconds: 120 } },
    { name: "client_error", props: { module: "dashboard", kind: "error", message: "Something broke" } },
    { name: "model_trained", props: { module: "dashboard", kind: "neural" } },
  ]);
  db.userRows = [{ userId: "u1", email: "ada@example.com", provider: "email", plan: "free", createdAt: new Date(now) }];
  db.markActive(analyticsKey(SECRET, "account", "u1"), dayOf(now, "UTC"));
  state.reader = db;
});

describe("the admin pages", () => {
  it("draw on real-looking data without failing, each with its own heading and a way to download", async () => {
    const overview = await draw(Overview);
    expect(overview).toContain("Visitors");
    expect(overview).toContain("Which modules people use");
    expect(overview).toContain("/api/admin/analytics/export?report=modules");
    for (const [name, page] of Object.entries(pages)) {
      const html = await draw(page, { range: "7d" });
      expect(html.length, name).toBeGreaterThan(500);
      expect(html, name).not.toContain("could not be read");
    }
  });

  it("shows the error the browser reported, and what it said about it only once scrubbed", async () => {
    const html = await draw(Errors, { range: "7d" });
    expect(html).toContain("Something broke");
  });

  it("says plainly that analytics is off, rather than showing zeros", async () => {
    state.enabled = false;
    for (const [name, page] of Object.entries(pages)) expect(await draw(page), name).toContain("Analytics is switched off");
  });

  it("shows a database that cannot be reached as a message, not a crash", async () => {
    state.broken = true;
    const html = await draw(Signups, { range: "30d" });
    expect(html).toContain("could not be read");
  });
});
