// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetVerifiedSession, OFFLINE_SESSION_MAX_AGE_MS, offlineSessionUser, offlineStudioChosen, rememberVerifiedSession, setOfflineStudioChosen } from "@/lib/offlineSession";

const user = { id: "u1", email: "a@example.com", name: "A" };
afterEach(() => localStorage.clear());

describe("opening the Studio without a connection, when it is off (the default)", () => {
  it("keeps nothing and never opens without the server", () => {
    expect(offlineStudioChosen()).toBe(false);
    rememberVerifiedSession(user, 1_000);
    expect(localStorage.getItem("dlway:verified-session")).toBeNull();
    expect(offlineSessionUser(null, 2_000)).toBeNull();
  });

  it("forgets the account when it is switched off again", () => {
    setOfflineStudioChosen(true);
    rememberVerifiedSession(user, 1_000);
    expect(offlineSessionUser(null, 2_000)).toEqual(user);
    setOfflineStudioChosen(false);
    expect(localStorage.getItem("dlway:verified-session")).toBeNull();
    expect(offlineSessionUser(null, 2_000)).toBeNull();
  });
});

describe("opening the Studio without a connection, switched on", () => {
  beforeEach(() => setOfflineStudioChosen(true));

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
