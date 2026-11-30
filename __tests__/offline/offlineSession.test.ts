// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { forgetVerifiedSession, OFFLINE_SESSION_MAX_AGE_MS, offlineSessionUser, rememberVerifiedSession } from "@/lib/offlineSession";

const user = { id: "u1", email: "a@example.com", name: "A" };
afterEach(() => localStorage.clear());

describe("opening the Studio without a connection", () => {
  it("is allowed for a week after the session was last confirmed", () => {
    rememberVerifiedSession(user, 1_000);
    expect(offlineSessionUser(null, 1_000 + OFFLINE_SESSION_MAX_AGE_MS - 1)).toEqual(user);
    expect(offlineSessionUser(null, 1_000 + OFFLINE_SESSION_MAX_AGE_MS + 1)).toBeNull();
  });

  it("is not allowed after signing out, or for a different account than the one in memory", () => {
    rememberVerifiedSession(user, 1_000);
    expect(offlineSessionUser({ ...user, id: "u2" }, 2_000)).toBeNull();
    forgetVerifiedSession();
    expect(offlineSessionUser(null, 2_000)).toBeNull();
  });

  it("ignores a marker that is malformed or dated in the future", () => {
    localStorage.setItem("dlway:verified-session", "{nope");
    expect(offlineSessionUser(null)).toBeNull();
    rememberVerifiedSession(user, Date.now() + 10 * 60_000);
    expect(offlineSessionUser(null)).toBeNull();
  });
});
