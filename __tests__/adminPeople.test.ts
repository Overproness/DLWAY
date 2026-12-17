import { describe, expect, it } from "vitest";
import { parsePeopleFilter, peopleHref, peopleQuery, startOfDay } from "@/lib/admin/people";

describe("admin people filters", () => {
  it("keeps only known values and fills defaults", () => {
    const f = parsePeopleFilter({ method: "myspace", plan: "pro", from: "2026-13-40", to: "2026-12-01", sort: "drop", size: "7", page: "-2", q: "  ann  " });
    expect(f).toMatchObject({ method: "", plan: "pro", from: "", to: "2026-12-01", sort: "newest", size: 50, page: 1, q: "ann", hideTeam: true });
  });

  it("writes only what differs from the defaults into the address", () => {
    expect(peopleHref(parsePeopleFilter({}))).toBe("/admin/people");
    const f = parsePeopleFilter({ q: "a b", plan: "max", team: "show", page: "3" });
    expect(peopleHref(f, { page: 1 })).toBe("/admin/people?q=a+b&plan=max&team=show");
  });

  it("finds the start of a day in a time zone", () => {
    expect(new Date(startOfDay("2026-06-01", "UTC")).toISOString()).toBe("2026-06-01T00:00:00.000Z");
    expect(new Date(startOfDay("2026-06-01", "Asia/Karachi")).toISOString()).toBe("2026-05-31T19:00:00.000Z");
    expect(new Date(startOfDay("2026-01-15", "America/New_York")).toISOString()).toBe("2026-01-15T05:00:00.000Z");
  });

  it("escapes the search text and leaves the team out", () => {
    const q = peopleQuery(parsePeopleFilter({ q: "a.b+", from: "2026-01-01", to: "2026-01-31" }), "UTC", ["boss@x.com", "*@dlway.org", "uid:u1"]);
    expect(q.$or).toEqual([{ email: { $regex: "a\\.b\\+", $options: "i" } }, { name: { $regex: "a\\.b\\+", $options: "i" } }, { userId: "a.b+" }]);
    expect(q.createdAt).toEqual({ $gte: new Date("2026-01-01T00:00:00Z"), $lt: new Date("2026-02-01T00:00:00Z") });
    const and = q.$and as Record<string, unknown>[];
    expect(and[0]).toEqual({ email: { $nin: ["boss@x.com"] } });
    expect(and[1]).toEqual({ userId: { $nin: ["u1"] } });
    expect(String((and[2].email as { $not: RegExp }).$not)).toBe("/@dlway\\.org$/i");
    expect(peopleQuery(parsePeopleFilter({ team: "show" }), "UTC", ["boss@x.com"]).$and).toBeUndefined();
  });
});

describe("the first-run tour on the account", () => {
  it("counts an account as onboarded once recorded, or when it predates the record", async () => {
    const { accountOnboarded, ONBOARDING_RECORDED_FROM } = await import("@/lib/onboarding");
    const after = new Date(ONBOARDING_RECORDED_FROM.getTime() + 86_400_000);
    expect(accountOnboarded({ createdAt: after, onboardedAt: null })).toBe(false);
    expect(accountOnboarded({ createdAt: after, onboardedAt: after })).toBe(true);
    expect(accountOnboarded({ createdAt: new Date("2026-01-01") })).toBe(true);
  });
});
