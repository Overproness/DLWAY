// Who may open the admin panel, and what its downloads contain.
import { describe, it, expect } from "vitest";
import { decideAdmin, isAdminAccount } from "../../lib/admin/access";
import { EXPORTS, exportTable, isExportName, tableToCsv } from "../../lib/admin/exports";
import { buildIngestPlan } from "../../lib/analytics/ingest";
import { resolveRange } from "../../lib/analytics/reports/range";
import { MemoryAnalytics } from "../helpers/analyticsMemory";

const ada = { id: "u1", email: "Ada@Example.com", name: "Ada" };

describe("the admin list", () => {
  it("matches an email, a whole domain and an account id, ignoring case, and nobody else", () => {
    expect(isAdminAccount({ email: "ada@example.com" }, "ada@example.com")).toBe(true);
    expect(isAdminAccount({ email: "ADA@example.com" }, "ada@example.com")).toBe(true);
    expect(isAdminAccount({ email: "x@dlway.org" }, "*@dlway.org, other@example.com")).toBe(true);
    expect(isAdminAccount({ userId: "abc" }, "uid:abc")).toBe(true);
    expect(isAdminAccount({ email: "eve@example.com" }, "ada@example.com")).toBe(false);
    expect(isAdminAccount({ email: "x@sub.dlway.org" }, "*@dlway.org")).toBe(false);
  });

  it("is closed to everyone when the list is empty", () => {
    expect(isAdminAccount({ email: "ada@example.com" }, "")).toBe(false);
    expect(isAdminAccount({ email: "ada@example.com" }, undefined)).toBe(false);
    expect(isAdminAccount({ email: "ada@example.com" }, [])).toBe(false);
  });
});

describe("the decision", () => {
  it("lets in an admin with two-factor sign-in on", () => {
    expect(decideAdmin({ user: ada, twoFactorEnabled: true, adminList: "ada@example.com" })).toEqual({ ok: true, id: "u1", email: "Ada@Example.com", name: "Ada" });
  });

  it("asks an admin without two-factor to turn it on, and tells a stranger nothing of the kind", () => {
    expect(decideAdmin({ user: ada, twoFactorEnabled: false, adminList: "ada@example.com" })).toEqual({ ok: false, reason: "needs-two-factor" });
    // Someone not on the list is "not an admin" whether or not they have two-factor on: the answer must not say the panel exists.
    expect(decideAdmin({ user: ada, twoFactorEnabled: false, adminList: "someone-else@example.com" })).toEqual({ ok: false, reason: "not-admin" });
    expect(decideAdmin({ user: ada, twoFactorEnabled: true, adminList: "someone-else@example.com" })).toEqual({ ok: false, reason: "not-admin" });
  });

  it("is closed to someone who is not signed in", () => {
    expect(decideAdmin({ user: null, twoFactorEnabled: true, adminList: "ada@example.com" })).toEqual({ ok: false, reason: "not-admin" });
  });
});

describe("the downloads", () => {
  const db = new MemoryAnalytics();
  const now = Date.parse("2026-11-25T10:00:00Z");
  db.store(buildIngestPlan({ anonId: "anon-0000-aaaa", sessionId: "sess-0000-aaaa", events: [{ name: "module_view", props: { module: "website", page: "home", ref: "google" } }, { name: "client_error", props: { module: "dashboard", kind: "error", message: "=HYPERLINK(1)" } }] }, { secret: "test-secret-0123456789abcdef", timeZone: "UTC", now, signedIn: false, country: "PK" })!);
  const ctx = { reader: db, ranges: resolveRange({ range: "7d" }, "2026-11-25"), secret: "test-secret-0123456789abcdef", timeZone: "UTC", leftOut: [], now: now + 1000 };

  it("names the reports it can give, and refuses others", () => {
    expect(EXPORTS).toContain("daily");
    expect(isExportName("referrers")).toBe(true);
    expect(isExportName("passwords")).toBe(false);
    expect(isExportName(null)).toBe(false);
  });

  it("gives a table of days with one row for each day of the range", async () => {
    const table = await exportTable("daily", ctx);
    expect(table.headers).toEqual(["day", "visitors", "visits", "page_views", "signups"]);
    expect(table.rows).toHaveLength(7);
    expect(table.rows[6]).toEqual(["2026-11-25", 1, 1, 1, 0]);
    expect(table.filename).toBe("dlway-daily-2026-11-19_2026-11-25.csv");
  });

  it("gives the referrers and keeps a message that looks like a formula from running in a spreadsheet", async () => {
    expect((await exportTable("referrers", ctx)).rows).toEqual([["google", 1, 1]]);
    const csv = tableToCsv(await exportTable("errors", ctx));
    expect(csv).toContain("error,dashboard,error,");
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });
});
